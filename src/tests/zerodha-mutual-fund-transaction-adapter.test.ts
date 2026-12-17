
import Database from "better-sqlite3";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runMigrations } from "../db/migration-runner.ts";
import { SecurityRepository } from "../repositories/security.ts";

import {
    MutualFundTransactionValidationError,
    ZerodhaMutualFundTransactionAdapter,
} from "../services/zerodha-mutual-fund-transaction-adapter.ts";

import manifest from "./fixtures/consolidated_current_holdings_transactions_2018_2026.manifest.json"
    with { type: "json" };

describe("ZerodhaMutualFundTransactionAdapter", () => {
    let db: Database.Database;
    let securityRepository: SecurityRepository;
    let adapter: ZerodhaMutualFundTransactionAdapter;
    let securityId: number;

    const mutualFundHeaders = [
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

    function mutualFundCsv(rows: string[][]): string {
        return [
            mutualFundHeaders.join(","),
            ...rows.map(row => row.join(",")),
        ].join("\n");
    }

    function expectValidationError(
        action: () => unknown,
        expectedErrors: Array<{ rowNumber: number; message: string }>
    ): void {
        let caughtError: unknown;

        try {
            action();
        } catch (error) {
            caughtError = error;
        }

        expect(caughtError).toBeInstanceOf(
            MutualFundTransactionValidationError
        );

        expect(
            (caughtError as MutualFundTransactionValidationError).errors
        ).toEqual(expectedErrors);
    }

    beforeEach(() => {
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");
        runMigrations(db);

        securityRepository = new SecurityRepository(db);

        const security = securityRepository.findByIsin("INF846K01CX4");

        if (!security) {
            throw new Error("Test security not found: INF846K01CX4");
        }

        securityId = security.id;
        adapter = new ZerodhaMutualFundTransactionAdapter(
            securityRepository
        );
    });

    afterEach(() => {
        db.close();
    });

    it("maps historical rows by ISIN and preserves transaction provenance", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4",
                "2026-05-05",
                "buy",
                "10.5",
                "25.1234",
                "10001",
                "20001",
                "2026-tilldate.csv",
                "14",
                "10.5",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
            [
                "INF846K01CX4",
                "2026-05-05",
                "buy",
                "10.5",
                "25.1234",
                "10002",
                "20002",
                "2026-tilldate.csv",
                "15",
                "10.5",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
        ]);

        const rows = adapter.adapt(csv);

        expect(rows).toHaveLength(2);
        expect(rows).toEqual([
            {
                sourceRow: 2,
                transactionDate: "2026-05-05",
                securityId,
                type: "BUY",
                quantity: 10.5,
                price: 25.1234,
                sourceFile: "2026-tilldate.csv",
                sourceRowNumber: 14,
                isin: "INF846K01CX4",
                tradeId: "10001",
                orderId: "20001",
            },
            {
                sourceRow: 3,
                transactionDate: "2026-05-05",
                securityId,
                type: "BUY",
                quantity: 10.5,
                price: 25.1234,
                sourceFile: "2026-tilldate.csv",
                sourceRowNumber: 15,
                isin: "INF846K01CX4",
                tradeId: "10002",
                orderId: "20002",
            },
        ]);
    });

    it("accepts rows where broker identifiers are absent", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4",
                "2026-05-06",
                "sell",
                "2",
                "26.5",
                "",
                "",
                "2019.csv",
                "8",
                "-2",
                "CURRENT_HOLDINGS_ISIN",
            ],
        ]);

        const rows = adapter.adapt(csv);

        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            securityId,
            type: "SELL",
            tradeId: null,
            orderId: null,
            sourceFile: "2019.csv",
            sourceRowNumber: 8,
        });
    });

    it("rejects an ISIN that has no matching security", () => {
        const csv = mutualFundCsv([
            [
                "INF000000000",
                "2026-05-05",
                "buy",
                "10",
                "25",
                "10001",
                "20001",
                "2019.csv",
                "8",
                "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
        ]);

        expect(() => adapter.adapt(csv)).toThrow(/ISIN/i);
    });

    it("accepts all supported validation flags", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "25",
                "10001", "20001", "2019.csv", "8", "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
            [
                "INF846K01CX4", "2026-05-06", "sell", "2", "26",
                "10002", "20002", "2019.csv", "9", "-2",
                "COMPLETE_CALENDAR_YEAR_EXPORT",
            ],
            [
                "INF846K01CX4", "2026-05-07", "buy", "5", "27",
                "10003", "20003", "2026.csv", "10", "5",
                "CURRENT_HOLDINGS_ISIN",
            ],
        ]);

        expect(adapter.adapt(csv)).toHaveLength(3);
    });

    it("rejects an incorrect signed-units sign", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "25",
                "10001", "20001", "2019.csv", "8", "-10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
        ]);

        expect(() => adapter.adapt(csv)).toThrow(/signed_units/i);
    });

    it("rejects signed units that do not match the transaction quantity", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "25",
                "10001", "20001", "2019.csv", "8", "9",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
        ]);

        expect(() => adapter.adapt(csv)).toThrow(/signed_units/i);
    });

    it("rejects an unrecognized validation flag", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "25",
                "10001", "20001", "2019.csv", "8", "10",
                "UNKNOWN_FLAG",
            ],
        ]);

        expect(() => adapter.adapt(csv)).toThrow(/validation_flag/i);
    });

    it("rejects a report missing a required mutual-fund header", () => {
        const headers = mutualFundHeaders.filter(
            header => header !== "signed_units"
        );

        const csv = [
            headers.join(","),
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "25",
                "10001", "20001", "2019.csv", "8",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
        ].join("\n");

        expect(() => adapter.adapt(csv)).toThrow(/header|signed_units/i);
    });

    it("rejects an equity report instead of interpreting it as a mutual-fund report", () => {
        const equityHeaders = [
            "symbol",
            "isin",
            "trade_date",
            "exchange",
            "segment",
            "series",
            "trade_type",
            "auction",
            "quantity",
            "price",
            "trade_id",
            "order_id",
            "order_execution_time",
        ];

        const csv = [
            equityHeaders.join(","),
            [
                "KIRLPNU",
                "INE811A01038",
                "2026-10-26",
                "NSE",
                "EQ",
                "EQ",
                "buy",
                "false",
                "17.000000",
                "589.950012",
                "406197984",
                "1200000072943955",
                "2026-10-26T12:43:53",
            ].join(","),
        ].join("\n");

        expect(() => adapter.adapt(csv)).toThrow(/header|format|report/i);
    });

    it("returns a structured validation error for duplicate headers", () => {
        const headers = [...mutualFundHeaders];
        headers[1] = "isin";

        const csv = [
            headers.join(","),
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "25",
                "10001", "20001", "2019.csv", "8", "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
        ].join("\n");

        expectValidationError(
            () => adapter.adapt(csv),
            [
                {
                    rowNumber: 1,
                    message: "Duplicate CSV header: isin",
                },
            ]
        );
    });

    it("rejects invalid transaction dates", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4", "2026-02-30", "buy", "10", "25",
                "10001", "20001", "2019.csv", "8", "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
        ]);

        expect(() => adapter.adapt(csv)).toThrow(/date/i);
    });

    it("rejects non-positive quantities and prices", () => {
        const invalidQuantity = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "buy", "0", "25",
                "10001", "20001", "2019.csv", "8", "0",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
        ]);

        const invalidPrice = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "0",
                "10001", "20001", "2019.csv", "8", "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
        ]);

        expect(() => adapter.adapt(invalidQuantity)).toThrow(/quantity/i);
        expect(() => adapter.adapt(invalidPrice)).toThrow(/price/i);
    });

    it("rejects an invalid original source row number", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "25",
                "10001", "20001", "2019.csv", "0", "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
        ]);

        expect(() => adapter.adapt(csv)).toThrow(/source row/i);
    });

    it("rejects a missing original source filename", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "25",
                "10001", "20001", "", "8", "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
        ]);

        expect(() => adapter.adapt(csv)).toThrow(/source file/i);
    });




    it("collects validation errors from multiple rows", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "invalid-type", "10", "25",
                "10001", "20001", "2019.csv", "8", "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
            [
                "INF846K01CX4", "2026-05-06", "buy", "10", "0",
                "10002", "20002", "2019.csv", "9", "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
            [
                "INF846K01CX4", "2026-05-07", "buy", "5", "27",
                "10003", "20003", "2019.csv", "10", "5",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
            [
                "INF846K01CX4", "2026-05-08", "buy", "10", "25",
                "10004", "20004", "2019.csv", "11", "10",
                "UNKNOWN_FLAG",
            ],
        ]);

        try {
            adapter.adapt(csv);
            throw new Error("Expected validation to fail");
        } catch (error) {
            expect(error).toBeInstanceOf(
                MutualFundTransactionValidationError
            );

            const validationError =
                error as MutualFundTransactionValidationError;

            expect(validationError.errors).toHaveLength(3);

            expect(
                validationError.errors.map(item => item.rowNumber)
            ).toEqual([2, 3, 5]);

            expect(
                validationError.errors.map(item => item.message)
            ).toEqual([
                expect.stringMatching(/transaction type/i),
                expect.stringMatching(/price/i),
                expect.stringMatching(/validation_flag/i),
            ]);
        }
    });

    it("reports the original CSV row number for every validation error", () => {
        const csv = mutualFundCsv([
            [
                "INF846K01CX4", "2026-05-05", "buy", "0", "25",
                "10001", "20001", "2019.csv", "8", "0",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
            [
                "INF846K01CX4", "2026-05-06", "buy", "10", "25",
                "10002", "20002", "2019.csv", "9", "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ],
            [
                "INF846K01CX4", "2026-05-07", "buy", "10", "25",
                "10003", "20003", "2019.csv", "10", "10",
                "UNKNOWN_FLAG",
            ],
        ]);

        try {
            adapter.adapt(csv);
            throw new Error("Expected validation to fail");
        } catch (error) {
            expect(error).toBeInstanceOf(
                MutualFundTransactionValidationError
            );

            const validationError =
                error as MutualFundTransactionValidationError;

            expect(validationError.errors).toEqual([
                expect.objectContaining({
                    rowNumber: 2,
                    message: expect.stringMatching(/quantity/i),
                }),
                expect.objectContaining({
                    rowNumber: 2,
                    message: expect.stringMatching(/signed_units/i),
                }),
                expect.objectContaining({
                    rowNumber: 4,
                    message: expect.stringMatching(/validation_flag/i),
                }),
            ]);
        }
    });
    it("returns a structured validation error when a required header is missing", () => {
        const headers = mutualFundHeaders.filter(
            header => header !== "signed_units"
        );

        const csv = [
            headers.join(","),
            [
                "INF846K01CX4", "2026-05-05", "buy", "10", "25",
                "10001", "20001", "2019.csv", "8",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
        ].join("\n");

        expectValidationError(
            () => adapter.adapt(csv),
            [
                {
                    rowNumber: 1,
                    message: "Missing required headers: signed_units",
                },
            ]
        );
    });

    it("returns a structured validation error for malformed CSV syntax", () => {
        const csv = [
            mutualFundHeaders.join(","),
            '"INF846K01CX4,2026-05-05,buy,10,25,10001,20001,2019.csv,8,10,MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS',
        ].join("\n");

        expectValidationError(
            () => adapter.adapt(csv),
            [
                {
                    rowNumber: 2,
                    message: "Malformed CSV syntax",
                },
            ]
        );
    });
});
