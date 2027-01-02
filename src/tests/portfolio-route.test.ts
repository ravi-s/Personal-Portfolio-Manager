import Fastify, { type FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MarketPriceService } from "../services/market-price.js";
import { InvestmentEventService } from "../services/investment-event.js";
import { InvestmentEventRepository } from "../repositories/investment-event.js";
import { DividendService } from "../services/dividend.js";

import { portfolioRoutes } from "../routes/portfolio.js";
import { runMigrations } from "../db/migration-runner.ts";
import { PortfolioService } from "../services/portfolio.js";
import { TransactionService } from "../services/transaction.ts";
import { PortfolioPerformanceService } from "../services/portfolio-performance.js";
import {
    NseEquityFreshnessPolicy,
    type PriceResolutionDependencies,
    type TradingCalendar,
} from "../services/price-resolver.js";
import { WeekdayTradingCalendar } from "../services/weekday-trading-calendar.js";

import cookie from "@fastify/cookie";
import { SessionService } from "../services/session.js";
import { SessionRepository } from "../repositories/session.js";

describe("Portfolio routes", () => {
    let app: FastifyInstance;
    let db: Database.Database;
    let portfolioService: PortfolioService;
    let transactionService: TransactionService;
    let marketPriceService: MarketPriceService;
    let sessionService: SessionService;
    let performanceService: PortfolioPerformanceService;

    let portfolioId: number;
    let otherUserPortfolioId: number;
    let securityId: number;
    let listingId: number;

    beforeAll(async () => {
        db = new Database(":memory:");
        db.pragma("foreign_keys = ON");

        runMigrations(db);

        db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("Portfolio Route User", "portfolio-route@example.com");

        const otherUserId = Number(
            db.prepare(`
                INSERT INTO users (name, email)
                VALUES (?, ?)
            `).run("Other Portfolio User", "other-portfolio-route@example.com")
                .lastInsertRowid
        );

        portfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `).run(1, "Portfolio Route Test").lastInsertRowid
        );
        otherUserPortfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `).run(otherUserId, "Other User Portfolio").lastInsertRowid
        );
        securityId = Number(
            db.prepare(`
                INSERT INTO securities (name)
                VALUES (?)
            `).run("Test Security").lastInsertRowid
        );
        listingId = Number(
            db.prepare(`
                INSERT INTO listings (security_id, exchange_id, symbol)
                VALUES (?, 1, 'Test Security')
            `).run(securityId).lastInsertRowid
        );
        transactionService = new TransactionService(db);
        marketPriceService = new MarketPriceService(db);
        sessionService = new SessionService(
            new SessionRepository(db),
        );

        transactionService.create(
            portfolioId,
            Number(securityId),
            "BUY",
            100,
            2500,
            "2026-09-22"
        );
        marketPriceService.create(
            "NSE",
            "Test Security",
            "2026-09-23",
            2650
        );

        portfolioService = new PortfolioService(db, {
            equityFreshnessPolicy: new NseEquityFreshnessPolicy(),
            tradingCalendar: new WeekdayTradingCalendar(),
        });

        const investmentEventService = new InvestmentEventService(
            new InvestmentEventRepository(db),
            transactionService,
            new DividendService(),
        );
        performanceService = new PortfolioPerformanceService();


        app = Fastify();

        await app.register(cookie);

        await app.register(portfolioRoutes, {
            portfolioService,
            transactionService,
            investmentEventService,
            sessionService,
            performanceService,
        });
    });

    async function authenticatedCookie(userId = 1): Promise<string> {
        const session = sessionService.createSession(userId);
        return `session=${session.token}`;
    }

    function createFreshnessPortfolio(name: string): number {
        const portfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run(name).lastInsertRowid);
        const securityId = Number(db.prepare(`
            INSERT INTO securities (name, asset_type)
            VALUES (?, 'EQUITY')
        `).run(`${name} security`).lastInsertRowid);
        const symbol = `FRESHNESS_${portfolioId}`;

        db.prepare(`
            INSERT INTO listings (security_id, exchange_id, symbol)
            VALUES (?, 1, ?)
        `).run(securityId, symbol);
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            10,
            100,
            "2026-06-12"
        );
        marketPriceService.create(
            "NSE",
            symbol,
            "2026-06-12",
            125
        );

        return portfolioId;
    }

    function createJune2026Calendar(): TradingCalendar {
        return {
            latestTradingDayOnOrBefore(date) {
                if (date >= "2026-06-15") {
                    return "2026-06-15";
                }
                if (date >= "2026-06-12") {
                    return "2026-06-12";
                }
                throw new Error(`No trading day found on or before ${date}`);
            },
        };
    }

    async function requestValuationWithoutPortfolioService(
        name: string,
        priceResolutionDependencies: PriceResolutionDependencies
    ) {
        const testPortfolioId = createFreshnessPortfolio(name);
        const testApp = Fastify();

        try {
            await testApp.register(cookie);
            await testApp.register(portfolioRoutes, {
                database: db,
                priceResolutionDependencies,
                sessionService,
            });

            return await testApp.inject({
                method: "GET",
                url: `/api/portfolios/${testPortfolioId}/valuation?date=2026-06-15&exchange=NSE`,
                headers: {
                    cookie: await authenticatedCookie(),
                },
            });
        } finally {
            await testApp.close();
        }
    }

    afterAll(async () => {
        await app.close();
        db.close();
    });

    it("lists only portfolios belonging to the authenticated user", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/portfolios",
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toContainEqual({
            id: portfolioId,
            user_id: 1,
            name: "Portfolio Route Test",
        });
        expect(response.json()).not.toContainEqual(
            expect.objectContaining({ id: otherUserPortfolioId }),
        );
    });

    it("requires authentication to list portfolios", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/portfolios",
        });

        expect(response.statusCode).toBe(401);
    });

    it("rejects an invalid calendar date for portfolio valuation", async () => {
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/valuation?date=2026-02-31&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(400);
    });

    it("returns portfolio valuation as of a date", async () => {
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/valuation?date=2026-09-23&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
            portfolio_id: portfolioId,
            date: "2026-09-23",
            exchange: "NSE",
            positions: [
                {
                    security_id: securityId,
                    security_name: "Test Security",
                    isin: null,
                    asset_type: "EQUITY",
                    listing_id: listingId,
                    quantity: 100,
                    valuation_status: "VALUED",
                    close_price: 2650,
                    price: 2650,
                    price_effective_date: "2026-09-23",
                    market_value: 265000,
                },
            ],
            known_market_value: 265000,
            valuation_status: "COMPLETE",
            total_market_value: 265000,
        });
    });


    it("returns a partial valuation when historical price is unavailable", async () => {
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/valuation?date=2026-09-22&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual({
            portfolio_id: portfolioId,
            date: "2026-09-22",
            exchange: "NSE",
            positions: [
                {
                    security_id: securityId,
                    security_name: "Test Security",
                    isin: null,
                    asset_type: "EQUITY",
                    quantity: 100,
                    valuation_status: "MISSING_PRICE",
                    price: null,
                    price_effective_date: null,
                    market_value: null,
                },
            ],
            known_market_value: 0,
            valuation_status: "PARTIAL",
            total_market_value: null,
        });
    });

    it("includes the security ISIN in priced and unpriced valuation positions", async () => {
        const testPortfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (1, ?)
        `).run("ISIN Valuation").lastInsertRowid);
        const testSecurityId = Number(db.prepare(`
            INSERT INTO securities (name, isin) VALUES (?, ?)
        `).run("ISIN Valuation Security", "INE000A01012").lastInsertRowid);
        db.prepare(`
            INSERT INTO listings (security_id, exchange_id, symbol) VALUES (?, 1, ?)
        `).run(testSecurityId, "ISIN-VALUATION");
        transactionService.create(testPortfolioId, testSecurityId, "BUY", 1, 100, "2026-09-22");
        marketPriceService.create("NSE", "ISIN-VALUATION", "2026-09-23", 110);

        for (const [date, status] of [
            ["2026-09-22", "MISSING_PRICE"],
            ["2026-09-23", "VALUED"],
        ]) {
            const response = await app.inject({
                method: "GET",
                url: `/api/portfolios/${testPortfolioId}/valuation?date=${date}&exchange=NSE`,
                headers: { cookie: await authenticatedCookie() },
            });

            expect(response.statusCode).toBe(200);
            expect(response.json().positions).toEqual([
                expect.objectContaining({ isin: "INE000A01012", valuation_status: status }),
            ]);
        }
    });

    it("returns zero valuation when the portfolio has no holdings on the requested date", async () => {
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/valuation?date=2026-09-21&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual({
            portfolio_id: portfolioId,
            date: "2026-09-21",
            exchange: "NSE",
            positions: [],
            known_market_value: 0,
            valuation_status: "COMPLETE",
            total_market_value: 0,
        });
    });

    it("includes transactions on the valuation date but excludes transactions after it", async () => {
        // Existing fixture:
        // BUY 100 on 2026-09-22
        //
        // Add a transaction after the valuation date.
        transactionService.create(
            portfolioId,
            securityId,
            "BUY",
            50,
            2600,
            "2026-09-24"
        );

        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/valuation?date=2026-09-23&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);

        expect(response.json()).toEqual({
            portfolio_id: portfolioId,
            date: "2026-09-23",
            exchange: "NSE",
            positions: [
                {
                    security_id: securityId,
                    security_name: "Test Security",
                    isin: null,
                    asset_type: "EQUITY",
                    listing_id: listingId,
                    quantity: 100,
                    valuation_status: "VALUED",
                    close_price: 2650,
                    price: 2650,
                    price_effective_date: "2026-09-23",
                    market_value: 265000,
                },
            ],
            known_market_value: 265000,
            valuation_status: "COMPLETE",
            total_market_value: 265000,
        });
    });


    it("returns portfolio XIRR using persisted transactions and ending market value", async () => {
        // Arrange: create a separate portfolio for this test.
        const testPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Portfolio XIRR Test").lastInsertRowid
        );

        // Invest ₹250,000 exactly one year before the valuation date.
        transactionService.create(
            testPortfolioId,
            securityId,
            "BUY",
            100,
            2500,
            "2025-09-23"
        );

        // The existing fixture has an NSE closing price of ₹2,650
        // for this security on 2026-09-23.

        // Act
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${testPortfolioId}/performance?date=2026-09-23&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        // Assert
        expect(response.statusCode).toBe(200);

        const body = response.json();

        expect(body).toMatchObject({
            portfolio_id: testPortfolioId,
            date: "2026-09-23",
            exchange: "NSE",
            ending_market_value: 265000,
        });

        // Independent expected return:
        // (₹265,000 / ₹250,000) - 1 = 6% over exactly one year.
        expect(body.xirr).toBeCloseTo(0.06, 6);
    });


    it("rejects portfolio performance when valuation is partial without calculating XIRR", async () => {
        const testPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Portfolio Partial Valuation Performance Test").lastInsertRowid
        );

        // The holding exists, but no market price is available on this date.
        transactionService.create(
            testPortfolioId,
            securityId,
            "BUY",
            10,
            2500,
            "2026-09-22"
        );

        const calculateXirrSpy = vi.spyOn(
            performanceService,
            "calculateXirr"
        );

        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${testPortfolioId}/performance?date=2026-09-22&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(422);

        expect(response.json()).toMatchObject({
            error: "Portfolio valuation is incomplete. XIRR cannot be calculated.",
            valuation: {
                valuation_status: "PARTIAL",
                total_market_value: null,
            },
        });

        expect(calculateXirrSpy).not.toHaveBeenCalled();

        calculateXirrSpy.mockRestore();
    });


    it("calculates portfolio XIRR including SELL proceeds", async () => {
        const testPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Portfolio XIRR Sell Test").lastInsertRowid
        );

        // Invest ₹250,000.
        transactionService.create(
            testPortfolioId,
            securityId,
            "BUY",
            100,
            2500,
            "2025-09-23"
        );

        // Sell 40 shares for ₹120,000.
        transactionService.create(
            testPortfolioId,
            securityId,
            "SELL",
            40,
            3000,
            "2026-03-23"
        );

        // The remaining 60 shares are valued at ₹2,650 each.
        // Ending market value = 60 × ₹2,650 = ₹159,000.


        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${testPortfolioId}/performance?date=2026-09-23&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);



        const body = response.json();

        expect(body).toMatchObject({
            portfolio_id: testPortfolioId,
            date: "2026-09-23",
            exchange: "NSE",
            ending_market_value: 159000,
        });

        // Independent cash-flow expectations:
        // 2025-09-23: -₹250,000
        // 2026-03-23: +₹120,000
        // 2026-09-23: +₹159,000
        //
        // XIRR must solve the annualized return for these dated cash flows.
        expect(body.xirr).toBeCloseTo(0.151341076476, 6);
    });

    it("does not treat a stock split as an XIRR cash flow", async () => {
        const testPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Portfolio XIRR Split Test").lastInsertRowid
        );

        // Buy 100 shares at ₹2,500 each.
        transactionService.create(
            testPortfolioId,
            securityId,
            "BUY",
            100,
            2500,
            "2025-09-24"
        );

        // A 2:1 split doubles the quantity.
        transactionService.createSplit(
            testPortfolioId,
            securityId,
            2,
            1,
            "2026-03-24"
        );

        // After the split, 200 shares are worth ₹1,325 each.
        // The economic value remains ₹265,000.
        marketPriceService.create(
            "NSE",
            "Test Security",
            "2026-09-24",
            1325
        );

        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${testPortfolioId}/performance?date=2026-09-24&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);

        const body = response.json();

        expect(body).toMatchObject({
            portfolio_id: testPortfolioId,
            date: "2026-09-24",
            exchange: "NSE",
            ending_market_value: 265000,
        });

        // Only the original investment and ending value count as cash flows.
        // The split itself must not create a cash flow.
        expect(body.xirr).toBeCloseTo(0.06, 6);
    });

    it("excludes transactions after the valuation date from XIRR", async () => {
        const testPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Portfolio Historical XIRR Test").lastInsertRowid
        );

        // Included: invest ₹250,000 on September 23, 2025.
        transactionService.create(
            testPortfolioId,
            securityId,
            "BUY",
            100,
            2500,
            "2025-09-23"
        );

        // Excluded: this purchase occurs after the valuation date.
        transactionService.create(
            testPortfolioId,
            securityId,
            "BUY",
            50,
            2600,
            "2026-09-24"
        );

        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${testPortfolioId}/performance?date=2026-09-23&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);

        const body = response.json();

        // Only the original 100 shares count:
        // 100 × ₹2,650 = ₹265,000.
        expect(body.ending_market_value).toBe(265000);

        // The original investment grows from ₹250,000 to ₹265,000
        // over exactly 365 days: a 6% annualized return.
        expect(body.xirr).toBeCloseTo(0.06, 6);
    });

    it("includes eligible dividend income in portfolio performance", async () => {
        const testPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Portfolio Dividend XIRR Test").lastInsertRowid
        );

        // Invest ₹250,000 on September 23, 2025; value the shares one year later.
        transactionService.create(
            testPortfolioId,
            securityId,
            "BUY",
            100,
            2500,
            "2025-09-23"
        );

        // Shares are held before the September 22, 2026 dividend record date.
        // The dividend is paid on the valuation date.
        db.prepare(`
        INSERT INTO investment_events (
            security_id,
            event_type,
            ex_date,
            record_date,
            payment_date,
            amount_per_unit,
            currency
        )
        VALUES (?, 'DIVIDEND', ?, ?, ?, ?, ?)
    `).run(
            securityId,
            "2026-09-21",
            "2026-09-22",
            "2026-09-23",
            10,
            "INR"
        );



        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${testPortfolioId}/performance?date=2026-09-23&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);

        const body = response.json();

        // Cash flows:
        // 2025-09-23: -250,000 (BUY 100 shares)
        // 2026-09-23: +265,000 (ending market value)
        // 2026-09-23: +1,000 (100 shares × ₹10 dividend)
        const expectedXirr = 266000 / 250000 - 1;

        expect(body.ending_market_value).toBe(265000);
        expect(body.xirr).toBeCloseTo(expectedXirr, 6);
    });

    it("rejects unauthenticated access to a portfolio", async () => {
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}`,
        });

        expect(response.statusCode).toBe(401);
    });

    it("rejects unauthenticated access to portfolio valuation", async () => {
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/valuation?date=2026-09-23&exchange=NSE`,
        });

        expect(response.statusCode).toBe(401);
    });


    it("does not allow a user to retrieve another user's portfolio", async () => {
        const otherUserId = Number(
            db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("Another User", "another-user@example.com").lastInsertRowid
        );

        const otherPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(otherUserId, "Another User's Portfolio").lastInsertRowid
        );

        // User 1 attempts to access a portfolio owned by user 2.
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${otherPortfolioId}`,
            headers: {
                cookie: await authenticatedCookie(1),
            },
        });

        expect(response.statusCode).toBe(404);
    });

    it("does not allow an authenticated user to retrieve another user's financial valuation.", async () => {

        const otherUserId = Number(
            db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("test User", "test-user@example.com").lastInsertRowid
        );

        const otherPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(otherUserId, "Another User's Portfolio").lastInsertRowid
        );

        // User 1 attempts to access a portfolio owned by user 2.
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${otherPortfolioId}/valuation?date=2026-09-23&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(1),
            },
        });

        expect(response.statusCode).toBe(404);
    });


    it("returns a common envelope for current and historical holdings with their respective date boundaries", async () => {
        const testPortfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (1, ?)
        `).run("Holdings Route Contract").lastInsertRowid);
        const activeSecurityId = Number(db.prepare(`
            INSERT INTO securities (name, isin) VALUES (?, ?)
        `).run("Active Route Security", "INE000A01011").lastInsertRowid);
        const soldSecurityId = Number(db.prepare(`
            INSERT INTO securities (name) VALUES (?)
        `).run("Sold Route Security").lastInsertRowid);
        const futureSecurityId = Number(db.prepare(`
            INSERT INTO securities (name) VALUES (?)
        `).run("Future Route Security").lastInsertRowid);

        // Start with two positions; the next day one splits and the other is sold.
        transactionService.create(testPortfolioId, activeSecurityId, "BUY", 10, 100, "2026-09-24");
        transactionService.create(testPortfolioId, soldSecurityId, "BUY", 4, 100, "2026-09-24");
        transactionService.createSplit(testPortfolioId, activeSecurityId, 2, 1, "2026-09-25");
        transactionService.create(testPortfolioId, soldSecurityId, "SELL", 4, 100, "2026-09-25");
        // These future purchases must not affect holdings before September 26.
        transactionService.create(testPortfolioId, activeSecurityId, "BUY", 5, 100, "2026-09-26");
        transactionService.create(testPortfolioId, futureSecurityId, "BUY", 7, 100, "2026-09-26");

        // Current holdings include persisted IDs and names, unlike historical holdings.
        const activeHoldingId = Number(db.prepare(`
            SELECT id FROM holdings WHERE portfolio_id = ? AND security_id = ?
        `).pluck().get(testPortfolioId, activeSecurityId));
        const soldHoldingId = Number(db.prepare(`
            SELECT id FROM holdings WHERE portfolio_id = ? AND security_id = ?
        `).pluck().get(testPortfolioId, soldSecurityId));
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            // 18:29:59 UTC is 23:59:59 IST on September 24.
            vi.setSystemTime(new Date("2026-09-24T18:29:59.000Z"));
            const headers = { cookie: await authenticatedCookie() };
            const beforeMidnight = await app.inject({
                method: "GET",
                url: `/api/portfolios/${testPortfolioId}/holdings`,
                headers,
            });

            expect(beforeMidnight.statusCode).toBe(200);
            expect(beforeMidnight.json()).toEqual({
                portfolioId: testPortfolioId,
                asOfDate: "2026-09-24",
                holdings: [
                    {
                        holding_id: activeHoldingId,
                        security_id: activeSecurityId,
                        security_name: "Active Route Security",
                        isin: "INE000A01011",
                        quantity: 10,
                    },
                    {
                        holding_id: soldHoldingId,
                        security_id: soldSecurityId,
                        security_name: "Sold Route Security",
                        isin: null,
                        quantity: 4,
                    },
                ],
            });

            // At midnight IST, the split and sale become effective.
            vi.setSystemTime(new Date("2026-09-24T18:30:00.000Z"));
            const afterMidnight = await app.inject({
                method: "GET",
                url: `/api/portfolios/${testPortfolioId}/holdings`,
                headers,
            });

            expect(afterMidnight.statusCode).toBe(200);
            expect(afterMidnight.json()).toEqual({
                portfolioId: testPortfolioId,
                asOfDate: "2026-09-25",
                holdings: [
                    {
                        holding_id: activeHoldingId,
                        security_id: activeSecurityId,
                        security_name: "Active Route Security",
                        isin: "INE000A01011",
                        quantity: 20,
                    },
                ],
            });

            // Historical responses use the requested date and contain only IDs and quantities.
            const historical = await app.inject({
                method: "GET",
                url: `/api/portfolios/${testPortfolioId}/holdings/as-of?date=2026-09-24`,
                headers,
            });

            expect(historical.statusCode).toBe(200);
            expect(historical.json()).toEqual({
                portfolioId: testPortfolioId,
                asOfDate: "2026-09-24",
                holdings: [
                    { security_id: activeSecurityId, quantity: 10 },
                    { security_id: soldSecurityId, quantity: 4 },
                ],
            });

            const historicalNextDay = await app.inject({
                method: "GET",
                url: `/api/portfolios/${testPortfolioId}/holdings/as-of?date=2026-09-25`,
                headers,
            });

            expect(historicalNextDay.statusCode).toBe(200);
            expect(historicalNextDay.json()).toEqual({
                portfolioId: testPortfolioId,
                asOfDate: "2026-09-25",
                holdings: [
                    { security_id: activeSecurityId, quantity: 20 },
                ],
            });

            // A future as-of date includes transactions excluded from current holdings.
            const historicalFuture = await app.inject({
                method: "GET",
                url: `/api/portfolios/${testPortfolioId}/holdings/as-of?date=2026-09-26`,
                headers,
            });

            expect(historicalFuture.statusCode).toBe(200);
            expect(historicalFuture.json()).toEqual({
                portfolioId: testPortfolioId,
                asOfDate: "2026-09-26",
                holdings: [
                    { security_id: activeSecurityId, quantity: 25 },
                    { security_id: futureSecurityId, quantity: 7 },
                ],
            });
        } finally {
            vi.useRealTimers();
        }
    });

    it("reconciles future transactions when they become effective without changing historical reads", async () => {
        const testPortfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (1, ?)
        `).run("Future Holding Reconciliation").lastInsertRowid);
        const testSecurityId = Number(db.prepare(`
            INSERT INTO securities (name) VALUES (?)
        `).run("Future Holding Security").lastInsertRowid);
        const getStoredHoldings = () => db.prepare(`
            SELECT id, quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?
        `).all(testPortfolioId, testSecurityId);
        const getCurrentHoldings = async () => app.inject({
            method: "GET",
            url: `/api/portfolios/${testPortfolioId}/holdings`,
            headers: { cookie: await authenticatedCookie() },
        });

        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            vi.setSystemTime(new Date("2026-09-24T18:30:00.000Z"));
            transactionService.create(testPortfolioId, testSecurityId, "BUY", 10, 100, "2026-09-26");
            transactionService.createSplit(testPortfolioId, testSecurityId, 2, 1, "2026-09-27");
            transactionService.create(testPortfolioId, testSecurityId, "SELL", 5, 100, "2026-09-28");
            transactionService.create(testPortfolioId, testSecurityId, "SELL", 15, 100, "2026-09-29");
            expect(getStoredHoldings()).toEqual([]);

            const historical = await app.inject({
                method: "GET",
                url: `/api/portfolios/${testPortfolioId}/holdings/as-of?date=2026-09-26`,
                headers: { cookie: await authenticatedCookie() },
            });
            expect(historical.statusCode).toBe(200);
            expect(historical.json().holdings).toEqual([{ security_id: testSecurityId, quantity: 10 }]);
            expect(getStoredHoldings()).toEqual([]);

            const beforeEffectiveDate = await getCurrentHoldings();
            expect(beforeEffectiveDate.statusCode).toBe(200);
            expect(beforeEffectiveDate.json().holdings).toEqual([]);
            expect(getStoredHoldings()).toEqual([]);

            vi.setSystemTime(new Date("2026-09-25T18:30:00.000Z"));
            const effective = await getCurrentHoldings();
            expect(effective.statusCode).toBe(200);
            expect(effective.json().holdings).toEqual([{
                holding_id: expect.any(Number),
                security_id: testSecurityId,
                security_name: "Future Holding Security",
                isin: null,
                quantity: 10,
            }]);
            expect(getStoredHoldings()).toEqual([{ id: effective.json().holdings[0].holding_id, quantity: 10 }]);

            const repeated = await getCurrentHoldings();
            expect(repeated.statusCode).toBe(200);
            expect(repeated.json()).toEqual(effective.json());
            expect(getStoredHoldings()).toHaveLength(1);

            vi.setSystemTime(new Date("2026-09-26T18:30:00.000Z"));
            const afterSplit = await getCurrentHoldings();
            expect(afterSplit.statusCode).toBe(200);
            expect(afterSplit.json().holdings[0].quantity).toBe(20);
            expect(getStoredHoldings()).toEqual([{ id: effective.json().holdings[0].holding_id, quantity: 20 }]);

            vi.setSystemTime(new Date("2026-09-27T18:30:00.000Z"));
            const afterSale = await getCurrentHoldings();
            expect(afterSale.statusCode).toBe(200);
            expect(afterSale.json().holdings[0].quantity).toBe(15);
            expect(getStoredHoldings()).toEqual([{ id: effective.json().holdings[0].holding_id, quantity: 15 }]);

            vi.setSystemTime(new Date("2026-09-28T18:30:00.000Z"));
            const afterFullSale = await getCurrentHoldings();
            expect(afterFullSale.statusCode).toBe(200);
            expect(afterFullSale.json().holdings).toEqual([]);
            expect(getStoredHoldings()).toEqual([{ id: effective.json().holdings[0].holding_id, quantity: 0 }]);
        } finally {
            vi.useRealTimers();
        }
    });

    it("uses the response date for reconstruction even if IST midnight passes", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const getHoldings = portfolioService.getHoldings.bind(portfolioService);
        const holdingsSpy = vi.spyOn(portfolioService, "getHoldings")
            .mockImplementation((id, date) => {
                vi.setSystemTime(new Date("2026-09-23T18:30:00.000Z"));
                return getHoldings(id, date);
            });
        try {
            vi.setSystemTime(new Date("2026-09-23T18:29:59.000Z"));
            const response = await app.inject({
                method: "GET",
                url: `/api/portfolios/${portfolioId}/holdings`,
                headers: {
                    cookie: await authenticatedCookie(),
                },
            });

            expect(response.statusCode).toBe(200);
            expect(response.json()).toEqual({
                portfolioId,
                asOfDate: "2026-09-23",
                holdings: [{
                    holding_id: expect.any(Number),
                    security_id: securityId,
                    security_name: "Test Security",
                    isin: null,
                    quantity: 100,
                }],
            });
        } finally {
            holdingsSpy.mockRestore();
            vi.useRealTimers();
        }
    });

    it("returns the common envelope when there are no holdings", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            vi.setSystemTime(new Date("2026-09-21T12:00:00.000Z"));
            const headers = { cookie: await authenticatedCookie() };
            const current = await app.inject({
                method: "GET",
                url: `/api/portfolios/${portfolioId}/holdings`,
                headers,
            });
            const historical = await app.inject({
                method: "GET",
                url: `/api/portfolios/${portfolioId}/holdings/as-of?date=2026-09-21`,
                headers,
            });

            const expected = {
                portfolioId,
                asOfDate: "2026-09-21",
                holdings: [],
            };
            expect(current.statusCode).toBe(200);
            expect(current.json()).toEqual(expected);
            expect(historical.statusCode).toBe(200);
            expect(historical.json()).toEqual(expected);
        } finally {
            vi.useRealTimers();
        }
    });

    it("accepts a historical holdings date without an exchange", async () => {
        const emptyPortfolioId = Number(db.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (1, ?)
        `).run("Date-only Holdings Route").lastInsertRowid);
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${emptyPortfolioId}/holdings/as-of?date=2026-09-24`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
            portfolioId: emptyPortfolioId,
            asOfDate: "2026-09-24",
            holdings: [],
        });
    });

    it("rejects an invalid historical holdings date", async () => {
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/holdings/as-of?date=2026-02-31`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: "Invalid date" });
    });

    it("requires a historical holdings date", async () => {
        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${portfolioId}/holdings/as-of`,
            headers: {
                cookie: await authenticatedCookie(),
            },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ error: "Invalid date" });
    });

    it("rejects unauthenticated access to portfolio holdings", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/portfolios/1/holdings",
        });

        expect(response.statusCode).toBe(401);
    });

    it("does not allow an authenticated user to retrieve another user's holdings", async () => {
        const otherUserId = Number(
            db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("tester1", "tester1@example.com").lastInsertRowid
        );

        const otherPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(otherUserId, "Tester 1's Portfolio").lastInsertRowid
        );

        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${otherPortfolioId}/holdings`,
            headers: {
                cookie: await authenticatedCookie(1),
            },
        });

        expect(response.statusCode).toBe(404);
    });

    it("rejects unauthenticated access to historical portfolio holdings", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/portfolios/1/holdings/as-of?date=2026-09-23",
        });

        expect(response.statusCode).toBe(401);
    });


    it("does not allow an authenticated user to retrieve another user's historical holdings", async () => {
        const otherUserId = Number(
            db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("Tester 2 ", "tester2r@example.com").lastInsertRowid
        );

        const otherPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(otherUserId, "Tester 2's Portfolio").lastInsertRowid
        );

        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${otherPortfolioId}/holdings/as-of?date=2026-09-23`,
            headers: {
                cookie: await authenticatedCookie(1),
            },
        });

        expect(response.statusCode).toBe(404);
    });

    it("rejects unauthenticated access to  portfolio performance", async () => {
        const response = await app.inject({
            method: "GET",
            url: "/api/portfolios/1/performance",
        });

        expect(response.statusCode).toBe(401);
    });


    it("does not allow an authenticated user to retrieve another user's performance", async () => {
        const otherUserId = Number(
            db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("tester4", "tester4@example.com").lastInsertRowid
        );

        const otherPortfolioId = Number(
            db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(otherUserId, "Tester 4's Portfolio").lastInsertRowid
        );

        const response = await app.inject({
            method: "GET",
            url: `/api/portfolios/${otherPortfolioId}/performance?date=2026-09-23&exchange=NSE`,
            headers: {
                cookie: await authenticatedCookie(1),
            },
        });

        expect(response.statusCode).toBe(404);
    });

    it("rejects unauthenticated portfolio creation", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/api/portfolios",
            payload: {
                name: "Unauthenticated Portfolio",
            },
        });

        expect(response.statusCode).toBe(401);
    });


    it("creates a portfolio under the authenticated user's identity", async () => {
        const otherUserId = Number(
            db.prepare(`
            INSERT INTO users (name, email)
            VALUES (?, ?)
        `).run("tester5", "tester5@example.com").lastInsertRowid
        );

        const response = await app.inject({
            method: "POST",
            url: "/api/portfolios",
            headers: {
                cookie: await authenticatedCookie(1),
            },
            payload: {
                name: "tester5 Test Portfolio",
            },
        });


        expect(response.statusCode).toBe(201);


        const createdPortfolio = db.prepare(`
        SELECT user_id, name
        FROM portfolios
        WHERE name = ?
    `).get("tester5 Test Portfolio") as {
            user_id: number;
            name: string;
        };

        expect(createdPortfolio.user_id).toBe(1);
        expect(createdPortfolio.name).toBe("tester5 Test Portfolio");
    });

    // Review: omitting the required name must fail request validation.
    it("rejects portfolio creation when the name is missing", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/api/portfolios",
            headers: {
                cookie: await authenticatedCookie(),
            },
            payload: {},
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
            error: "Invalid portfolio data",
        });
    });

    // Review: an empty name must not create a portfolio.
    it("rejects an empty portfolio name", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/api/portfolios",
            headers: {
                cookie: await authenticatedCookie(),
            },
            payload: {
                name: "",
            },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
            error: "Invalid portfolio data",
        });
    });

    // Review: trimming before validation prevents whitespace-only names.
    it("rejects a whitespace-only portfolio name", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/api/portfolios",
            headers: {
                cookie: await authenticatedCookie(),
            },
            payload: {
                name: "   \t ",
            },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
            error: "Invalid portfolio data",
        });
    });

    // Review: names must be strings rather than values coerced by validation.
    it("rejects a non-string portfolio name", async () => {
        const response = await app.inject({
            method: "POST",
            url: "/api/portfolios",
            headers: {
                cookie: await authenticatedCookie(),
            },
            payload: {
                name: 123,
            },
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
            error: "Invalid portfolio data",
        });
    });

    // Review: a body-supplied userId must never change session-derived ownership.
    it("ignores a supplied userId when creating a portfolio", async () => {
        const otherUserId = Number(
            db.prepare(`
                INSERT INTO users (name, email)
                VALUES (?, ?)
            `).run("Ownership Override User", "ownership-override@example.com")
                .lastInsertRowid
        );

        const response = await app.inject({
            method: "POST",
            url: "/api/portfolios",
            headers: {
                cookie: await authenticatedCookie(1),
            },
            payload: {
                name: "Session-Owned Portfolio",
                userId: otherUserId,
            },
        });

        expect(response.statusCode).toBe(201);
        expect(response.json()).toMatchObject({
            user_id: 1,
            name: "Session-Owned Portfolio",
        });
        expect(response.json().user_id).not.toBe(otherUserId);
    });

    // Review: a valid session with no owned portfolios should receive an empty list.
    it("returns an empty array when the authenticated user has no portfolios", async () => {
        const userId = Number(
            db.prepare(`
                INSERT INTO users (name, email)
                VALUES (?, ?)
            `).run("User Without Portfolios", "no-portfolios@example.com")
                .lastInsertRowid
        );

        const response = await app.inject({
            method: "GET",
            url: "/api/portfolios",
            headers: {
                cookie: await authenticatedCookie(userId),
            },
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual([]);
    });

    // Review: list every portfolio owned by the session user and exclude all other owners.
    it("returns all authenticated-user portfolios while excluding other users' portfolios", async () => {
        const userId = Number(
            db.prepare(`
                INSERT INTO users (name, email)
                VALUES (?, ?)
            `).run("User With Multiple Portfolios", "multiple-portfolios@example.com")
                .lastInsertRowid
        );
        const firstPortfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `).run(userId, "First Owned Portfolio").lastInsertRowid
        );
        const secondPortfolioId = Number(
            db.prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `).run(userId, "Second Owned Portfolio").lastInsertRowid
        );
        db.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (?, ?)
        `).run(1, "Another User's Portfolio");

        const response = await app.inject({
            method: "GET",
            url: "/api/portfolios",
            headers: {
                cookie: await authenticatedCookie(userId),
            },
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual([
            {
                id: firstPortfolioId,
                user_id: userId,
                name: "First Owned Portfolio",
            },
            {
                id: secondPortfolioId,
                user_id: userId,
                name: "Second Owned Portfolio",
            },
        ]);
    });

    it("rejects registration when freshness dependencies are missing", async () => {
        const app = Fastify();

        try {
            app.register(portfolioRoutes, {
                database: db,
                sessionService,
            });
            await expect(
                app.ready(),
            ).rejects.toThrow(
                "Price resolution dependencies are required for portfolio routes",
            );
        } finally {
            await app.close();
        }
    });

    it("constructs its PortfolioService when freshness dependencies are supplied", async () => {
        const response = await requestValuationWithoutPortfolioService(
            "Plugin-owned service valuation",
            {
                equityFreshnessPolicy: new NseEquityFreshnessPolicy(),
                tradingCalendar: createJune2026Calendar(),
            }
        );

        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({
            valuation_status: "PARTIAL",
            total_market_value: null,
            known_market_value: 1250,
            positions: [
                {
                    valuation_status: "RESOLVED_STALE",
                    price: 125,
                    price_effective_date: "2026-06-12",
                    market_value: 1250,
                },
            ],
        });
    });

    it("applies the supplied freshness policy during plugin-owned valuation", async () => {
        const tradingCalendar = createJune2026Calendar();
        const policy = new NseEquityFreshnessPolicy();
        const evaluate = vi.spyOn(policy, "evaluate");
        const response = await requestValuationWithoutPortfolioService(
            "Plugin freshness policy valuation",
            {
                equityFreshnessPolicy: policy,
                tradingCalendar,
            }
        );

        expect(evaluate).toHaveBeenCalledWith(
            "2026-06-12",
            "2026-06-15",
            tradingCalendar
        );
        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({
            positions: [
                {
                    valuation_status: "RESOLVED_STALE",
                    price: 125,
                    price_effective_date: "2026-06-12",
                },
            ],
        });
    });

});