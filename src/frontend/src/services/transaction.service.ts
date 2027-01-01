export interface PortfolioTransaction {
    id: number;
    portfolio_id: number;
    security_id: number;
    security_name: string;
    isin: string | null;
    type: "BUY" | "SELL" | "SPLIT";
    quantity: number | null;
    price: number | null;
    split_numerator: number | null;
    split_denominator: number | null;
    transaction_date: string;
}

import { apiRequest } from "./api";

export interface PortfolioTransaction {
    id: number;
    portfolio_id: number;
    security_id: number;
    security_name: string;
    isin: string | null;
    type: "BUY" | "SELL" | "SPLIT";
    quantity: number | null;
    price: number | null;
    split_numerator: number | null;
    split_denominator: number | null;
    transaction_date: string;
}

/**
 * Fetches transactions for a portfolio, optionally restricted to a date range.
 * Builds the portfolio transaction API URL and handles the API request.
 */
export async function getPortfolioTransactions(
    portfolioId: number,
    from?: string,
    to?: string,
): Promise<PortfolioTransaction[]> {
    const params = new URLSearchParams();

    if (from) params.set("from", from);
    if (to) params.set("to", to);

    const query = params.toString();
    const path =
        `/api/portfolios/${portfolioId}/transactions` +
        (query ? `?${query}` : "");

    return apiRequest<PortfolioTransaction[]>(
        path,
        { method: "GET" },
        "Unable to retrieve portfolio transactions",
    );
}