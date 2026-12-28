
/**
 * Integration tests for TransactionService holding reconstruction.
 *
 * Each test uses an isolated in-memory SQLite database, seeded with one user,
 * portfolio, and security. Tests verify quantity changes across buys, sells,
 * splits, and historical as-of dates.
 */
import Database from "better-sqlite3";
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import { runMigrations } from "../db/migration-runner.js";
import { TransactionService } from "../services/transaction.js";

/**
 * Exercises as-of holdings reconstruction for one portfolio and security.
 * Foreign-key enforcement is enabled and database state is reset for every test.
 */
describe("TransactionService — holdings reconstruction", () => {
    let db: Database.Database;
    let transactionService: TransactionService;
    let portfolioId: number;
    let securityId: number;

    beforeEach(() => {
        // Create a fresh database and seed the identifiers shared by the suite.
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");

        runMigrations(db);

        const userResult = db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("Test User", "transaction-service@example.com");

        const userId = Number(userResult.lastInsertRowid);

        const portfolioResult = db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(userId, "Transaction Service Test Portfolio");

        portfolioId = Number(portfolioResult.lastInsertRowid);

        const securityResult = db.prepare(`
            INSERT INTO securities (name)
            VALUES (?)
        `).run("Test Security");

        securityId = Number(securityResult.lastInsertRowid);

        transactionService = new TransactionService(db);
    });

    afterEach(() => {
        db.close();
    });

    // Buy/sell sequences verify that partial and complete positions are reported correctly.
    it("reconstructs quantity after BUY and partial SELL transactions", () => {
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-24",
        );

        transactionService.create(
            portfolioId,
            securityId,
            "SELL",
            3,
            120,
            "2026-09-25",
        );

        expect(
            transactionService.findSecuritiesHeldAsOf(
                portfolioId,
                "2026-09-25",
            ),
        ).toEqual([
            {
                security_id: securityId,
                quantity: 7,
            },
        ]);
    });

    it("excludes a security after its entire position has been sold", () => {
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-24",
        );

        transactionService.create(
            portfolioId,
            securityId,
            "SELL",
            10,
            120,
            "2026-09-25",
        );

        expect(
            transactionService.findSecuritiesHeldAsOf(
                portfolioId,
                "2026-09-25",
            ),
        ).toEqual([]);
    });

    it("includes a security again after a subsequent BUY", () => {
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-24",
        );

        transactionService.create(
            portfolioId,
            securityId,
            "SELL",
            10,
            120,
            "2026-09-25",
        );

        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            4,
            110,
            "2026-09-26",
        );

        expect(
            transactionService.findSecuritiesHeldAsOf(
                portfolioId,
                "2026-09-26",
            ),
        ).toEqual([
            {
                security_id: securityId,
                quantity: 4,
            },
        ]);
    });

    // As-of queries include transactions on the requested date but exclude later dates.
    it("includes transactions on the requested date and excludes later transactions", () => {
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-24",
        );

        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            5,
            110,
            "2026-09-25",
        );

        expect(
            transactionService.findSecuritiesHeldAsOf(
                portfolioId,
                "2026-09-24",
            ),
        ).toEqual([
            {
                security_id: securityId,
                quantity: 10,
            },
        ]);

        expect(
            transactionService.findSecuritiesHeldAsOf(
                portfolioId,
                "2026-09-25",
            ),
        ).toEqual([
            {
                security_id: securityId,
                quantity: 15,
            },
        ]);
    });

    // Same-day splits adjust the opening quantity before same-day trades are applied.
    it("applies a split to the opening position before a same-day BUY", () => {
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-24",
        );

        transactionService.createSplit(
            portfolioId,
            securityId,
            2,
            1,
            "2026-09-25",
        );

        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            5,
            100,
            "2026-09-25",
        );

        expect(
            transactionService.findSecuritiesHeldAsOf(
                portfolioId,
                "2026-09-25",
            ),
        ).toEqual([
            {
                security_id: securityId,
                quantity: 25,
            },
        ]);
    });

    it("applies a split to the opening position before a same-day SELL", () => {
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-24",
        );

        transactionService.createSplit(
            portfolioId,
            securityId,
            2,
            1,
            "2026-09-25",
        );

        transactionService.create(
            portfolioId,
            securityId,
            "SELL",
            5,
            100,
            "2026-09-25",
        );

        expect(
            transactionService.findSecuritiesHeldAsOf(
                portfolioId,
                "2026-09-25",
            ),
        ).toEqual([
            {
                security_id: securityId,
                quantity: 15,
            },
        ]);
    });

    // Same-day ordering must use the split's date semantics, not transaction ID ordering.
    it("applies a same-day split before trades even when the split has a later transaction ID", () => {
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-24",
        );

        // Persist the same-day SELL before recording the split.
        // This gives the SELL a lower transaction ID than the SPLIT.
        transactionService.create(
            portfolioId,
            securityId,
            "SELL",
            5,
            100,
            "2026-09-25",
        );

        transactionService.createSplit(
            portfolioId,
            securityId,
            2,
            1,
            "2026-09-25",
        );

        // The split adjusts the opening balance:
        // Opening quantity: 10
        // After 2:1 split: 20
        // Same-day SELL: 5
        // Expected closing quantity: 15
        expect(
            transactionService.findSecuritiesHeldAsOf(
                portfolioId,
                "2026-09-25",
            ),
        ).toEqual([
            {
                security_id: securityId,
                quantity: 15,
            },
        ]);
    });

    it("reconstructs a holding with a later-recorded split before a same-day BUY", () => {
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-24",
        );
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            5,
            100,
            "2026-09-25",
        );
        transactionService.createSplit(
            portfolioId,
            securityId,
            2,
            1,
            "2026-09-25",
        );

        expect(
            transactionService.getHoldingAsOf(portfolioId, securityId, "2026-09-24"),
        ).toBe(10);
        expect(
            transactionService.getHoldingAsOf(portfolioId, securityId, "2026-09-25"),
        ).toBe(25);
    });

    it("reconstructs portfolio composition with a later-recorded split before same-day trades", () => {
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-24",
        );
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            4,
            120,
            "2026-09-25",
        );
        transactionService.create(
            portfolioId,
            securityId,
            "SELL",
            5,
            130,
            "2026-09-25",
        );
        transactionService.createSplit(
            portfolioId,
            securityId,
            2,
            1,
            "2026-09-25",
        );

        expect(
            transactionService.getPortfolioCompositionAsOf(portfolioId, "2026-09-24"),
        ).toEqual([
            {
                security_id: securityId,
                quantity: 10,
                acquisition_amount: 1000,
            },
        ]);
        expect(
            transactionService.getPortfolioCompositionAsOf(portfolioId, "2026-09-25"),
        ).toEqual([
            {
                security_id: securityId,
                quantity: 19,
                acquisition_amount: 1480,
            },
        ]);
    });

    it("allows selling split-adjusted shares and persists the remaining quantity", () => {
        transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-24");
        transactionService.createSplit(portfolioId, securityId, 2, 1, "2026-09-25");
        transactionService.create(portfolioId, securityId, "SELL", 15, 100, "2026-09-26");

        expect(transactionService.getHoldingAsOf(portfolioId, securityId, "2026-09-26")).toBe(5);
        expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
            .get(portfolioId, securityId)).toEqual({ quantity: 5 });
    });

    it("reconciles a stale holding when creating a post-split sale", () => {
        transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-24");
        transactionService.createSplit(portfolioId, securityId, 2, 1, "2026-09-25");
        db.prepare("UPDATE holdings SET quantity = 10 WHERE portfolio_id = ? AND security_id = ?")
            .run(portfolioId, securityId);

        transactionService.create(portfolioId, securityId, "SELL", 15, 100, "2026-09-26");

        expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
            .get(portfolioId, securityId)).toEqual({ quantity: 5 });
    });

    it("replays later trades when a split is recorded out of order", () => {
        transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-24");
        transactionService.create(portfolioId, securityId, "BUY", 5, 100, "2026-09-25");
        transactionService.create(portfolioId, securityId, "BUY", 3, 100, "2026-09-26");
        transactionService.createSplit(portfolioId, securityId, 2, 1, "2026-09-25");

        expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
            .get(portfolioId, securityId)).toEqual({ quantity: 28 });
    });

    it("rejects a sale exceeding the balance after a reverse split", () => {
        transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-24");
        transactionService.createSplit(portfolioId, securityId, 1, 2, "2026-09-25");

        expect(() =>
            transactionService.create(portfolioId, securityId, "SELL", 6, 100, "2026-09-26"),
        ).toThrow("Insufficient holding");
        expect(db.prepare("SELECT type FROM transactions WHERE portfolio_id = ? ORDER BY id")
            .all(portfolioId)).toEqual([{ type: "BUY" }, { type: "SPLIT" }]);
        expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
            .get(portfolioId, securityId)).toEqual({ quantity: 5 });
    });

    it("rolls back a backdated split that would cause a later oversell", () => {
        transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-24");
        transactionService.create(portfolioId, securityId, "SELL", 8, 100, "2026-09-26");

        expect(() =>
            transactionService.createSplit(portfolioId, securityId, 1, 2, "2026-09-25"),
        ).toThrow("Insufficient holding");
        expect(db.prepare("SELECT type FROM transactions WHERE portfolio_id = ? ORDER BY id")
            .all(portfolioId)).toEqual([{ type: "BUY" }, { type: "SELL" }]);
        expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
            .get(portfolioId, securityId)).toEqual({ quantity: 2 });
    });

    it("rolls back a backdated sale that would cause a later oversell", () => {
        transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-24");
        transactionService.create(portfolioId, securityId, "SELL", 8, 100, "2026-09-26");
        transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-27");

        expect(() =>
            transactionService.create(portfolioId, securityId, "SELL", 3, 100, "2026-09-25"),
        ).toThrow("Insufficient holding");
        expect(db.prepare("SELECT type FROM transactions WHERE portfolio_id = ? ORDER BY id")
            .all(portfolioId)).toEqual([{ type: "BUY" }, { type: "SELL" }, { type: "BUY" }]);
        expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
            .get(portfolioId, securityId)).toEqual({ quantity: 12 });
    });

    describe("current holdings with future-dated transactions", () => {
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ["Date"] });
            vi.setSystemTime(new Date("2026-09-24T18:30:00.000Z"));
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it("excludes a future BUY from the persisted current holding", () => {
            transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-25");
            transactionService.create(portfolioId, securityId, "BUY", 5, 100, "2026-09-26");

            expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
                .get(portfolioId, securityId)).toEqual({ quantity: 10 });
        });

        it("excludes a future SELL from the persisted current holding", () => {
            transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-25");
            transactionService.create(portfolioId, securityId, "BUY", 5, 100, "2026-09-26");
            transactionService.create(portfolioId, securityId, "SELL", 14, 100, "2026-09-27");

            expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
                .get(portfolioId, securityId)).toEqual({ quantity: 10 });
        });

        it("excludes a future split from the persisted current holding", () => {
            transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-25");
            transactionService.createSplit(portfolioId, securityId, 2, 1, "2026-09-26");

            expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
                .get(portfolioId, securityId)).toEqual({ quantity: 10 });
        });

        it("rejects a future oversell even when a later BUY would cover it", () => {
            transactionService.create(portfolioId, securityId, "BUY", 10, 100, "2026-09-25");
            transactionService.create(portfolioId, securityId, "BUY", 5, 100, "2026-09-27");

            expect(() =>
                transactionService.create(portfolioId, securityId, "SELL", 11, 100, "2026-09-26"),
            ).toThrow("Insufficient holding");
            expect(db.prepare("SELECT type FROM transactions WHERE portfolio_id = ? ORDER BY id")
                .all(portfolioId)).toEqual([{ type: "BUY" }, { type: "BUY" }]);
            expect(db.prepare("SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?")
                .get(portfolioId, securityId)).toEqual({ quantity: 10 });
        });

        it("does not create a holding for a future-only BUY", () => {
            transactionService.create(
                portfolioId,
                securityId,
                "BUY",
                10,
                100,
                "2026-09-26"
            );

            expect(
                db.prepare(
                    "SELECT * FROM holdings WHERE portfolio_id = ? AND security_id = ?"
                ).get(portfolioId, securityId)
            ).toBeUndefined();
        });

    });
});
