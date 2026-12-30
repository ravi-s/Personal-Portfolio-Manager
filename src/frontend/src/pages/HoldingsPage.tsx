import { useEffect, useState } from "react";

import {
  getCurrentPortfolioHoldings,
  getPortfolios,
  type CurrentPortfolioHoldings,
  type Portfolio,
} from "../services/portfolio.service";
import { formatCurrency, formatDate, formatStatus } from "../utils/valuation-format";

type HoldingsResult =
  | { portfolioId: number; holdings: CurrentPortfolioHoldings; error: null }
  | { portfolioId: number; holdings: null; error: string };

const quantityFormat = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 6,
});

function HoldingsPage() {
  const [portfolios, setPortfolios] = useState<Portfolio[] | null>(null);
  const [portfolioError, setPortfolioError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [result, setResult] = useState<HoldingsResult | null>(null);

  useEffect(() => {
    let active = true;

    getPortfolios().then(
      (items) => {
        if (!active) return;
        setPortfolios(items);
        setSelectedId(items[0]?.id ?? null);
      },
      (error: unknown) => {
        if (active) {
          setPortfolioError(
            error instanceof Error ? error.message : "Unable to retrieve portfolios",
          );
        }
      },
    );

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selectedId === null) return;
    let active = true;

    getCurrentPortfolioHoldings(selectedId).then(
      (holdings) => {
        if (active) setResult({ portfolioId: selectedId, holdings, error: null });
      },
      (error: unknown) => {
        if (active) {
          setResult({
            portfolioId: selectedId,
            holdings: null,
            error: error instanceof Error ? error.message : "Unable to retrieve current holdings",
          });
        }
      },
    );

    return () => {
      active = false;
    };
  }, [selectedId]);

  const currentResult = result?.portfolioId === selectedId ? result : null;
  const holdings = currentResult?.holdings;

  return (
    <section aria-labelledby="holdings-heading" className="space-y-6">
      <h2 id="holdings-heading" className="text-2xl font-semibold text-slate-900">
        Holdings &amp; Analytics
      </h2>

      {portfolioError !== null ? (
        <p role="alert" className="text-red-700">{portfolioError}</p>
      ) : portfolios === null ? (
        <p role="status" className="text-slate-600">Loading portfolios...</p>
      ) : portfolios.length === 0 ? (
        <p className="text-slate-600">No portfolios found. Create a portfolio to get started.</p>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor="holdings-portfolio" className="text-sm font-medium text-slate-700">
              Portfolio
            </label>
            <select
              id="holdings-portfolio"
              value={selectedId ?? ""}
              onChange={(event) => {
                setResult(null);
                setSelectedId(Number(event.target.value));
              }}
              className="w-full max-w-sm rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {portfolios.map((portfolio) => (
                <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>
              ))}
            </select>
          </div>

          {!currentResult ? (
            <p role="status" className="text-slate-600">Loading holdings...</p>
          ) : currentResult.error !== null ? (
            <p role="alert" className="text-red-700">{currentResult.error}</p>
          ) : holdings && (
            <>
              <section aria-label="Portfolio valuation summary" className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                {holdings.valuation_status === "COMPLETE" ? (
                  <>
                    <h3 className="text-sm font-medium text-slate-500">Complete valuation</h3>
                    <p className="mt-2 text-2xl font-semibold text-slate-900">
                      Total market value: {holdings.total_market_value === null ? "Unavailable" : formatCurrency(holdings.total_market_value)}
                    </p>
                  </>
                ) : (
                  <>
                    <h3 className="text-sm font-medium text-amber-700">Partial valuation</h3>
                    <p className="mt-2 text-sm text-slate-600">Some positions could not be valued; a complete total is unavailable.</p>
                    <p className="mt-2 text-xl font-semibold text-slate-900">
                      Known market value: {formatCurrency(holdings.known_market_value)}
                    </p>
                  </>
                )}
                <p className="mt-3 text-sm text-slate-500">
                  As of <time dateTime={holdings.as_of_date}>{formatDate(holdings.as_of_date)}</time> · {holdings.exchange}
                </p>
              </section>

              {holdings.positions.length === 0 ? (
                <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">
                  No current holdings in this portfolio.
                </p>
              ) : (
                <section aria-labelledby="positions-heading" className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                  <h3 id="positions-heading" className="text-lg font-semibold text-slate-900">Current holdings</h3>
                  <table className="mt-4 w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th scope="col" className="p-2">Security</th>
                        <th scope="col" className="p-2">Asset type</th>
                        <th scope="col" className="p-2">Quantity</th>
                        <th scope="col" className="p-2">Price / NAV</th>
                        <th scope="col" className="p-2">Market value</th>
                        <th scope="col" className="p-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {holdings.positions.map((position) => (
                        <tr key={position.holding_id} className="border-b border-slate-100">
                          <td className="p-2">
                            <span className="block font-medium text-slate-900">{position.security_name ?? `Security #${position.security_id}`}</span>
                            <span className="text-slate-500">{position.isin ?? "ISIN unavailable"}</span>
                          </td>
                          <td className="p-2">{position.asset_type === "ETF" ? "ETF" : position.asset_type ? formatStatus(position.asset_type) : "Unclassified"}</td>
                          <td className="p-2">{quantityFormat.format(position.quantity)}</td>
                          <td className="p-2">
                            {position.price === null ? "Unavailable" : formatCurrency(position.price, 6)}
                            {position.price_effective_date && (
                              <span className="block text-xs text-slate-500">
                                Price date: {formatDate(position.price_effective_date)}
                              </span>
                            )}
                          </td>
                          <td className="p-2">{position.market_value === null ? "Unavailable" : formatCurrency(position.market_value)}</td>
                          <td className="p-2">{formatStatus(position.valuation_status)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

export default HoldingsPage;
