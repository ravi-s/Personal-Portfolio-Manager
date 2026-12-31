import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";

import Database from "better-sqlite3";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { transactionRoutes } from "../routes/transaction.ts";
import { runMigrations } from "../db/migration-runner.ts";
import { TransactionService } from "../services/transaction.ts";
import { SessionService } from "../services/session.ts";
import { SessionRepository } from "../repositories/session.ts";
import { TransactionImportService } from "../services/transaction-import-service.ts";

const ZERODHA_CSV_HEADER = [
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
    "source_file",
    "source_row_number",
    "signed_units",
    "validation_flag",
].join(",");

type ZerodhaTestTransaction = {
    date: string;
    type: "BUY" | "SELL";
    quantity: number;
    price: number;
    sourceRowNumber: number;
    validationFlag?: string;
};

function createZerodhaCsv(transactions: ZerodhaTestTransaction[]): string {
    const rows = transactions.map((transaction, index) => {
        const signedUnits =
            transaction.type === "BUY"
                ? transaction.quantity
                : -transaction.quantity;

        return [
            "ROUTE",
            "INE000A01011",
            transaction.date,
            "NSE",
            "CASH",
            "EQ",
            transaction.type,
            "",
            transaction.quantity,
            transaction.price,
            `trade-${index + 1}`,
            `order-${index + 1}`,
            `${transaction.date} 10:00:00`,
            "route-test.csv",
            transaction.sourceRowNumber,
            signedUnits,
            transaction.validationFlag ?? "MATCHED_TO_ORIGINAL_ANNUAL_EXPORTS",
        ].join(",");
    });

    return [ZERODHA_CSV_HEADER, ...rows].join("\n");
}

