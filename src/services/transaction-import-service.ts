import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { parse } from "csv-parse/sync";

import { ImportHistoryRepository } from "../repositories/import-history.js";
import { PortfolioRepository } from "../repositories/portfolio.js";
import { TransactionImportBatchItemRepository } from "../repositories/transaction-import-batch-item.js";
import { TransactionImportBatchRepository } from "../repositories/transaction-batch-import.js";
import { DateOnlySchema } from "../schema/date.js";
import { TransactionService } from "./transaction.js";

import { SecurityRepository } from "../repositories/security.js";
import { ZerodhaMutualFundTransactionAdapter } from "./zerodha-mutual-fund-transaction-adapter.ts";

type TransactionType = "BUY" | "SELL";

type CsvTransaction = {
    transactionDate: string;
    securityId: number;
    type: TransactionType;
    quantity: number;
    price: number;
};

type ExecutionDetails = {
    transactionDate: string;
    securityId: number;
    type: TransactionType;
    quantity: number;
    price: number;
};

type StagingClassification =
    | "NEW"
    | "DUPLICATE_APPLIED"
    | "DUPLICATE_STAGED"
    | "IDENTITY_CONFLICT"
    | "REVIEW_REQUIRED";

type StagingClassificationResult = {
    classification: StagingClassification;
    classificationReason: string | null;
    duplicateOfItemId: number | null;
    duplicateOfSourceRow: number | null;
};

function sameExecutionDetails(
    left: ExecutionDetails,
    right: ExecutionDetails
): boolean {
    return (
        left.transactionDate === right.transactionDate &&
        left.securityId === right.securityId &&
        left.type === right.type &&
        left.quantity === right.quantity &&
        left.price === right.price
    );
}


/** Identifies failures caused by malformed CSV input or invalid CSV values. */
export class CsvImportValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "CsvImportValidationError";
    }
}

/** Identifies an import file that was previously imported or staged. */
export class DuplicateImportError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "DuplicateImportError";
    }
}

/** CSV columns that must be present to create a transaction. */
const requiredHeaders = [
    "transactionDate",
    "securityId",
    "type",
    "quantity",
    "price",
] as const;

function parseCsvRecords(csv: string): string[][] {
    return parse(csv, {
        bom: true,
        skip_empty_lines: true,
    });
}

/** Parses a strictly positive finite number and reports its CSV location on error. */
function parsePositiveNumber(value: string, fieldName: string, rowNumber: number): number {
    const normalized = value.trim();
    const parsed = Number(normalized);
    if (
        !/^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized) ||
        !Number.isFinite(parsed) ||
        parsed <= 0
    ) {
        throw new CsvImportValidationError(
            `Invalid CSV row ${rowNumber}: ${fieldName} must be a positive number`
        );
    }
    return parsed;
}

function parseTransaction(
    fields: string[],
    indexes: Map<string, number>,
    rowNumber: number
): CsvTransaction {
    // Resolve values by header name so columns can appear in any order.
    const valueFor = (header: typeof requiredHeaders[number]) => {
        const index = indexes.get(header);
        const value = index === undefined ? undefined : fields[index];
        if (value === undefined || value.trim() === "") {
            throw new CsvImportValidationError(
                `Invalid CSV row ${rowNumber}: ${header} is required`
            );
        }
        return value.trim();
    };

    const transactionDate = valueFor("transactionDate");
    // Reuse the application's date schema for format and calendar-date validation.
    const parsedDate = DateOnlySchema.safeParse(transactionDate);
    if (!parsedDate.success) {
        throw new CsvImportValidationError(
            `Invalid CSV row ${rowNumber}: transactionDate must be a valid YYYY-MM-DD date`
        );
    }

    const securityId = parsePositiveNumber(
        valueFor("securityId"),
        "securityId",
        rowNumber
    );
    // A security identifier must be a whole number, not merely a positive decimal.
    if (!Number.isSafeInteger(securityId)) {
        throw new CsvImportValidationError(
            `Invalid CSV row ${rowNumber}: securityId must be a positive integer`
        );
    }

    const type = valueFor("type");
    if (type !== "BUY" && type !== "SELL") {
        throw new CsvImportValidationError(
            `Invalid CSV row ${rowNumber}: type must be BUY or SELL`
        );
    }

    return {
        transactionDate: parsedDate.data,
        securityId,
        type,
        quantity: parsePositiveNumber(
            valueFor("quantity"),
            "quantity",
            rowNumber
        ),
        price: parsePositiveNumber(valueFor("price"), "price", rowNumber),
    };
}

