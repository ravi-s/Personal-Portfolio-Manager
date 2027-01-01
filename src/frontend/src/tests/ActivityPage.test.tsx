import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ActivityPage from "../pages/ActivityPage";
import { getPortfolios, type Portfolio } from "../services/portfolio.service";
import {
  getPortfolioTransactions,
  type PortfolioTransaction,
} from "../services/transaction.service";

vi.mock("../services/portfolio.service", () => ({
  getPortfolios: vi.fn(),
}));

vi.mock("../services/transaction.service", () => ({
  getPortfolioTransactions: vi.fn(),
}));

const portfolios: Portfolio[] = [
  { id: 1, user_id: 7, name: "Zerodha" },
  { id: 2, user_id: 7, name: "Long Term Portfolio" },
];

const transactions: PortfolioTransaction[] = [
  {
    id: 103,
    portfolio_id: 1,
    security_id: 11,
    security_name: "Reliance Industries",
    isin: "INE002A01018",
    type: "BUY",
    quantity: 10,
    price: 1250.5,
    split_numerator: null,
    split_denominator: null,
    transaction_date: "2026-12-29",
  },
  {
    id: 102,
    portfolio_id: 1,
    security_id: 12,
    security_name: "HDFC Mutual Fund",
    isin: "INF179K01BE2",
    type: "SELL",
    quantity: 5.25,
    price: 210.75,
    split_numerator: null,
    split_denominator: null,
    transaction_date: "2026-12-20",
  },
  {
    id: 101,
    portfolio_id: 1,
    security_id: 13,
    security_name: "Example Equity Limited",
    isin: null,
    type: "SPLIT",
    quantity: null,
    price: null,
    split_numerator: 2,
    split_denominator: 1,
    transaction_date: "2026-12-10",
  },
];