describe("Transaction routes", () => {
    let app: FastifyInstance;
    let db: Database.Database;
    let service: TransactionService;
    let sessionService: SessionService;
    let userId: number;
    let portfolioId: number;
    let securityId: number;
    let importService: TransactionImportService;

    beforeEach(async () => {
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");

        runMigrations(db);

        userId = Number(db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("Route User", "route@example.com").lastInsertRowid);

        portfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `).run(userId, "Route Portfolio").lastInsertRowid
        );

        securityId = Number(
            db.prepare(`
                INSERT INTO securities (name, isin)
                VALUES (?, ?)
            `).run("Route Security", "INE000A01011").lastInsertRowid
        );

        service = new TransactionService(db);
        importService = new TransactionImportService(db);
        sessionService = new SessionService(
            new SessionRepository(db),
        );

        app = Fastify();

        await app.register(cookie);
        await app.register(transactionRoutes, { service, sessionService, importService });
    });

    async function authenticatedCookie(requestedUserId = userId): Promise<string> {
        const session = sessionService.createSession(requestedUserId);
        return `session=${session.token}`;
    }

    async function injectAuthenticated(options: {
        method: "GET" | "POST";
        url: string;
        payload?: Record<string, unknown>;
    }, requestedUserId = userId) {
        return app.inject({
            ...options,
            headers: {
                cookie: await authenticatedCookie(requestedUserId),
            },
        });
    }

    function expectNoImportState() {
        for (const table of [
            "transaction_import_batches",
            "transaction_import_batch_items",
            "transactions",
            "holdings",
            "transaction_imports",
        ]) {
            expect(
                db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()
            ).toEqual({ count: 0 });
        }
    }

    afterEach(async () => {
        await app.close();
        db.close();
    });

    it("creates a BUY transaction through the API", async () => {
        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId,
                securityId,
                type: "BUY",
                quantity: 10,
                price: 100,
                transactionDate: "2026-09-29",
            },
        });

        expect(response.statusCode).toBe(201);

        expect(response.json()).toMatchObject({
            portfolio_id: portfolioId,
            security_id: securityId,
            type: "BUY",
            quantity: 10,
            price: 100,
            transaction_date: "2026-09-29",
        });
    });

    it("creates a SPLIT transaction through the API", async () => {
        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId,
                securityId,
                type: "SPLIT",
                splitNumerator: 2,
                splitDenominator: 1,
                transactionDate: "2026-09-30",
            },
        });

        expect(response.statusCode).toBe(201);

        expect(response.json()).toMatchObject({
            portfolio_id: portfolioId,
            security_id: securityId,
            type: "SPLIT",
            quantity: null,
            price: null,
            split_numerator: 2,
            split_denominator: 1,
            transaction_date: "2026-09-30",
        });
    });

    it.each(["BUY", "SELL", "SPLIT"] as const)(
        "rejects a %s transaction with an invalid calendar date",
        async (type) => {
            const transactionDetails =
                type === "SPLIT"
                    ? { splitNumerator: 2, splitDenominator: 1 }
                    : { quantity: 1, price: 100 };

            const response = await injectAuthenticated({
                method: "POST",
                url: "/api/transactions",
                payload: {
                    portfolioId,
                    securityId,
                    type,
                    ...transactionDetails,
                    transactionDate: "2026-02-30",
                },
            });

            expect(response.statusCode).toBe(400);
            expect(response.json()).toMatchObject({
                error: "Invalid transaction data",
            });
        }
    );

    it.each(["BUY", "SELL", "SPLIT"] as const)(
        "rejects a %s transaction with a malformed date",
        async (type) => {
            const transactionDetails =
                type === "SPLIT"
                    ? { splitNumerator: 2, splitDenominator: 1 }
                    : { quantity: 1, price: 100 };

            const response = await injectAuthenticated({
                method: "POST",
                url: "/api/transactions",
                payload: {
                    portfolioId,
                    securityId,
                    type,
                    ...transactionDetails,
                    transactionDate: "not-a-date",
                },
            });

            expect(response.statusCode).toBe(400);
        }
    );

    it("retrieves a SPLIT transaction by ID through the API", async () => {
        const split = service.createSplit(
            portfolioId,
            securityId,
            2,
            1,
            "2026-09-30"
        ) as { id: number };

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/transactions/${split.id}`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toMatchObject({
            id: split.id,
            portfolio_id: portfolioId,
            security_id: securityId,
            type: "SPLIT",
            quantity: null,
            price: null,
            split_numerator: 2,
            split_denominator: 1,
            transaction_date: "2026-09-30",
        });
    });


    it("rejects unauthenticated access to a transaction by ID", async () => {
        const transaction = service.createSplit(
            portfolioId,
            securityId,
            2,
            1,
            "2026-09-30"
        ) as { id: number };

        const response = await app.inject({
            method: "GET",
            url: `/api/transactions/${transaction.id}`,
        });

        expect(response.statusCode).toBe(401);
    });

    it("prevents one user from retrieving another user's transaction", async () => {
        const transaction = service.createSplit(
            portfolioId,
            securityId,
            2,
            1,
            "2026-09-30"
        ) as { id: number };

        // Create a second user.
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Other User", "other@example.com");

        const otherUserId = Number(result.lastInsertRowid);

        const response = await injectAuthenticated(
            {
                method: "GET",
                url: `/api/transactions/${transaction.id}`,
            },
            otherUserId
        );

        expect(response.statusCode).toBe(404);
    });


    it("returns 404 when retrieving a transaction that does not exist", async () => {
        const response = await injectAuthenticated({
            method: "GET",
            url: "/api/transactions/999999",
        });

        expect(response.statusCode).toBe(404);

        expect(response.json()).toEqual({
            error: "Transaction not found",
        });
    });
    it("rejects a SPLIT with an invalid numerator", async () => {
        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId,
                securityId,
                type: "SPLIT",
                splitNumerator: 0,
                splitDenominator: 1,
                transactionDate: "2026-09-30",
            },
        });

        expect(response.statusCode).toBe(400);
    });

    it("rejects a SPLIT with an invalid denominator", async () => {
        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId,
                securityId,
                type: "SPLIT",
                splitNumerator: 2,
                splitDenominator: 0,
                transactionDate: "2026-09-30",
            },
        });

        expect(response.statusCode).toBe(400);
    });

    it("rejects a SPLIT with a non-integer numerator", async () => {
        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId,
                securityId,
                type: "SPLIT",
                splitNumerator: 2.5,
                splitDenominator: 1,
                transactionDate: "2026-09-30",
            },
        });

        expect(response.statusCode).toBe(400);
    });
    it("rejects a SPLIT with a non-integer denominator", async () => {
        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId,
                securityId,
                type: "SPLIT",
                splitNumerator: 2,
                splitDenominator: 1.5,
                transactionDate: "2026-09-30",
            },
        });

        expect(response.statusCode).toBe(400);
    });
    it("rejects a SPLIT without a numerator", async () => {
        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId,
                securityId,
                type: "SPLIT",
                splitDenominator: 1,
                transactionDate: "2026-09-30",
            },
        });

        expect(response.statusCode).toBe(400);
    });

    it("rejects a SPLIT without a denominator", async () => {
        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId,
                securityId,
                type: "SPLIT",
                splitNumerator: 2,
                transactionDate: "2026-09-30",
            },
        });

        expect(response.statusCode).toBe(400);
    });

    it("creates a SELL transaction through the API", async () => {
        service.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-29"
        );

        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId,
                securityId,
                type: "SELL",
                quantity: 4,
                price: 120,
                transactionDate: "2026-09-30",
            },
        });

        expect(response.statusCode).toBe(201);

        expect(response.json()).toMatchObject({
            portfolio_id: portfolioId,
            security_id: securityId,
            type: "SELL",
            quantity: 4,
            price: 120,
            transaction_date: "2026-09-30",
        });
    });

    it("rejects a SELL when the holding is insufficient", async () => {
        const isolatedPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(userId, "Insufficient Sell Portfolio").lastInsertRowid
        );

        service.create(
            isolatedPortfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-29"
        );

        const response = await injectAuthenticated({
            method: "POST",
            url: "/api/transactions",
            payload: {
                portfolioId: isolatedPortfolioId,
                securityId,
                type: "SELL",
                quantity: 11,
                price: 120,
                transactionDate: "2026-09-30",
            },
        });

        expect(response.statusCode).toBe(409);

        expect(response.json()).toEqual({
            error: "Insufficient holding",
        });
    });

    it("returns transactions for a portfolio", async () => {
        service.create(
            portfolioId,
            securityId,
            "BUY",
            3,
            125,
            "2026-09-28"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual([
            expect.objectContaining({
                portfolio_id: portfolioId,
                security_id: securityId,
                security_name: "Route Security",
                isin: "INE000A01011",
                type: "BUY",
                quantity: 3,
                price: 125,
                transaction_date: "2026-09-28",
            }),
        ]);
    });

    it("returns transactions when the security ISIN is null", async () => {
        const securityWithoutIsinId = Number(
            db.prepare(`
            INSERT INTO securities (name, isin)
            VALUES (?, ?)
        `).run("Security Without ISIN", null).lastInsertRowid
        );

        service.create(
            portfolioId,
            securityWithoutIsinId,
            "BUY",
            5,
            200,
            "2026-09-29"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual([
            expect.objectContaining({
                security_id: securityWithoutIsinId,
                security_name: "Security Without ISIN",
                isin: null,
                type: "BUY",
                quantity: 5,
                price: 200,
                transaction_date: "2026-09-29",
            }),
        ]);
    });

    it("returns security metadata and split ratio for SPLIT transactions", async () => {
        service.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-28"
        );

        service.createSplit(
            portfolioId,
            securityId,
            2,
            1,
            "2026-09-29"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual([
            expect.objectContaining({
                portfolio_id: portfolioId,
                security_id: securityId,
                security_name: "Route Security",
                isin: "INE000A01011",
                type: "SPLIT",
                quantity: null,
                price: null,
                split_numerator: 2,
                split_denominator: 1,
                transaction_date: "2026-09-29",
            }),
            expect.objectContaining({
                type: "BUY",
                transaction_date: "2026-09-28",
            }),
        ]);
    });

    it("filters portfolio transactions by date range", async () => {
        service.create(
            portfolioId,
            securityId,
            "BUY",
            5,
            100,
            "2026-10-01"
        );

        service.create(
            portfolioId,
            securityId,
            "BUY",
            7,
            110,
            "2026-10-05"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions?from=2026-10-02&to=2026-10-05`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    quantity: 7,
                    transaction_date: "2026-10-05",
                }),
            ])
        );

        expect(response.json()).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    quantity: 5,
                    transaction_date: "2026-10-01",
                }),
            ])
        );
    });

    it("rejects an invalid transaction date range", async () => {
        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions?from=2026-10-10&to=2026-10-05`,
        });

        expect(response.statusCode).toBe(400);

        expect(response.json()).toEqual({
            error: "Invalid date range",
        });
    });

    it("returns transactions for a specific security in a portfolio", async () => {
        service.create(
            portfolioId,
            securityId,
            "BUY",
            8,
            100,
            "2026-10-01"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/securities/${securityId}/transactions`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    portfolio_id: portfolioId,
                    security_id: securityId,
                    type: "BUY",
                    quantity: 8,
                    price: 100,
                    transaction_date: "2026-10-01",
                }),
            ])
        );
    });

    it("filters security transactions by date range", async () => {
        service.create(
            portfolioId,
            securityId,
            "BUY",
            6,
            100,
            "2026-10-01"
        );

        service.create(
            portfolioId,
            securityId,
            "BUY",
            9,
            110,
            "2026-10-05"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/securities/${securityId}/transactions?from=2026-10-02&to=2026-10-05`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    quantity: 9,
                    transaction_date: "2026-10-05",
                }),
            ])
        );

        expect(response.json()).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    quantity: 6,
                    transaction_date: "2026-10-01",
                }),
            ])
        );
    });


    it("filters portfolio transactions by date range and returns them in descending order", async () => {
        // Before the from boundary: excluded.
        service.create(
            portfolioId,
            securityId,
            "BUY",
            2,
            90,
            "2026-09-30"
        );

        // On the from boundary: included.
        const fromBoundaryTransaction = service.create(
            portfolioId,
            securityId,
            "BUY",
            5,
            100,
            "2026-10-02"
        ) as { id: number };

        // Same date as the from boundary: included.
        const sameDateTransaction = service.create(
            portfolioId,
            securityId,
            "BUY",
            6,
            105,
            "2026-10-02"
        ) as { id: number };

        // On the to boundary: included.
        const toBoundaryTransaction = service.create(
            portfolioId,
            securityId,
            "BUY",
            7,
            110,
            "2026-10-05"
        ) as { id: number };

        // After the to boundary: excluded.
        service.create(
            portfolioId,
            securityId,
            "BUY",
            8,
            115,
            "2026-10-06"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions?from=2026-10-02&to=2026-10-05`,
        });

        expect(response.statusCode).toBe(200);

        const transactions = response.json();

        expect(transactions).toHaveLength(3);

        // Both date boundaries are inclusive.
        expect(
            transactions.map((transaction: { id: number }) => transaction.id)
        ).toEqual([
            toBoundaryTransaction.id,
            sameDateTransaction.id,
            fromBoundaryTransaction.id,
        ]);

        // Verify date DESC, then ID DESC ordering.
        expect(
            transactions.map(
                (transaction: {
                    transaction_date: string;
                    quantity: number;
                }) => ({
                    transaction_date: transaction.transaction_date,
                    quantity: transaction.quantity,
                })
            )
        ).toEqual([
            {
                transaction_date: "2026-10-05",
                quantity: 7,
            },
            {
                transaction_date: "2026-10-02",
                quantity: 6,
            },
            {
                transaction_date: "2026-10-02",
                quantity: 5,
            },
        ]);
    });


    it("rejects an invalid security transaction date range", async () => {
        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/securities/${securityId}/transactions?from=2026-10-10&to=2026-10-05`,
        });

        expect(response.statusCode).toBe(400);

        expect(response.json()).toEqual({
            error: "Invalid date range",
        });
    });
    it("returns the holding for a security as of a date", async () => {
        const isolatedPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(userId, "Holding As Of Portfolio").lastInsertRowid
        );

        service.create(
            isolatedPortfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-10-01"
        );

        service.create(
            isolatedPortfolioId,
            securityId,
            "SELL",
            3,
            120,
            "2026-10-05"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${isolatedPortfolioId}/securities/${securityId}/holding?asOf=2026-10-03`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual({
            portfolio_id: isolatedPortfolioId,
            security_id: securityId,
            as_of: "2026-10-03",
            quantity: 10,
        });
    });

    it("returns the holding change for a security between two dates", async () => {
        const isolatedPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(userId, "Holding Change Portfolio").lastInsertRowid
        );

        service.create(
            isolatedPortfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-10-01"
        );

        service.create(
            isolatedPortfolioId,
            securityId,
            "BUY",
            5,
            110,
            "2026-10-05"
        );

        service.create(
            isolatedPortfolioId,
            securityId,
            "SELL",
            3,
            120,
            "2026-10-08"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${isolatedPortfolioId}/securities/${securityId}/holding/change?from=2026-10-02&to=2026-10-08`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual({
            portfolio_id: isolatedPortfolioId,
            security_id: securityId,
            from: "2026-10-02",
            to: "2026-10-08",
            quantity_change: 2,
        });
    });

    it("returns securities held in a portfolio as of a date", async () => {
        const isolatedPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(userId, "Securities As Of Portfolio").lastInsertRowid
        );

        const secondSecurityId = Number(
            db.prepare(`
            INSERT INTO securities (name)
            VALUES (?)
        `).run("Second Route Security").lastInsertRowid
        );

        service.create(
            isolatedPortfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-10-01"
        );

        service.create(
            isolatedPortfolioId,
            secondSecurityId,
            "BUY",
            5,
            200,
            "2026-10-05"
        );

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${isolatedPortfolioId}/securities?asOf=2026-10-03`,
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual([
            {
                security_id: securityId,
                quantity: 10,
            },
        ]);
    });

    it("prevents a user from creating a transaction in another user's portfolio", async () => {
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Unauthorized Writer", "unauthorized-writer@example.com");

        const otherUserId = Number(result.lastInsertRowid);

        const response = await injectAuthenticated(
            {
                method: "POST",
                url: "/api/transactions",
                payload: {
                    portfolioId,
                    securityId,
                    type: "BUY",
                    quantity: 5,
                    price: 100,
                    transactionDate: "2026-10-17",
                },
            },
            otherUserId
        );

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            error: "Portfolio not found",
        });
    });

    it("prevents a user from retrieving another user's portfolio transactions", async () => {
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Other Portfolio User", "other-portfolio@example.com");

        const otherUserId = Number(result.lastInsertRowid);

        const response = await injectAuthenticated(
            {
                method: "GET",
                url: `/api/portfolios/${portfolioId}/transactions`,
            },
            otherUserId
        );

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            error: "Portfolio not found",
        });
    });

    it("prevents a user from retrieving another user's portfolio holding", async () => {
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Other Holding User", "other-holding@example.com");

        const otherUserId = Number(result.lastInsertRowid);

        const response = await injectAuthenticated(
            {
                method: "GET",
                url: `/api/portfolios/${portfolioId}/securities/${securityId}/holding?asOf=2026-10-01`,
            },
            otherUserId
        );

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            error: "Portfolio not found",
        });
    });

    it("prevents a user from retrieving another user's portfolio holding changes between 2 dates", async () => {
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Other Holding User 2", "other-holding2@example.com");

        const otherUserId = Number(result.lastInsertRowid);

        const response = await injectAuthenticated(
            {
                method: "GET",
                url: `/api/portfolios/${portfolioId}/securities/${securityId}/holding/change?from=2026-09-01&to=2026-09-30`,
            },
            otherUserId
        );

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            error: "Portfolio not found",
        });
    });

    // Additional tests for other routes can be added here
    it("prevents a user from retrieving another user's portfolio security transactions", async () => {
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Other Transactions User", "other-transactions@example.com");

        const otherUserId = Number(result.lastInsertRowid);

        const response = await injectAuthenticated(
            {
                method: "GET",
                url: `/api/portfolios/${portfolioId}/securities/${securityId}/transactions`,
            },
            otherUserId
        );

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            error: "Portfolio not found",
        });
    });
    //GET /api/portfolios/:portfolioId/securities?asOf=2026-10-01
    it("prevents a user from retrieving another user's portfolio securities as of a specific date", async () => {
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Other Securities User", "other-securities@example.com");

        const otherUserId = Number(result.lastInsertRowid);

        const response = await injectAuthenticated(
            {
                method: "GET",
                url: `/api/portfolios/${portfolioId}/securities?asOf=2026-10-01`,
            },
            otherUserId
        );

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            error: "Portfolio not found",
        });
    });


    it("rejects an unauthenticated CSV import", async () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
        ].join("\n");

        const response = await app.inject({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual({
            error: "Authentication required",
        });
        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 0 });
    });



    it("prevents a user from importing transactions into another user's portfolio", async () => {
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Other Import User", "other-import@example.com");

        const otherUserId = Number(result.lastInsertRowid);
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
        ].join("\n");

        const response = await injectAuthenticated(
            {
                method: "POST",
                url: `/api/portfolios/${portfolioId}/transactions/import`,
                payload: { csv },
            },
            otherUserId
        );

        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            error: "Portfolio not found",
        });
        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 0 });
    });

    it("allows an authorized user to import valid CSV through the API", async () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
            `2026-10-03,${securityId},BUY,5,2550`,
        ].join("\n");

        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(201);

        expect(response.json()).toMatchObject({
            importedCount: 2,
        });

        const transactions = (
            db.prepare(`
    SELECT id, security_id, type, quantity, price, transaction_date
    FROM transactions
    WHERE portfolio_id = ?
    ORDER BY transaction_date, id
  `).all(portfolioId) as {
                id: number;
                security_id: number;
                type: string;
                quantity: number;
                price: number | null;
                transaction_date: string;
            }[]
        );

        expect(
            transactions.map(
                ({ security_id, type, quantity, price, transaction_date }) => ({
                    security_id,
                    type,
                    quantity,
                    price,
                    transaction_date,
                })
            )
        ).toEqual([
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



        const holding = db.prepare(`
        SELECT quantity
        FROM holdings
        WHERE portfolio_id = ? AND security_id = ?
    `).get(portfolioId, securityId);

        expect(holding).toEqual({ quantity: 15 });
    });

    it("returns 409 when the same CSV is imported twice through the API", async () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
        ].join("\n");

        // First import should succeed.
        const firstResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import`,
            payload: { csv },
        });

        expect(firstResponse.statusCode).toBe(201);
        expect(firstResponse.json()).toEqual({ importedCount: 1 });

        // Capture persisted state after the successful import.
        const transactionsBefore = db.prepare(`
        SELECT id, type, quantity
        FROM transactions
        WHERE portfolio_id = ?
        ORDER BY id
    `).all(portfolioId);

        const holdingBefore = db.prepare(`
        SELECT quantity
        FROM holdings
        WHERE portfolio_id = ? AND security_id = ?
    `).get(portfolioId, securityId);

        const importHistoryBefore = db.prepare(`
        SELECT id, content_hash
        FROM transaction_imports
        WHERE user_id = ? AND portfolio_id = ?
    `).all(userId, portfolioId);

        // Submitting identical content to the same portfolio must be rejected.
        const duplicateResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import`,
            payload: { csv },
        });

        expect(duplicateResponse.statusCode).toBe(409);
        expect(duplicateResponse.json()).toEqual({
            error: "CSV file has already been imported",
        });

        // The duplicate request must not change persisted state.
        expect(
            db.prepare(`
            SELECT id, type, quantity
            FROM transactions
            WHERE portfolio_id = ?
            ORDER BY id
        `).all(portfolioId)
        ).toEqual(transactionsBefore);

        expect(
            db.prepare(`
            SELECT quantity
            FROM holdings
            WHERE portfolio_id = ? AND security_id = ?
        `).get(portfolioId, securityId)
        ).toEqual(holdingBefore);

        expect(
            db.prepare(`
            SELECT id, content_hash
            FROM transaction_imports
            WHERE user_id = ? AND portfolio_id = ?
        `).all(userId, portfolioId)
        ).toEqual(importHistoryBefore);
    });

    it("returns 400 when CSV syntax is malformed", async () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `"2026-10-01,${securityId},BUY,10,2500`,
        ].join("\n");

        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(400);

        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 0 });
    });

    it("returns 400 when a CSV row contains an invalid transaction date", async () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-02-30,${securityId},BUY,10,2500`,
        ].join("\n");

        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            error: "Invalid CSV row 2: transactionDate must be a valid YYYY-MM-DD date",
        });

        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 0 });
    });

    it("returns 409 and rolls back an import when a SELL exceeds the holding", async () => {
        service.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-09-29"
        );

        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,5,110`,
            `2026-10-02,${securityId},SELL,16,120`,
        ].join("\n");

        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(409);
        expect(response.json()).toEqual({
            error: "Insufficient holding",
        });

        const transactions = db.prepare(`
        SELECT type, quantity
        FROM transactions
        WHERE portfolio_id = ?
        ORDER BY transaction_date, id
    `).all(portfolioId);

        expect(transactions).toEqual([
            { type: "BUY", quantity: 10 },
        ]);

        const holding = db.prepare(`
    SELECT quantity
    FROM holdings
    WHERE portfolio_id = ? AND security_id = ?
`).get(portfolioId, securityId);

        expect(holding).toEqual({ quantity: 10 });
    });

    it("returns 500 when CSV import fails unexpectedly", async () => {
        const csv = [
            "transactionDate,securityId,type,quantity,price",
            `2026-10-01,${securityId},BUY,10,2500`,
        ].join("\n");

        const importSpy = vi
            .spyOn(importService, "importCsv")
            .mockImplementation(() => {
                throw new Error("Unexpected database failure");
            });

        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(500);
        expect(response.json()).not.toHaveProperty(
            "error",
            "Unexpected database failure"
        );

        importSpy.mockRestore();
    });

    it.each([
        new Error("Unexpected database failure"),
        "Unexpected non-Error failure",
    ])("logs unexpected staging failures and returns a generic 500", async (error) => {
        const logError = vi.fn();
        app.addHook("onRequest", async (request) => {
            vi.spyOn(request.log, "error").mockImplementation(logError);
        });
        vi.spyOn(importService, "stageCsv").mockImplementation(() => {
            throw error;
        });

        try {
            const response = await injectAuthenticated({
                method: "POST",
                url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
                payload: { csv: "test CSV" },
            });

            expect(response.statusCode).toBe(500);
            expect(response.json()).toEqual({ error: "Internal server error" });
            expect(logError).toHaveBeenCalledWith(
                { err: error },
                "CSV transaction staging failed"
            );
            expectNoImportState();
        } finally {
            vi.restoreAllMocks();
        }
    });

    it("stages valid CSV through the API without creating transactions", async () => {
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
        ]);

        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(201);

        expect(response.json()).toMatchObject({
            batchId: expect.any(Number),
            status: "STAGED",
            stagedCount: 1,
        });

        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 0 });

        expect(
            db.prepare("SELECT COUNT(*) AS count FROM holdings").get()
        ).toEqual({ count: 0 });
    });

    it("returns 409 when the same CSV is staged twice without changing persisted state", async () => {
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
        ]);

        const firstResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(firstResponse.statusCode).toBe(201);
        const { batchId } = firstResponse.json() as { batchId: number };

        const batchesBefore = db.prepare(`
            SELECT id, status, portfolio_id
            FROM transaction_import_batches
            WHERE portfolio_id = ?
            ORDER BY id
        `).all(portfolioId);
        const itemsBefore = db.prepare(`
            SELECT id, batch_id, classification
            FROM transaction_import_batch_items
            WHERE batch_id = ?
            ORDER BY id
        `).all(batchId);

        const duplicateResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(duplicateResponse.statusCode).toBe(409);
        expect(duplicateResponse.json()).toMatchObject({
            error: "CSV file has already been imported or staged",
        });

        expect(db.prepare(`
            SELECT id, status, portfolio_id
            FROM transaction_import_batches
            WHERE portfolio_id = ?
            ORDER BY id
        `).all(portfolioId)).toEqual(batchesBefore);
        expect(db.prepare(`
            SELECT id, batch_id, classification
            FROM transaction_import_batch_items
            WHERE batch_id = ?
            ORDER BY id
        `).all(batchId)).toEqual(itemsBefore);
        expect(db.prepare("SELECT COUNT(*) AS count FROM transactions").get())
            .toEqual({ count: 0 });
        expect(db.prepare("SELECT COUNT(*) AS count FROM holdings").get())
            .toEqual({ count: 0 });
        expect(db.prepare("SELECT COUNT(*) AS count FROM transaction_imports").get())
            .toEqual({ count: 0 });
    });

    it("retrieves staged batch details and items through the API", async () => {
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
            {
                date: "2026-10-05",
                type: "BUY",
                quantity: 5,
                price: 2600,
                sourceRowNumber: 22,
            },
        ]);

        // Arrange: stage the CSV first
        const stageResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(stageResponse.statusCode).toBe(201);

        const { batchId } = stageResponse.json() as {
            batchId: number;
        };

        // Act: retrieve the staged batch for preview
        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}`,
        });

        // Assert
        expect(response.statusCode).toBe(200);

        const body = response.json();

        expect(body.batch).toMatchObject({
            id: batchId,
            status: "STAGED",
            portfolio_id: portfolioId,
        });

        expect(body.items).toHaveLength(2);

        expect(body.items[0]).toMatchObject({
            transaction_date: "2026-10-01",
            security_id: securityId,
            security_name: "Route Security",
            asset_type: "EQUITY",
            isin: "INE000A01011",
            type: "BUY",
            quantity: 10,
            price: 2500,
        });

        expect(body.items[1]).toMatchObject({
            transaction_date: "2026-10-05",
            security_id: securityId,
            type: "BUY",
            quantity: 5,
            price: 2600,
        });

        // Preview must not create actual transactions
        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 0 });
    });

    it("does not expose a batch through another portfolio owned by the same user", async () => {
        const csv = createZerodhaCsv([{
            date: "2026-10-01",
            type: "BUY",
            quantity: 10,
            price: 2500,
            sourceRowNumber: 14,
        }]);
        const stageResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });
        expect(stageResponse.statusCode).toBe(201);
        const { batchId } = stageResponse.json() as { batchId: number };

        const otherPortfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(userId, "Second Owned Portfolio").lastInsertRowid);

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${otherPortfolioId}/transactions/import/batches/${batchId}`,
        });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({ error: "Import batch not found" });
    });

    it("rejects applying a batch containing rows that require review with HTTP 409", async () => {
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
        ]).replace("trade-1,order-1", ",order-1");

        const stageResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(stageResponse.statusCode).toBe(201);
        const { batchId } = stageResponse.json() as { batchId: number };

        const reviewResponse = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}`,
        });
        expect(reviewResponse.statusCode).toBe(200);
        expect(reviewResponse.json().items[0].classification).toBe("REVIEW_REQUIRED");

        const applyResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}/apply`,
        });

        expect(applyResponse.statusCode).toBe(409);
        expect(applyResponse.json()).toMatchObject({
            error: "Import batch contains identity conflicts or rows requiring review",
        });
        expect(db.prepare("SELECT COUNT(*) AS count FROM transactions").get()).toEqual({ count: 0 });
    });

    it("rejects applying a batch containing an identity conflict with HTTP 409", async () => {
        const originalCsv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
        ]);
        const conflictingCsv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 12,
                price: 2500,
                sourceRowNumber: 14,
            },
        ]);

        const originalStage = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv: originalCsv },
        });
        expect(originalStage.statusCode).toBe(201);

        const conflictStage = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv: conflictingCsv },
        });
        expect(conflictStage.statusCode).toBe(201);
        const { batchId } = conflictStage.json() as { batchId: number };

        const reviewResponse = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}`,
        });
        expect(reviewResponse.statusCode).toBe(200);
        expect(reviewResponse.json().items[0].classification).toBe("IDENTITY_CONFLICT");

        const applyResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}/apply`,
        });

        expect(applyResponse.statusCode).toBe(409);
        expect(applyResponse.json()).toMatchObject({
            error: "Import batch contains identity conflicts or rows requiring review",
        });
        expect(db.prepare("SELECT COUNT(*) AS count FROM transactions").get()).toEqual({ count: 0 });
    });

    it("does not allow a user to retrieve another user's staged batch", async () => {
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Other Import User", "other-import@example.com");

        const otherUserId = Number(result.lastInsertRowid);
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
        ]);

        // Stage a batch as the portfolio owner.
        const stageResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(stageResponse.statusCode).toBe(201);

        const { batchId } = stageResponse.json() as {
            batchId: number;
        };

        // Attempt to retrieve it as a different authenticated user.
        const response = await injectAuthenticated(
            {
                method: "GET",
                url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}`,
            },
            otherUserId
        );

        expect(response.statusCode).toBe(404);

        expect(response.json()).toMatchObject({
            error: "Portfolio not found",
        });
    });

    it("applies a staged batch and marks it as APPLIED", async () => {
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
            {
                date: "2026-10-05",
                type: "BUY",
                quantity: 5,
                price: 2600,
                sourceRowNumber: 22,
            },
        ]);

        const stageResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(stageResponse.statusCode).toBe(201);

        const { batchId } = stageResponse.json() as {
            batchId: number;
        };

        const applyResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}/apply`,
        });

        expect(applyResponse.statusCode).toBe(200);
    });


    it("rejects applying an already-applied staged batch", async () => {
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
            {
                date: "2026-10-05",
                type: "BUY",
                quantity: 5,
                price: 2600,
                sourceRowNumber: 22,
            },
        ]);

        // Arrange: stage the CSV
        const stageResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(stageResponse.statusCode).toBe(201);

        const { batchId } = stageResponse.json() as {
            batchId: number;
        };

        // Act: apply the staged batch for the first time
        const firstApplyResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}/apply`,
        });

        expect(firstApplyResponse.statusCode).toBe(200);
        expect(firstApplyResponse.json()).toEqual({
            status: "APPLIED",
            importedCount: 2,
        });

        // Act: attempt to apply the same batch again
        const secondApplyResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}/apply`,
        });

        // Assert: reject the duplicate application
        expect(secondApplyResponse.statusCode).toBe(409);
        expect(secondApplyResponse.json()).toMatchObject({
            error: "Import batch is not in STAGED status",
        });

        // Assert: no duplicate transactions were created
        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 2 });
    });


    it("applies a staged batch only once when two apply requests arrive concurrently", async () => {
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
        ]);

        const stageResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(stageResponse.statusCode).toBe(201);

        const { batchId } = stageResponse.json() as {
            batchId: number;
        };

        const applyUrl =
            `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}/apply`;

        const [firstResponse, secondResponse] = await Promise.all([
            injectAuthenticated({
                method: "POST",
                url: applyUrl,
            }),
            injectAuthenticated({
                method: "POST",
                url: applyUrl,
            }),
        ]);

        expect([
            firstResponse.statusCode,
            secondResponse.statusCode,
        ].sort()).toEqual([200, 409]);

        expect(
            db.prepare(`
            SELECT status
            FROM transaction_import_batches
            WHERE id = ?
        `).get(batchId)
        ).toEqual({ status: "APPLIED" });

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

        expect(
            db.prepare(`
            SELECT COUNT(*) AS count
            FROM transaction_imports
            WHERE portfolio_id = ?
        `).get(portfolioId)
        ).toEqual({ count: 1 });
    });



    it("does not allow another user to apply a staged batch", async () => {
        // Arrange: create another user
        const result = db.prepare(`
        INSERT INTO users (name, email)
        VALUES (?, ?)
    `).run("Other Import User", "other-import@example.com");

        const otherUserId = Number(result.lastInsertRowid);

        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 10,
                price: 2500,
                sourceRowNumber: 14,
            },
        ]);

        // Stage a batch as the portfolio owner (User A)
        const stageResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(stageResponse.statusCode).toBe(201);

        const { batchId } = stageResponse.json() as {
            batchId: number;
        };

        // Act: User B attempts to apply User A's batch
        const applyResponse = await injectAuthenticated(
            {
                method: "POST",
                url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}/apply`,
            },
            otherUserId
        );

        // Assert: access is denied
        expect(applyResponse.statusCode).toBe(404);
        expect(applyResponse.json()).toMatchObject({
            error: "Portfolio not found",
        });

        // Assert: no transactions were created
        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 0 });
    });

    it("rejects applying a staged batch with an invalid batch ID", async () => {
        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/abc/apply`,
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
            error: "Invalid portfolio or batch ID",
        });

        // No transactions should be created
        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 0 });
    });

    it("returns 409 and preserves a staged batch when application fails due to insufficient holdings", async () => {
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 5,
                price: 110,
                sourceRowNumber: 14,
            },
            {
                date: "2026-10-02",
                type: "SELL",
                quantity: 6,
                price: 120,
                sourceRowNumber: 22,
            },
        ]);

        // Arrange: stage a batch whose second transaction cannot be applied.
        const stageResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(stageResponse.statusCode).toBe(201);

        const { batchId } = stageResponse.json() as {
            batchId: number;
        };

        // Act: attempt to apply the staged batch.
        const applyResponse = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}/apply`,
        });

        // Assert: domain failure is reported as a conflict.
        expect(applyResponse.statusCode).toBe(409);
        expect(applyResponse.json()).toEqual({
            error: "Insufficient holding",
        });

        // No partial financial state should persist.
        expect(
            db.prepare(
                "SELECT COUNT(*) AS count FROM transactions WHERE portfolio_id = ?"
            ).get(portfolioId)
        ).toEqual({ count: 0 });

        expect(
            db.prepare(
                "SELECT COUNT(*) AS count FROM holdings WHERE portfolio_id = ?"
            ).get(portfolioId)
        ).toEqual({ count: 0 });

        expect(
            db.prepare(
                "SELECT COUNT(*) AS count FROM transaction_imports WHERE portfolio_id = ?"
            ).get(portfolioId)
        ).toEqual({ count: 0 });

        // The batch remains retryable, with its staged items intact.
        const batch = db.prepare(
            "SELECT status, applied_at FROM transaction_import_batches WHERE id = ?"
        ).get(batchId);

        expect(batch).toEqual({
            status: "STAGED",
            applied_at: null,
        });

        expect(
            db.prepare(
                "SELECT COUNT(*) AS count FROM transaction_import_batch_items WHERE batch_id = ?"
            ).get(batchId)
        ).toEqual({ count: 2 });
    });

    it("returns aggregated mutual-fund validation errors when staging CSV", async () => {
        const csv = createZerodhaCsv([
            {
                date: "2026-10-01",
                type: "BUY",
                quantity: 0,
                price: 2500,
                sourceRowNumber: 14,
            },
            {
                date: "2026-10-05",
                type: "BUY",
                quantity: 5,
                price: 2600,
                sourceRowNumber: 22,
                validationFlag: "INVALID_FLAG",
            },
        ]);

        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(400);

        expect(response.json()).toEqual({
            error: {
                code: "IMPORT_VALIDATION_FAILED",
                message: "The uploaded report contains validation errors.",
                details: {
                    errors: expect.arrayContaining([
                        {
                            rowNumber: 2,
                            message: "Invalid quantity",
                        },
                        {
                            rowNumber: 2,
                            message: "Invalid signed_units",
                        },
                        {
                            rowNumber: 3,
                            message: "Invalid validation_flag",
                        },
                    ]),
                },
            },
        });

        // Validation failure must not persist any import or financial state.
        expect(
            db.prepare(
                "SELECT COUNT(*) AS count FROM transaction_import_batches"
            ).get()
        ).toEqual({ count: 0 });

        expect(
            db.prepare(
                "SELECT COUNT(*) AS count FROM transaction_import_batch_items"
            ).get()
        ).toEqual({ count: 0 });

        expect(
            db.prepare(
                "SELECT COUNT(*) AS count FROM transactions"
            ).get()
        ).toEqual({ count: 0 });

        expect(
            db.prepare(
                "SELECT COUNT(*) AS count FROM holdings"
            ).get()
        ).toEqual({ count: 0 });

        expect(
            db.prepare(
                "SELECT COUNT(*) AS count FROM transaction_imports"
            ).get()
        ).toEqual({ count: 0 });
    });

    it("returns a structured validation error when a required header is missing", async () => {
        const csv = ZERODHA_CSV_HEADER.split(",")
            .filter(header => header !== "signed_units")
            .join(",");

        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            error: {
                code: "IMPORT_VALIDATION_FAILED",
                message: "The uploaded report contains validation errors.",
                details: {
                    errors: [{
                        rowNumber: 1,
                        message: "Missing required headers: signed_units",
                    }],
                },
            },
        });
        expectNoImportState();
    });

    it("returns a structured validation error when a header is duplicated", async () => {
        const csv = `${ZERODHA_CSV_HEADER},symbol`;
        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            error: {
                code: "IMPORT_VALIDATION_FAILED",
                message: "The uploaded report contains validation errors.",
                details: {
                    errors: [{
                        rowNumber: 1,
                        message: "Duplicate CSV header: symbol",
                    }],
                },
            },
        });
        expectNoImportState();
    });

    it("preserves the parser line number for malformed CSV syntax", async () => {
        const csv = [
            createZerodhaCsv([
                {
                    date: "2026-10-01",
                    type: "BUY",
                    quantity: 5,
                    price: 110,
                    sourceRowNumber: 14,
                },
            ]),
            '"unterminated CSV record',
        ].join("\n");

        const response = await injectAuthenticated({
            method: "POST",
            url: `/api/portfolios/${portfolioId}/transactions/import/stage`,
            payload: { csv },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
            error: {
                code: "IMPORT_VALIDATION_FAILED",
                message: "The uploaded report contains validation errors.",
                details: {
                    errors: [{
                        rowNumber: 3,
                        message: "Malformed CSV syntax",
                    }],
                },
            },
        });
        expectNoImportState();
    });



    it("lists all import batches for the authenticated portfolio in newest-first order", async () => {
        const first = importService.stageCsv(userId, portfolioId, createZerodhaCsv([
            { date: "2026-10-01", type: "BUY", quantity: 10, price: 100, sourceRowNumber: 2 },
        ])).batch;
        const second = importService.stageCsv(userId, portfolioId, createZerodhaCsv([
            { date: "2026-10-02", type: "BUY", quantity: 11, price: 100, sourceRowNumber: 2 },
        ])).batch;
        const third = importService.stageCsv(userId, portfolioId, createZerodhaCsv([
            { date: "2026-10-03", type: "BUY", quantity: 12, price: 100, sourceRowNumber: 2 },
        ])).batch;

        db.prepare("UPDATE transaction_import_batches SET status = 'APPLIED' WHERE id = ?").run(second.id);
        db.prepare("UPDATE transaction_import_batches SET status = 'REJECTED' WHERE id = ?").run(third.id);

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches`,
        });

        expect(response.statusCode).toBe(200);
        expect(response.json().batches).toHaveLength(3);
        expect(response.json().batches.map((batch: { id: number }) => batch.id)).toEqual([
            third.id, second.id, first.id,
        ]);
        expect(response.json().batches.map((batch: { status: string }) => batch.status)).toEqual([
            "REJECTED", "APPLIED", "STAGED",
        ]);
        expect(
            db.prepare("SELECT COUNT(*) AS count FROM transactions").get()
        ).toEqual({ count: 0 });
        expect(
            db.prepare("SELECT COUNT(*) AS count FROM holdings").get()
        ).toEqual({ count: 0 });
    });

    it("does not list batches belonging to another user's portfolio", async () => {
        const otherUserId = Number(db.prepare(`
            INSERT INTO users (name, email) VALUES (?, ?)
        `).run("Other Route User", "other-route@example.com").lastInsertRowid);
        const otherPortfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (?, ?)
        `).run(otherUserId, "Other Portfolio").lastInsertRowid);

        importService.stageCsv(userId, portfolioId, createZerodhaCsv([
            { date: "2026-10-01", type: "BUY", quantity: 10, price: 100, sourceRowNumber: 2 },
        ]));
        importService.stageCsv(otherUserId, otherPortfolioId, createZerodhaCsv([
            { date: "2026-10-02", type: "BUY", quantity: 11, price: 100, sourceRowNumber: 2 },
        ]));

        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches`,
        });

        expect(response.statusCode).toBe(200);
        expect(response.json().batches).toHaveLength(1);
        expect(response.json().batches[0].user_id).toBe(userId);
        expect(response.json().batches[0].portfolio_id).toBe(portfolioId);
    });

    it("requires authentication to list import batches", async () => {
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches`,
        });

        expect(response.statusCode).toBe(401);
        expect(response.json()).toEqual({ error: "Authentication required" });
    });

    it("returns an empty batch list when the portfolio has no imports", async () => {
        const response = await injectAuthenticated({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/transactions/import/batches`,
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ batches: [] });
    });

});