/** Imports transaction rows from CSV, applying normal transaction rules atomically. */
export class TransactionImportService {
    private readonly transactionService: TransactionService;
    private readonly portfolioRepository: PortfolioRepository;
    private readonly importHistoryRepository: ImportHistoryRepository;
    private readonly transactionImportBatchRepository: TransactionImportBatchRepository;
    private readonly transactionImportBatchItemRepository: TransactionImportBatchItemRepository;

    constructor(private readonly db: Database.Database) {
        this.transactionService = new TransactionService(db);
        this.portfolioRepository = new PortfolioRepository(db);
        this.importHistoryRepository = new ImportHistoryRepository(db);
        this.transactionImportBatchRepository = new TransactionImportBatchRepository(db);
        this.transactionImportBatchItemRepository = new TransactionImportBatchItemRepository(db);
    }
    private parseAndValidateCsv(csv: string): CsvTransaction[] {
        let records: string[][];
        try {
            records = parseCsvRecords(csv);
        } catch (error) {
            // Normalize CSV syntax/parser failures without changing transaction errors.
            const message = error instanceof Error ? error.message : String(error);
            throw new CsvImportValidationError(`Invalid CSV: ${message}`);
        }

        const [header, ...rows] = records;
        if (!header) {
            throw new CsvImportValidationError("Invalid CSV: header row is required");
        }

        const normalizedHeader = header.map(value => value.trim());
        const indexes = new Map<string, number>();

        // Reject empty or duplicate names before building the column lookup.
        normalizedHeader.forEach((name, index) => {
            if (name === "") {
                throw new CsvImportValidationError("Invalid CSV: header names must not be empty");
            }
            if (indexes.has(name)) {
                throw new CsvImportValidationError(`Invalid CSV: duplicate header ${name}`);
            }
            indexes.set(name, index);
        });

        for (const name of requiredHeaders) {
            if (!indexes.has(name)) {
                throw new CsvImportValidationError(`Invalid CSV: missing required header ${name}`);
            }
        }

        // The header is CSV row 1, so the first data record is row 2.
        // Validate every data record before writing any transactions.
        return rows.map((fields, index) => {
            const rowNumber = index + 2;
            if (fields.length !== normalizedHeader.length) {
                throw new CsvImportValidationError(
                    `Invalid CSV row ${rowNumber}: expected ${normalizedHeader.length} fields, received ${fields.length}`
                );
            }

            return parseTransaction(fields, indexes, rowNumber);
        });
    }
    /**
     * Validates the CSV and delegates each row to the standard transaction
     * service. The database transaction ensures that any failure rolls back
     * all transactions created by this import.
     */
    importCsv(userId: number, portfolioId: number, csv: string) {
        return this.db.transaction(() => {
            const portfolio = this.portfolioRepository.findById(portfolioId);
            if (!portfolio || portfolio.user_id !== userId) {
                throw new Error("Portfolio not found");
            }

            const transactions = this.parseAndValidateCsv(csv);

            if (transactions.length === 0) {
                return [];
            }

            const contentHash = createHash("sha256").update(csv).digest("hex");
            if (this.importHistoryRepository.exists(userId, portfolioId, contentHash)) {
                throw new DuplicateImportError(
                    "CSV file has already been imported"
                );
            }

            const importedTransactions = transactions.map(transaction =>
                this.transactionService.create(
                    portfolioId,
                    transaction.securityId,
                    transaction.type,
                    transaction.quantity,
                    transaction.price,
                    transaction.transactionDate
                )
            );

            this.importHistoryRepository.create(userId, portfolioId, contentHash);

            return importedTransactions;
        })();
    }


