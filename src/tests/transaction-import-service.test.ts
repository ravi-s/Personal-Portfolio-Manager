import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runMigrations } from "../db/migration-runner.js";
import { TransactionImportBatchRepository } from "../repositories/transaction-batch-import.js";
import { TransactionImportService } from "../services/transaction-import-service.js";

describe("TransactionImportService batch listing", () => {
    let db: Database.Database;
    let service: TransactionImportService;
    let batchRepository: TransactionImportBatchRepository;
    let userId: number;
    let portfolioId: number;

    beforeEach(() => {
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");
        runMigrations(db);

        userId = Number(db.prepare(`
            INSERT INTO users (name, email) VALUES (?, ?)
        `).run("Import Service User", "import-service@example.com").lastInsertRowid);

        portfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (?, ?)
        `).run(userId, "Import Service Portfolio").lastInsertRowid);

        service = new TransactionImportService(db);
        batchRepository = new TransactionImportBatchRepository(db);
    });

    afterEach(() => db.close());

    it("returns all batches for the authenticated user's portfolio", () => {
        const first = batchRepository.create(userId, portfolioId, "1".repeat(64), "ZERODHA", "EQUITY_TRANSACTIONS");
        const second = batchRepository.create(userId, portfolioId, "2".repeat(64), "ZERODHA", "MUTUAL_FUND_TRANSACTIONS");

        const otherUserId = Number(db.prepare(`
            INSERT INTO users (name, email) VALUES (?, ?)
        `).run("Other User", "other-import-service@example.com").lastInsertRowid);
        const otherPortfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (?, ?)
        `).run(otherUserId, "Other Portfolio").lastInsertRowid);
        batchRepository.create(otherUserId, otherPortfolioId, "3".repeat(64), "ZERODHA", "EQUITY_TRANSACTIONS");

        expect(service.getImportBatches(userId, portfolioId).map(batch => batch.id))
            .toEqual([second.id, first.id]);
    });

    it("includes STAGED, APPLIED and REJECTED batches", () => {
        const staged = batchRepository.create(userId, portfolioId, "4".repeat(64), "ZERODHA", "EQUITY_TRANSACTIONS");
        const applied = batchRepository.create(userId, portfolioId, "5".repeat(64), "ZERODHA", "EQUITY_TRANSACTIONS");
        const rejected = batchRepository.create(userId, portfolioId, "6".repeat(64), "ZERODHA", "EQUITY_TRANSACTIONS");
        batchRepository.transitionStatus(applied.id, "APPLIED");
        batchRepository.transitionStatus(rejected.id, "REJECTED");

        expect(service.getImportBatches(userId, portfolioId).map(batch => batch.status))
            .toEqual(["REJECTED", "APPLIED", "STAGED"]);
    });

    it("rejects requests for a portfolio not owned by the user", () => {
        const otherUserId = Number(db.prepare(`
            INSERT INTO users (name, email) VALUES (?, ?)
        `).run("Unauthorized User", "unauthorized-import-service@example.com").lastInsertRowid);
        const otherPortfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (?, ?)
        `).run(otherUserId, "Unauthorized Portfolio").lastInsertRowid);

        expect(() => service.getImportBatches(userId, otherPortfolioId))
            .toThrow("Portfolio not found");
    });

    it("returns an empty list when the portfolio has no batches", () => {
        expect(service.getImportBatches(userId, portfolioId)).toEqual([]);
    });
});
