import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runMigrations } from "../db/migration-runner.js";
import { HoldingRepository } from "../repositories/holding.js";

describe("HoldingRepository", () => {
    let db: Database.Database;
    let repository: HoldingRepository;
    let portfolioId: number;
    let securityId: number;

    beforeEach(() => {
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");
        runMigrations(db);

        db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("Holding Repository User", "holding-repository@example.com");

        portfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Holding Repository Portfolio").lastInsertRowid);

        securityId = Number(db.prepare(`
            INSERT INTO securities (name, isin)
            VALUES (?, ?)
        `).run("Holding Repository Security", "TEST-HOLDING-ISIN").lastInsertRowid);

        repository = new HoldingRepository(db);
    });

    afterEach(() => {
        db.close();
    });

    it("creates a holding and retrieves it by ID", () => {
        const holding = repository.create(portfolioId, securityId, 12.5);

        expect(holding).toMatchObject({
            portfolio_id: portfolioId,
            security_id: securityId,
            quantity: 12.5,
        });
        expect(repository.findById(holding!.id)).toEqual(holding);
    });

    it("finds holdings by portfolio and by portfolio/security", () => {
        const holding = repository.create(portfolioId, securityId, 8);

        expect(repository.findByPortfolioId(portfolioId)).toEqual([holding]);
        expect(repository.findByPortfolioAndSecurity(portfolioId, securityId))
            .toEqual(holding);
        expect(repository.findByPortfolioAndSecurity(portfolioId, 999))
            .toBeUndefined();
    });

    it("updates a holding quantity by applying a delta", () => {
        const holding = repository.create(portfolioId, securityId, 20);

        expect(repository.updateQuantity(holding!.id, -3.25)).toMatchObject({
            id: holding!.id,
            quantity: 16.75,
        });
    });

    it("returns no holding for an unknown ID", () => {
        expect(repository.findById(999)).toBeUndefined();
    });
});