    /**
     * Adapts and persists historical transactions as a staged import batch.
     * Classifies execution identities before persisting the batch items.
     * Preserves source provenance without creating financial transactions
     * or recording the file in import history.
     */
    stageCsv(userId: number, portfolioId: number, csv: string) {
        return this.db.transaction(() => {
            const portfolio = this.portfolioRepository.findById(portfolioId);

            if (!portfolio || portfolio.user_id !== userId) {
                throw new Error("Portfolio not found");
            }

            const adapter = new ZerodhaMutualFundTransactionAdapter(
                new SecurityRepository(this.db)
            );

            const transactions = adapter.adapt(csv);

            if (transactions.length === 0) {
                throw new Error("CSV contains no transactions to stage");
            }

            const contentHash = createHash("sha256").update(csv).digest("hex");

            if (
                this.importHistoryRepository.exists(
                    userId,
                    portfolioId,
                    contentHash
                ) ||
                this.transactionImportBatchRepository.exists(
                    userId,
                    portfolioId,
                    contentHash
                )
            ) {
                throw new DuplicateImportError(
                    "CSV file has already been imported or staged"
                );
            }

            /*
             * Classify before creating the new batch.
             *
             * This ensures findByExecutionIdentity() only sees previously
             * staged/applied batches, never the batch currently being built.
             */
            const firstInFile = new Map<
                string,
                {
                    transaction: ExecutionDetails;
                    sourceRow: number;
                }
            >();

            const classifications: StagingClassificationResult[] =
                transactions.map(transaction => {
                    const tradeId = transaction.tradeId?.trim() || null;

                    if (!tradeId) {
                        return {
                            classification: "REVIEW_REQUIRED",
                            classificationReason:
                                "Trade ID is missing; manual review is required.",
                            duplicateOfItemId: null,
                            duplicateOfSourceRow: null,
                        };
                    }

                    const currentFileMatch = firstInFile.get(tradeId);

                    if (currentFileMatch) {
                        const identical = sameExecutionDetails(
                            transaction,
                            currentFileMatch.transaction
                        );

                        return {
                            classification: identical
                                ? "DUPLICATE_STAGED"
                                : "IDENTITY_CONFLICT",
                            classificationReason: identical
                                ? "Trade ID is repeated earlier in this staged file."
                                : "Trade ID is repeated with different transaction details in this file.",
                            duplicateOfItemId: null,
                            duplicateOfSourceRow: currentFileMatch.sourceRow,
                        };
                    }

                    // Record the first occurrence so later rows with the
                    // same trade ID can reference it.
                    firstInFile.set(tradeId, {
                        transaction,
                        sourceRow: transaction.sourceRow,
                    });

                    const existingMatches =
                        this.transactionImportBatchItemRepository
                            .findByExecutionIdentity(
                                portfolioId,
                                "ZERODHA",
                                tradeId
                            );

                    const existing = existingMatches[0];

                    if (!existing) {
                        return {
                            classification: "NEW",
                            classificationReason: null,
                            duplicateOfItemId: null,
                            duplicateOfSourceRow: null,
                        };
                    }

                    const identical = sameExecutionDetails(
                        transaction,
                        {
                            transactionDate: existing.transaction_date,
                            securityId: existing.security_id,
                            type: existing.type,
                            quantity: existing.quantity,
                            price: existing.price,
                        }
                    );

                    if (!identical) {
                        return {
                            classification: "IDENTITY_CONFLICT",
                            classificationReason:
                                "Trade ID matches an existing execution but transaction details differ.",
                            duplicateOfItemId: existing.id,
                            duplicateOfSourceRow: null,
                        };
                    }

                    return {
                        classification:
                            existing.batch_status === "APPLIED"
                                ? "DUPLICATE_APPLIED"
                                : "DUPLICATE_STAGED",
                        classificationReason:
                            existing.batch_status === "APPLIED"
                                ? "Execution already exists in an applied batch."
                                : "Execution already exists in a staged batch.",
                        duplicateOfItemId: existing.id,
                        duplicateOfSourceRow: null,
                    };
                });

            const batch = this.transactionImportBatchRepository.create(
                userId,
                portfolioId,
                contentHash,
                "ZERODHA",
                "MUTUAL_FUND_TRANSACTIONS"
            );

            const items = this.transactionImportBatchItemRepository.createMany(
                batch.id,
                transactions.map((transaction, index) => {
                    const result = classifications[index];

                    if (!result) {
                        throw new Error(
                            `Missing staging classification for source row ${transaction.sourceRow}`
                        );
                    }
                    return {
                        source_row: transaction.sourceRow,
                        transaction_date: transaction.transactionDate,
                        security_id: transaction.securityId,
                        type: transaction.type,
                        quantity: transaction.quantity,
                        price: transaction.price,
                        source_file: transaction.sourceFile,
                        source_row_number: transaction.sourceRowNumber,
                        isin: transaction.isin,
                        trade_id: transaction.tradeId,
                        order_id: transaction.orderId,
                        classification: result.classification,
                        classification_reason: result.classificationReason,
                        duplicate_of_item_id: result.duplicateOfItemId,
                    };
                })
            );

            /*
             * Resolve references to earlier rows in this same batch.
             * Item IDs are only available after createMany() has persisted them.
             */
            const itemBySourceRow = new Map(
                items.map(item => [item.source_row, item])
            );

            transactions.forEach((transaction, index) => {
                const result = classifications[index];

                if (!result) {
                    throw new Error(
                        `Missing staging classification for source row ${transaction.sourceRow}`
                    );
                }
                if (result.duplicateOfSourceRow === null) {
                    return;
                }

                const currentItem = itemBySourceRow.get(
                    transaction.sourceRow
                );

                const originalItem = itemBySourceRow.get(
                    result.duplicateOfSourceRow
                );

                if (!currentItem || !originalItem) {
                    throw new Error(
                        "Unable to resolve duplicate transaction import item reference"
                    );
                }

                this.transactionImportBatchItemRepository.updateClassification(
                    currentItem.id,
                    result.classification,
                    result.classificationReason,
                    originalItem.id
                );
            });

            // Return the persisted classifications and resolved references.
            return {
                batch,
                items:
                    this.transactionImportBatchItemRepository.findByBatchId(
                        batch.id
                    ),
            };
        })();
    }



