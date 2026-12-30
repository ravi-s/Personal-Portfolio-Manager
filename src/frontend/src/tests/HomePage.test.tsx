import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	render,
	screen,
	waitFor,
	fireEvent,
	within,
} from "@testing-library/react";

import HomePage from "../pages/HomePage";
import {
	getPortfolios,
	getPortfolioValuation,
	type Portfolio,
	type PortfolioValuation,
} from "../services/portfolio.service";

vi.mock("../services/portfolio.service", () => ({
	getPortfolios: vi.fn(),
	getPortfolioValuation: vi.fn(),
}));

const getPortfoliosMock = vi.mocked(getPortfolios);
const getPortfolioValuationMock = vi.mocked(getPortfolioValuation);

const portfolios: Portfolio[] = [{ id: 1, user_id: 7, name: "Zerodha" }];

const completeValuation: PortfolioValuation = {
	portfolio_id: 1,
	date: "2026-12-15",
	exchange: "NSE",
	valuation_status: "COMPLETE",
	total_market_value: 1_000_000,
	known_market_value: 1_000_000,
	positions: [
		{
			security_id: 11,
			security_name: "Reliance Industries",
			isin: null,
			asset_type: "EQUITY",
			quantity: 100,
			valuation_status: "VALUED",
			price: 4000,
			price_effective_date: "2026-12-15",
			market_value: 400_000,
		},
		{
			security_id: 12,
			security_name: "Nifty ETF",
			isin: null,
			asset_type: "ETF",
			quantity: 100,
			valuation_status: "VALUED",
			price: 2000,
			price_effective_date: "2026-12-15",
			market_value: 200_000,
		},
		{
			security_id: 13,
			security_name: "Equity Mutual Fund",
			isin: null,
			asset_type: "MUTUAL_FUND",
			quantity: 1000,
			valuation_status: "VALUED",
			price: 400,
			price_effective_date: "2026-12-15",
			market_value: 400_000,
		},
	],
};

const partialValuation: PortfolioValuation = {
	portfolio_id: 1,
	date: "2026-12-15",
	exchange: "NSE",
	valuation_status: "PARTIAL",
	total_market_value: null,
	known_market_value: 600_000,
	positions: [
		{
			security_id: 11,
			security_name: "Reliance Industries",
			isin: null,
			asset_type: "EQUITY",
			quantity: 100,
			valuation_status: "VALUED",
			price: 6000,
			price_effective_date: "2026-12-15",
			market_value: 600_000,
		},
		{
			security_id: 12,
			security_name: "Tata Consultancy Services",
			isin: null,
			asset_type: "EQUITY",
			quantity: 10,
			valuation_status: "MISSING_PRICE",
			price: null,
			price_effective_date: null,
			market_value: null,
		},
		{
			security_id: 13,
			security_name: "Mutual Fund Scheme",
			isin: null,
			asset_type: "MUTUAL_FUND",
			quantity: 100,
			valuation_status: "MISSING_NAV",
			price: null,
			price_effective_date: null,
			market_value: null,
		},
	],
};

describe("Executive Cockpit", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		getPortfoliosMock.mockResolvedValue(portfolios);
		getPortfolioValuationMock.mockResolvedValue(completeValuation);
	});

	it("shows a loading state while portfolio data is being retrieved", () => {
		getPortfoliosMock.mockReturnValue(new Promise(() => {}));

		render(<HomePage />);

		expect(
			screen.getByRole("heading", {
				name: "Executive Cockpit",
			}),
		).toBeInTheDocument();

		expect(screen.getByText(/loading/i)).toBeInTheDocument();
	});

	it("shows an empty state when the user has no portfolios", async () => {
		getPortfoliosMock.mockResolvedValue([]);

		render(<HomePage />);

		expect(await screen.findByText(/no portfolios/i)).toBeInTheDocument();

		expect(getPortfolioValuationMock).not.toHaveBeenCalled();
	});

	it("retrieves valuation for the available portfolio", async () => {
		render(<HomePage />);

		await waitFor(() => {
			expect(getPortfolioValuationMock).toHaveBeenCalledWith(
				1,
				expect.any(String),
				"NSE",
			);
		});
	});

	it("displays the complete portfolio market value and valuation date", async () => {
		render(<HomePage />);

		expect(await screen.findByText(/10,00,000/)).toBeInTheDocument();

		const summary = screen.getByRole("region", {
			name: "Portfolio valuation summary",
		});

		expect(within(summary).getByText(/15 Dec 2026/i)).toBeInTheDocument();
	});

	it("displays equity and mutual-fund allocation from valued positions", async () => {
		render(<HomePage />);

		const allocation = await screen.findByRole("region", {
			name: "Asset allocation",
		});

		expect(within(allocation).getByText("Equity")).toBeInTheDocument();

		expect(within(allocation).getByText("Mutual Funds")).toBeInTheDocument();

		expect(within(allocation).getByText("60%")).toBeInTheDocument();
		expect(within(allocation).getByText("40%")).toBeInTheDocument();
	});

	it("shows zero value when the portfolio has no holdings", async () => {
		getPortfolioValuationMock.mockResolvedValue({
			...completeValuation,
			positions: [],
			known_market_value: 0,
			total_market_value: 0,
		});

		render(<HomePage />);

		expect(await screen.findByText("₹0")).toBeInTheDocument();
		expect(screen.getByText(/no holdings/i)).toBeInTheDocument();
	});

	it("does not present known market value as total value for a partial valuation", async () => {
		getPortfolioValuationMock.mockResolvedValue(partialValuation);

		render(<HomePage />);

		expect(await screen.findByText(/partial valuation/i)).toBeInTheDocument();

		expect(
			screen.queryByText(/total portfolio value/i),
		).not.toBeInTheDocument();

		const summary = screen.getByRole("region", {
			name: "Portfolio valuation summary",
		});

		expect(within(summary).getByText(/6,00,000/)).toBeInTheDocument();
	});

	it("identifies positions with missing prices and NAVs", async () => {
		getPortfolioValuationMock.mockResolvedValue(partialValuation);

		render(<HomePage />);

		expect(
			await screen.findByText(/Tata Consultancy Services/i),
		).toBeInTheDocument();

		expect(screen.getByText(/Mutual Fund Scheme/i)).toBeInTheDocument();

		expect(screen.getByText(/missing price/i)).toBeInTheDocument();
		expect(screen.getByText(/missing nav/i)).toBeInTheDocument();
	});

	it("shows an error state when portfolio retrieval fails", async () => {
		getPortfoliosMock.mockRejectedValue(
			new Error("Unable to retrieve portfolios"),
		);

		render(<HomePage />);

		expect(
			await screen.findByText(/unable to retrieve portfolios/i),
		).toBeInTheDocument();
	});

	it("shows an error state when valuation retrieval fails", async () => {
		getPortfolioValuationMock.mockRejectedValue(
			new Error("Valuation service unavailable"),
		);

		render(<HomePage />);

		expect(
			await screen.findByText(/valuation service unavailable/i),
		).toBeInTheDocument();
	});

	it("allows the user to select a portfolio when multiple portfolios exist", async () => {
		getPortfoliosMock.mockResolvedValue([
			...portfolios,
			{ id: 2, user_id: 7, name: "Other Portfolio" },
		]);

		render(<HomePage />);

		const selector = await screen.findByRole("combobox", {
			name: /portfolio/i,
		});

		fireEvent.change(selector, { target: { value: "2" } });

		await waitFor(() => {
			expect(getPortfolioValuationMock).toHaveBeenCalledWith(
				2,
				expect.any(String),
				"NSE",
			);
		});
	});
});
