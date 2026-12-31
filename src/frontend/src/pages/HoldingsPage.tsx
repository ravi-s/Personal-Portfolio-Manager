
import { useEffect, useMemo, useState } from "react";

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

type AssetFilter = "ALL" | "EQUITY" | "MUTUAL_FUND";
type SortField = "security_name" | "quantity" | "market_value";
type SortDirection = "asc" | "desc";

const quantityFormat = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 6,
});

function formatAssetType(assetType: string | null): string {
  return assetType === "ETF" ? "ETF" : assetType ? formatStatus(assetType) : "Unclassified";
}

function HoldingsPage() {
  const [portfolios, setPortfolios] = useState<Portfolio[] | null>(null);
  const [portfolioError, setPortfolioError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [result, setResult] = useState<HoldingsResult | null>(null);

  const [search, setSearch] = useState("");
  const [assetFilter, setAssetFilter] = useState<AssetFilter>("ALL");
  const [sortField, setSortField] = useState<SortField>("security_name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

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

  const visiblePositions = useMemo(() => {
    if (!holdings) return [];

    const query = search.trim().toLocaleLowerCase("en-IN");

    const filtered = holdings.positions.filter((position) => {
      const matchesSearch =
        query.length === 0 ||
        (position.security_name ?? `Security #${position.security_id}`)
          .toLocaleLowerCase("en-IN")
          .includes(query) ||
        (position.isin ?? "").toLocaleLowerCase("en-IN").includes(query);

      const matchesAsset =
        assetFilter === "ALL" ||
        (assetFilter === "EQUITY" &&
          (position.asset_type === "EQUITY" || position.asset_type === "ETF")) ||
        (assetFilter === "MUTUAL_FUND" && position.asset_type === "MUTUAL_FUND");

      return matchesSearch && matchesAsset;
    });

    return filtered
      .map((position, index) => ({ position, index }))
      .sort((a, b) => {
        const left = a.position;
        const right = b.position;

        if (sortField === "market_value") {
          // Unvalued positions remain at the end in either sort direction.
          if (left.market_value === null && right.market_value !== null) return 1;
          if (left.market_value !== null && right.market_value === null) return -1;
          if (left.market_value === null && right.market_value === null) {
            return a.index - b.index;
          }
        }

        let comparison;

        if (sortField === "security_name") {
          const leftName = left.security_name ?? `Security #${left.security_id}`;
          const rightName = right.security_name ?? `Security #${right.security_id}`;
          comparison = leftName.localeCompare(rightName, "en-IN", {
            sensitivity: "base",
          });
        } else if (sortField === "quantity") {
          comparison = left.quantity - right.quantity;
        } else {
          comparison = (left.market_value ?? 0) - (right.market_value ?? 0);
        }

        return comparison === 0
          ? a.index - b.index
          : sortDirection === "asc"
            ? comparison
            : -comparison;
      })
      .map(({ position }) => position);
  }, [holdings, search, assetFilter, sortField, sortDirection]);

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
              <section
                aria-label="Portfolio valuation summary"
                className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
              >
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
                <section
                  aria-labelledby="positions-heading"
                  className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
                >
                  <h3 id="positions-heading" className="text-lg font-semibold text-slate-900">
                    Current holdings
                  </h3>

                  <div className="mt-4 flex flex-col gap-4">
                    <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
                      Search holdings
                      <input
                        type="search"
                        aria-label="Search holdings"
                        placeholder="Search by security name or ISIN"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        className="w-full rounded-md border border-slate-300 px-3 py-2 font-normal"
                      />
                    </label>

                    <div className="flex flex-wrap items-center gap-2" aria-label="Asset type filters">
                      {([
                        ["ALL", "All"],
                        ["EQUITY", "Equity"],
                        ["MUTUAL_FUND", "Mutual Funds"],
                      ] as const).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={assetFilter === value}
                          onClick={() => setAssetFilter(value)}
                          className={`rounded-md border px-3 py-2 text-sm ${
                            assetFilter === value
                              ? "border-slate-900 bg-slate-900 text-white"
                              : "border-slate-300 bg-white text-slate-700"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 text-sm text-slate-700">
                        Sort by
                        <select
                          aria-label="Sort by"
                          value={sortField}
                          onChange={(event) => setSortField(event.target.value as SortField)}
                          className="rounded-md border border-slate-300 bg-white px-3 py-2"
                        >
                          <option value="security_name">Security name</option>
                          <option value="quantity">Quantity</option>
                          <option value="market_value">Market value</option>
                        </select>
                      </label>

                      <button
                        type="button"
                        aria-label={`Sort direction: ${sortDirection === "asc" ? "Ascending" : "Descending"}`}
                        onClick={() =>
                          setSortDirection((current) => current === "asc" ? "desc" : "asc")
                        }
                        className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700"
                      >
                        {sortDirection === "asc" ? "Ascending ↑" : "Descending ↓"}
                      </button>
                    </div>
                  </div>

                  {visiblePositions.length === 0 ? (
                    <p role="status" className="mt-6 text-slate-600">
                      No holdings match your search and filters.
                    </p>
                  ) : (
                    <>
                      <ul role="list" aria-label="Mobile holdings" className="mt-4 space-y-3 lg:hidden">
                        {visiblePositions.map((position) => (
                          <li key={position.holding_id} className="min-w-0 rounded-lg border border-slate-200 p-4">
                            <h4 className="break-words font-semibold text-slate-900">
                              {position.security_name ?? `Security #${position.security_id}`}
                            </h4>
                            <p className="mt-1 break-all text-sm text-slate-500">
                              {position.isin ?? "ISIN unavailable"}
                            </p>
                            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                              <div className="col-span-2">
                                <dt className="text-slate-500">Market value</dt>
                                <dd className="break-words text-lg font-semibold text-slate-900">
                                  {position.market_value === null ? "Unavailable" : formatCurrency(position.market_value)}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-slate-500">Asset type</dt>
                                <dd>{formatAssetType(position.asset_type)}</dd>
                              </div>
                              <div>
                                <dt className="text-slate-500">Quantity</dt>
                                <dd className="break-words">{quantityFormat.format(position.quantity)}</dd>
                              </div>
                              <div>
                                <dt className="text-slate-500">Price / NAV</dt>
                                <dd className="break-words">{position.price === null ? "Unavailable" : formatCurrency(position.price, 6)}</dd>
                              </div>
                              <div>
                                <dt className="text-slate-500">Effective date</dt>
                                <dd>
                                  {position.price_effective_date ? formatDate(position.price_effective_date) : "Unavailable"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-slate-500">Status</dt>
                                <dd>{formatStatus(position.valuation_status)}</dd>
                              </div>
                            </dl>
                          </li>
                        ))}
                      </ul>
                      <div className="mt-4 hidden overflow-x-auto lg:block">
                        <table className="w-full text-left text-sm">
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
                            {visiblePositions.map((position) => (
                              <tr key={position.holding_id} className="border-b border-slate-100">
                                <td className="p-2">
                                  <span className="block font-medium text-slate-900">
                                    {position.security_name ?? `Security #${position.security_id}`}
                                  </span>
                                  <span className="text-slate-500">{position.isin ?? "ISIN unavailable"}</span>
                                </td>
                                <td className="p-2">{formatAssetType(position.asset_type)}</td>
                                <td className="p-2">{quantityFormat.format(position.quantity)}</td>
                                <td className="p-2">
                                  {position.price === null ? "Unavailable" : formatCurrency(position.price, 6)}
                                  {position.price_effective_date && (
                                    <span className="block text-xs text-slate-500">
                                      Price date: {formatDate(position.price_effective_date)}
                                    </span>
                                  )}
                                </td>
                                <td className="p-2">
                                  {position.market_value === null ? "Unavailable" : formatCurrency(position.market_value)}
                                </td>
                                <td className="p-2">{formatStatus(position.valuation_status)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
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
