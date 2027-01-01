import { useEffect, useMemo, useState } from "react";

import { getPortfolios, type Portfolio } from "../services/portfolio.service";
import {
	getPortfolioTransactions,
	type PortfolioTransaction,
} from "../services/transaction.service";
import { formatDate } from "../utils/valuation-format";

type TransactionResult =
	| {
			portfolioId: number;
			from: string;
			to: string;
			transactions: PortfolioTransaction[];
			error: null;
	  }
	| {
			portfolioId: number;
			from: string;
			to: string;
			transactions: null;
			error: string;
	  };

type TransactionFilter = "ALL" | "BUY" | "SELL" | "SPLIT";

const quantityFormat = new Intl.NumberFormat("en-IN", {
	maximumFractionDigits: 6,
});

const priceFormat = new Intl.NumberFormat("en-IN", {
	maximumFractionDigits: 6,
});

function ActivityPage() {
	const [portfolios, setPortfolios] = useState<Portfolio[] | null>(null);
	const [portfolioError, setPortfolioError] = useState<string | null>(null);
	const [selectedId, setSelectedId] = useState<number | null>(null);

	const [result, setResult] = useState<TransactionResult | null>(null);
	const [search, setSearch] = useState("");
	const [transactionFilter, setTransactionFilter] =
		useState<TransactionFilter>("ALL");
	const [from, setFrom] = useState("");
	const [to, setTo] = useState("");

	useEffect(() => {
		let active = true;

		getPortfolios().then(
			(items) => {
				if (!active) return;
				setPortfolios(items);
				setSelectedId(items[0]?.id ?? null);
			},
			(error: unknown) => {
				if (!active) return;
				setPortfolioError(
					error instanceof Error
						? error.message
						: "Unable to retrieve portfolios",
				);
			},
		);

		return () => {
			active = false;
		};
	}, []);

	useEffect(() => {
		if (selectedId === null) return;

		let active = true;

		getPortfolioTransactions(
			selectedId,
			from || undefined,
			to || undefined,
		).then(
			(transactions) => {
				if (!active) return;

				setResult({
					portfolioId: selectedId,
					from,
					to,
					transactions,
					error: null,
				});
			},
			(error: unknown) => {
				if (!active) return;

				setResult({
					portfolioId: selectedId,
					from,
					to,
					transactions: null,
					error:
						error instanceof Error
							? error.message
							: "Unable to retrieve transactions",
				});
			},
		);

		return () => {
			active = false;
		};
	}, [selectedId, from, to]);

	const currentResult =
		result?.portfolioId === selectedId &&
		result.from === from &&
		result.to === to
			? result
			: null;

	const transactions = currentResult?.transactions;

	const visibleTransactions = useMemo(() => {
		if (!transactions) return [];

		const query = search.trim().toLocaleLowerCase("en-IN");

		return transactions.filter((transaction) => {
			const matchesSearch =
				query.length === 0 ||
				transaction.security_name.toLocaleLowerCase("en-IN").includes(query) ||
				(transaction.isin ?? "").toLocaleLowerCase("en-IN").includes(query);

			const matchesType =
				transactionFilter === "ALL" || transaction.type === transactionFilter;

			return matchesSearch && matchesType;
		});
	}, [transactions, search, transactionFilter]);

	return (
		<section aria-labelledby="activity-heading" className="space-y-6">
			<h2
				id="activity-heading"
				className="text-2xl font-semibold text-slate-900"
			>
				Activity
			</h2>

			{portfolioError !== null ? (
				<p role="alert" className="text-red-700">
					{portfolioError}
				</p>
			) : portfolios === null ? (
				<p role="status" className="text-slate-600">
					Loading portfolios...
				</p>
			) : portfolios.length === 0 ? (
				<p className="text-slate-600">
					No portfolios found. Create a portfolio to get started.
				</p>
			) : (
				<>
					<div className="flex flex-col gap-1">
						<label
							htmlFor="activity-portfolio"
							className="text-sm font-medium text-slate-700"
						>
							Portfolio
						</label>

						<select
							id="activity-portfolio"
							aria-label="Portfolio"
							value={selectedId ?? ""}
							onChange={(event) => {
								setSelectedId(Number(event.target.value));
							}}
							className="w-full max-w-sm rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
						>
							{portfolios.map((portfolio) => (
								<option key={portfolio.id} value={portfolio.id}>
									{portfolio.name}
								</option>
							))}
						</select>
					</div>

					<section
						aria-label="Transaction filters"
						className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
					>
						<div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
							<label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
								Search transactions
								<input
									type="search"
									aria-label="Search transactions"
									placeholder="Search security name or ISIN"
									value={search}
									onChange={(event) => setSearch(event.target.value)}
									className="rounded-md border border-slate-300 px-3 py-2 font-normal"
								/>
							</label>

							<label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
								Transaction type
								<select
									aria-label="Transaction type"
									value={transactionFilter}
									onChange={(event) =>
										setTransactionFilter(
											event.target.value as TransactionFilter,
										)
									}
									className="rounded-md border border-slate-300 bg-white px-3 py-2 font-normal"
								>
									<option value="ALL">All</option>
									<option value="BUY">Buy</option>
									<option value="SELL">Sell</option>
									<option value="SPLIT">Split</option>
								</select>
							</label>

							<div className="flex flex-col gap-1">
								<label
									htmlFor="activity-from-date"
									className="text-sm font-medium text-slate-700"
								>
									From date
								</label>
								<input
									id="activity-from-date"
									type="date"
									value={from}
									onChange={(event) => setFrom(event.target.value)}
									className="rounded-md border border-slate-300 px-3 py-2"
								/>
							</div>

							<div className="flex flex-col gap-1">
								<label
									htmlFor="activity-to-date"
									className="text-sm font-medium text-slate-700"
								>
									To date
								</label>
								<input
									id="activity-to-date"
									type="date"
									value={to}
									min={from || undefined}
									onChange={(event) => setTo(event.target.value)}
									className="rounded-md border border-slate-300 px-3 py-2"
								/>
							</div>
						</div>
					</section>

					{!currentResult ? (
						<p role="status" className="text-slate-600">
							Loading transactions...
						</p>
					) : currentResult.error !== null ? (
						<p role="alert" className="text-red-700">
							{currentResult.error}
						</p>
					) : (
						transactions && (
							<>
								{transactions.length === 0 ? (
									<p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">
										No transactions found for this portfolio.
									</p>
								) : visibleTransactions.length === 0 ? (
									<p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">
										No matching transactions found.
									</p>
								) : (
									<section
										aria-labelledby="transactions-heading"
										className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
									>
										<h3
											id="transactions-heading"
											className="text-lg font-semibold text-slate-900"
										>
											Transactions
										</h3>

										<div className="mt-4 overflow-x-auto">
											<table className="w-full min-w-[850px] border-collapse text-left text-sm">
												<thead>
													<tr className="border-b border-slate-200 text-slate-600">
														<th scope="col" className="px-3 py-3 font-medium">
															Date
														</th>
														<th scope="col" className="px-3 py-3 font-medium">
															Security
														</th>
														<th scope="col" className="px-3 py-3 font-medium">
															ISIN
														</th>
														<th scope="col" className="px-3 py-3 font-medium">
															Type
														</th>
														<th
															scope="col"
															className="px-3 py-3 text-right font-medium"
														>
															Quantity
														</th>
														<th
															scope="col"
															className="px-3 py-3 text-right font-medium"
														>
															Price
														</th>
														<th
															scope="col"
															className="px-3 py-3 text-right font-medium"
														>
															Details
														</th>
													</tr>
												</thead>

												<tbody>
													{visibleTransactions.map((transaction) => (
														<tr
															key={transaction.id}
															className="border-b border-slate-100 last:border-0"
														>
															<td className="whitespace-nowrap px-3 py-3">
																<time dateTime={transaction.transaction_date}>
																	{formatDate(transaction.transaction_date)}
																</time>
															</td>

															<td className="px-3 py-3 font-medium text-slate-900">
																{transaction.security_name}
															</td>

															<td className="px-3 py-3 text-slate-600">
																{transaction.isin ?? "ISIN unavailable"}
															</td>

															<td className="px-3 py-3">
																<span className="font-medium">
																	{transaction.type}
																</span>
															</td>

															<td className="px-3 py-3 text-right tabular-nums">
																{transaction.quantity === null
																	? "—"
																	: quantityFormat.format(transaction.quantity)}
															</td>

															<td className="px-3 py-3 text-right tabular-nums">
																{transaction.price === null
																	? "—"
																	: `₹${priceFormat.format(transaction.price)}`}
															</td>

															<td className="px-3 py-3 text-right tabular-nums">
																{transaction.type === "SPLIT" &&
																transaction.split_numerator !== null &&
																transaction.split_denominator !== null
																	? `${transaction.split_numerator}:${transaction.split_denominator}`
																	: "—"}
															</td>
														</tr>
													))}
												</tbody>
											</table>
										</div>
									</section>
								)}
							</>
						)
					)}
				</>
			)}
		</section>
	);
}

export default ActivityPage;
