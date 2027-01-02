
import { PortfolioRepository } from "../repositories/portfolio.js";
import { HoldingRepository } from "../repositories/holding.js";
import { UserRepository } from "../repositories/user.js";

import { TransactionService } from "./transaction.js";
import { SecurityRepository } from "../repositories/security.js";

import {
    NseEquityFreshnessPolicy,
    PriceResolver,
    type PriceResolutionDependencies,
} from "./price-resolver.js";
import { WeekdayTradingCalendar } from "./weekday-trading-calendar.js";
import { currentIstDate } from "../utils/date.js";
import type Database from "better-sqlite3";


/** Valuation details for one security held in a portfolio. */
type PortfolioValuationPosition = {
    security_id: number;
    security_name: string | null;
    isin: string | null;
    asset_type: "EQUITY" | "ETF" | "MUTUAL_FUND" | null;
    quantity: number;
    valuation_status:
    | "VALUED"
    | "MISSING_SECURITY"
    | "MISSING_LISTING"
    | "MISSING_PRICE"
    | "MISSING_NAV"
    | "RESOLVED_STALE";
    price: number | null;
    price_effective_date: string | null;
    listing_id?: number;
    close_price?: number;
    market_value: number | null;
};

/** Fields shared by complete and partial valuation responses. */
type PortfolioValuationBase = {
    portfolio_id: number;
    date: string;
    exchange: string;
    positions: PortfolioValuationPosition[];
    known_market_value: number;
};

/** A total is available only when every position has a resolved price. */
type PortfolioValuationResult =
    | (PortfolioValuationBase & {
        valuation_status: "COMPLETE";
        total_market_value: number;
    })
    | (PortfolioValuationBase & {
        valuation_status: "PARTIAL";
        total_market_value: null;
    });

export class PortfolioService {
    private readonly transactionService: TransactionService;
    private readonly portfolioRepository: PortfolioRepository;
    private readonly holdingRepository: HoldingRepository;
    private readonly userRepository: UserRepository;
    private readonly securityRepository: SecurityRepository;
    private readonly priceResolver: PriceResolver;

    constructor(
        private readonly db: Database.Database,
        priceResolutionDependencies?: PriceResolutionDependencies
    ) {
        this.transactionService = new TransactionService(db);
        this.portfolioRepository = new PortfolioRepository(db);
        this.holdingRepository = new HoldingRepository(db);
        this.userRepository = new UserRepository();
        this.securityRepository = new SecurityRepository(db);
        // Preserve direct construction while keeping freshness checks enabled;
        // the application composition root supplies its calendar explicitly.
        const freshnessDependencies = priceResolutionDependencies ?? {
            equityFreshnessPolicy: new NseEquityFreshnessPolicy(),
            tradingCalendar: new WeekdayTradingCalendar(),
        };
        this.priceResolver = new PriceResolver(db, freshnessDependencies);
    }

    createPortfolio(userId: number, name: string) {
        const user = this.userRepository.findById(userId);

        if (!user) {
            return null;
        }

        return this.portfolioRepository.create(userId, name);
    }

    getPortfolio(id: number) {
        return this.portfolioRepository.findById(id);
    }

    getPortfoliosForUser(userId: number) {
        return this.portfolioRepository.findByUserId(userId);
    }

