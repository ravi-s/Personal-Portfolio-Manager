
import { parse } from "csv-parse/sync";
import { DateOnlySchema } from "../schema/date.ts";
import { SecurityRepository } from "../repositories/security.ts";

export type AdaptedMutualFundTransaction = {
    sourceRow: number;
    transactionDate: string;
    securityId: number;
    type: "BUY" | "SELL";
    quantity: number;
    price: number;
    sourceFile: string;
    sourceRowNumber: number;
    isin: string;
    tradeId: string | null;
    orderId: string | null;
};

export type MutualFundTransactionValidationIssue = {
    rowNumber: number;
    message: string;
};

type ZerodhaMutualFundCsvRow = {
    isin: string;
    trade_date: string;
    trade_type: string;
    quantity: string;
    price: string;
    trade_id: string;
    order_id: string;
    source_file: string;
    source_row_number: string;
    signed_units: string;
    validation_flag: string;
};

const REQUIRED_HEADERS = [
    "isin",
    "trade_date",
    "trade_type",
    "quantity",
    "price",
    "trade_id",
    "order_id",
    "source_file",
    "source_row_number",
    "signed_units",
    "validation_flag",
];

const ALLOWED_VALIDATION_FLAGS = new Set([
    "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
    "COMPLETE_CALENDAR_YEAR_EXPORT",
    "CURRENT_HOLDINGS_ISIN",
]);

export class MutualFundTransactionValidationError extends Error {
    constructor(
        public readonly errors: MutualFundTransactionValidationIssue[]
    ) {
        super(
            `Mutual-fund CSV validation failed:\n${errors
                .map(error => `CSV row ${error.rowNumber}: ${error.message}`)
                .join("\n")}`
        );

        this.name = "MutualFundTransactionValidationError";
    }
}

export class ZerodhaMutualFundTransactionAdapter {
    constructor(
        private readonly securityRepository: SecurityRepository
    ) { }


    adapt(csv: string): AdaptedMutualFundTransaction[] {
        let records: ZerodhaMutualFundCsvRow[];

        try {
            records = parse(csv, {
                columns: (headers: string[]) => {
                    const normalizedHeaders = headers.map(
                        header => header.trim()
                    );

                    const seen = new Set<string>();

                    for (const header of normalizedHeaders) {
                        if (seen.has(header)) {
                            throw new MutualFundTransactionValidationError([
                                {
                                    rowNumber: 1,
                                    message: `Duplicate CSV header: ${header}`,
                                },
                            ]);
                        }

                        seen.add(header);
                    }

                    const missingHeaders = REQUIRED_HEADERS.filter(
                        header => !seen.has(header)
                    );

                    if (missingHeaders.length > 0) {
                        throw new MutualFundTransactionValidationError([
                            {
                                rowNumber: 1,
                                message: `Missing required headers: ${missingHeaders.join(", ")}`,
                            },
                        ]);
                    }

                    return normalizedHeaders;
                },
                skip_empty_lines: true,
                trim: true,
            }) as ZerodhaMutualFundCsvRow[];
        } catch (error) {
            // Preserve validation errors raised by the header callback.
            if (error instanceof MutualFundTransactionValidationError) {
                throw error;
            }

            const lineNumber =
                typeof error === "object" &&
                    error !== null &&
                    "lines" in error &&
                    typeof error.lines === "number"
                    ? Math.max(1, error.lines)
                    : 1;

            throw new MutualFundTransactionValidationError([
                {
                    rowNumber: lineNumber,
                    message: "Malformed CSV syntax",
                },
            ]);
        }

        const adaptedTransactions: AdaptedMutualFundTransaction[] = [];
        const errors: MutualFundTransactionValidationIssue[] = [];

        records.forEach((row, index) => {
            const csvRow = index + 2;

            const addError = (message: string) => {
                errors.push({
                    rowNumber: csvRow,
                    message,
                });
            };

            const isin = row.isin?.trim() ?? "";

            if (!isin) {
                addError("Missing ISIN");
            }

            const security = isin
                ? this.securityRepository.findByIsin(isin)
                : undefined;

            if (isin && !security) {
                addError(`No security found for ISIN ${isin}`);
            }

            const transactionType = row.trade_type?.trim().toLowerCase();

            if (
                transactionType !== "buy" &&
                transactionType !== "sell"
            ) {
                addError("Invalid transaction type");
            }

            const quantity = Number(row.quantity);
            const price = Number(row.price);
            const sourceRowNumber = Number(row.source_row_number);

            const validQuantity =
                Number.isFinite(quantity) && quantity > 0;

            if (!validQuantity) {
                addError("Invalid quantity");
            }

            const validPrice =
                Number.isFinite(price) && price > 0;

            if (!validPrice) {
                addError("Invalid price");
            }

            const signedUnits = Number(row.signed_units);

            if (
                !Number.isFinite(signedUnits) ||
                !validQuantity ||
                Math.abs(Math.abs(signedUnits) - quantity) > 1e-9
            ) {
                addError("Invalid signed_units");
            } else {
                const expectedSign =
                    transactionType === "buy" ? 1 : -1;

                if (
                    (transactionType === "buy" ||
                        transactionType === "sell") &&
                    Math.sign(signedUnits) !== expectedSign
                ) {
                    addError("Invalid signed_units sign");
                }
            }

            if (
                !ALLOWED_VALIDATION_FLAGS.has(
                    row.validation_flag?.trim()
                )
            ) {
                addError("Invalid validation_flag");
            }

            if (
                !Number.isSafeInteger(sourceRowNumber) ||
                sourceRowNumber <= 0
            ) {
                addError("Invalid source row number");
            }

            const dateResult = DateOnlySchema.safeParse(row.trade_date);

            if (!dateResult.success) {
                addError("Invalid transaction date");
            }

            const sourceFile = row.source_file?.trim() ?? "";

            if (!sourceFile) {
                addError("Missing source file");
            }

            // Do not construct a transaction from an invalid row.
            // Continue processing subsequent rows to collect their errors.
            if (
                !security ||
                !validQuantity ||
                !validPrice ||
                (transactionType !== "buy" &&
                    transactionType !== "sell") ||
                !dateResult.success ||
                !Number.isSafeInteger(sourceRowNumber) ||
                sourceRowNumber <= 0 ||
                !sourceFile
            ) {
                return;
            }

            // Signed-unit and validation-flag errors also invalidate the row.
            const rowHasErrors = errors.some(
                error => error.rowNumber === csvRow
            );

            if (rowHasErrors) {
                return;
            }

            adaptedTransactions.push({
                sourceRow: csvRow,
                transactionDate: dateResult.data,
                securityId: security.id,
                type: transactionType.toUpperCase() as "BUY" | "SELL",
                quantity,
                price,
                sourceFile,
                sourceRowNumber,
                isin,
                tradeId: row.trade_id?.trim() || null,
                orderId: row.order_id?.trim() || null,
            });
        });

        if (errors.length > 0) {
            throw new MutualFundTransactionValidationError(errors);
        }

        return adaptedTransactions;
    }
}
