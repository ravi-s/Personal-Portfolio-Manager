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
    getCurrentPortfolioHoldings,
    getPortfolioHoldings,
    getPortfolioValuation,
    getPortfolios,
    type Portfolio,
    type PortfolioHoldingsResponse,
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
            isin: "INE002A01018",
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
            isin: null,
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

const holdings: PortfolioHoldingsResponse = {
    portfolioId: 1,
    asOfDate: "2026-09-23",
    holdings: [
        { holding_id: 101, security_id: 11, security_name: "Reliance", isin: "INE002A01018", quantity: 100 },
        { holding_id: 102, security_id: 12, security_name: "TCS", isin: null, quantity: 10 },
    ],
};

const combinedValuation: PortfolioValuation = {
    ...partialValuation,
    positions: [...partialValuation.positions, ...completeValuation.positions],
    known_market_value: 265000,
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

    it("retrieves the current holdings envelope", async () => {
        apiRequestMock.mockResolvedValueOnce(holdings);

        await expect(getPortfolioHoldings(1)).resolves.toEqual(holdings);
        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/1/holdings",
            { method: "GET" },
            "Unable to retrieve portfolio holdings",
        );
    });

    it("joins all holdings by security ID, preserving partial valuations and metadata", async () => {
        apiRequestMock.mockResolvedValueOnce(holdings).mockResolvedValueOnce(combinedValuation);

        await expect(getCurrentPortfolioHoldings(1)).resolves.toEqual({
            portfolio_id: 1,
            as_of_date: "2026-09-23",
            exchange: "NSE",
            valuation_status: "PARTIAL",
            total_market_value: null,
            known_market_value: 265000,
            positions: [
                { ...completeValuation.positions[0], holding_id: 101, isin: "INE002A01018" },
                { ...partialValuation.positions[0], holding_id: 102, isin: null },
            ],
        });
        expect(apiRequestMock.mock.calls.map(([url]) => url)).toEqual([
            "/api/portfolios/1/holdings",
            "/api/portfolios/1/valuation?date=2026-09-23&exchange=NSE",
        ]);
    });

    it("preserves valuation ISINs when holdings ISINs differ", async () => {
        const differingHoldings: PortfolioHoldingsResponse = {
            ...holdings,
            holdings: holdings.holdings.map((holding) => ({
                ...holding,
                isin: holding.security_id === 11 ? null : "INE000A01012",
            })),
        };
        apiRequestMock.mockResolvedValueOnce(differingHoldings).mockResolvedValueOnce(combinedValuation);

        const result = await getCurrentPortfolioHoldings(1);

        expect(result.positions.map((position) => position.isin)).toEqual([
            "INE002A01018",
            null,
        ]);
    });

    it("uses the holdings date instead of the browser date for valuation", async () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2030-01-15T12:00:00Z"));
            apiRequestMock.mockResolvedValueOnce(holdings).mockResolvedValueOnce(combinedValuation);

            await getCurrentPortfolioHoldings(1);

            expect(apiRequestMock.mock.calls[1][0]).toBe(
                "/api/portfolios/1/valuation?date=2026-09-23&exchange=NSE",
            );
        } finally {
            vi.useRealTimers();
        }
    });

    it.each([
        ["MISSING_PRICE", "EQUITY"],
        ["MISSING_NAV", "MUTUAL_FUND"],
    ] as const)("retains a position with %s and null valuation", async (status, assetType) => {
        const position = {
            ...partialValuation.positions[0],
            asset_type: assetType,
            valuation_status: status,
        };
        apiRequestMock
            .mockResolvedValueOnce({ ...holdings, holdings: [holdings.holdings[1]] })
            .mockResolvedValueOnce({ ...partialValuation, positions: [position] });

        const result = await getCurrentPortfolioHoldings(1);

        expect(result.positions).toEqual([{
            ...position,
            holding_id: 102,
            isin: null,
        }]);
        expect(result.positions[0]).toMatchObject({
            valuation_status: status,
            price: null,
            market_value: null,
        });
    });

    it("preserves backend market values without recalculating them", async () => {
        const position = { ...completeValuation.positions[0], market_value: 12345 };
        apiRequestMock
            .mockResolvedValueOnce({ ...holdings, holdings: [holdings.holdings[0]] })
            .mockResolvedValueOnce({
                ...completeValuation,
                positions: [position],
                known_market_value: 12346,
                total_market_value: 12347,
            });

        const result = await getCurrentPortfolioHoldings(1);

        expect(result.positions[0].market_value).toBe(12345);
        expect(result.known_market_value).toBe(12346);
        expect(result.total_market_value).toBe(12347);
    });

    it("uses the supplied exchange and handles empty portfolios", async () => {
        apiRequestMock
            .mockResolvedValueOnce({ ...holdings, holdings: [] })
            .mockResolvedValueOnce({
                ...completeValuation, exchange: "BSE", positions: [],
                known_market_value: 0, total_market_value: 0,
            });

        const result = await getCurrentPortfolioHoldings(1, "BSE");
        expect(result.positions).toEqual([]);
        expect(result.exchange).toBe("BSE");
        expect(apiRequestMock.mock.calls[1][0]).toBe(
            "/api/portfolios/1/valuation?date=2026-09-23&exchange=BSE",
        );
    });

    it.each<[string, PortfolioHoldingsResponse, PortfolioValuation, RegExp]>([
        ["holdings portfolio", { ...holdings, portfolioId: 2 }, combinedValuation, /requested portfolio/],
        ["valuation portfolio", holdings, { ...combinedValuation, portfolio_id: 2 }, /portfolio or date/],
        ["valuation date", holdings, { ...combinedValuation, date: "2026-09-24" }, /portfolio or date/],
        ["missing valuation position", holdings, { ...combinedValuation, positions: [combinedValuation.positions[0]] }, /Missing valuation position/],
        ["extra valuation position", { ...holdings, holdings: [holdings.holdings[0]] }, combinedValuation, /missing from holdings/],
        ["quantity mismatch", holdings, {
            ...combinedValuation,
            positions: [{ ...combinedValuation.positions[0], quantity: 11 }, combinedValuation.positions[1]],
        }, /Quantity mismatch/],
        ["duplicate valuation position", holdings, {
            ...combinedValuation,
            positions: [...combinedValuation.positions, combinedValuation.positions[0]],
        }, /Duplicate valuation position/],
        ["duplicate holding", { ...holdings, holdings: [...holdings.holdings, holdings.holdings[0]] }, combinedValuation, /Missing valuation position/],
    ])("rejects inconsistent snapshots: %s", async (_case, holdingResponse, valuationResponse, error) => {
        apiRequestMock.mockResolvedValueOnce(holdingResponse).mockResolvedValueOnce(valuationResponse);

        await expect(getCurrentPortfolioHoldings(1)).rejects.toThrow(error);
    });

    it.each(["holdings", "valuation"])("propagates %s API errors", async (stage) => {
        const error = new ApiError(`${stage} failed`, 500);
        if (stage === "valuation") {
            apiRequestMock.mockResolvedValueOnce(holdings);
        }
        apiRequestMock.mockRejectedValueOnce(error);

        await expect(getCurrentPortfolioHoldings(1)).rejects.toBe(error);
        if (stage === "holdings") {
            expect(apiRequestMock).toHaveBeenCalledTimes(1);
        }
    });
});
