import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import HoldingsPage from "../pages/HoldingsPage";
import {
  getCurrentPortfolioHoldings,
  getPortfolios,
} from "../services/portfolio.service";
import type {
  CurrentPortfolioHoldings,
  Portfolio,
} from "../services/portfolio.service";

vi.mock("../services/portfolio.service", () => ({
  getPortfolios: vi.fn(),
  getCurrentPortfolioHoldings: vi.fn(),
}));

const portfolios: Portfolio[] = [
  { id: 1, user_id: 1, name: "Long Term Investments" },
  { id: 2, user_id: 1, name: "Retirement Portfolio" },
];

const completeHoldings: CurrentPortfolioHoldings = {
  portfolio_id: 1,
  as_of_date: "2026-12-29",
  exchange: "NSE",
  valuation_status: "COMPLETE",
  total_market_value: 130000,
  known_market_value: 130000,
  positions: [
    {
      holding_id: 11,
      security_id: 101,
      security_name: "Example Equity Limited",
      isin: "INE002A01018",
      asset_type: "EQUITY",
      quantity: 25,
      valuation_status: "VALUED",
      price: 400,
      price_effective_date: "2026-12-29",
      market_value: 10000,
    },
    {
      holding_id: 12,
      security_id: 102,
      security_name: "Example Mutual Fund",
      isin: "INF123K01AB1",
      asset_type: "MUTUAL_FUND",
      quantity: 500,
      valuation_status: "VALUED",
      price: 230,
      price_effective_date: "2026-12-29",
      market_value: 115000,
    },
    {
      holding_id: 13,
      security_id: 103,
      security_name: "Example Index ETF",
      isin: "INF000A01001",
      asset_type: "ETF",
      quantity: 100,
      valuation_status: "VALUED",
      price: 50,
      price_effective_date: "2026-12-29",
      market_value: 5000,
    },
  ],
};

const partialHoldings: CurrentPortfolioHoldings = {
  ...completeHoldings,
  valuation_status: "PARTIAL",
  total_market_value: null,
  known_market_value: 15000,
  positions: [
    completeHoldings.positions[0],
    {
      ...completeHoldings.positions[1],
      valuation_status: "MISSING_NAV",
      price: null,
      price_effective_date: null,
      market_value: null,
    },
    completeHoldings.positions[2],
  ],
};

