
import type Database from "better-sqlite3";

import { SecurityRepository } from "../repositories/security.js";
import { MarketPriceRepository } from "../repositories/market-price.js";
import { MutualFundNavRepository } from "../repositories/mutual-fund-nav.repository.js";

/** Describes the security and date for which a price should be resolved. */
export type PriceResolutionRequest = {
    securityId: number;
    valuationDate: string;
    exchangeCode?: string;
};

/** A resolved price and the date of the underlying market data. */
export type ResolvedPrice = {
    securityId: number;
    value: number;
    effectiveDate: string;
    listingId?: number;
    ageInCalendarDays: number;
};

export type PriceResolutionOutcome =
    | { status: "RESOLVED"; price: ResolvedPrice }
    | { status: "RESOLVED_STALE"; price: ResolvedPrice }
    | { status: "MISSING_SECURITY" }
    | { status: "MISSING_LISTING" }
    | { status: "MISSING_PRICE" }
    | { status: "MISSING_NAV" };


export interface TradingCalendar {
    latestTradingDayOnOrBefore(date: string): string;
}
export interface EquityFreshnessPolicy {
    evaluate(
        priceDate: string,
        valuationDate: string,
        calendar: TradingCalendar
    ): "FRESH" | "STALE";
}

/** Compares equity prices with the latest expected exchange session. */
export class NseEquityFreshnessPolicy
    implements EquityFreshnessPolicy {

    evaluate(
        priceDate: string,
        valuationDate: string,
        calendar: TradingCalendar
    ): "FRESH" | "STALE" {
        const expectedDate =
            calendar.latestTradingDayOnOrBefore(valuationDate);

        return priceDate >= expectedDate
            ? "FRESH"
            : "STALE";
    }
}

export interface PriceResolutionDependencies {
    equityFreshnessPolicy: EquityFreshnessPolicy;
    tradingCalendar: TradingCalendar;
}

// UTC midnight avoids daylight-saving transitions changing a calendar-day age.
function calendarDaysBetween(
    earlierDate: string,
    laterDate: string
): number {
    const millisecondsPerDay = 24 * 60 * 60 * 1000;
    const earlier = Date.parse(`${earlierDate}T00:00:00.000Z`);
    const later = Date.parse(`${laterDate}T00:00:00.000Z`);

    return Math.floor((later - earlier) / millisecondsPerDay);
}

/** Resolves historical prices using the data source appropriate to each asset type. */
export class PriceResolver {
    private readonly securityRepository: SecurityRepository;
    private readonly marketPriceRepository: MarketPriceRepository;
    private readonly navRepository: MutualFundNavRepository;
    private readonly dependencies: PriceResolutionDependencies;

    constructor(
        db: Database.Database,
        dependencies: PriceResolutionDependencies
    ) {
        this.securityRepository = new SecurityRepository(db);
        this.marketPriceRepository = new MarketPriceRepository(db);
        this.navRepository = new MutualFundNavRepository(db);
        this.dependencies = dependencies;
    }

    /**
     * Compatibility method for existing callers.
     * Missing listings continue to throw; missing prices return undefined.
     */
    resolve(request: PriceResolutionRequest): ResolvedPrice | undefined {
        const outcome = this.resolveWithStatus(request);

        if (
            outcome.status === "RESOLVED" ||
            outcome.status === "RESOLVED_STALE"
        ) {
            return outcome.price;
        }

        if (outcome.status === "MISSING_LISTING") {
            throw new Error(
                `Listing not found for security ${request.securityId} on ${request.exchangeCode}`
            );
        }

        return undefined;
    }

    /**
     * Resolves the latest price on or before the requested valuation date,
     * returning an explicit outcome when market data is unavailable.
     */
    resolveWithStatus(request: PriceResolutionRequest): PriceResolutionOutcome;
    resolveWithStatus(
        securityId: number,
        exchangeCode: string,
        valuationDate: string
    ): PriceResolutionOutcome;
    resolveWithStatus(
        requestOrSecurityId: PriceResolutionRequest | number,
        exchangeCode?: string,
        valuationDate?: string
    ): PriceResolutionOutcome {
        // Keep object requests used by existing callers while supporting the
        // positional form used by the refactored resolver API.
        const request: PriceResolutionRequest =
            typeof requestOrSecurityId === "number"
                ? {
                    securityId: requestOrSecurityId,
                    ...(exchangeCode !== undefined && { exchangeCode }),
                    valuationDate: valuationDate ?? "",
                }
                : requestOrSecurityId;

        if (!request.valuationDate) {
            throw new Error("valuationDate is required for price resolution");
        }

        const security = this.securityRepository.findAssetTypeById(
            request.securityId
        );

        if (!security) {
            return { status: "MISSING_SECURITY" };
        }

        switch (security.asset_type) {
            case "EQUITY":
                return this.resolveMarketPrice(request, true);

            case "ETF":
                return this.resolveMarketPrice(request, true);

            case "MUTUAL_FUND":
                return this.resolveNav(request);
        }
    }

    /** Resolves an equity or ETF price through its listing on the requested exchange. */
    private resolveMarketPrice(
        request: PriceResolutionRequest,
        assessFreshness: boolean
    ): PriceResolutionOutcome {
        const exchangeCode = request.exchangeCode;

        if (!exchangeCode) {
            throw new Error(
                "exchangeCode is required for equity and ETF price resolution"
            );
        }

        const listing =
            this.securityRepository.findListingBySecurityAndExchange(
                request.securityId,
                exchangeCode
            );

        if (!listing) {
            return { status: "MISSING_LISTING" };
        }

        const price = this.marketPriceRepository.findLatestOnOrBefore(
            listing.listing_id,
            request.valuationDate
        );

        if (!price) {
            return { status: "MISSING_PRICE" };
        }

        const resolvedPrice: ResolvedPrice = {
            securityId: request.securityId,
            value: price.close_price,
            effectiveDate: price.price_date,
            listingId: listing.listing_id,
            ageInCalendarDays: calendarDaysBetween(
                price.price_date,
                request.valuationDate
            ),
        };

        // A missing latest session does not make an older price unavailable;
        // it remains usable but is explicitly marked stale for callers.
        const isStale = assessFreshness &&
            this.dependencies.equityFreshnessPolicy.evaluate(
                price.price_date,
                request.valuationDate,
                this.dependencies.tradingCalendar
            ) === "STALE";

        return isStale
            ? { status: "RESOLVED_STALE", price: resolvedPrice }
            : { status: "RESOLVED", price: resolvedPrice };
    }

    /** Resolves a mutual fund's NAV on or before the requested valuation date. */
    private resolveNav(
        request: PriceResolutionRequest
    ): PriceResolutionOutcome {
        const nav = this.navRepository.findLatestOnOrBefore(
            request.securityId,
            request.valuationDate
        );

        if (!nav) {
            return { status: "MISSING_NAV" };
        }

        return {
            status: "RESOLVED",
            price: {
                securityId: request.securityId,
                value: nav.nav,
                effectiveDate: nav.nav_date,
                ageInCalendarDays: calendarDaysBetween(
                    nav.nav_date,
                    request.valuationDate
                ),
            },
        };
    }
}
