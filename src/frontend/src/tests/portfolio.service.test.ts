import {
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import { ApiError, apiRequest } from "../services/api";
import {
    createPortfolio,
    getPortfolioValuation,
    getPortfolios,
    type Portfolio,
    type PortfolioValuation,
} from "../services/portfolio.service";

vi.mock("../services/api", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../services/api")>();

    return {
        ...actual,
        apiRequest: vi.fn(),
    };
});

const apiRequestMock = vi.mocked(apiRequest);

const completeValuation: PortfolioValuation = {
    portfolio_id: 1,
    date: "2026-09-23",
    exchange: "NSE",
    positions: [
        {
            security_id: 11,
            security_name: "Reliance Industries Limited",
            asset_type: "EQUITY",
            quantity: 100,
            valuation_status: "VALUED",
            price: 2650,
            price_effective_date: "2026-09-23",
            listing_id: 1,
            close_price: 2650,
            market_value: 265000,
        },
    ],
    known_market_value: 265000,
    valuation_status: "COMPLETE",
    total_market_value: 265000,
};

const partialValuation: PortfolioValuation = {
    portfolio_id: 1,
    date: "2026-09-23",
    exchange: "NSE",
    positions: [
        {
            security_id: 12,
            security_name: "Tata Consultancy Services Limited",
            asset_type: "EQUITY",
            quantity: 10,
            valuation_status: "MISSING_PRICE",
            price: null,
            price_effective_date: null,
            market_value: null,
        },
    ],
    known_market_value: 0,
    valuation_status: "PARTIAL",
    total_market_value: null,
};

describe("portfolio service", () => {
    beforeEach(() => {
        apiRequestMock.mockReset();
    });

    it("delegates portfolio retrieval and returns the API response", async () => {
        const portfolios: Portfolio[] = [
            { id: 1, user_id: 7, name: "Long-term investments" },
        ];
        apiRequestMock.mockResolvedValueOnce(portfolios);

        await expect(getPortfolios()).resolves.toEqual(portfolios);
        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios",
            { method: "GET" },
            "Unable to retrieve portfolios",
        );
    });

    it("propagates API errors when retrieving portfolios", async () => {
        const error = new ApiError("Authentication required", 401);
        apiRequestMock.mockRejectedValueOnce(error);

        await expect(getPortfolios()).rejects.toBe(error);
    });

    it("delegates portfolio creation and returns the API response", async () => {
        const portfolio: Portfolio = {
            id: 2,
            user_id: 7,
            name: "Retirement",
        };
        apiRequestMock.mockResolvedValueOnce(portfolio);

        await expect(createPortfolio("Retirement")).resolves.toEqual(
            portfolio,
        );
        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios",
            {
                method: "POST",
                body: JSON.stringify({ name: "Retirement" }),
            },
            "Unable to create portfolio",
        );
    });

    it("propagates API errors when creating a portfolio", async () => {
        const error = new ApiError("Portfolio creation failed", 500);
        apiRequestMock.mockRejectedValueOnce(error);

        await expect(createPortfolio("Retirement")).rejects.toBe(error);
    });

    it("retrieves portfolio valuation and returns the API response", async () => {
        apiRequestMock.mockResolvedValueOnce(completeValuation);

        await expect(
            getPortfolioValuation(1, "2026-09-23", "NSE"),
        ).resolves.toEqual(completeValuation);

        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/1/valuation?date=2026-09-23&exchange=NSE",
            { method: "GET" },
            "Unable to retrieve portfolio valuation",
        );
    });

    it("preserves partial valuation and missing market-data information", async () => {
        apiRequestMock.mockResolvedValueOnce(partialValuation);

        const result = await getPortfolioValuation(
            1,
            "2026-09-23",
            "NSE",
        );

        expect(result.valuation_status).toBe("PARTIAL");
        expect(result.total_market_value).toBeNull();
        expect(result.known_market_value).toBe(0);

        expect(result.positions[0]).toMatchObject({
            valuation_status: "MISSING_PRICE",
            price: null,
            market_value: null,
        });
    });

    it("propagates API errors when retrieving portfolio valuation", async () => {
        const error = new ApiError(
            "Portfolio valuation failed",
            500,
        );

        apiRequestMock.mockRejectedValueOnce(error);

        await expect(
            getPortfolioValuation(1, "2026-09-23", "NSE"),
        ).rejects.toBe(error);
    });
});