describe("HoldingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("HoldingsPage search, filters and sorting", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(getPortfolios).mockResolvedValue(portfolios);
      vi.mocked(getCurrentPortfolioHoldings).mockResolvedValue(completeHoldings);
    });

    async function renderHoldings() {
      const user = userEvent.setup();
      render(<HoldingsPage />);
      await screen.findByText("Example Equity Limited");
      return user;
    }

    function expectPositionOrder(names: string[]) {
      const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
      expect(rows).toHaveLength(names.length);
      names.forEach((name, index) => {
        expect(within(rows[index]).getByText(name)).toBeInTheDocument();
      });
    }

    it("shows all assets in alphabetical order by default", async () => {
      await renderHoldings();

      expectPositionOrder([
        "Example Equity Limited",
        "Example Index ETF",
        "Example Mutual Fund",
      ]);
    });

    it("filters Equity to both equities and ETFs, and All restores every position", async () => {
      const user = await renderHoldings();

      await user.click(screen.getByRole("button", { name: /^equity$/i }));
      expectPositionOrder(["Example Equity Limited", "Example Index ETF"]);
      expect(screen.queryByText("Example Mutual Fund")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /^all$/i }));
      expectPositionOrder(["Example Equity Limited", "Example Index ETF", "Example Mutual Fund"]);
    });

    it("filters Mutual Funds to mutual fund positions", async () => {
      const user = await renderHoldings();

      await user.click(screen.getByRole("button", { name: /^mutual funds$/i }));

      expectPositionOrder(["Example Mutual Fund"]);
    });

    it("searches security names by case-insensitive partial match", async () => {
      const user = await renderHoldings();

      await user.type(screen.getByRole("searchbox", { name: /search holdings/i }), "InDeX");

      expectPositionOrder(["Example Index ETF"]);
    });

    it("searches ISINs and keeps unvalued positions searchable", async () => {
      vi.mocked(getCurrentPortfolioHoldings).mockResolvedValue(partialHoldings);
      const user = await renderHoldings();

      await user.type(screen.getByRole("searchbox", { name: /search holdings/i }), "inf123k");

      expectPositionOrder(["Example Mutual Fund"]);
      expect(screen.getByText(/missing nav/i)).toBeInTheDocument();
    });

    it("combines search and asset type filters", async () => {
      const user = await renderHoldings();

      await user.click(screen.getByRole("button", { name: /^equity$/i }));
      await user.type(screen.getByRole("searchbox", { name: /search holdings/i }), "index");

      expectPositionOrder(["Example Index ETF"]);
      await user.click(screen.getByRole("button", { name: /^mutual funds$/i }));
      expect(screen.queryByText("Example Index ETF")).not.toBeInTheDocument();
      expect(screen.queryByText("Example Mutual Fund")).not.toBeInTheDocument();
    });

    it("sorts security names alphabetically in both directions", async () => {
      const user = await renderHoldings();

      await user.selectOptions(screen.getByLabelText(/sort by/i), "Security name");
      expectPositionOrder(["Example Equity Limited", "Example Index ETF", "Example Mutual Fund"]);

      await user.click(screen.getByRole("button", { name: /sort direction/i }));
      expectPositionOrder(["Example Mutual Fund", "Example Index ETF", "Example Equity Limited"]);
    });

    it("sorts quantities numerically in both directions", async () => {
      const user = await renderHoldings();

      await user.selectOptions(screen.getByLabelText(/sort by/i), "Quantity");
      expectPositionOrder(["Example Equity Limited", "Example Index ETF", "Example Mutual Fund"]);

      await user.click(screen.getByRole("button", { name: /sort direction/i }));
      expectPositionOrder(["Example Mutual Fund", "Example Index ETF", "Example Equity Limited"]);
    });

    it("sorts market values numerically in both directions", async () => {
      const user = await renderHoldings();

      await user.selectOptions(screen.getByLabelText(/sort by/i), "Market value");
      expectPositionOrder(["Example Index ETF", "Example Equity Limited", "Example Mutual Fund"]);

      await user.click(screen.getByRole("button", { name: /sort direction/i }));
      expectPositionOrder(["Example Mutual Fund", "Example Equity Limited", "Example Index ETF"]);
    });

    it("keeps missing market values last in both sort directions", async () => {
      vi.mocked(getCurrentPortfolioHoldings).mockResolvedValue(partialHoldings);
      const user = await renderHoldings();

      await user.selectOptions(screen.getByLabelText(/sort by/i), "Market value");
      expectPositionOrder(["Example Index ETF", "Example Equity Limited", "Example Mutual Fund"]);

      await user.click(screen.getByRole("button", { name: /sort direction/i }));
      expectPositionOrder(["Example Equity Limited", "Example Index ETF", "Example Mutual Fund"]);
      expect(screen.getByText(/missing nav/i)).toBeInTheDocument();
    });

    it("shows a clear no-results message when search matches nothing", async () => {
      const user = await renderHoldings();

      await user.type(screen.getByRole("searchbox", { name: /search holdings/i }), "not-a-security");

      expect(screen.getByText(/no (matching holdings|holdings (found|match)|results (found|match))/i)).toBeInTheDocument();
      expect(screen.queryByText(/no current holdings/i)).not.toBeInTheDocument();
      expect(screen.queryByText("Example Equity Limited")).not.toBeInTheDocument();
    });

    it("does not make API requests when search, filters or sorting change", async () => {
      const user = await renderHoldings();

      await user.click(screen.getByRole("button", { name: /^equity$/i }));
      await user.type(screen.getByRole("searchbox", { name: /search holdings/i }), "example");
      await user.selectOptions(screen.getByLabelText(/sort by/i), "Quantity");
      await user.click(screen.getByRole("button", { name: /sort direction/i }));

      expect(getPortfolios).toHaveBeenCalledTimes(1);
      expect(getCurrentPortfolioHoldings).toHaveBeenCalledTimes(1);
      expect(getCurrentPortfolioHoldings).toHaveBeenCalledWith(1);
    });

    it("searches the newly selected portfolio instead of the previous portfolio", async () => {
      vi.mocked(getCurrentPortfolioHoldings)
        .mockResolvedValueOnce(completeHoldings)
        .mockResolvedValueOnce({
          ...completeHoldings,
          portfolio_id: 2,
          total_market_value: 5000,
          known_market_value: 5000,
          positions: [{
            ...completeHoldings.positions[2],
            security_name: "Retirement Index ETF",
            isin: "INF999A01001",
          }],
        });
      const user = await renderHoldings();

      await user.selectOptions(screen.getByLabelText("Portfolio"), "2");
      await screen.findByText("Retirement Index ETF");
      await user.type(screen.getByRole("searchbox", { name: /search holdings/i }), "inf999");

      expectPositionOrder(["Retirement Index ETF"]);
      expect(screen.queryByText("Example Index ETF")).not.toBeInTheDocument();
      expect(getCurrentPortfolioHoldings).toHaveBeenCalledTimes(2);
      expect(getCurrentPortfolioHoldings).toHaveBeenLastCalledWith(2);
    });
  });

  it("displays a loading state while portfolios are being retrieved", () => {
    vi.mocked(getPortfolios).mockReturnValue(new Promise(() => {}));

    render(<HoldingsPage />);

    expect(screen.getByRole("status")).toHaveTextContent(/loading portfolios/i);
  });

  it("displays an empty state when the user has no portfolios", async () => {
    vi.mocked(getPortfolios).mockResolvedValue([]);

    render(<HoldingsPage />);

    expect(await screen.findByText(/no portfolios/i)).toBeInTheDocument();
    expect(getCurrentPortfolioHoldings).not.toHaveBeenCalled();
  });

  it("reports an error when portfolios cannot be retrieved", async () => {
    vi.mocked(getPortfolios).mockRejectedValue(
      new Error("Unable to retrieve portfolios"),
    );

    render(<HoldingsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to retrieve portfolios",
    );
    expect(getCurrentPortfolioHoldings).not.toHaveBeenCalled();
  });

  it("loads the first portfolio by default and displays its valued positions", async () => {
    vi.mocked(getPortfolios).mockResolvedValue(portfolios);
    vi.mocked(getCurrentPortfolioHoldings).mockResolvedValue(completeHoldings);

    render(<HoldingsPage />);

    expect(
      await screen.findByText("Example Equity Limited"),
    ).toBeInTheDocument();
    expect(getCurrentPortfolioHoldings).toHaveBeenCalledWith(1);
    expect(screen.getByLabelText("Portfolio")).toHaveValue("1");
    expect(screen.getByText("INE002A01018")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Example Equity Limited/i })).getByText("Equity")).toBeInTheDocument();
    expect(screen.getByText("25")).toBeInTheDocument();
    expect(screen.getByText("29 Dec 2026")).toBeInTheDocument();
    expect(screen.getByText(/₹1,30,000/)).toBeInTheDocument();
    expect(screen.getByText("Example Mutual Fund")).toBeInTheDocument();
  });

  it("reloads holdings when the selected portfolio changes", async () => {
    const user = userEvent.setup();
    const secondPortfolioHoldings: CurrentPortfolioHoldings = {
      ...completeHoldings,
      portfolio_id: 2,
      positions: [],
      total_market_value: 0,
      known_market_value: 0,
    };

    vi.mocked(getPortfolios).mockResolvedValue(portfolios);
    vi.mocked(getCurrentPortfolioHoldings)
      .mockResolvedValueOnce(completeHoldings)
      .mockResolvedValueOnce(secondPortfolioHoldings);

    render(<HoldingsPage />);

    await screen.findByText("Example Equity Limited");
    await user.selectOptions(screen.getByLabelText("Portfolio"), "2");

    await waitFor(() => {
      expect(getCurrentPortfolioHoldings).toHaveBeenLastCalledWith(2);
    });
    expect(await screen.findByText(/no current holdings/i)).toBeInTheDocument();
  });

  it("displays an empty state when the selected portfolio has no current holdings", async () => {
    vi.mocked(getPortfolios).mockResolvedValue([portfolios[0]]);
    vi.mocked(getCurrentPortfolioHoldings).mockResolvedValue({
      ...completeHoldings,
      positions: [],
      total_market_value: 0,
      known_market_value: 0,
    });

    render(<HoldingsPage />);

    expect(await screen.findByText(/no current holdings/i)).toBeInTheDocument();
  });

  it("reports an error when current holdings cannot be retrieved", async () => {
    vi.mocked(getPortfolios).mockResolvedValue([portfolios[0]]);
    vi.mocked(getCurrentPortfolioHoldings).mockRejectedValue(
      new Error("Unable to retrieve current holdings"),
    );

    render(<HoldingsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to retrieve current holdings",
    );
  });

  it("keeps unvalued positions visible and identifies a partial valuation", async () => {
    vi.mocked(getPortfolios).mockResolvedValue([portfolios[0]]);
    vi.mocked(getCurrentPortfolioHoldings).mockResolvedValue(partialHoldings);

    render(<HoldingsPage />);

    expect(await screen.findByText("Example Mutual Fund")).toBeInTheDocument();
    expect(screen.getByText(/partial valuation/i)).toBeInTheDocument();
    expect(screen.getByText(/known market value/i)).toBeInTheDocument();
    expect(screen.getByText(/missing nav/i)).toBeInTheDocument();
    expect(screen.getByText("INF123K01AB1")).toBeInTheDocument();
  });

  it("shows the loading state while the selected portfolio holdings are loading", async () => {
    vi.mocked(getPortfolios).mockResolvedValue(portfolios);
    vi.mocked(getCurrentPortfolioHoldings).mockReturnValue(
      new Promise(() => {}),
    );

    render(<HoldingsPage />);

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/loading holdings/i);
    });
  });

  it("shows backend amounts and precise quantities without inventing performance figures", async () => {
    vi.mocked(getPortfolios).mockResolvedValue([portfolios[0]]);
    vi.mocked(getCurrentPortfolioHoldings).mockResolvedValue({
      ...completeHoldings,
      total_market_value: 12347,
      positions: [{
        ...completeHoldings.positions[0],
        quantity: 1.234567,
        price: 42.123456,
        price_effective_date: "2026-12-28",
        market_value: 12345,
      }],
    });

    render(<HoldingsPage />);

    expect(await screen.findByText(/₹12,347/)).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Example Equity Limited/i });
    expect(within(row).getByText("1.234567")).toBeInTheDocument();
    expect(within(row).getByText("₹42.123456")).toBeInTheDocument();
    expect(within(row).getByText(/28 Dec 2026/)).toBeInTheDocument();
    expect(within(row).getByText("₹12,345")).toBeInTheDocument();
    expect(screen.queryByText(/cost basis|profit|loss|p&l/i)).not.toBeInTheDocument();
  });

  it.each([
    [109.64999999999999, "109.65"],
    [49.599000000000004, "49.599"],
    [1.23456789, "1.234568"],
  ])("formats quantity %s as %s without changing the backend value", async (quantity, displayed) => {
    const position = { ...completeHoldings.positions[0], quantity };
    vi.mocked(getPortfolios).mockResolvedValue([portfolios[0]]);
    vi.mocked(getCurrentPortfolioHoldings).mockResolvedValue({
      ...completeHoldings,
      positions: [position],
    });

    render(<HoldingsPage />);

    const row = await screen.findByRole("row", { name: /Example Equity Limited/i });
    expect(within(row).getByText(displayed)).toBeInTheDocument();
    expect(position.quantity).toBe(quantity);
  });

  it("displays missing values without replacing them with zero", async () => {
    vi.mocked(getPortfolios).mockResolvedValue([portfolios[0]]);
    vi.mocked(getCurrentPortfolioHoldings).mockResolvedValue({
      ...partialHoldings,
      known_market_value: 1234,
      positions: [{
        ...partialHoldings.positions[1],
        security_name: null,
        isin: null,
        asset_type: null,
      }],
    });

    render(<HoldingsPage />);

    expect(await screen.findByText(/Known market value: ₹1,234/)).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Security #102/i });
    expect(within(row).getByText("ISIN unavailable")).toBeInTheDocument();
    expect(within(row).getByText("Unclassified")).toBeInTheDocument();
    expect(within(row).getAllByText("Unavailable")).toHaveLength(2);
    expect(within(row).getByText("Missing Nav")).toBeInTheDocument();
    expect(screen.queryByText(/total market value/i)).not.toBeInTheDocument();
  });

  it("ignores an earlier portfolio request that finishes after selection changes", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (value: CurrentPortfolioHoldings) => void;
    vi.mocked(getPortfolios).mockResolvedValue(portfolios);
    vi.mocked(getCurrentPortfolioHoldings)
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({
        ...completeHoldings,
        portfolio_id: 2,
        positions: [],
        total_market_value: 0,
        known_market_value: 0,
      });

    render(<HoldingsPage />);
    await screen.findByText(/loading holdings/i);
    await user.selectOptions(screen.getByLabelText("Portfolio"), "2");
    expect(await screen.findByText(/no current holdings/i)).toBeInTheDocument();

    await act(async () => { resolveFirst(completeHoldings); });

    expect(screen.queryByText("Example Equity Limited")).not.toBeInTheDocument();
    expect(screen.getByText(/no current holdings/i)).toBeInTheDocument();
  });

  it("clears a holdings error when another portfolio is selected", async () => {
    const user = userEvent.setup();
    vi.mocked(getPortfolios).mockResolvedValue(portfolios);
    vi.mocked(getCurrentPortfolioHoldings)
      .mockRejectedValueOnce(new Error("First portfolio failed"))
      .mockResolvedValueOnce({ ...completeHoldings, portfolio_id: 2 });

    render(<HoldingsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("First portfolio failed");
    await user.selectOptions(screen.getByLabelText("Portfolio"), "2");

    expect(await screen.findByText("Example Equity Limited")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
