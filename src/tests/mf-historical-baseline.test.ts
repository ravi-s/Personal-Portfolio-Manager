import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runMigrations } from "../db/migration-runner.ts";
import { SecurityRepository } from "../repositories/security.ts";
import {
    ZerodhaMutualFundTransactionAdapter,
} from "../services/zerodha-mutual-fund-transaction-adapter.ts";

describe("MF historical dataset baseline", () => {
    let db: Database.Database;
    let adapter: ZerodhaMutualFundTransactionAdapter;

    beforeEach(() => {
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");
        runMigrations(db);

        const securityRepository = new SecurityRepository(db);

        adapter = new ZerodhaMutualFundTransactionAdapter(
            securityRepository
        );
    });

    afterEach(() => {
        db.close();
    });

    it("matches the frozen consolidated historical dataset baseline", () => {
        const csvPath = resolve(
            process.cwd(),
            "src/tests/fixtures/consolidated_current_holdings_transactions_2018_2026.csv"
        );

        const csv = readFileSync(csvPath, "utf-8");
        const rows = adapter.adapt(csv);

        expect(rows).toHaveLength(488);
        expect(rows.filter(row => row.type === "BUY")).toHaveLength(404);
        expect(rows.filter(row => row.type === "SELL")).toHaveLength(84);

        expect(new Set(rows.map(row => row.isin)).size).toBe(10);

        expect(rows.map(row => row.sourceRow)).toEqual(
            Array.from({ length: 488 }, (_, index) => index + 2)
        );

        const iciciPurchases = rows.filter(row =>
            row.isin === "INF109K01W82" &&
            row.transactionDate === "2026-05-05" &&
            row.type === "BUY" &&
            row.quantity === 71.157 &&
            row.price === 70.2634
        );

        expect(iciciPurchases).toHaveLength(2);

        expect(
            iciciPurchases.map(row => row.tradeId).sort()
        ).toEqual(["2688518626", "2694779745"]);

        expect(
            new Set(iciciPurchases.map(row => row.sourceRow)).size
        ).toBe(2);

        expect(
            new Set(iciciPurchases.map(row => row.sourceRowNumber)).size
        ).toBe(2);
    });
});