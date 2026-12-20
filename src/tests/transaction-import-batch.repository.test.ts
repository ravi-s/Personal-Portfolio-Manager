
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runMigrations } from "../db/migration-runner.js";
import { TransactionImportBatchRepository } from "../repositories/transaction-batch-import.js";

describe("TransactionImportBatchRepository", () => {
    let db: Database.Database;
    let repository: TransactionImportBatchRepository;
    let userId: number;
    let portfolioId: number;

    const contentHash = "a".repeat(64);
    const provider = "ZERODHA" as const;
    const reportType = "EQUITY_TRANSACTIONS" as const;

    beforeEach(() => {
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");

        runMigrations(db);

        userId = Number(
            db.prepare(`
                INSERT INTO users (name, email)
                VALUES (?, ?)
            `).run(
                "Batch Test User",
                "batch-test@example.com"
            ).lastInsertRowid
        );

        portfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `).run(userId, "Batch Test Portfolio").lastInsertRowid
        );

        repository = new TransactionImportBatchRepository(db);
    });

    afterEach(() => {
        db.close();
    });

    it("creates a staged batch and returns its persisted fields", () => {
        const batch = repository.create(
            userId,
            portfolioId,
            contentHash,
            provider,
            reportType
        );

        expect(batch).toMatchObject({
            user_id: userId,
            portfolio_id: portfolioId,
            content_hash: contentHash,
            provider: "ZERODHA",
            report_type: "EQUITY_TRANSACTIONS",
            status: "STAGED",
            applied_at: null,
        });

        expect(batch.id).toBeGreaterThan(0);
        expect(batch.created_at).toBeTruthy();

        expect(repository.findById(batch.id)).toEqual(batch);
    });

    it("persists and retrieves provider and report type", () => {
        const batch = repository.create(
            userId,
            portfolioId,
            contentHash,
            provider,
            "MUTUAL_FUND_TRANSACTIONS"
        );

        expect(batch).toMatchObject({
            provider: "ZERODHA",
            report_type: "MUTUAL_FUND_TRANSACTIONS",
        });

        expect(repository.findById(batch.id)).toMatchObject({
            provider: "ZERODHA",
            report_type: "MUTUAL_FUND_TRANSACTIONS",
        });
    });

    it("finds a batch by ID", () => {
        const created = repository.create(
            userId,
            portfolioId,
            contentHash,
            provider,
            reportType
        );

        expect(repository.findById(created.id)).toEqual(created);
    });

    it("returns undefined when a batch does not exist", () => {
        expect(repository.findById(999999)).toBeUndefined();
    });


    it("lists batches only for the requested user and portfolio", () => {
        const first = repository.create(
            userId,
            portfolioId,
            "1".repeat(64),
            provider,
            reportType
        );

        const otherPortfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `).run(userId, "Other Portfolio").lastInsertRowid
        );
        repository.create(
            userId,
            otherPortfolioId,
            "2".repeat(64),
            provider,
            reportType
        );

        const otherUserId = Number(
            db.prepare(`
                INSERT INTO users (name, email)
                VALUES (?, ?)
            `).run("Other User", "other-batch-user@example.com").lastInsertRowid
        );
        const otherUserPortfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `).run(otherUserId, "Other User Portfolio").lastInsertRowid
        );
        repository.create(
            otherUserId,
            otherUserPortfolioId,
            "3".repeat(64),
            provider,
            reportType
        );

        expect(
            repository.findByUserAndPortfolio(userId, portfolioId)
        ).toEqual([first]);
    });

    it("returns batches newest first and includes every lifecycle status", () => {
        const older = repository.create(
            userId,
            portfolioId,
            "4".repeat(64),
            provider,
            reportType
        );
        const newer = repository.create(
            userId,
            portfolioId,
            "5".repeat(64),
            provider,
            "MUTUAL_FUND_TRANSACTIONS"
        );
        const rejected = repository.create(
            userId,
            portfolioId,
            "6".repeat(64),
            provider,
            reportType
        );

        db.prepare("UPDATE transaction_import_batches SET created_at = ? WHERE id = ?")
            .run("2026-12-18 09:00:00", older.id);
        db.prepare("UPDATE transaction_import_batches SET created_at = ? WHERE id = ?")
            .run("2026-12-19 09:00:00", newer.id);
        db.prepare("UPDATE transaction_import_batches SET created_at = ? WHERE id = ?")
            .run("2026-12-17 09:00:00", rejected.id);
        repository.transitionStatus(newer.id, "APPLIED");
        repository.transitionStatus(rejected.id, "REJECTED");

        expect(
            repository.findByUserAndPortfolio(userId, portfolioId).map(batch => batch.id)
        ).toEqual([newer.id, older.id, rejected.id]);
        expect(
            repository.findByUserAndPortfolio(userId, portfolioId).map(batch => batch.status)
        ).toEqual(["APPLIED", "STAGED", "REJECTED"]);
    });

    it("returns an empty list when the portfolio has no batches", () => {
        expect(repository.findByUserAndPortfolio(userId, portfolioId)).toEqual([]);
    });

    it("transitions a staged batch to APPLIED and sets applied_at", () => {
        const batch = repository.create(
            userId,
            portfolioId,
            contentHash,
            provider,
            reportType
        );

        const transitioned = repository.transitionStatus(
            batch.id,
            "APPLIED"
        );

        expect(transitioned).toBe(true);

        expect(repository.findById(batch.id)).toMatchObject({
            id: batch.id,
            status: "APPLIED",
        });

        expect(repository.findById(batch.id)?.applied_at).toBeTruthy();
    });

    it("transitions a staged batch to REJECTED without setting applied_at", () => {
        const batch = repository.create(
            userId,
            portfolioId,
            contentHash,
            provider,
            reportType
        );

        const transitioned = repository.transitionStatus(
            batch.id,
            "REJECTED"
        );

        expect(transitioned).toBe(true);

        expect(repository.findById(batch.id)).toMatchObject({
            id: batch.id,
            status: "REJECTED",
            applied_at: null,
        });
    });

    it("does not allow a batch to transition more than once", () => {
        const batch = repository.create(
            userId,
            portfolioId,
            contentHash,
            provider,
            reportType
        );

        expect(
            repository.transitionStatus(batch.id, "APPLIED")
        ).toBe(true);

        expect(
            repository.transitionStatus(batch.id, "REJECTED")
        ).toBe(false);

        expect(repository.findById(batch.id)).toMatchObject({
            status: "APPLIED",
        });
    });

    it("returns false when transitioning a nonexistent batch", () => {
        expect(
            repository.transitionStatus(999999, "APPLIED")
        ).toBe(false);
    });
});
