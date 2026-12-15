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