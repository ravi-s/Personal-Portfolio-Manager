import { useEffect, useState } from "react";

import {
	getPortfolios,
	getPortfolioValuation,
	type Portfolio,
	type PortfolioValuation,
} from "../services/portfolio.service";

function getLocalDate(): string {
	const now = new Date();
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, "0");
	const day = String(now.getDate()).padStart(2, "0");

	return `${year}-${month}-${day}`;
}

/** Format a numeric value as Indian rupee currency. */
function formatCurrency(value: number): string {
	return `₹${new Intl.NumberFormat("en-IN", {
		maximumFractionDigits: 2,
	}).format(value)}`;
}

/** Format an ISO date for display in the dashboard. */
function formatDate(value: string): string {
	const [year, month, day] = value.split("-").map(Number);

	return new Intl.DateTimeFormat("en-GB", {
		day: "2-digit",
		month: "short",
		year: "numeric",
	}).format(new Date(year, month - 1, day));
}

/** Convert an enum-style status into a human-readable label. */
function formatStatus(status: string): string {
	return status
		.split("_")
		.map((part) => part.charAt(0) + part.slice(1).toLowerCase())
		.join(" ");
}

/** Display portfolio valuation and allocation data for the authenticated user. */
function HomePage() {
	const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
	const [selectedPortfolioId, setSelectedPortfolioId] = useState<number | null>(
		null,
	);

	const [valuation, setValuation] = useState<PortfolioValuation | null>(null);

	const [valuationDate] = useState(getLocalDate);

	const [isLoadingPortfolios, setIsLoadingPortfolios] = useState(true);
	const [isLoadingValuation, setIsLoadingValuation] = useState(false);
	const [error, setError] = useState<string | null>(null);

	// Load the portfolios available to the authenticated user.
	useEffect(() => {
		let active = true;

		async function loadPortfolios() {
			try {
				const result = await getPortfolios();

				if (!active) return;

				setPortfolios(result);

				if (result.length > 0) {
					setSelectedPortfolioId(result[0].id);
				}
			} catch (err) {
				if (!active) return;

				setError(
					err instanceof Error ? err.message : "Unable to retrieve portfolios",
				);
			} finally {
				if (active) {
					setIsLoadingPortfolios(false);
				}
			}
		}

		void loadPortfolios();

		return () => {
			active = false;
		};
	}, []);

	// Retrieve valuation whenever the selected portfolio or valuation date changes.
	useEffect(() => {
		if (selectedPortfolioId === null) return;

		const portfolioId = selectedPortfolioId;
		let active = true;

		async function loadValuation() {
			setIsLoadingValuation(true);
			setValuation(null);
			setError(null);

			try {
				const result = await getPortfolioValuation(
					portfolioId,
					valuationDate,
					"NSE",
				);

				if (active) {
					setValuation(result);
				}
			} catch (err) {
				if (!active) return;

				setError(
					err instanceof Error
						? err.message
						: "Unable to retrieve portfolio valuation",
				);
			} finally {
				if (active) {
					setIsLoadingValuation(false);
				}
			}
		}

		void loadValuation();

		return () => {
			active = false;
		};
	}, [selectedPortfolioId, valuationDate]);

	const selectedPortfolio = portfolios.find(
		(portfolio) => portfolio.id === selectedPortfolioId,
	);

	// Use only successfully valued positions when calculating allocation.
	const valuedPositions =
		valuation?.positions.filter(
			(position) =>
				position.valuation_status === "VALUED" &&
				position.market_value !== null,
		) ?? [];

	const equityValue = valuedPositions
		.filter(
			(position) =>
				position.asset_type === "EQUITY" || position.asset_type === "ETF",
		)
		.reduce((total, position) => total + (position.market_value ?? 0), 0);

	const mutualFundValue = valuedPositions
		.filter((position) => position.asset_type === "MUTUAL_FUND")
		.reduce((total, position) => total + (position.market_value ?? 0), 0);

	const allocationBase = equityValue + mutualFundValue;

	const equityPercentage =
		allocationBase > 0 ? (equityValue / allocationBase) * 100 : 0;

	const mutualFundPercentage =
		allocationBase > 0 ? (mutualFundValue / allocationBase) * 100 : 0;

	if (isLoadingPortfolios) {
		return (
			<section aria-labelledby="cockpit-heading">
				<h2 id="cockpit-heading" className="text-2xl font-semibold">
					Executive Cockpit
				</h2>
				<p role="status" className="mt-6 text-slate-600">
					Loading portfolio data...
				</p>
			</section>
		);
	}

	if (error && portfolios.length === 0) {
		return (
			<section aria-labelledby="cockpit-heading">
				<h2 id="cockpit-heading" className="text-2xl font-semibold">
					Executive Cockpit
				</h2>
				<p role="alert" className="mt-6 text-red-700">
					{error}
				</p>
			</section>
		);
	}

	if (portfolios.length === 0) {
		return (
			<section aria-labelledby="cockpit-heading">
				<h2 id="cockpit-heading" className="text-2xl font-semibold">
					Executive Cockpit
				</h2>
				<p className="mt-6 text-slate-600">
					No portfolios found. Create a portfolio to get started.
				</p>
			</section>
		);
	}

	return (
		<section aria-labelledby="cockpit-heading" className="space-y-8">
			<div className="flex flex-wrap items-center justify-between gap-4">
				<div>
					<h2
						id="cockpit-heading"
						className="text-2xl font-semibold text-slate-900"
					>
						Executive Cockpit
					</h2>
					<p className="mt-1 text-sm text-slate-500">
						Portfolio valuation and allocation overview
					</p>
				</div>

				{portfolios.length > 1 && (
					<div className="flex flex-col gap-1">
						<label
							htmlFor="portfolio-selector"
							className="text-sm font-medium text-slate-700"
						>
							Portfolio
						</label>
						<select
							id="portfolio-selector"
							aria-label="Portfolio"
							value={selectedPortfolioId ?? ""}
							onChange={(event) =>
								setSelectedPortfolioId(Number(event.target.value))
							}
							className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
						>
							{portfolios.map((portfolio) => (
								<option key={portfolio.id} value={portfolio.id}>
									{portfolio.name}
								</option>
							))}
						</select>
					</div>
				)}
			</div>

			{/* Keep valuation loading feedback visible without hiding existing data. */}
			{isLoadingValuation && (
				<p role="status" className="text-slate-600">
					Loading portfolio valuation...
				</p>
			)}

			{error && (
				<p role="alert" className="text-red-700">
					{error}
				</p>
			)}

			{valuation && !error && (
				<>
					{/* Show the overall valuation, including a partial-valuation warning. */}
					<section
						aria-label="Portfolio valuation summary"
						className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
					>
						<p className="text-sm font-medium text-slate-500">
							{valuation.valuation_status === "COMPLETE"
								? "Total portfolio value"
								: "Partial valuation"}
						</p>

						{valuation.valuation_status === "COMPLETE" ? (
							<p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">
								{formatCurrency(valuation.total_market_value)}
							</p>
						) : (
							<>
								<p className="mt-2 text-sm text-amber-700">
									Some positions could not be valued. A complete portfolio total
									is unavailable.
								</p>
								<p className="mt-3 text-xl font-semibold text-slate-900">
									Known market value:{" "}
									{formatCurrency(valuation.known_market_value)}
								</p>
								<p className="mt-1 text-xs text-slate-500">
									Value of successfully valued positions only
								</p>
							</>
						)}

						<p className="mt-3 text-sm text-slate-500">
							Valuation date: {formatDate(valuation.date)}
							{" · "}
							{valuation.exchange}
						</p>

						{selectedPortfolio && (
							<p className="mt-1 text-sm text-slate-500">
								Portfolio: {selectedPortfolio.name}
							</p>
						)}
					</section>

					{allocationBase > 0 && (
						/* Allocation excludes positions without a market value. */
						<section
							aria-label="Asset allocation"
							className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
						>
							<h3 className="text-lg font-semibold text-slate-900">
								Asset allocation
							</h3>
							<p className="mt-1 text-sm text-slate-500">
								Based on successfully valued positions
							</p>

							<div
								className="mt-5 flex h-3 overflow-hidden rounded-full bg-slate-100"
								aria-label="Asset allocation"
							>
								<div
									className="bg-indigo-600"
									style={{ width: `${equityPercentage}%` }}
								/>
								<div
									className="bg-emerald-600"
									style={{ width: `${mutualFundPercentage}%` }}
								/>
							</div>

							<div className="mt-5 grid gap-4 sm:grid-cols-2">
								<div>
									<p className="text-sm text-slate-500">Equity</p>
									<p className="mt-1 font-semibold text-slate-900">
										{formatCurrency(equityValue)}
									</p>
									<p className="text-sm text-slate-500">
										{equityPercentage.toFixed(0)}%
									</p>
								</div>

								<div>
									<p className="text-sm text-slate-500">Mutual Funds</p>
									<p className="mt-1 font-semibold text-slate-900">
										{formatCurrency(mutualFundValue)}
									</p>
									<p className="text-sm text-slate-500">
										{mutualFundPercentage.toFixed(0)}%
									</p>
								</div>
							</div>
						</section>
					)}

					{valuation.positions.length === 0 ? (
						<div className="rounded-xl border border-slate-200 bg-white p-6">
							<h3 className="font-semibold text-slate-900">No holdings</h3>
							<p className="mt-1 text-sm text-slate-500">
								This portfolio has no positions for the selected valuation.
							</p>
						</div>
					) : (
						/* List each position with its valuation status and effective price date. */
						<div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
							<h3 className="text-lg font-semibold text-slate-900">
								Position valuation
							</h3>

							<div className="mt-4 divide-y divide-slate-100">
								{valuation.positions.map((position) => (
									<div
										key={position.security_id}
										className="flex flex-wrap items-center justify-between gap-3 py-3"
									>
										<div>
											<p className="font-medium text-slate-900">
												{position.security_name ??
													`Security #${position.security_id}`}
											</p>
											<p className="text-sm text-slate-500">
												{position.asset_type?.replaceAll("_", " ") ??
													"Unclassified"}
											</p>
										</div>

										<div className="text-right">
											{position.valuation_status === "VALUED" ? (
												<>
													<p className="font-medium text-slate-900">
														{formatCurrency(position.market_value ?? 0)}
													</p>
													{position.price_effective_date && (
														<p className="text-xs text-slate-500">
															Price/NAV date:{" "}
															{formatDate(position.price_effective_date)}
														</p>
													)}
												</>
											) : (
												<p className="text-sm font-medium text-amber-700">
													{formatStatus(position.valuation_status)}
												</p>
											)}
										</div>
									</div>
								))}
							</div>
						</div>
					)}
				</>
			)}
		</section>
	);
}

export default HomePage;
