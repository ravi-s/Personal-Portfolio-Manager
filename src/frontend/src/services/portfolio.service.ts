import { apiRequest } from "./api";

/** Portfolio fields returned by the portfolio API. */
export interface Portfolio {
    id: number;
    user_id: number;
    name: string;
}

export type ValuationPositionStatus =
    | "VALUED"
    | "MISSING_SECURITY"
    | "MISSING_LISTING"
    | "MISSING_PRICE"
    | "MISSING_NAV";

export interface PortfolioValuationPosition {
    security_id: number;
    security_name: string | null;
    isin: string | null;
    asset_type: "EQUITY" | "ETF" | "MUTUAL_FUND" | null;
    quantity: number;
    valuation_status: ValuationPositionStatus;
    price: number | null;
    price_effective_date: string | null;
    listing_id?: number;
    close_price?: number;
    market_value: number | null;
}

interface PortfolioValuationBase {
    portfolio_id: number;
    date: string;
    exchange: string;
    positions: PortfolioValuationPosition[];
    known_market_value: number;
}

export type PortfolioValuation =
    | (PortfolioValuationBase & {
        valuation_status: "COMPLETE";
        total_market_value: number;
    })
    | (PortfolioValuationBase & {
        valuation_status: "PARTIAL";
        total_market_value: null;
    });

export interface PortfolioHolding {
    holding_id: number;
    security_id: number;
    security_name: string;
    isin: string | null;
    quantity: number;
}

export interface PortfolioHoldingsResponse {
    portfolioId: number;
    asOfDate: string;
    holdings: PortfolioHolding[];
}

export interface CurrentHoldingPosition
    extends PortfolioValuationPosition {
    holding_id: number;
}

export interface CurrentPortfolioHoldings {
    portfolio_id: number;
    as_of_date: string;
    exchange: string;
    valuation_status: "COMPLETE" | "PARTIAL";
    total_market_value: number | null;
    known_market_value: number;
    positions: CurrentHoldingPosition[];
}
/**
 * Retrieves the portfolios available to the authenticated user.
 *
 * @returns The user's portfolios, as returned by `GET /api/portfolios`.
 * API errors use the server error message when available, or
 * "Unable to retrieve portfolios" otherwise.
 */
export async function getPortfolios(): Promise<Portfolio[]> {
    return apiRequest<Portfolio[]>(
        "/api/portfolios",
        { method: "GET" },
        "Unable to retrieve portfolios",
    );
}

/**
 * Creates a portfolio for the authenticated user.
 *
 * @param name Name to submit as the portfolio's `name`.
 * @returns The created portfolio, as returned by `POST /api/portfolios`.
 * API errors use the server error message when available, or
 * "Unable to create portfolio" otherwise.
 */
export async function createPortfolio(name: string): Promise<Portfolio> {
    return apiRequest<Portfolio>(
        "/api/portfolios",
        {
            method: "POST",
            body: JSON.stringify({ name }),
        },
        "Unable to create portfolio",
    );

}

/**
 * Retrieves portfolio market valuation for the requested date and exchange.
 *
 * The backend resolves equity/ETF prices and mutual-fund NAVs.
 * Partial valuations are returned as valid responses; API errors propagate.
 */
export async function getPortfolioValuation(
    portfolioId: number,
    date: string,
    exchange: string,
): Promise<PortfolioValuation> {
    const query = new URLSearchParams({
        date,
        exchange,
    });

    return apiRequest<PortfolioValuation>(
        `/api/portfolios/${portfolioId}/valuation?${query.toString()}`,
        { method: "GET" },
        "Unable to retrieve portfolio valuation",
    );
}

/** Retrieves current holdings and their effective date. API errors propagate. */
export async function getPortfolioHoldings(
    portfolioId: number,
): Promise<PortfolioHoldingsResponse> {
    return apiRequest<PortfolioHoldingsResponse>(
        `/api/portfolios/${portfolioId}/holdings`,
        { method: "GET" },
        "Unable to retrieve portfolio holdings",
    );
}

/**
 * Joins current holdings to their valuation on the holdings' effective date.
 * Rejects inconsistent snapshots; partial valuations remain valid responses.
 * Position ISINs come from the valuation response.
 */
export async function getCurrentPortfolioHoldings(
    portfolioId: number,
    exchange = "NSE",
): Promise<CurrentPortfolioHoldings> {
    const holdings = await getPortfolioHoldings(portfolioId);
    if (holdings.portfolioId !== portfolioId) {
        throw new Error("Holdings portfolio does not match the requested portfolio");
    }

    const valuation = await getPortfolioValuation(portfolioId, holdings.asOfDate, exchange);
    if (valuation.portfolio_id !== holdings.portfolioId || valuation.date !== holdings.asOfDate) {
        throw new Error("Holdings and valuation portfolio or date do not match");
    }

    const valuationBySecurity = new Map<number, PortfolioValuationPosition>();
    for (const position of valuation.positions) {
        if (valuationBySecurity.has(position.security_id)) {
            throw new Error(`Duplicate valuation position for security ${position.security_id}`);
        }
        valuationBySecurity.set(position.security_id, position);
    }

    const positions = holdings.holdings.map((holding): CurrentHoldingPosition => {
        const position = valuationBySecurity.get(holding.security_id);
        if (!position) {
            throw new Error(`Missing valuation position for security ${holding.security_id}`);
        }
        if (position.quantity !== holding.quantity) {
            throw new Error(`Quantity mismatch for security ${holding.security_id}`);
        }
        valuationBySecurity.delete(holding.security_id);
        return { ...position, holding_id: holding.holding_id };
    });

    if (valuationBySecurity.size > 0) {
        throw new Error("Valuation contains positions missing from holdings");
    }

    return {
        portfolio_id: holdings.portfolioId,
        as_of_date: holdings.asOfDate,
        exchange: valuation.exchange,
        valuation_status: valuation.valuation_status,
        total_market_value: valuation.total_market_value,
        known_market_value: valuation.known_market_value,
        positions,
    };
}