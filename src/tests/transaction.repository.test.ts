import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runMigrations } from "../db/migration-runner.js";
import { TransactionRepository } from "../repositories/transaction.js";

describe("TransactionRepository", () => {
    let db: Database.Database;
    let repository: TransactionRepository;
    let portfolioId: number;
    let securityId: number;

    beforeEach(() => {
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");
        runMigrations(db);

        db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("Transaction Repository User", "transaction-repository@example.com");

        portfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (1, ?)
            `).run("Transaction Repository Portfolio").lastInsertRowid
        );

        securityId = Number(
            db.prepare(`
                INSERT INTO securities (name, isin)
                VALUES (?, ?)
            `).run("Transaction Repository Security", "INE000A01011").lastInsertRowid
        );

        repository = new TransactionRepository(db);
    });

    afterEach(() => {
        db.close();
    });

    it("includes security name and ISIN when finding transactions by portfolio", () => {
        repository.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            125,
            "2026-09-28"
        );

        const transactions = repository.findByPortfolioId(portfolioId);

        expect(transactions).toHaveLength(1);
        expect(transactions[0]).toMatchObject({
            portfolio_id: portfolioId,
            security_id: securityId,
            security_name: "Transaction Repository Security",
            isin: "INE000A01011",
            type: "BUY",
            quantity: 10,
            price: 125,
            transaction_date: "2026-09-28",
        });
    });

    it("includes transactions when the security ISIN is null", () => {
        const securityWithoutIsin = Number(
            db.prepare(`
                INSERT INTO securities (name, isin)
                VALUES (?, ?)
            `).run("Security Without ISIN", null).lastInsertRowid
        );

        repository.create(
            portfolioId,
            securityWithoutIsin,
            "BUY",
            5,
            200,
            "2026-09-29"
        );

        const transactions = repository.findByPortfolioId(portfolioId);

        expect(transactions).toHaveLength(1);
        expect(transactions[0]).toMatchObject({
            security_id: securityWithoutIsin,
            security_name: "Security Without ISIN",
            isin: null,
        });
    });
});