    getHoldings(
        portfolioId: number,
        asOfDate: string = currentIstDate()
    ): ReturnType<PortfolioRepository["findHoldings"]> {
        return this.db.transaction(() => {
            const quantities = new Map(
                this.transactionService.findSecurityQuantitiesAsOf(portfolioId, asOfDate)
                    .map(({ security_id, quantity }) => [security_id, quantity] as const)
            );
            for (const quantity of quantities.values()) {
                if (quantity < -1e-9) {
                    throw new Error("Insufficient holding");
                }
            }

            const existing = this.portfolioRepository.findHoldings(portfolioId);
            const existingIds = new Set(existing.map((holding) => holding.security_id));
            for (const holding of existing) {
                const quantity = Math.max(0, quantities.get(holding.security_id) ?? 0);
                if (holding.quantity !== quantity) {
                    this.holdingRepository.setQuantity(holding.holding_id, quantity);
                }
            }
            for (const [securityId, quantity] of quantities) {
                if (quantity > 0 && !existingIds.has(securityId)) {
                    this.holdingRepository.create(portfolioId, securityId, quantity);
                }
            }

            const positiveQuantities = new Map(
                [...quantities].filter(([, quantity]) => quantity > 0)
            );
            const holdings: ReturnType<PortfolioRepository["findHoldings"]> = [];
            for (const holding of this.portfolioRepository.findHoldings(portfolioId)) {
                const quantity = positiveQuantities.get(holding.security_id);
                if (quantity !== undefined) {
                    holdings.push({ ...holding, quantity });
                    positiveQuantities.delete(holding.security_id);
                }
            }

            if (positiveQuantities.size > 0) {
                throw new Error(`Missing holding metadata for portfolio ${portfolioId}`);
            }

            return holdings;
        })();
    }

    getHoldingsAsOf(portfolioId: number, date: string) {
        return this.transactionService.findSecuritiesHeldAsOf(
            portfolioId,
            date
        );
    }


    /**
     * Values holdings as of the requested date using prices from the exchange.
     * Positions without usable price data are returned with their status, and
     * prevent reporting a complete portfolio total. Each position includes the
     * security's ISIN, or null when the security or its ISIN is unavailable.
     */
    getPortfolioValuation(
        portfolioId: number,
        date: string,
        exchangeCode: string
    ): PortfolioValuationResult {
        const holdings = this.transactionService.findSecuritiesHeldAsOf(
            portfolioId,
            date
        );

        // Resolve holdings independently so missing data for one position does
        // not prevent the remaining positions from being valued.
        const positions: PortfolioValuationPosition[] = holdings.map(
            (holding) => {
                const security = this.securityRepository.findById(
                    holding.security_id
                );

                const assetType = this.securityRepository.findAssetTypeById(
                    holding.security_id
                );

                const outcome = this.priceResolver.resolveWithStatus({
                    securityId: holding.security_id,
                    valuationDate: date,
                    exchangeCode,
                });

                if (
                    outcome.status !== "RESOLVED" &&
                    outcome.status !== "RESOLVED_STALE"
                ) {
                    return {
                        security_id: holding.security_id,
                        security_name: security?.name ?? null,
                        isin: security?.isin ?? null,
                        asset_type: assetType?.asset_type ?? null,
                        quantity: holding.quantity,
                        valuation_status: outcome.status,
                        price: null,
                        price_effective_date: null,
                        market_value: null,
                    };
                }

                const resolvedPrice = outcome.price;
                const marketValue = holding.quantity * resolvedPrice.value;

                return {
                    security_id: holding.security_id,
                    security_name: security?.name ?? null,
                    isin: security?.isin ?? null,
                    asset_type: assetType?.asset_type ?? null,
                    quantity: holding.quantity,
                    valuation_status: outcome.status === "RESOLVED_STALE"
                        ? "RESOLVED_STALE"
                        : "VALUED",
                    price: resolvedPrice.value,
                    price_effective_date: resolvedPrice.effectiveDate,

                    ...(resolvedPrice.listingId !== undefined && {
                        listing_id: resolvedPrice.listingId,
                        close_price: resolvedPrice.value,
                    }),

                    market_value: marketValue,
                };
            }
        );

        // Include only resolved positions in the known subtotal.
        const knownMarketValue = positions.reduce(
            (total, position) =>
                total + (position.market_value ?? 0),
            0
        );

        const isComplete = positions.every(
            (position) => position.valuation_status === "VALUED"
        );

        const base: PortfolioValuationBase = {
            portfolio_id: portfolioId,
            date,
            exchange: exchangeCode,
            positions,
            known_market_value: knownMarketValue,
        };

        if (isComplete) {
            return {
                ...base,
                valuation_status: "COMPLETE",
                total_market_value: knownMarketValue,
            };
        }

        // A partial subtotal is not the portfolio's complete market value.
        return {
            ...base,
            valuation_status: "PARTIAL",
            total_market_value: null,
        };
    }


}