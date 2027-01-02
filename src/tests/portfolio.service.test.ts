import Database from "better-sqlite3";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { runMigrations } from "../db/migration-runner.js";
import { PortfolioService } from "../services/portfolio.js";
import { TransactionService } from "../services/transaction.js";
import { MarketPriceService } from "../services/market-price.js";
import { MutualFundNavRepository } from "../repositories/mutual-fund-nav.repository.js";
import { NseEquityFreshnessPolicy } from "../services/price-resolver.js";
import { WeekdayTradingCalendar } from "../services/weekday-trading-calendar.js";
import { PriceResolver } from "../services/price-resolver.js";

describe("PortfolioService", () => {
    let testDb: Database.Database;
    let portfolioService: PortfolioService;

    beforeAll(() => {
        testDb = new Database(":memory:");
        testDb.pragma("foreign_keys = ON");

        runMigrations(testDb);

        testDb
            .prepare(`
                INSERT INTO users (name, email)
                VALUES ('Test User', 'test-user@example.com')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (1, 'Test Portfolio')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (1, 'Test Portfolio Without Prices')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (1, 'Test Portfolio Without Listing')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (1, 'Test Portfolio With Two Holdings')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (1, 'Test Portfolio With Date Boundary Transactions')
            `)
            .run();

        const security = testDb
            .prepare(`
                INSERT INTO securities (name)
                VALUES ('Reliance Industries Limited')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO listings (security_id, exchange_id, symbol)
                VALUES (?, 1, 'RELIANCE')
            `)
            .run(security.lastInsertRowid);

        testDb
            .prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (1, 'Test Mutual Fund Portfolio')
    `       )
            .run();

        testDb.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, 'Test Mutual Fund Portfolio Without NAV')
`       ).run();

        testDb.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, 'Test Mixed Valuation Portfolio')
`       ).run();

        const transactionService = new TransactionService(testDb);

        transactionService.create(
            1,
            Number(security.lastInsertRowid),
            "BUY",
            102,
            2500,
            "2026-09-22"
        );

        transactionService.create(
            1,
            Number(security.lastInsertRowid),
            "SELL",
            2,
            2500,
            "2026-09-23"
        );

        const marketPriceService = new MarketPriceService(testDb);

        marketPriceService.create(
            "NSE",
            "RELIANCE",
            "2026-09-23",
            2650
        );

        const noPriceSecurity = testDb
            .prepare(`
                INSERT INTO securities (name)
                VALUES ('Tata Consultancy Services Limited')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO listings (security_id, exchange_id, symbol)
                VALUES (?, 1, 'TCS')
            `)
            .run(noPriceSecurity.lastInsertRowid);

        // Portfolio 8: one priced and one unpriced holding.
        transactionService.create(
            8,
            Number(security.lastInsertRowid),
            'BUY',
            1,
            2500,
            '2026-09-22'
        );

        transactionService.create(
            8,
            Number(noPriceSecurity.lastInsertRowid),
            'BUY',
            10,
            3500,
            '2026-09-22'
        );

        transactionService.create(
            2,
            Number(noPriceSecurity.lastInsertRowid),
            "BUY",
            10,
            3500,
            "2026-09-22"
        );

        const noListingSecurity = testDb
            .prepare(`
                INSERT INTO securities (name)
                VALUES ('Infosys Limited')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO listings (security_id, exchange_id, symbol)
                VALUES (?, 2, 'INFY')
            `)
            .run(noListingSecurity.lastInsertRowid);

        transactionService.create(
            3,
            Number(noListingSecurity.lastInsertRowid),
            "BUY",
            5,
            1500,
            "2026-09-22"
        );

        const hdfcSecurity = testDb
            .prepare(`
                INSERT INTO securities (name)
                VALUES ('HDFC Bank Limited')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO listings (security_id, exchange_id, symbol)
                VALUES (?, 1, 'HDFCBANK')
            `)
            .run(hdfcSecurity.lastInsertRowid);

        transactionService.create(
            4,
            Number(hdfcSecurity.lastInsertRowid),
            "BUY",
            20,
            1550,
            "2026-09-22"
        );

        marketPriceService.create(
            "NSE",
            "HDFCBANK",
            "2026-09-23",
            1600
        );

        const iciciSecurity = testDb
            .prepare(`
                INSERT INTO securities (name)
                VALUES ('ICICI Bank Limited')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO listings (security_id, exchange_id, symbol)
                VALUES (?, 1, 'ICICIBANK')
            `)
            .run(iciciSecurity.lastInsertRowid);

        transactionService.create(
            4,
            Number(iciciSecurity.lastInsertRowid),
            "BUY",
            15,
            1150,
            "2026-09-22"
        );

        marketPriceService.create(
            "NSE",
            "ICICIBANK",
            "2026-09-23",
            1200
        );

        const wiproSecurity = testDb
            .prepare(`
                INSERT INTO securities (name)
                VALUES ('Wipro Limited')
            `)
            .run();

        testDb
            .prepare(`
                INSERT INTO listings (security_id, exchange_id, symbol)
                VALUES (?, 1, 'WIPRO')
            `)
            .run(wiproSecurity.lastInsertRowid);
        const mutualFundSecurity = testDb
            .prepare(`
        INSERT INTO securities (name, isin, asset_type)
        VALUES (?, ?, 'MUTUAL_FUND')
    `)
            .run(
                "Test Mutual Fund",
                "TESTMF0000001",
            );

        const mutualFundSecurityId = Number(
            mutualFundSecurity.lastInsertRowid
        );

        transactionService.create(
            6,
            mutualFundSecurityId,
            "BUY",
            100,
            100,
            "2026-09-22",
        );

        const navRepository = new MutualFundNavRepository(testDb);

        navRepository.create(
            mutualFundSecurityId,
            "2026-09-22",
            102.50,
            "AMFI",
            "2026-09-23T06:00:00.000Z",
        );

        navRepository.create(
            mutualFundSecurityId,
            "2026-09-24",
            105.00,
            "AMFI",
            "2026-09-25T06:00:00.000Z",
        );

        // Included: dated on the valuation date itself.
        transactionService.create(
            5,
            Number(wiproSecurity.lastInsertRowid),
            "BUY",
            30,
            450,
            "2026-09-23"
        );

        // Excluded: dated after the valuation date.
        transactionService.create(
            5,
            Number(wiproSecurity.lastInsertRowid),
            "BUY",
            50,
            460,
            "2026-09-24"
        );

        const mutualFundWithoutNav = testDb.prepare(`
            INSERT INTO securities (name, isin, asset_type)
            VALUES (?, ?, 'MUTUAL_FUND')
        `).run('Mutual Fund Without NAV', 'TESTMF0000002');

        transactionService.create(
            7,
            Number(mutualFundWithoutNav.lastInsertRowid),
            'BUY',
            25,
            100,
            '2026-09-22'
        );

        marketPriceService.create(
            "NSE",
            "WIPRO",
            "2026-09-23",
            500
        );

        portfolioService = new PortfolioService(testDb, {
            equityFreshnessPolicy: new NseEquityFreshnessPolicy(),
            tradingCalendar: new WeekdayTradingCalendar(),
        });
    });

    afterAll(() => {
        testDb.close();
    });

    it("calculates portfolio valuation as of a date", () => {
        const result = portfolioService.getPortfolioValuation(
            1,
            "2026-09-23",
            "NSE"
        );

        expect(result.total_market_value).toBe(265000);
        expect(result.known_market_value).toBe(265000);
        expect(result.valuation_status).toBe("COMPLETE");
        expect(result.positions[0]?.isin).toBeNull();
    });

    it("returns a partial valuation when an equity price is stale but usable", () => {
        const resolveWithStatus = vi
            .spyOn(PriceResolver.prototype, "resolveWithStatus")
            .mockReturnValueOnce({
                status: "RESOLVED_STALE",
                price: {
                    securityId: 1,
                    value: 2650,
                    effectiveDate: "2026-09-22",
                    listingId: 1,
                    ageInCalendarDays: 1,
                },
            });

        try {
            const result = portfolioService.getPortfolioValuation(
                1,
                "2026-09-23",
                "NSE"
            );

            expect(result.valuation_status).toBe("PARTIAL");
            expect(result.total_market_value).toBeNull();

            expect(result.known_market_value).toBe(265000);

            expect(result.positions).toHaveLength(1);
            expect(result.positions[0]).toMatchObject({
                security_name: "Reliance Industries Limited",
                quantity: 100,
                valuation_status: "RESOLVED_STALE",
                price: 2650,
                price_effective_date: "2026-09-22",
                market_value: 265000,
            });
        } finally {
            resolveWithStatus.mockRestore();
        }
    });

    it("uses the net quantity after a SELL transaction rather than the original buy quantity", () => {
        const result = portfolioService.getPortfolioValuation(
            1,
            "2026-09-23",
            "NSE"
        );

        expect(result.positions[0]?.quantity).toBe(100);
        expect(result.total_market_value).toBe(100 * 2650);
    });

    it("returns a partial valuation when a held equity has no historical price", () => {
        const result = portfolioService.getPortfolioValuation(
            2,
            "2026-09-23",
            "NSE"
        );

        expect(result.valuation_status).toBe("PARTIAL");
        expect(result.total_market_value).toBeNull();
        expect(result.known_market_value).toBe(0);
        expect(result.positions).toHaveLength(1);
        expect(result.positions[0]?.valuation_status).toBe("MISSING_PRICE");
        expect(result.positions[0]?.isin).toBeNull();
        expect(result.positions[0]?.market_value).toBeNull();
    });

    it("returns a partial valuation when a held equity has no listing on the requested exchange", () => {
        const result = portfolioService.getPortfolioValuation(
            3,
            "2026-09-23",
            "NSE"
        );

        expect(result.valuation_status).toBe("PARTIAL");
        expect(result.total_market_value).toBeNull();
        expect(result.positions[0]?.valuation_status).toBe("MISSING_LISTING");
    });;

    it("aggregates market value across multiple priced holdings", () => {
        const result = portfolioService.getPortfolioValuation(
            4,
            "2026-09-23",
            "NSE"
        );

        expect(result.positions.length).toBe(2);
        expect(result.total_market_value).toBe(20 * 1600 + 15 * 1200);
    });

    it("includes a transaction on the valuation date and excludes one after it", () => {
        const result = portfolioService.getPortfolioValuation(
            5,
            "2026-09-23",
            "NSE"
        );

        expect(result.positions[0]?.quantity).toBe(30);
        expect(result.total_market_value).toBe(30 * 500);
    });

    it("marks an older market price stale when the expected session price is missing", () => {
        const result = portfolioService.getPortfolioValuation(
            1,
            "2026-09-24",
            "NSE"
        );

        expect(result.positions[0]?.quantity).toBe(100);
        expect(result.positions[0]?.close_price).toBe(2650);
        expect(result.positions[0]?.price_effective_date)
            .toBe("2026-09-23");
        expect(result.positions[0]?.valuation_status).toBe("RESOLVED_STALE");
        expect(result.positions[0]?.market_value).toBe(265000);
        expect(result.known_market_value).toBe(265000);
        expect(result.valuation_status).toBe("PARTIAL");
        expect(result.total_market_value).toBeNull();
    });

    it("values mutual fund holdings using NAV without requiring an exchange listing", () => {
        const result = portfolioService.getPortfolioValuation(
            6,
            "2026-09-23",
            "NSE"
        );

        expect(result.positions).toHaveLength(1);
        expect(result.positions[0]?.quantity).toBe(100);
        expect(result.positions[0]?.isin).toBe("TESTMF0000001");
        expect(result.positions[0]?.price).toBe(102.50);
        expect(result.positions[0]?.price_effective_date)
            .toBe("2026-09-22");
        expect(result.total_market_value).toBe(10250);
        expect(result.known_market_value).toBe(10250);
        expect(result.valuation_status).toBe("COMPLETE");

    });

    it("returns a complete zero valuation when there are no holdings", () => {
        const result = portfolioService.getPortfolioValuation(
            1,
            "2026-09-21",
            "NSE"
        );

        expect(result.valuation_status).toBe("COMPLETE");
        expect(result.total_market_value).toBe(0);
        expect(result.known_market_value).toBe(0);
        expect(result.positions).toHaveLength(0);
    });

    it("returns a partial valuation when a mutual fund has no NAV", () => {
        const result = portfolioService.getPortfolioValuation(
            7,
            "2026-09-23",
            "NSE"
        );

        expect(result.valuation_status).toBe("PARTIAL");
        expect(result.total_market_value).toBeNull();
        expect(result.known_market_value).toBe(0);
        expect(result.positions[0]?.valuation_status).toBe("MISSING_NAV");
        expect(result.positions[0]?.isin).toBe("TESTMF0000002");
        expect(result.positions[0]?.market_value).toBeNull();
    });

    it("returns a null ISIN when a held security is missing", () => {
        const holdings = vi.spyOn(TransactionService.prototype, "findSecuritiesHeldAsOf")
            .mockReturnValueOnce([{ security_id: 999999, quantity: 1 }]);

        try {
            const result = portfolioService.getPortfolioValuation(1, "2026-09-23", "NSE");

            expect(result.positions[0]).toMatchObject({
                security_id: 999999,
                valuation_status: "MISSING_SECURITY",
                isin: null,
            });
        } finally {
            holdings.mockRestore();
        }
    });

    it("does not present a known subtotal as total value when only some holdings are priced", () => {
        const result = portfolioService.getPortfolioValuation(
            8,
            "2026-09-23",
            "NSE"
        );

        expect(result.valuation_status).toBe("PARTIAL");
        expect(result.total_market_value).toBeNull();
        expect(result.known_market_value).toBe(2650);
        expect(result.positions).toHaveLength(2);
        expect(result.positions).toEqual(expect.arrayContaining([
            expect.objectContaining({
                security_name: "Reliance Industries Limited",
                valuation_status: "VALUED",
                isin: null,
            }),
            expect.objectContaining({
                security_name: "Tata Consultancy Services Limited",
                valuation_status: "MISSING_PRICE",
                isin: null,
            }),
        ]));
    });


    it("reconstructs current holdings with split-adjusted quantities", () => {
        const portfolioId = Number(
            testDb.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Current Holdings Split Test").lastInsertRowid
        );

        const securityId = Number(
            testDb.prepare(`
            INSERT INTO securities (name)
            VALUES (?)
        `).run("Split Test Security").lastInsertRowid
        );

        const transactionService = new TransactionService(testDb);

        transactionService.create(
            portfolioId, securityId, "BUY", 10, 100, "2026-09-21"
        );

        transactionService.createSplit(
            portfolioId, securityId, 2, 1, "2026-09-22"
        );

        const currentHoldings = portfolioService.getHoldings(portfolioId);

        expect(currentHoldings).toHaveLength(1);
        expect(currentHoldings[0]).toMatchObject({
            security_id: securityId,
            quantity: 20,
        });
    });

    it("excludes fully sold securities from current holdings", () => {
        const portfolioId = Number(
            testDb.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Fully Sold Holdings Test").lastInsertRowid
        );

        const securityId = Number(
            testDb.prepare(`
            INSERT INTO securities (name)
            VALUES (?)
        `).run("Fully Sold Security").lastInsertRowid
        );

        const transactionService = new TransactionService(testDb);

        transactionService.create(
            portfolioId, securityId, "BUY", 10, 100, "2026-09-21"
        );

        transactionService.create(
            portfolioId, securityId, "SELL", 10, 120, "2026-09-22"
        );

        const currentHoldings = portfolioService.getHoldings(portfolioId);

        expect(currentHoldings).toHaveLength(0);
    });

    it("includes a security again after a subsequent BUY", () => {
        const portfolioId = Number(
            testDb.prepare(`
            INSERT INTO portfolios (user_id, name)
            VALUES (1, ?)
        `).run("Re-entry Holdings Test").lastInsertRowid
        );

        const securityId = Number(
            testDb.prepare(`
            INSERT INTO securities (name)
            VALUES (?)
        `).run("Re-entry Security").lastInsertRowid
        );

        const transactionService = new TransactionService(testDb);

        transactionService.create(
            portfolioId, securityId, "BUY", 10, 100, "2026-09-21"
        );

        transactionService.create(
            portfolioId, securityId, "SELL", 10, 120, "2026-09-22"
        );

        transactionService.create(
            portfolioId, securityId, "BUY", 4, 110, "2026-09-24"
        );

        const currentHoldings = portfolioService.getHoldings(portfolioId);

        expect(currentHoldings).toHaveLength(1);
        expect(currentHoldings[0]).toMatchObject({
            security_id: securityId,
            quantity: 4,
        });
    });

    it("uses the current IST date and preserves holding metadata and ordering", () => {
        const portfolioId = Number(testDb.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (1, ?)
        `).run("IST Boundary Holdings Test").lastInsertRowid);
        const zSecurityId = Number(testDb.prepare(`
            INSERT INTO securities (name) VALUES (?)
        `).run("Z Boundary Security").lastInsertRowid);
        const aSecurityId = Number(testDb.prepare(`
            INSERT INTO securities (name) VALUES (?)
        `).run("A Boundary Security").lastInsertRowid);
        const transactionService = new TransactionService(testDb);

        transactionService.create(portfolioId, zSecurityId, "BUY", 10, 100, "2026-09-24");
        transactionService.create(portfolioId, aSecurityId, "BUY", 5, 100, "2026-09-25");
        transactionService.create(portfolioId, zSecurityId, "BUY", 3, 100, "2026-09-25");

        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-09-24T18:29:59.000Z"));
            expect(portfolioService.getHoldings(portfolioId)).toEqual([
                {
                    holding_id: expect.any(Number),
                    security_id: zSecurityId,
                    security_name: "Z Boundary Security",
                    isin: null,
                    quantity: 10,
                },
            ]);

            vi.setSystemTime(new Date("2026-09-24T18:30:00.000Z"));
            expect(portfolioService.getHoldings(portfolioId)).toEqual([
                {
                    holding_id: expect.any(Number),
                    security_id: aSecurityId,
                    security_name: "A Boundary Security",
                    isin: null,
                    quantity: 5,
                },
                {
                    holding_id: expect.any(Number),
                    security_id: zSecurityId,
                    security_name: "Z Boundary Security",
                    isin: null,
                    quantity: 13,
                },
            ]);
        } finally {
            vi.useRealTimers();
        }
    });

    it("reports missing metadata for a reconstructed holding", () => {
        const portfolioId = Number(testDb.prepare(`
            INSERT INTO portfolios (user_id, name) VALUES (1, ?)
        `).run("Missing Holding Metadata Test").lastInsertRowid);
        const securityId = Number(testDb.prepare(`
            INSERT INTO securities (name) VALUES (?)
        `).run("Missing Holding Metadata Security").lastInsertRowid);
        const existingSecurityId = Number(testDb.prepare(`
            INSERT INTO securities (name) VALUES (?)
        `).run("Existing Holding Metadata Security").lastInsertRowid);

        const transactionService = new TransactionService(testDb);
        transactionService.create(
            portfolioId, securityId, "BUY", 1, 100, "2026-09-21"
        );
        transactionService.create(
            portfolioId, existingSecurityId, "BUY", 2, 100, "2026-09-21"
        );
        testDb.prepare(`
            DELETE FROM holdings WHERE portfolio_id = ? AND security_id = ?
        `).run(portfolioId, securityId);
        testDb.prepare(`
            UPDATE holdings SET quantity = 9 WHERE portfolio_id = ? AND security_id = ?
        `).run(portfolioId, existingSecurityId);
        testDb.exec(`
            CREATE TEMP TRIGGER ignore_holding_insert
            BEFORE INSERT ON holdings
            BEGIN
                SELECT RAISE(IGNORE);
            END
        `);

        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-09-22T00:00:00.000Z"));
            expect(() => portfolioService.getHoldings(portfolioId))
                .toThrow(`Missing holding metadata for portfolio ${portfolioId}`);
            expect(testDb.prepare(`
                SELECT quantity FROM holdings WHERE portfolio_id = ? AND security_id = ?
            `).get(portfolioId, existingSecurityId)).toEqual({ quantity: 9 });
        } finally {
            vi.useRealTimers();
            testDb.exec("DROP TRIGGER ignore_holding_insert");
        }
    });


});