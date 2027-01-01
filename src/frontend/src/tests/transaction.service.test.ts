import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiRequest } from "../services/api";
import {
    getPortfolioTransactions,
    type PortfolioTransaction,
} from "../services/transaction.service";

vi.mock("../services/api", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../services/api")>();
    return {
        ...actual,
        apiRequest: vi.fn(),
    };
});

const apiRequestMock = vi.mocked(apiRequest);

const transactions: PortfolioTransaction[] = [
    {
        id: 12,
        portfolio_id: 3,
        security_id: 7,
        security_name: "Route Security",
        isin: "INE000A01011",
        type: "BUY",
        quantity: 10,
        price: 125,
        split_numerator: null,
        split_denominator: null,
        transaction_date: "2026-09-30",
    },
    {
        id: 11,
        portfolio_id: 3,
        security_id: 8,
        security_name: "Security Without ISIN",
        isin: null,
        type: "SPLIT",
        quantity: null,
        price: null,
        split_numerator: 2,
        split_denominator: 1,
        transaction_date: "2026-09-29",
    },
];

describe("transaction service", () => {
    beforeEach(() => {
        apiRequestMock.mockReset();
    });

    it("retrieves portfolio transactions without date filters", async () => {
        apiRequestMock.mockResolvedValueOnce(transactions);

        await expect(getPortfolioTransactions(3)).resolves.toEqual(transactions);
        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/3/transactions",
            { method: "GET" },
            "Unable to retrieve portfolio transactions",
        );
    });

    it("preserves transaction metadata, nullable ISIN and SPLIT fields", async () => {
        apiRequestMock.mockResolvedValueOnce(transactions);

        const result = await getPortfolioTransactions(3);

        expect(result[0]).toMatchObject({
            security_name: "Route Security",
            isin: "INE000A01011",
            type: "BUY",
            quantity: 10,
            price: 125,
        });
        expect(result[1]).toMatchObject({
            security_name: "Security Without ISIN",
            isin: null,
            type: "SPLIT",
            quantity: null,
            price: null,
            split_numerator: 2,
            split_denominator: 1,
        });
    });

    it("adds both inclusive date bounds to the request query", async () => {
        apiRequestMock.mockResolvedValueOnce(transactions);

        await getPortfolioTransactions(3, "2026-09-01", "2026-09-30");

        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/3/transactions?from=2026-09-01&to=2026-09-30",
            { method: "GET" },
            "Unable to retrieve portfolio transactions",
        );
    });

    it("supports a from-only date filter", async () => {
        apiRequestMock.mockResolvedValueOnce([]);

        await getPortfolioTransactions(3, "2026-09-01");

        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/3/transactions?from=2026-09-01",
            { method: "GET" },
            "Unable to retrieve portfolio transactions",
        );
    });

    it("supports a to-only date filter", async () => {
        apiRequestMock.mockResolvedValueOnce([]);

        await getPortfolioTransactions(3, undefined, "2026-09-30");

        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/3/transactions?to=2026-09-30",
            { method: "GET" },
            "Unable to retrieve portfolio transactions",
        );
    });

    it("propagates API errors when retrieving portfolio transactions", async () => {
        const error = new ApiError("Portfolio not found", 404);
        apiRequestMock.mockRejectedValueOnce(error);

        await expect(getPortfolioTransactions(3)).rejects.toBe(error);
    });
});
