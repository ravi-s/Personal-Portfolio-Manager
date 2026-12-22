import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runMigrations } from "../db/migration-runner.ts";
import {
    DuplicateImportError,
    TransactionImportService,
} from "../services/transaction-import-service.ts";
import { TransactionService } from "../services/transaction.ts";

import { ZerodhaMutualFundTransactionAdapter } from "../services/zerodha-mutual-fund-transaction-adapter.ts";
import { SecurityRepository } from "../repositories/security.ts";

describe("Transaction CSV import", () => {
    let db: Database.Database;
    let portfolioId: number;
    let securityId: number;
    let importService: TransactionImportService;
    let userId: number;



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

    function twoValidMutualFundTransactionsCsv(): string {
        return [
            mutualFundHeaders.join(","),
            [
                "INE000A01011",
                "2026-10-01",
                "buy",
                "10",
                "2500",
                "trade-001",
                "order-001",
                "zerodha-test.csv",
                "14",
                "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
            [
                "INE000A01011",
                "2026-10-03",
                "buy",
                "5",
                "2550",
                "trade-002",
                "order-002",
                "zerodha-test.csv",
                "22",
                "5",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
        ].join("\n");
    }

    function mutualFundBuyThenSellCsv(): string {
        return [
            mutualFundHeaders.join(","),
            [
                "INE000A01011",
                "2026-10-01",
                "buy",
                "10",
                "2500",
                "trade-001",
                "order-001",
                "zerodha-test.csv",
                "14",
                "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
            [
                "INE000A01011",
                "2026-10-03",
                "sell",
                "11",
                "2550",
                "trade-002",
                "order-002",
                "zerodha-test.csv",
                "22",
                "-11",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
        ].join("\n");
    }


    function updateZerodhaCsvRow(
        csv: string,
        dataRowIndex: number,
        updates: Record<number, string>
    ): string {
        const lines = csv.split(/\r?\n/);
        const lineIndex = dataRowIndex + 1; // Skip header.
        const fields = lines[lineIndex]?.split(",");

        for (const [column, value] of Object.entries(updates)) {
            if (fields) {
                fields[Number(column)] = value;
            }
        }

        if (fields) {
            lines[lineIndex] = fields.join(",");
        }
        return lines.join("\n");
    }

    beforeEach(() => {
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");

        runMigrations(db);


        userId = Number(
            db.prepare(`
                INSERT INTO users (name, email)
                VALUES (?, ?)
            `).run("Import Test User", "transaction-import@example.com").lastInsertRowid
        );

        portfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `).run(userId, "Import Test Portfolio").lastInsertRowid
        );

        securityId = Number(
            db.prepare(`
                INSERT INTO securities (name, isin)
                VALUES (?, ?)
            `).run("Import Test Security", "INE000A01011").lastInsertRowid
        );

        importService = new TransactionImportService(db);
    });

    afterEach(() => {
        db.close();
    });

    it("classifies a first-seen Zerodha trade ID as NEW", () => {
        const csv = twoValidMutualFundTransactionsCsv();

        // A fresh test database contains no previously staged or applied trades.
        const result = importService.stageCsv(userId, portfolioId, csv);

        expect(result.items).toHaveLength(2);

        expect(result.items[0]!).toMatchObject({
            trade_id: "trade-001",
            classification: "NEW",
            classification_reason: null,
            duplicate_of_item_id: null,
        });
    });

    it("classifies a matching trade ID from an applied batch as DUPLICATE_APPLIED", () => {
        const originalCsv = twoValidMutualFundTransactionsCsv();

        // Stage and apply the original batch.
        const original = importService.stageCsv(
            userId,
            portfolioId,
            originalCsv
        );

        importService.applyStagedBatch(
            userId,
            portfolioId,
            original.batch.id
        );

        // Re-import identical executions from a differently named source file.
        // This changes the file hash but preserves execution identity.
        const duplicateCsv = originalCsv.replaceAll(
            "zerodha-test.csv",
            "zerodha-reimport.csv"
        );

        const duplicate = importService.stageCsv(
            userId,
            portfolioId,
            duplicateCsv
        );

        expect(duplicate.items).toHaveLength(2);

        expect(duplicate.items[0]!).toMatchObject({
            trade_id: "trade-001",
            classification: "DUPLICATE_APPLIED",
            duplicate_of_item_id: original.items[0]?.id,
        });
    });
    it("classifies a matching trade ID in another staged batch as DUPLICATE_STAGED", () => {
        const originalCsv = twoValidMutualFundTransactionsCsv();

        // Stage the first batch but deliberately do not apply it.
        const original = importService.stageCsv(
            userId,
            portfolioId,
            originalCsv
        );

        // Different file hash, identical execution details.
        const duplicateCsv = originalCsv.replaceAll(
            "zerodha-test.csv",
            "zerodha-reimport.csv"
        );

        const duplicate = importService.stageCsv(
            userId,
            portfolioId,
            duplicateCsv
        );

        expect(original.batch.status).toBe("STAGED");
        expect(duplicate.batch.status).toBe("STAGED");
        expect(duplicate.items).toHaveLength(2);

        expect(duplicate.items[0]).toMatchObject({
            trade_id: "trade-001",
            classification: "DUPLICATE_STAGED",
            duplicate_of_item_id: original.items[0]!.id,
        });
    });

    it("classifies a matching trade ID with different transaction details as IDENTITY_CONFLICT", () => {
        const originalCsv = twoValidMutualFundTransactionsCsv();

        // Stage the original execution.
        const original = importService.stageCsv(
            userId,
            portfolioId,
            originalCsv
        );

        // Keep the trade ID, but change quantity and signed units.
        // Also change source_file to produce a different file hash.


        const conflictingLines = originalCsv.split("\n");
        const conflictingFields = conflictingLines[1]!.split(",");

        // Preserve trade identity, but change the economic details.
        conflictingFields[3] = "11";  // quantity
        conflictingFields[7] = "zerodha-conflict.csv"; // source_file
        conflictingFields[9] = "11"; // signed_units

        conflictingLines[1] = conflictingFields.join(",");
        const conflictingCsv = conflictingLines.join("\n");

        expect(conflictingCsv).not.toBe(originalCsv);


        const conflicting = importService.stageCsv(
            userId,
            portfolioId,
            conflictingCsv
        );

        expect(conflicting.items).toHaveLength(2);

        expect(conflicting.items[0]).toMatchObject({
            trade_id: "trade-001",
            quantity: 11,
            classification: "IDENTITY_CONFLICT",
        });

        const classificationReason = conflicting.items[0]?.classification_reason;
        expect(classificationReason).toEqual(expect.any(String));
        expect(classificationReason?.length).toBeGreaterThan(0);
    });

    it("classifies a row without a trade ID as REVIEW_REQUIRED", () => {
        const csv = updateZerodhaCsvRow(
            twoValidMutualFundTransactionsCsv(),
            0,
            {
                5: "",
            }
        );

        const result = importService.stageCsv(userId, portfolioId, csv);

        expect(result.items).toHaveLength(2);

        expect(result.items[0]).toMatchObject({
            trade_id: null,
            classification: "REVIEW_REQUIRED",
        });

        expect(result.items[0]?.classification_reason).toEqual(
            expect.any(String)
        );
        expect(result.items[0]?.classification_reason?.length).toBeGreaterThan(0);

        // The second row has a valid trade ID and remains NEW.
        expect(result.items[1]).toMatchObject({
            trade_id: "trade-002",
            classification: "NEW",
        });
    });
    it("retains repeated trade IDs within one file and classifies the later row as DUPLICATE_STAGED", () => {
        const originalCsv = twoValidMutualFundTransactionsCsv();
        const lines = originalCsv.split("\n");

        const duplicateFields = lines[1]!.split(",");

        // Preserve the same execution identity and normalized details.
        // Change source metadata so the two source rows remain distinguishable.
        duplicateFields[7] = "zerodha-duplicate.csv";
        duplicateFields[8] = "22";

        lines[2] = duplicateFields.join(",");

        const csv = lines.join("\n");
        const result = importService.stageCsv(userId, portfolioId, csv);

        expect(result.items).toHaveLength(2);

        expect(result.items[0]).toMatchObject({
            trade_id: "trade-001",
            classification: "NEW",
            duplicate_of_item_id: null,
        });

        expect(result.items[1]).toMatchObject({
            trade_id: "trade-001",
            classification: "DUPLICATE_STAGED",
            duplicate_of_item_id: result.items[0]!.id,
        });

        // Both source records remain independently auditable.
        expect(result.items.map(item => item.source_row)).toEqual([2, 3]);
    });

    it("retains distinct trade IDs even when they share the same order ID", () => {
        const csv = updateZerodhaCsvRow(
            twoValidMutualFundTransactionsCsv(),
            1,
            {
                6: "order-001",
            }
        );

        const result = importService.stageCsv(userId, portfolioId, csv);

        expect(result.items).toHaveLength(2);

        expect(result.items.map(item => item.order_id)).toEqual([
            "order-001",
            "order-001",
        ]);

        expect(result.items.map(item => item.trade_id)).toEqual([
            "trade-001",
            "trade-002",
        ]);

        expect(result.items.map(item => item.classification)).toEqual([
            "NEW",
            "NEW",
        ]);
    });

    it("retains identical economic transactions with distinct trade IDs as NEW", () => {
        // Start with two valid transactions.
        const originalCsv = twoValidMutualFundTransactionsCsv();

        const lines = originalCsv.split("\n");
        const secondFields = lines[1]!.split(",");

        // Preserve all economic attributes, but give the second row
        // a distinct execution identity and source provenance.
        secondFields[5] = "trade-distinct-002";
        secondFields[7] = "zerodha-distinct.csv";
        secondFields[8] = "22";

        lines[2] = secondFields.join(",");

        const result = importService.stageCsv(
            userId,
            portfolioId,
            lines.join("\n")
        );

        expect(result.items).toHaveLength(2);

        // Both transactions have identical economic attributes.
        expect(result.items[0]!).toMatchObject({
            classification: "NEW",
            type: "BUY",
            transaction_date: "2026-10-01",
            quantity: 10,
            price: 2500,
        });

        expect(result.items[1]!).toMatchObject({
            classification: "NEW",
            type: "BUY",
            transaction_date: "2026-10-01",
            quantity: 10,
            price: 2500,
        });

        // Their execution identities must remain distinct.
        expect(result.items[0]!.trade_id).toBe("trade-001");
        expect(result.items[1]!.trade_id).toBe("trade-distinct-002");
        expect(result.items[0]!.trade_id).not.toBe(result.items[1]!.trade_id);
    });

    it("retains both distinct ICICI purchases on 2026-05-05 as NEW", async () => {
        const historicalCsv = await readFile(
            new URL(
                "./fixtures/consolidated_current_holdings_transactions_2018_2026.csv",
                import.meta.url
            ),
            "utf8"
        );

        const result = importService.stageCsv(
            userId,
            portfolioId,
            historicalCsv
        );

        const iciciPurchases = result.items.filter(item =>
            item.transaction_date === "2026-05-05" &&
            item.isin === "INF109K01W82" &&
            item.type === "BUY" &&
            item.quantity === 71.157 &&
            item.price === 70.2634
        );

        expect(iciciPurchases).toHaveLength(2);

        expect(
            iciciPurchases.map(item => item.trade_id).sort()
        ).toEqual([
            "2688518626",
            "2694779745",
        ]);

        expect(
            iciciPurchases.map(item => item.classification)
        ).toEqual(["NEW", "NEW"]);

        // Both source records must remain independently identifiable.
        expect(
            new Set(iciciPurchases.map(item => item.source_row)).size
        ).toBe(2);
    });

    //Tests 11–14: application and auditability
    it("applies only NEW rows and skips duplicate rows", () => {
        const originalCsv = twoValidMutualFundTransactionsCsv();
        const lines = originalCsv.split("\n");
        const duplicateFields = lines[1]!.split(",");

        duplicateFields[7] = "zerodha-duplicate.csv";
        duplicateFields[8] = "22";
        lines[2] = duplicateFields.join(",");

        const staged = importService.stageCsv(
            userId,
            portfolioId,
            lines.join("\n")
        );

        expect(staged.items).toHaveLength(2);

        const applied = importService.applyStagedBatch(
            userId,
            portfolioId,
            staged.batch.id
        );

        // Only the first, NEW row creates a transaction.
        expect(applied).toHaveLength(1);

        expect(
            db.prepare(`
            SELECT COUNT(*) AS count
            FROM transactions
            WHERE portfolio_id = ?
        `).get(portfolioId)
        ).toEqual({ count: 1 });

        expect(
            db.prepare(`
            SELECT quantity
            FROM holdings
            WHERE portfolio_id = ? AND security_id = ?
        `).get(portfolioId, securityId)
        ).toEqual({ quantity: 10 });

        const items = db.prepare(`
        SELECT classification, transaction_id
        FROM transaction_import_batch_items
        WHERE batch_id = ?
        ORDER BY source_row
    `).all(staged.batch.id);

        expect(items).toEqual([
            {
                classification: "NEW",
                transaction_id: applied[0]!.id,
            },
            {
                classification: "DUPLICATE_STAGED",
                transaction_id: null,
            },
        ]);
    });

    it("blocks application when conflict or review rows exist", () => {
        const originalCsv = twoValidMutualFundTransactionsCsv();

        // Establish the original execution identities.
        importService.stageCsv(userId, portfolioId, originalCsv);

        // Change the first execution's quantity, and remove the second
        // execution's trade ID.
        let blockedCsv = updateZerodhaCsvRow(
            originalCsv.replaceAll(
                "zerodha-test.csv",
                "zerodha-review.csv"
            ),
            0,
            {
                3: "11",
                9: "11",
            }
        );

        blockedCsv = updateZerodhaCsvRow(
            blockedCsv,
            1,
            {
                5: "",
            }
        );

        const staged = importService.stageCsv(
            userId,
            portfolioId,
            blockedCsv
        );

        expect(staged.items[0]!.classification).toBe("IDENTITY_CONFLICT");
        expect(staged.items[1]!.classification).toBe("REVIEW_REQUIRED");

        expect(() =>
            importService.applyStagedBatch(
                userId,
                portfolioId,
                staged.batch.id
            )
        ).toThrow();

        // No financial transactions.
        expect(
            db.prepare(`
            SELECT id FROM transactions WHERE portfolio_id = ?
        `).all(portfolioId)
        ).toEqual([]);

        // No holdings.
        expect(
            db.prepare(`
            SELECT id FROM holdings WHERE portfolio_id = ?
        `).all(portfolioId)
        ).toEqual([]);

        // No transaction associations.
        expect(
            db.prepare(`
            SELECT transaction_id
            FROM transaction_import_batch_items
            WHERE batch_id = ?
        `).all(staged.batch.id)
        ).toEqual([
            { transaction_id: null },
            { transaction_id: null },
        ]);

        // No applied import history.
        expect(
            db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId)
        ).toEqual([]);

        // The blocked batch remains STAGED.
        expect(
            db.prepare(`
            SELECT status
            FROM transaction_import_batches
            WHERE id = ?
        `).get(staged.batch.id)
        ).toEqual({ status: "STAGED" });
    });


    it("leaves the database unchanged when a valid row is followed by an invalid row", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
            `2026-10-03,${securityId},SELL,11,2550`,
        ].join("\n");

        expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
            "Insufficient holding"
        );

        const transactions = db.prepare(`
            SELECT id
            FROM transactions
            WHERE portfolio_id = ?
        `).all(portfolioId);
        const holdings = db.prepare(`
            SELECT id, quantity
            FROM holdings
            WHERE portfolio_id = ?
        `).all(portfolioId);

        expect(transactions).toEqual([]);
        expect(holdings).toEqual([]);

        const importHistory = db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId);

        expect(importHistory).toEqual([]);
    });

    it("allows a SELL when the available holding differs only by floating-point precision", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,22.595999999999997,2500`,
            `2026-10-03,${securityId},SELL,22.596,2550`,
        ].join("\n");

        importService.importCsv(userId, portfolioId, csv);

        const holding = db.prepare(`
            SELECT quantity
            FROM holdings
            WHERE portfolio_id = ? AND security_id = ?
        `).get(portfolioId, securityId);

        expect(holding).toEqual({ quantity: 0 });
    });

    it("applies a Zerodha-format staged SELL when the difference is only floating-point precision", () => {
        const csv = [
            mutualFundHeaders.join(","),
            [
                "INE000A01011",
                "2026-10-01",
                "buy",
                "22.595999999999997",
                "2500",
                "trade-001",
                "order-001",
                "zerodha-test.csv",
                "14",
                "22.595999999999997",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
            [
                "INE000A01011",
                "2026-10-03",
                "sell",
                "22.596",
                "2550",
                "trade-002",
                "order-002",
                "zerodha-test.csv",
                "22",
                "-22.596",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
        ].join("\n");

        const staged = importService.stageCsv(userId, portfolioId, csv);
        importService.applyStagedBatch(
            userId,
            portfolioId,
            staged.batch.id
        );

        const holding = db.prepare(`
            SELECT quantity
            FROM holdings
            WHERE portfolio_id = ? AND security_id = ?
        `).get(portfolioId, securityId);

        expect(holding).toEqual({ quantity: 0 });
    });

    it("rejects a SELL that exceeds the available holding", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,22.595,2500`,
            `2026-10-03,${securityId},SELL,22.596,2550`,
        ].join("\n");

        expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
            "Insufficient holding"
        );
    });

    it("updates the holding after an ordinary partial SELL", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,100,2500`,
            `2026-10-03,${securityId},SELL,40,2550`,
        ].join("\n");

        importService.importCsv(userId, portfolioId, csv);

        const holding = db.prepare(`
            SELECT quantity
            FROM holdings
            WHERE portfolio_id = ? AND security_id = ?
        `).get(portfolioId, securityId);

        expect(holding).toEqual({ quantity: 60 });
    });

    it("leaves the database unchanged when the second CSV row is missing a required value", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
            `2026-10-03,${securityId},BUY,,2550`,
        ].join("\n");

        expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
            "Invalid CSV row 3: quantity is required"
        );

        const transactions = db.prepare(`
            SELECT id
            FROM transactions
            WHERE portfolio_id = ?
        `).all(portfolioId);
        const holdings = db.prepare(`
            SELECT id, quantity
            FROM holdings
            WHERE portfolio_id = ?
        `).all(portfolioId);

        expect(transactions).toEqual([]);
        expect(holdings).toEqual([]);

        const importHistory = db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId);

        expect(importHistory).toEqual([]);
    });

    it("imports correctly when CSV columns are reordered", () => {
        const csv = [
            "price,type,transactionDate,quantity,securityId",
            `2500,BUY,2026-10-01,10,${securityId}`,
        ].join("\n");

        importService.importCsv(userId, portfolioId, csv);

        const transactions = db.prepare(`
            SELECT security_id, type, quantity, price, transaction_date
            FROM transactions
            WHERE portfolio_id = ?
        `).all(portfolioId);

        expect(transactions).toEqual([
            {
                security_id: securityId,
                type: "BUY",
                quantity: 10,
                price: 2500,
                transaction_date: "2026-10-01",
            },
        ]);
    });


    it("returns no transactions for a header-only CSV", () => {
        const csv = "transactionDate,securityId,type,quantity,price";

        expect(importService.importCsv(userId, portfolioId, csv)).toEqual([]);

        const transactions = db.prepare(`
            SELECT id
            FROM transactions
            WHERE portfolio_id = ?
        `).all(portfolioId);
        const holdings = db.prepare(`
            SELECT id
            FROM holdings
            WHERE portfolio_id = ?
        `).all(portfolioId);

        expect(transactions).toEqual([]);
        expect(holdings).toEqual([]);

        const importHistory = db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId);

        expect(importHistory).toEqual([]);
    });


    it("rejects staging a header-only CSV without creating a batch", () => {
        const csv = mutualFundHeaders.join(",");
        expect(() =>
            importService.stageCsv(userId, portfolioId, csv)
        ).toThrow("CSV contains no transactions to stage");

        // No staging batch should be created.
        const batches = db.prepare(`
        SELECT id
        FROM transaction_import_batches
        WHERE user_id = ? AND portfolio_id = ?
    `).all(userId, portfolioId);

        expect(batches).toEqual([]);

        // No staging items should be created.
        const items = db.prepare(`
        SELECT id
        FROM transaction_import_batch_items
    `).all();

        expect(items).toEqual([]);

        // No transactions, holdings, or import history should be created.
        expect(
            db.prepare(`
            SELECT id
            FROM transactions
            WHERE portfolio_id = ?
        `).all(portfolioId)
        ).toEqual([]);

        expect(
            db.prepare(`
            SELECT id, quantity
            FROM holdings
            WHERE portfolio_id = ?
        `).all(portfolioId)
        ).toEqual([]);

        expect(
            db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId)
        ).toEqual([]);
    });


    it("rejects a whitespace-only record instead of silently ignoring it", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            "   ",
        ].join("\n");

        expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
            "Invalid Record Length: expect 5, got 1 on line 2"
        );

        const transactions = db.prepare(`
            SELECT id
            FROM transactions
            WHERE portfolio_id = ?
        `).all(portfolioId);
        const holdings = db.prepare(`
            SELECT id
            FROM holdings
            WHERE portfolio_id = ?
        `).all(portfolioId);

        expect(transactions).toEqual([]);
        expect(holdings).toEqual([]);

        const importHistory = db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId);

        expect(importHistory).toEqual([]);
    });

    it("rejects a delimiter-only record because required values are missing", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            ",,,,",
        ].join("\n");

        expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
            "Invalid CSV row 2: transactionDate is required"
        );

        const transactions = db.prepare(`
            SELECT id
            FROM transactions
            WHERE portfolio_id = ?
        `).all(portfolioId);
        const holdings = db.prepare(`
            SELECT id
            FROM holdings
            WHERE portfolio_id = ?
        `).all(portfolioId);

        expect(transactions).toEqual([]);
        expect(holdings).toEqual([]);

        const importHistory = db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId);

        expect(importHistory).toEqual([]);
    });

    it("rejects importing into a portfolio owned by another user", () => {
        const anotherUserId = Number(
            db.prepare(`
                INSERT INTO users (name, email)
                VALUES (?, ?)
            `).run("Another User", "another-transaction-import@example.com").lastInsertRowid
        );
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
        ].join("\n");

        expect(() => importService.importCsv(anotherUserId, portfolioId, csv)).toThrow(
            "Portfolio not found"
        );

        expect(db.prepare(`
            SELECT id
            FROM transactions
            WHERE portfolio_id = ?
        `).all(portfolioId)).toEqual([]);
        expect(db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE portfolio_id = ?
        `).all(portfolioId)).toEqual([]);
    });

    it("rejects duplicate CSV headers", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price,price",
            `2026-10-01,${securityId},BUY,10,2500,2500`,
        ].join("\n");

        expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
            "Invalid CSV: duplicate header price"
        );

        const transactions = db.prepare(`
        SELECT id FROM transactions WHERE portfolio_id = ?
       `).all(portfolioId);

        expect(transactions).toEqual([]);
    });

    it("rejects CSV files with a missing required header", () => {
        const csv = [
            "transactionDate,securityId,type,quantity",
            `2026-10-01,${securityId},BUY,10`,
        ].join("\n");

        expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
            "Invalid CSV: missing required header price"
        );

        const transactions = db.prepare(`
        SELECT id FROM transactions WHERE portfolio_id = ?
       `).all(portfolioId);

        expect(transactions).toEqual([]);
    });

    it("rejects invalid calendar dates in CSV rows", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-02-30,${securityId},BUY,10,2500`,
        ].join("\n");

        expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
            "Invalid CSV row 2: transactionDate must be a valid YYYY-MM-DD date"
        );

        const transactions = db.prepare(`
         SELECT id FROM transactions WHERE portfolio_id = ?
       `).all(portfolioId);

        expect(transactions).toEqual([]);
    });

    it("rejects importing the same CSV twice without changing transactions or holdings", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
        ].join("\n");

        expect(importService.importCsv(userId, portfolioId, csv)).toHaveLength(1);

        const transactionCountBeforeDuplicate = db.prepare(`
            SELECT COUNT(*) AS count
            FROM transactions
            WHERE portfolio_id = ?
        `).get(portfolioId);
        const holdingBeforeDuplicate = db.prepare(`
            SELECT quantity
            FROM holdings
            WHERE portfolio_id = ? AND security_id = ?
        `).get(portfolioId, securityId);

        expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
            DuplicateImportError
        );

        const transactionCountAfterDuplicate = db.prepare(`
            SELECT COUNT(*) AS count
            FROM transactions
            WHERE portfolio_id = ?
        `).get(portfolioId);
        const holdingAfterDuplicate = db.prepare(`
            SELECT quantity
            FROM holdings
            WHERE portfolio_id = ? AND security_id = ?
        `).get(portfolioId, securityId);

        expect(transactionCountAfterDuplicate).toEqual(transactionCountBeforeDuplicate);
        expect(holdingAfterDuplicate).toEqual(holdingBeforeDuplicate);

        const importHistory = db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
            `).all(userId, portfolioId);

        expect(importHistory).toHaveLength(1);
    });

    it("rolls back transaction and holding writes when import-history registration fails", () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
        ].join("\n");

        // Force failure at the final persistence step, after the BUY
        // transaction and its holding update have been attempted.
        const historyRepository = (importService as any).importHistoryRepository;
        const createSpy = vi
            .spyOn(historyRepository, "create")
            .mockImplementation(() => {
                throw new Error("Simulated import-history persistence failure");
            });

        try {
            expect(() => importService.importCsv(userId, portfolioId, csv)).toThrow(
                "Simulated import-history persistence failure"
            );

            // The transaction insert must have rolled back.
            expect(
                db.prepare(`
                SELECT id
                FROM transactions
                WHERE portfolio_id = ?
            `).all(portfolioId)
            ).toEqual([]);

            // The holding insert/update must have rolled back too.
            expect(
                db.prepare(`
                SELECT id, quantity
                FROM holdings
                WHERE portfolio_id = ?
            `).all(portfolioId)
            ).toEqual([]);

            // No import-history record should remain.
            expect(
                db.prepare(`
                SELECT id
                FROM transaction_imports
                WHERE user_id = ? AND portfolio_id = ?
            `).all(userId, portfolioId)
            ).toEqual([]);

            expect(createSpy).toHaveBeenCalledOnce();
        } finally {
            createSpy.mockRestore();
        }
    });

    it("rolls back all changes when applying a staged batch encounters insufficient holdings", () => {
        const csv = mutualFundBuyThenSellCsv();

        const staged = importService.stageCsv(userId, portfolioId, csv);

        expect(() =>
            importService.applyStagedBatch(
                userId,
                portfolioId,
                staged.batch.id
            )
        ).toThrow("Insufficient holding");

        expect(
            db.prepare(`
                SELECT id
                FROM transactions
                WHERE portfolio_id = ?
            `).all(portfolioId)
        ).toEqual([]);

        expect(
            db.prepare(`
                SELECT id, quantity
                FROM holdings
                WHERE portfolio_id = ?
            `).all(portfolioId)
        ).toEqual([]);

        expect(
            db.prepare(`
                SELECT id
                FROM transaction_imports
                WHERE user_id = ? AND portfolio_id = ?
            `).all(userId, portfolioId)
        ).toEqual([]);

        const batch = db.prepare(`
            SELECT status, applied_at
            FROM transaction_import_batches
            WHERE id = ?
        `).get(staged.batch.id) as { status: string; applied_at: string | null };

        expect(batch?.status).toBe("STAGED");
        expect(batch?.applied_at).toBeNull();

        expect(importService.findBatchItems(staged.batch.id)).toMatchObject([
            { source_row: 2, type: "BUY", quantity: 10 },
            { source_row: 3, type: "SELL", quantity: 11 },
        ]);
    });


    it("stages all latest consolidated Zerodha transactions with complete provenance", async () => {
        const csv = await readFile(
            new URL(
                "./fixtures/consolidated_current_holdings_transactions_2018_2026.csv",
                import.meta.url
            ),
            "utf8"
        );

        // Use the real adapter to establish the expected adapted records.
        const adapter = new ZerodhaMutualFundTransactionAdapter(
            new SecurityRepository(db)
        );
        const adaptedTransactions = adapter.adapt(csv);

        expect(adaptedTransactions).toHaveLength(488);

        // Stage through the shared CSV staging workflow.
        const result = importService.stageCsv(
            userId,
            portfolioId,
            csv
        );

        expect(result.batch).toMatchObject({
            user_id: userId,
            portfolio_id: portfolioId,
            content_hash: createHash("sha256").update(csv).digest("hex"),
            status: "STAGED",
            provider: "ZERODHA",
            report_type: "MUTUAL_FUND_TRANSACTIONS",
        });

        expect(result.items).toHaveLength(488);

        // Verify transaction type counts.
        expect(result.items.filter(item => item.type === "BUY")).toHaveLength(404);
        expect(result.items.filter(item => item.type === "SELL")).toHaveLength(84);

        // Verify all five provenance fields and source-row positioning.
        expect(
            result.items.map(item => ({
                source_row: item.source_row,
                source_file: item.source_file,
                source_row_number: item.source_row_number,
                isin: item.isin,
                trade_id: item.trade_id,
                order_id: item.order_id,
            }))
        ).toEqual(
            adaptedTransactions.map(transaction => ({
                source_row: transaction.sourceRow,
                source_file: transaction.sourceFile,
                source_row_number: transaction.sourceRowNumber,
                isin: transaction.isin,
                trade_id: transaction.tradeId,
                order_id: transaction.orderId,
            }))
        );

        // Both distinct ICICI purchases on 2026-05-05 must survive staging.
        const iciciPurchases = result.items.filter(item =>
            item.transaction_date === "2026-05-05" &&
            item.isin === "INF109K01W82" &&
            item.type === "BUY" &&
            item.quantity === 71.157 &&
            item.price === 70.2634
        );

        expect(iciciPurchases).toHaveLength(2);
        expect(new Set(iciciPurchases.map(item => item.source_row)).size).toBe(2);

        expect(
            new Set(iciciPurchases.map(item => item.source_row_number)).size
        ).toBe(2);

        // Verify exactly one staged batch and 488 persisted items.
        expect(
            db.prepare(`
            SELECT COUNT(*) AS count
            FROM transaction_import_batches
            WHERE user_id = ? AND portfolio_id = ?
        `).get(userId, portfolioId)
        ).toEqual({ count: 1 });

        expect(
            db.prepare(`
            SELECT COUNT(*) AS count
            FROM transaction_import_batch_items
            WHERE batch_id = ?
        `).get(result.batch.id)
        ).toEqual({ count: 488 });

        // Staging must not create financial transactions.
        expect(
            db.prepare(`
            SELECT id FROM transactions WHERE portfolio_id = ?
        `).all(portfolioId)
        ).toEqual([]);

        // Staging must not create holdings.
        expect(
            db.prepare(`
            SELECT id FROM holdings WHERE portfolio_id = ?
        `).all(portfolioId)
        ).toEqual([]);

        // Staging must not register an applied import.
        expect(
            db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId)
        ).toEqual([]);

        const provenanceCounts = db.prepare(`
            SELECT
                COUNT(*) AS total_items,
                SUM(type = 'BUY') AS buy_count,
                SUM(type = 'SELL') AS sell_count,
                SUM(source_file IS NOT NULL) AS with_source_file,
                SUM(source_row_number IS NOT NULL) AS with_source_row,
                SUM(isin IS NOT NULL) AS with_isin,
                SUM(trade_id IS NOT NULL) AS with_trade_id,
                SUM(order_id IS NOT NULL) AS with_order_id,
                SUM(transaction_id IS NULL) AS without_transaction_id
            FROM transaction_import_batch_items
            WHERE batch_id = ?
        `).get(result.batch.id);

        expect(provenanceCounts).toMatchObject({
            total_items: 488,
            buy_count: 404,
            sell_count: 84,
            with_source_file: 488,
            with_source_row: 488,
            with_isin: 488,
            with_trade_id: 488,
            with_order_id: 488,
            without_transaction_id: 488,
        });
    });

    it.each(["REJECTED", "APPLIED"] as const)(
        "revalidates a staged duplicate when the original batch becomes %s",
        originalStatus => {
            const originalCsv = twoValidMutualFundTransactionsCsv();

            const original = importService.stageCsv(
                userId,
                portfolioId,
                originalCsv
            );

            const duplicateCsv = originalCsv.replaceAll(
                "zerodha-test.csv",
                "zerodha-reimport.csv"
            );

            const duplicate = importService.stageCsv(
                userId,
                portfolioId,
                duplicateCsv
            );

            // Both rows initially reference the original staged batch.
            expect(
                duplicate.items.map(item => item.classification)
            ).toEqual([
                "DUPLICATE_STAGED",
                "DUPLICATE_STAGED",
            ]);

            expect(
                duplicate.items.map(item => item.duplicate_of_item_id)
            ).toEqual([
                original.items[0]!.id,
                original.items[1]!.id,
            ]);

            if (originalStatus === "REJECTED") {
                // Establish the rejected state for this revalidation test.
                db.prepare(`
                UPDATE transaction_import_batches
                SET status = 'REJECTED'
                WHERE id = ?
            `).run(original.batch.id);

                expect(
                    db.prepare(`
                    SELECT status
                    FROM transaction_import_batches
                    WHERE id = ?
                `).get(original.batch.id)
                ).toEqual({ status: "REJECTED" });
            } else {
                // Apply the original batch through the public service API.
                importService.applyStagedBatch(
                    userId,
                    portfolioId,
                    original.batch.id
                );

                expect(
                    db.prepare(`
                    SELECT status
                    FROM transaction_import_batches
                    WHERE id = ?
                `).get(original.batch.id)
                ).toEqual({ status: "APPLIED" });
            }

            // Applying the second batch must revalidate its classifications.
            const applied = importService.applyStagedBatch(
                userId,
                portfolioId,
                duplicate.batch.id
            );

            const expectedNewTransactions =
                originalStatus === "REJECTED" ? 2 : 0;

            expect(applied).toHaveLength(expectedNewTransactions);

            expect(
                db.prepare(`
                SELECT COUNT(*) AS count
                FROM transactions
                WHERE portfolio_id = ?
            `).get(portfolioId)
            ).toEqual({ count: 2 });

            const duplicateItems = db.prepare(`
            SELECT classification, duplicate_of_item_id, transaction_id
            FROM transaction_import_batch_items
            WHERE batch_id = ?
            ORDER BY source_row
        `).all(duplicate.batch.id);

            if (originalStatus === "REJECTED") {
                // The rejected original no longer reserves these trade IDs.
                // The second batch must now apply both rows as NEW.
                expect(duplicateItems).toEqual([
                    {
                        classification: "NEW",
                        duplicate_of_item_id: null,
                        transaction_id: expect.any(Number),
                    },
                    {
                        classification: "NEW",
                        duplicate_of_item_id: null,
                        transaction_id: expect.any(Number),
                    },
                ]);
            } else {
                // The original batch has been applied, so the second batch
                // must retain duplicate classification and create no transactions.
                expect(duplicateItems).toEqual([
                    {
                        classification: "DUPLICATE_APPLIED",
                        duplicate_of_item_id: original.items[0]!.id,
                        transaction_id: null,
                    },
                    {
                        classification: "DUPLICATE_APPLIED",
                        duplicate_of_item_id: original.items[1]!.id,
                        transaction_id: null,
                    },
                ]);
            }

            expect(
                db.prepare(`
                SELECT status
                FROM transaction_import_batches
                WHERE id = ?
            `).get(duplicate.batch.id)
            ).toEqual({ status: "APPLIED" });
        }
    );

    it("applies a staged batch and marks it as APPLIED", async () => {

        const csv = twoValidMutualFundTransactionsCsv();


        // Stage the CSV first.
        const staged = importService.stageCsv(
            userId,
            portfolioId,
            csv
        );

        expect(staged.batch.status).toBe("STAGED");

        const itemsBefore = db.prepare(`
            SELECT source_row, source_file, source_row_number, isin, trade_id, order_id,
                   security_id, type, quantity, price, transaction_date
            FROM transaction_import_batch_items
            WHERE batch_id = ?
            ORDER BY source_row
        `).all(staged.batch.id);

        expect(itemsBefore).toEqual([
            {
                source_row: 2, source_file: "zerodha-test.csv", source_row_number: 14,
                isin: "INE000A01011", trade_id: "trade-001", order_id: "order-001",
                security_id: securityId, type: "BUY", quantity: 10, price: 2500,
                transaction_date: "2026-10-01",
            },
            {
                source_row: 3, source_file: "zerodha-test.csv", source_row_number: 22,
                isin: "INE000A01011", trade_id: "trade-002", order_id: "order-002",
                security_id: securityId, type: "BUY", quantity: 5, price: 2550,
                transaction_date: "2026-10-03",
            },
        ]);

        // Apply the staged batch.
        const appliedTransactions = importService.applyStagedBatch(
            userId,
            portfolioId,
            staged.batch.id
        ) as Array<{ id: number }>;

        expect(appliedTransactions).toHaveLength(2);

        // Verify the transactions were created.
        const transactions = db.prepare(`
        SELECT security_id, type, quantity, price, transaction_date
        FROM transactions
        WHERE portfolio_id = ?
        ORDER BY transaction_date
    `).all(portfolioId);

        expect(transactions).toEqual([
            {
                security_id: securityId,
                type: "BUY",
                quantity: 10,
                price: 2500,
                transaction_date: "2026-10-01",
            },
            {
                security_id: securityId,
                type: "BUY",
                quantity: 5,
                price: 2550,
                transaction_date: "2026-10-03",
            },
        ]);

        // Each staged row must retain its provenance and link to its transaction.
        const itemsAfter = db.prepare(`
            SELECT *
            FROM transaction_import_batch_items
            WHERE batch_id = ?
            ORDER BY source_row
        `).all(staged.batch.id) as Array<{
            source_row: number;
            source_file: string;
            source_row_number: number;
            isin: string;
            trade_id: string;
            order_id: string;
            security_id: number;
            type: string;
            quantity: number;
            price: number;
            transaction_date: string;
            transaction_id: number | null;
        }>;

        expect(itemsAfter.map(({ source_row, source_file, source_row_number, isin,
            trade_id, order_id, security_id, type, quantity, price, transaction_date }) => ({
                source_row, source_file, source_row_number, isin, trade_id, order_id,
                security_id, type, quantity, price, transaction_date,
            }))).toEqual(itemsBefore);

        expect(itemsAfter).toHaveLength(appliedTransactions.length);

        expect(
            itemsAfter.map(item => item.transaction_id)
        ).toEqual(
            appliedTransactions.map(transaction => transaction.id)
        );

        expect(
            new Set(itemsAfter.map(item => item.transaction_id)).size
        ).toBe(itemsAfter.length);

        // Holdings should reflect both transactions.
        const holding = db.prepare(`
        SELECT quantity
        FROM holdings
        WHERE portfolio_id = ? AND security_id = ?
    `).get(portfolioId, securityId);

        expect(holding).toEqual({ quantity: 15 });

        // Import history should be registered using the original CSV hash.
        const importHistory = db.prepare(`
        SELECT user_id, portfolio_id, content_hash
        FROM transaction_imports
        WHERE user_id = ? AND portfolio_id = ?
    `).all(userId, portfolioId);

        expect(importHistory).toHaveLength(1);
        expect(importHistory[0]).toMatchObject({
            user_id: userId,
            portfolio_id: portfolioId,
            content_hash: createHash("sha256").update(csv).digest("hex"),
        });

        // The batch must now be APPLIED.
        const batch = db.prepare(`
        SELECT status, applied_at
        FROM transaction_import_batches
        WHERE id = ?
    `).get(staged.batch.id) as { status: string; applied_at: string | null };

        expect(batch?.status).toBe("APPLIED");
        expect(batch?.applied_at).not.toBeNull();
    });

    it("rejects the entire staging operation when multiple rows are invalid", () => {
        const csv = [
            mutualFundHeaders.join(","),
            [
                "INE000A01011",
                "2026-10-01",
                "invalid-type",
                "10",
                "2500",
                "trade-001",
                "order-001",
                "zerodha-test.csv",
                "14",
                "10",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
            [
                "INE000A01011",
                "2026-10-03",
                "buy",
                "5",
                "0",
                "trade-002",
                "order-002",
                "zerodha-test.csv",
                "22",
                "5",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
            [
                "INE000A01011",
                "2026-10-04",
                "buy",
                "5",
                "2550",
                "trade-003",
                "order-003",
                "zerodha-test.csv",
                "23",
                "5",
                "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
            ].join(","),
        ].join("\n");

        expect(() =>
            importService.stageCsv(userId, portfolioId, csv)
        ).toThrow();

        expect(
            db.prepare(`
            SELECT id
            FROM transaction_import_batches
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId)
        ).toEqual([]);

        expect(
            db.prepare(`
            SELECT id
            FROM transaction_import_batch_items
        `).all()
        ).toEqual([]);

        expect(
            db.prepare(`
            SELECT id
            FROM transactions
            WHERE portfolio_id = ?
        `).all(portfolioId)
        ).toEqual([]);

        expect(
            db.prepare(`
            SELECT id, quantity
            FROM holdings
            WHERE portfolio_id = ?
        `).all(portfolioId)
        ).toEqual([]);

        expect(
            db.prepare(`
            SELECT id
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId)
        ).toEqual([]);
    });
});
