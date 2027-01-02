
import Database from "better-sqlite3";
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
} from "vitest";

import { runMigrations } from "../db/migration-runner.js";
import { MarketPriceRepository } from "../repositories/market-price.js";
import { MutualFundNavRepository } from "../repositories/mutual-fund-nav.repository.js";
import {
    NseEquityFreshnessPolicy,
    PriceResolver,
} from "../services/price-resolver.js";
import type { TradingCalendar } from "../services/price-resolver.js";

describe("PriceResolver", () => {
    let testDb: Database.Database;
    let resolver: PriceResolver;
    let marketPriceRepository: MarketPriceRepository;
    let navRepository: MutualFundNavRepository;

    let equitySecurityId: number;
    let etfSecurityId: number;
    let mutualFundSecurityId: number;
    let otherEquitySecurityId: number;
    let nseExchangeId: number;

    let equityListingId: number;
    let etfListingId: number;
    let otherEquityListingId: number;

    function createSecurity(
        name: string,
        isin: string,
        assetType: "EQUITY" | "ETF" | "MUTUAL_FUND",
    ): number {
        const result = testDb
            .prepare(`
                INSERT INTO securities (name, isin, asset_type)
                VALUES (?, ?, ?)
            `)
            .run(name, isin, assetType);

        return Number(result.lastInsertRowid);
    }

    function createListing(
        securityId: number,
        symbol: string,
    ): number {
        const result = testDb
            .prepare(`
                INSERT INTO listings (security_id, exchange_id, symbol)
                VALUES (?, ?, ?)
            `)
            .run(securityId, nseExchangeId, symbol);

        return Number(result.lastInsertRowid);
    }

    const tradingDays = new Set([
        "2026-06-11", // Thursday
        "2026-06-12", // Friday
        "2026-06-15", // Monday
        "2026-06-17", // Wednesday
        "2026-06-18", // Thursday
    ]);

    const calendar: TradingCalendar = {
        /* isTradingDay(date) {
            return tradingDays.has(date);
        }, */

        /* previousTradingDay(date) {
            const earlierDays = [...tradingDays]
                .filter(day => day < date)
                .sort();

            const previous = earlierDays.at(-1);

            if (!previous) {
                throw new Error(`No previous trading day found for ${date}`);
            }

            return previous;
        }, */

        latestTradingDayOnOrBefore(date) {
            const eligibleDays = [...tradingDays]
                .filter(day => day <= date)
                .sort();

            const latest = eligibleDays.at(-1);

            if (!latest) {
                throw new Error(`No trading day found on or before ${date}`);
            }

            return latest;
        },
    };
    beforeAll(() => {
        testDb = new Database(":memory:");
        testDb.pragma("foreign_keys = ON");

        runMigrations(testDb);

        const exchange = testDb
            .prepare(`
                SELECT id
                FROM exchanges
                WHERE code = 'NSE'
            `)
            .get() as { id: number } | undefined;

        if (!exchange) {
            throw new Error("NSE exchange fixture not found");
        }

        nseExchangeId = exchange.id;

        equitySecurityId = createSecurity(
            "Test Equity",
            "TESTEQ0000001",
            "EQUITY",
        );

        etfSecurityId = createSecurity(
            "Test ETF",
            "TESTETF000001",
            "ETF",
        );

        mutualFundSecurityId = createSecurity(
            "Test Mutual Fund",
            "TESTMF0000001",
            "MUTUAL_FUND",
        );

        otherEquitySecurityId = createSecurity(
            "Other Equity",
            "TESTEQ0000002",
            "EQUITY",
        );

        equityListingId = createListing(
            equitySecurityId,
            "TESTEQ",
        );

        etfListingId = createListing(
            etfSecurityId,
            "TESTETF",
        );

        otherEquityListingId = createListing(
            otherEquitySecurityId,
            "OTHEREQ",
        );

        marketPriceRepository = new MarketPriceRepository(testDb);
        navRepository = new MutualFundNavRepository(testDb);
        resolver = new PriceResolver(testDb, {
            equityFreshnessPolicy: new NseEquityFreshnessPolicy(),
            tradingCalendar: calendar,
        });
    });

    afterAll(() => {
        testDb.close();
    });

    beforeEach(() => {
        testDb.prepare("DELETE FROM market_prices").run();
        testDb.prepare("DELETE FROM mutual_fund_navs").run();
    });

    describe("EQUITY resolution", () => {
        it("uses the latest closing price on or before the valuation date", () => {
            marketPriceRepository.create(
                equityListingId,
                "2026-06-10",
                100,
            );

            marketPriceRepository.create(
                equityListingId,
                "2026-06-15",
                105,
            );

            marketPriceRepository.create(
                equityListingId,
                "2026-06-20",
                110,
            );

            const result = resolver.resolve({
                securityId: equitySecurityId,
                valuationDate: "2026-06-17",
                exchangeCode: "NSE",
            });

            expect(result).toMatchObject({
                securityId: equitySecurityId,
                value: 105,
                effectiveDate: "2026-06-15",
            });
        });

        it("includes a closing price recorded on the valuation date", () => {
            marketPriceRepository.create(
                equityListingId,
                "2026-06-17",
                105,
            );

            const result = resolver.resolve({
                securityId: equitySecurityId,
                valuationDate: "2026-06-17",
                exchangeCode: "NSE",
            });

            expect(result).toMatchObject({
                securityId: equitySecurityId,
                value: 105,
                effectiveDate: "2026-06-17",
            });
        });

        it("returns undefined when no eligible historical price exists", () => {
            marketPriceRepository.create(
                equityListingId,
                "2026-06-20",
                110,
            );

            const result = resolver.resolve({
                securityId: equitySecurityId,
                valuationDate: "2026-06-17",
                exchangeCode: "NSE",
            });

            expect(result).toBeUndefined();
        });

        it("does not use prices belonging to another security", () => {
            marketPriceRepository.create(
                otherEquityListingId,
                "2026-06-15",
                250,
            );

            const result = resolver.resolve({
                securityId: equitySecurityId,
                valuationDate: "2026-06-17",
                exchangeCode: "NSE",
            });

            expect(result).toBeUndefined();
        });

        it("treats Friday's price as fresh for Saturday valuation", async () => {
            const priceDate = "2026-06-12"; // Friday
            const valuationDate = "2026-06-13"; // Saturday

            marketPriceRepository.create(equityListingId, priceDate, 100);

            const result = await resolver.resolveWithStatus(
                equitySecurityId,
                "NSE",
                valuationDate
            );

            expect(result.status).toBe("RESOLVED");
            if (result.status !== "RESOLVED") {
                return;
            }
            expect(result.price.effectiveDate).toBe(priceDate);
            expect(result.price.ageInCalendarDays).toBe(1);
        });

        it("treats the previous session's price as fresh on an exchange holiday", async () => {
            const priceDate = "2026-06-15"; // Monday
            const valuationDate = "2026-06-16"; // Tuesday - holiday

            marketPriceRepository.create(equityListingId, priceDate, 100);

            const result = await resolver.resolveWithStatus(
                equitySecurityId,
                "NSE",
                valuationDate
            );

            expect(result.status).toBe("RESOLVED");
            if (result.status !== "RESOLVED") {
                return;
            }
            expect(result.price.effectiveDate).toBe(priceDate);
            expect(result.price.ageInCalendarDays).toBe(1);
        });
        it("treats an older price as stale when the latest expected session is missing", async () => {
            const priceDate = "2026-06-12"; // Friday
            const valuationDate = "2026-06-15"; // Monday - trading session

            marketPriceRepository.create(equityListingId, priceDate, 100);

            const result = await resolver.resolveWithStatus(
                equitySecurityId,
                "NSE",
                valuationDate
            );

            expect(result.status).toBe("RESOLVED_STALE");
            if (result.status !== "RESOLVED_STALE") {
                return;
            }
            expect(result.price.effectiveDate).toBe(priceDate);
            expect(result.price.ageInCalendarDays).toBe(3);
        });
    });

    describe("ETF resolution", () => {
        it("uses exchange closing prices for ETFs", () => {
            marketPriceRepository.create(
                etfListingId,
                "2026-06-10",
                200,
            );

            marketPriceRepository.create(
                etfListingId,
                "2026-06-15",
                210,
            );

            const result = resolver.resolve({
                securityId: etfSecurityId,
                valuationDate: "2026-06-17",
                exchangeCode: "NSE",
            });

            expect(result).toMatchObject({
                securityId: etfSecurityId,
                value: 210,
                effectiveDate: "2026-06-15",
            });
        });
    });

    describe("MUTUAL_FUND resolution", () => {
        it("uses the latest NAV on or before the valuation date without requiring an exchange", () => {
            navRepository.create(
                mutualFundSecurityId,
                "2026-06-10",
                100.25,
                "AMFI",
                "2026-06-11T06:00:00.000Z",
            );

            navRepository.create(
                mutualFundSecurityId,
                "2026-06-15",
                102.50,
                "AMFI",
                "2026-06-16T06:00:00.000Z",
            );

            navRepository.create(
                mutualFundSecurityId,
                "2026-06-20",
                105.75,
                "AMFI",
                "2026-06-21T06:00:00.000Z",
            );

            const result = resolver.resolve({
                securityId: mutualFundSecurityId,
                valuationDate: "2026-06-17",
            });

            expect(result).toMatchObject({
                securityId: mutualFundSecurityId,
                value: 102.50,
                effectiveDate: "2026-06-15",
            });
        });

        it("returns undefined when no eligible NAV exists", () => {
            navRepository.create(
                mutualFundSecurityId,
                "2026-06-20",
                105.75,
                "AMFI",
                "2026-06-21T06:00:00.000Z",
            );

            const result = resolver.resolve({
                securityId: mutualFundSecurityId,
                valuationDate: "2026-06-17",
            });

            expect(result).toBeUndefined();
        });
    });

    describe("request validation", () => {
        it("throws when an exchange is not supplied for equity resolution", () => {
            expect(() =>
                resolver.resolve({
                    securityId: equitySecurityId,
                    valuationDate: "2026-06-17",
                }),
            ).toThrow(/exchangeCode is required/);
        });

        it("throws when an exchange listing does not exist", () => {
            const securityWithoutListing = createSecurity(
                "Security Without Listing",
                "TESTEQ0000003",
                "EQUITY",
            );

            expect(() =>
                resolver.resolve({
                    securityId: securityWithoutListing,
                    valuationDate: "2026-06-17",
                    exchangeCode: "NSE",
                }),
            ).toThrow(/Listing not found/);
        });

        it("returns undefined for an unknown security", () => {
            const result = resolver.resolve({
                securityId: 999999,
                valuationDate: "2026-06-17",
                exchangeCode: "NSE",
            });

            expect(result).toBeUndefined();
        });
    });
});