describe("ActivityPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getPortfolios).mockResolvedValue(portfolios);
    vi.mocked(getPortfolioTransactions).mockResolvedValue(transactions);
  });

  it("shows a loading state while portfolios are retrieved", () => {
    vi.mocked(getPortfolios).mockReturnValue(new Promise(() => {}));

    render(<ActivityPage />);

    expect(screen.getByRole("heading", { name: /activity/i })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/loading portfolios/i);
  });

  it("shows an empty state when the user has no portfolios", async () => {
    vi.mocked(getPortfolios).mockResolvedValue([]);

    render(<ActivityPage />);

    expect(await screen.findByText(/no portfolios/i)).toBeInTheDocument();
    expect(getPortfolioTransactions).not.toHaveBeenCalled();
  });

  it("reports an error when portfolios cannot be retrieved", async () => {
    vi.mocked(getPortfolios).mockRejectedValue(new Error("Unable to retrieve portfolios"));

    render(<ActivityPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to retrieve portfolios");
    expect(getPortfolioTransactions).not.toHaveBeenCalled();
  });

  it("loads the first portfolio by default and displays transaction details", async () => {
    render(<ActivityPage />);

    expect(await screen.findByRole("row", { name: /Reliance Industries/i })).toBeInTheDocument();
    expect(getPortfolioTransactions).toHaveBeenCalledWith(1, undefined, undefined);

    const table = within(screen.getByRole("table"));
    expect(table.getByText("INE002A01018")).toBeInTheDocument();
    expect(table.getByText("BUY")).toBeInTheDocument();
    expect(table.getByText("SELL")).toBeInTheDocument();
    expect(table.getByText("SPLIT")).toBeInTheDocument();
    expect(table.getByText("2:1")).toBeInTheDocument();
    const splitRow = table.getByRole("row", { name: /Example Equity Limited/i });
    expect(within(splitRow).getAllByText("—")).toHaveLength(2);
  });

  it("reloads transactions when the selected portfolio changes", async () => {
    const user = userEvent.setup();
    vi.mocked(getPortfolioTransactions)
      .mockResolvedValueOnce(transactions)
      .mockResolvedValueOnce([]);

    render(<ActivityPage />);
    await screen.findByText("Reliance Industries");
    await user.selectOptions(screen.getByRole("combobox", { name: /portfolio/i }), "2");

    await waitFor(() => expect(getPortfolioTransactions).toHaveBeenLastCalledWith(2, undefined, undefined));
    expect(await screen.findByText(/no transactions/i)).toBeInTheDocument();
  });

  it("passes both date bounds to the transaction service", async () => {
    render(<ActivityPage />);
    await screen.findByText("Reliance Industries");

    fireEvent.change(screen.getByLabelText(/from date/i), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText(/to date/i), { target: { value: "2026-12-31" } });

    await waitFor(() => {
      expect(getPortfolioTransactions).toHaveBeenLastCalledWith(1, "2026-12-01", "2026-12-31");
    });
  });

  it("keeps date filters editable while transactions are loading", async () => {
    vi.mocked(getPortfolioTransactions)
      .mockResolvedValueOnce(transactions)
      .mockReturnValue(new Promise(() => {}));

    render(<ActivityPage />);
    await screen.findByText("Reliance Industries");

    fireEvent.change(screen.getByLabelText(/from date/i), { target: { value: "2026-12-01" } });
    expect(screen.getByRole("status")).toHaveTextContent(/loading transactions/i);
    fireEvent.change(screen.getByLabelText(/to date/i), { target: { value: "2026-12-31" } });

    expect(getPortfolioTransactions).toHaveBeenLastCalledWith(1, "2026-12-01", "2026-12-31");
    expect(screen.getByLabelText(/from date/i)).toHaveValue("2026-12-01");
    expect(screen.getByLabelText(/to date/i)).toHaveValue("2026-12-31");
  });

  it("allows changing date filters after a transaction request fails", async () => {
    vi.mocked(getPortfolioTransactions)
      .mockRejectedValueOnce(new Error("Transaction service unavailable"))
      .mockResolvedValueOnce(transactions);

    render(<ActivityPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Transaction service unavailable");

    fireEvent.change(screen.getByLabelText(/from date/i), { target: { value: "2026-12-01" } });

    expect(await screen.findByText("Reliance Industries")).toBeInTheDocument();
    expect(getPortfolioTransactions).toHaveBeenLastCalledWith(1, "2026-12-01", undefined);
  });

  it("supports a from-only date filter", async () => {
    render(<ActivityPage />);
    await screen.findByText("Reliance Industries");

    fireEvent.change(screen.getByLabelText(/from date/i), { target: { value: "2026-12-15" } });

    await waitFor(() => expect(getPortfolioTransactions).toHaveBeenLastCalledWith(1, "2026-12-15", undefined));
  });

  it("supports a to-only date filter", async () => {
    render(<ActivityPage />);
    await screen.findByText("Reliance Industries");

    fireEvent.change(screen.getByLabelText(/to date/i), { target: { value: "2026-12-25" } });

    await waitFor(() => expect(getPortfolioTransactions).toHaveBeenLastCalledWith(1, undefined, "2026-12-25"));
  });

  it("filters transactions by security name", async () => {
    const user = userEvent.setup();
    render(<ActivityPage />);
    await screen.findByText("Reliance Industries");

    await user.type(screen.getByRole("searchbox", { name: /search transactions/i }), "HDFC");

    expect(screen.getByText("HDFC Mutual Fund")).toBeInTheDocument();
    expect(screen.queryByText("Reliance Industries")).not.toBeInTheDocument();
  });

  it("filters transactions by ISIN", async () => {
    const user = userEvent.setup();
    render(<ActivityPage />);
    await screen.findByText("Reliance Industries");

    await user.type(screen.getByRole("searchbox", { name: /search transactions/i }), "INF179K01BE2");

    expect(screen.getByText("HDFC Mutual Fund")).toBeInTheDocument();
    expect(screen.queryByText("Reliance Industries")).not.toBeInTheDocument();
  });

  it("filters transactions by type on the client without another API request", async () => {
    const user = userEvent.setup();
    render(<ActivityPage />);
    await screen.findByText("Reliance Industries");
    const initialCallCount = vi.mocked(getPortfolioTransactions).mock.calls.length;

    await user.selectOptions(screen.getByRole("combobox", { name: /transaction type/i }), "SELL");

    expect(screen.getByText("HDFC Mutual Fund")).toBeInTheDocument();
    expect(screen.queryByText("Reliance Industries")).not.toBeInTheDocument();
    expect(vi.mocked(getPortfolioTransactions)).toHaveBeenCalledTimes(initialCallCount);
  });

  it("shows a no-matching-transactions state when client filters match nothing", async () => {
    const user = userEvent.setup();
    render(<ActivityPage />);
    await screen.findByText("Reliance Industries");

    await user.type(screen.getByRole("searchbox", { name: /search transactions/i }), "not found");

    expect(await screen.findByText(/no matching transactions/i)).toBeInTheDocument();
  });

  it("shows an empty state when the selected portfolio has no transactions", async () => {
    vi.mocked(getPortfolioTransactions).mockResolvedValue([]);

    render(<ActivityPage />);

    expect(await screen.findByText(/no transactions/i)).toBeInTheDocument();
  });

  it("reports an error when transaction retrieval fails", async () => {
    vi.mocked(getPortfolioTransactions).mockRejectedValue(new Error("Transaction service unavailable"));

    render(<ActivityPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Transaction service unavailable");
  });

  it("ignores an earlier portfolio request that finishes after selection changes", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (value: PortfolioTransaction[]) => void;

    vi.mocked(getPortfolioTransactions)
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce([]);

    render(<ActivityPage />);
    await screen.findByRole("combobox", { name: /portfolio/i });
    await user.selectOptions(screen.getByRole("combobox", { name: /portfolio/i }), "2");
    expect(await screen.findByText(/no transactions/i)).toBeInTheDocument();

    await act(async () => { resolveFirst(transactions); });

    expect(screen.queryByText("Reliance Industries")).not.toBeInTheDocument();
    expect(screen.getByText(/no transactions/i)).toBeInTheDocument();
  });
});
