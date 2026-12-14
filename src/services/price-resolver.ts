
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
};

export type PriceResolutionOutcome =
    | { status: "RESOLVED"; price: ResolvedPrice }
    | { status: "MISSING_SECURITY" }
    | { status: "MISSING_LISTING" }
    | { status: "MISSING_PRICE" }
    | { status: "MISSING_NAV" };

/** Resolves historical prices using the data source appropriate to each asset type. */
export class PriceResolver {
    private readonly securityRepository: SecurityRepository;
    private readonly marketPriceRepository: MarketPriceRepository;
    private readonly navRepository: MutualFundNavRepository;

    constructor(db: Database.Database) {
        this.securityRepository = new SecurityRepository(db);
        this.marketPriceRepository = new MarketPriceRepository(db);
        this.navRepository = new MutualFundNavRepository(db);
    }

    /**
     * Compatibility method for existing callers.
     * Missing listings continue to throw; missing prices return undefined.
     */
    resolve(request: PriceResolutionRequest): ResolvedPrice | undefined {
        const outcome = this.resolveWithStatus(request);

        if (outcome.status === "RESOLVED") {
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
    resolveWithStatus(
        request: PriceResolutionRequest
    ): PriceResolutionOutcome {
        const security = this.securityRepository.findAssetTypeById(
            request.securityId
        );

        if (!security) {
            return { status: "MISSING_SECURITY" };
        }

        switch (security.asset_type) {
            case "EQUITY":
            case "ETF":
                return this.resolveMarketPrice(request);

            case "MUTUAL_FUND":
                return this.resolveNav(request);
        }
    }

    /** Resolves an equity or ETF price through its listing on the requested exchange. */
    private resolveMarketPrice(
        request: PriceResolutionRequest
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

        return {
            status: "RESOLVED",
            price: {
                securityId: request.securityId,
                value: price.close_price,
                effectiveDate: price.price_date,
                listingId: listing.listing_id,
            },
        };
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
            },
        };
    }
}