    /**
     * Applies a previously staged transaction import batch atomically.
     *
     * Revalidates execution identities against other STAGED and APPLIED
     * batches, updates duplicate classifications, and applies only NEW items.
     *
     * Transactions, holdings, item associations, import history, and batch
     * status changes are committed together or rolled back together.
     */
    applyStagedBatch(
        userId: number,
        portfolioId: number,
        batchId: number
    ) {
        return this.db.transaction(() => {
            const portfolio = this.portfolioRepository.findById(portfolioId);

            if (!portfolio || portfolio.user_id !== userId) {
                throw new Error("Portfolio not found");
            }

            const batch = this.transactionImportBatchRepository.findById(batchId);

            if (
                !batch ||
                batch.user_id !== userId ||
                batch.portfolio_id !== portfolioId
            ) {
                throw new Error("Import batch not found");
            }

            if (batch.status !== "STAGED") {
                throw new Error("Import batch is not in STAGED status");
            }

            const items =
                this.transactionImportBatchItemRepository.findByBatchId(batchId);

            if (items.length === 0) {
                throw new Error("Import batch contains no transactions");
            }

            // Conflicts and rows requiring manual review block the entire batch.
            if (
                items.some(
                    item =>
                        item.classification === "IDENTITY_CONFLICT" ||
                        item.classification === "REVIEW_REQUIRED"
                )
            ) {
                throw new Error(
                    "Import batch contains identity conflicts or rows requiring review"
                );
            }

            const currentBatchItemIds = new Set(
                items.map(item => item.id)
            );

            /*
             * Revalidate NEW and externally duplicated rows.
             *
             * Duplicates referencing another item in this same batch are
             * already resolved and must not be matched against themselves.
             */
            const revalidatedItems = items.map(item => {
                if (
                    item.classification !== "NEW" &&
                    item.classification !== "DUPLICATE_STAGED"
                ) {
                    return item;
                }

                const isDuplicateWithinCurrentBatch =
                    item.classification === "DUPLICATE_STAGED" &&
                    item.duplicate_of_item_id !== null &&
                    currentBatchItemIds.has(item.duplicate_of_item_id);

                if (isDuplicateWithinCurrentBatch) {
                    return item;
                }

                if (!item.trade_id) {
                    throw new Error(
                        `Transaction import item ${item.id} has no trade ID`
                    );
                }

                const existingMatches =
                    this.transactionImportBatchItemRepository
                        .findByExecutionIdentity(
                            portfolioId,
                            "ZERODHA",
                            item.trade_id
                        );

                /*
                 * Exclude the current batch and previously classified
                 * duplicate/conflict rows. Only canonical NEW items represent
                 * actual executions in another batch.
                 *
                 * The repository orders APPLIED matches before STAGED ones.
                 */
                const canonicalMatches = existingMatches.filter(
                    match =>
                        match.batch_id !== batchId &&
                        match.classification === "NEW"
                );

                const itemDetails: ExecutionDetails = {
                    transactionDate: item.transaction_date,
                    securityId: item.security_id,
                    type: item.type,
                    quantity: item.quantity,
                    price: item.price,
                };

                /*
                 * A provider execution identity must not resolve to different
                 * economic details in another canonical execution.
                 */
                for (const existing of canonicalMatches) {
                    const identical = sameExecutionDetails(
                        itemDetails,
                        {
                            transactionDate: existing.transaction_date,
                            securityId: existing.security_id,
                            type: existing.type,
                            quantity: existing.quantity,
                            price: existing.price,
                        }
                    );

                    if (!identical) {
                        throw new Error(
                            `Execution identity conflict detected for trade ID ${item.trade_id}`
                        );
                    }
                }

                // The first match is preferred because repository ordering
                // puts APPLIED batches before STAGED batches.
                const existing = canonicalMatches[0];

                const nextClassification: StagingClassification =
                    !existing
                        ? "NEW"
                        : existing.batch_status === "APPLIED"
                            ? "DUPLICATE_APPLIED"
                            : "DUPLICATE_STAGED";

                const nextReason =
                    !existing
                        ? null
                        : existing.batch_status === "APPLIED"
                            ? "Execution already exists in an applied batch."
                            : "Execution already exists in a staged batch.";

                const nextDuplicateOfItemId = existing?.id ?? null;

                if (
                    item.classification !== nextClassification ||
                    item.classification_reason !== nextReason ||
                    item.duplicate_of_item_id !== nextDuplicateOfItemId
                ) {
                    this.transactionImportBatchItemRepository.updateClassification(
                        item.id,
                        nextClassification,
                        nextReason,
                        nextDuplicateOfItemId
                    );
                }

                return {
                    ...item,
                    classification: nextClassification,
                    classification_reason: nextReason,
                    duplicate_of_item_id: nextDuplicateOfItemId,
                };
            });

            /*
             * Only NEW rows create financial transactions.
             * Duplicate rows remain in the batch for provenance and audit.
             */
            const importedTransactions = revalidatedItems
                .filter(item => item.classification === "NEW")
                .map(item => {
                    const transaction = this.transactionService.create(
                        portfolioId,
                        item.security_id,
                        item.type,
                        item.quantity,
                        item.price,
                        item.transaction_date
                    );

                    if (
                        typeof transaction !== "object" ||
                        transaction === null ||
                        !("id" in transaction) ||
                        typeof transaction.id !== "number" ||
                        !Number.isSafeInteger(transaction.id) ||
                        transaction.id <= 0
                    ) {
                        throw new Error("Created transaction has no valid ID");
                    }

                    this.transactionImportBatchItemRepository.associateWithTransaction(
                        item.id,
                        transaction.id
                    );

                    return transaction;
                });

            // Record the applied file even when all its rows were duplicates.
            this.importHistoryRepository.create(
                userId,
                portfolioId,
                batch.content_hash
            );

            const transitioned =
                this.transactionImportBatchRepository.transitionStatus(
                    batchId,
                    "APPLIED"
                );

            if (!transitioned) {
                throw new Error("Failed to transition import batch to APPLIED");
            }

            return importedTransactions;
        })();
    }

    /** Retrieves all transaction import batches for a user's portfolio. */
    getImportBatches(userId: number, portfolioId: number) {
        const portfolio = this.portfolioRepository.findById(portfolioId);

        if (!portfolio || portfolio.user_id !== userId) {
            throw new Error("Portfolio not found");
        }

        return this.transactionImportBatchRepository.findByUserAndPortfolio(
            userId,
            portfolioId
        );
    }

    /** Retrieves a transaction import batch by ID. */
    findBatchById(batchId: number) {
        return this.transactionImportBatchRepository.findById(batchId);
    }

    /** Retrieves all staged transaction rows belonging to a batch. */
    findBatchItems(batchId: number) {
        return this.transactionImportBatchItemRepository.findByBatchId(
            batchId
        );
    }

}
