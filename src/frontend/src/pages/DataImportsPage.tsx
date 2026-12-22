import { useEffect, useRef, useState } from "react";

import { ApiError } from "../services/api";
import { getPortfolios, type Portfolio } from "../services/portfolio.service";
import {
	applyImportBatch,
	getImportBatch,
	getImportBatches,
	stageMutualFundCsv,
	type ImportBatchDetails,
	type StageImportResponse,
	type TransactionImportBatchItem,
} from "../services/transaction-import.service";

const BATCH_REVIEW_PAGE_SIZE = 50;

/**
 * A single CSV validation failure reported by the transaction-import API.
 */
interface ValidationIssue {
	/** One-based row number in the uploaded CSV report. */
	rowNumber: number;
	/** Human-readable description of the validation failure. */
	message: string;
}

/**
 * Structured validation feedback returned with an API import error.
 */
interface ValidationDetails {
	/** Top-level API error message, when provided. */
	message: string | null;
	/** Row-level validation issues, when provided. */
	errors: ValidationIssue[];
}

/**
 * Safely extracts structured validation feedback from an API error payload.
 *
 * @param payload - Unknown response payload supplied by {@link ApiError}.
 * @returns Parsed validation details, or `null` when the payload does not
 * contain a structured API error.
 */
function readValidationDetails(payload: unknown): ValidationDetails | null {
	if (
		typeof payload !== "object" ||
		payload === null ||
		!("error" in payload)
	) {
		return null;
	}

	const apiError = payload.error;

	if (typeof apiError !== "object" || apiError === null) {
		return null;
	}

	const message =
		"message" in apiError && typeof apiError.message === "string"
			? apiError.message
			: null;

	if (
		!("details" in apiError) ||
		typeof apiError.details !== "object" ||
		apiError.details === null ||
		!("errors" in apiError.details) ||
		!Array.isArray(apiError.details.errors)
	) {
		return { message, errors: [] };
	}

	const errors = apiError.details.errors.filter(
		(item): item is ValidationIssue =>
			typeof item === "object" &&
			item !== null &&
			"rowNumber" in item &&
			typeof item.rowNumber === "number" &&
			Number.isFinite(item.rowNumber) &&
			"message" in item &&
			typeof item.message === "string",
	);

	return { message, errors };
}

/**
 * Renders the data-import workflow for validating and staging transaction CSV reports.
 *
 * Portfolio selection and staging feedback are kept as local component state.
 * A successful staging operation creates an import batch and does not apply
 * transactions or holdings to the selected portfolio.
 */
function DataImportsPage() {
	const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [portfolioError, setPortfolioError] = useState<string | null>(null);

	const [selectedPortfolioId, setSelectedPortfolioId] = useState("");
	const [selectedFile, setSelectedFile] = useState<File | null>(null);

	const [isStaging, setIsStaging] = useState(false);
	const [stageResult, setStageResult] = useState<StageImportResponse | null>(
		null,
	);
	const [stageError, setStageError] = useState<string | null>(null);
	const [validationErrors, setValidationErrors] = useState<ValidationIssue[]>(
		[],
	);
	const [batchDetails, setBatchDetails] = useState<ImportBatchDetails | null>(null);
	const [isLoadingBatch, setIsLoadingBatch] = useState(false);
	const [batchError, setBatchError] = useState<string | null>(null);
	const [importBatches, setImportBatches] = useState<Awaited<ReturnType<typeof getImportBatches>>>([]);
	const [isLoadingHistory, setIsLoadingHistory] = useState(false);
	const [historyError, setHistoryError] = useState<string | null>(null);
	const [classificationFilter, setClassificationFilter] = useState("ALL");
	const [currentPage, setCurrentPage] = useState(1);
	const [isApplyConfirmationOpen, setIsApplyConfirmationOpen] = useState(false);
	const [isApplying, setIsApplying] = useState(false);
	const [applyError, setApplyError] = useState<string | null>(null);
	const [applyResult, setApplyResult] = useState<string | null>(null);
	const batchRequestGeneration = useRef(0);

	useEffect(() => {
		let active = true;

		async function loadPortfolios() {
			setIsLoading(true);
			setPortfolioError(null);

			try {
				const result = await getPortfolios();

				if (active) {
					setPortfolios(result);
				}
			} catch (error) {
				if (active) {
					setPortfolioError(
						error instanceof Error
							? error.message
							: "Unable to retrieve portfolios",
					);
				}
			} finally {
				if (active) {
					setIsLoading(false);
				}
			}
		}

		void loadPortfolios();

		return () => {
			active = false;
		};
	}, []);

	/** Loads persisted import history whenever the selected portfolio changes. */
	useEffect(() => {
		if (!selectedPortfolioId) {
			return;
		}

		let active = true;

		void getImportBatches(Number(selectedPortfolioId))
			.then((batches) => {
				if (active) setImportBatches(batches);
			})
			.catch((error: unknown) => {
				if (active) {
					setHistoryError(
						error instanceof Error
							? error.message
							: "Unable to retrieve import batches",
					);
				}
			})
			.finally(() => {
				if (active) setIsLoadingHistory(false);
			});

		return () => {
			active = false;
		};
	}, [selectedPortfolioId]);

	/** Clears feedback left by a previous staging attempt. */
	function clearStageFeedback() {
		// Invalidate any batch-detail request started for the previous selection.
		batchRequestGeneration.current += 1;
		setStageResult(null);
		setStageError(null);
		setValidationErrors([]);
		setBatchDetails(null);
		setBatchError(null);
		setApplyError(null);
		setApplyResult(null);
		setIsApplyConfirmationOpen(false);
		setClassificationFilter("ALL");
		setCurrentPage(1);
		setIsLoadingBatch(false);
	}

	/** Updates the selected portfolio and resets import feedback. */
	function handlePortfolioChange(value: string) {
		setSelectedPortfolioId(value);
		setImportBatches([]);
		setHistoryError(null);
		setIsLoadingHistory(value !== "");
		clearStageFeedback();
	}

	/** Updates the selected CSV report and resets import feedback. */
	function handleFileChange(file: File | null) {
		setSelectedFile(file);
		clearStageFeedback();
	}

	/** Retrieves the staged batch when the user explicitly opens its review. */
	async function handleReviewBatch(batchId: number) {
		if (!selectedPortfolioId || isLoadingBatch) {
			return;
		}

		const requestGeneration = ++batchRequestGeneration.current;
		const portfolioId = Number(selectedPortfolioId);
		setIsLoadingBatch(true);
		setBatchError(null);
		setBatchDetails(null);
		setClassificationFilter("ALL");
		setCurrentPage(1);

		try {
			const result = await getImportBatch(portfolioId, batchId);
			if (requestGeneration === batchRequestGeneration.current) {
				setBatchDetails(result);
			}
		} catch (error) {
			if (requestGeneration === batchRequestGeneration.current) {
				setBatchError(
					error instanceof Error
						? error.message
						: "Unable to retrieve import batch",
				);
			}
		} finally {
			if (requestGeneration === batchRequestGeneration.current) {
				setIsLoadingBatch(false);
			}
		}
	}

	/** Applies the currently reviewed batch only after explicit confirmation. */
	async function handleConfirmApply() {
		if (!selectedPortfolioId || !batchDetails || isApplying) return;
		const portfolioId = Number(selectedPortfolioId);
		const batchId = batchDetails.batch.id;
		setIsApplying(true);
		setApplyError(null);
		setApplyResult(null);
		setIsApplyConfirmationOpen(false);
		try {
			const result = await applyImportBatch(portfolioId, batchId);
			setApplyResult(`${result.importedCount} transaction${result.importedCount === 1 ? "" : "s"} applied successfully.`);
			const [updatedBatch, updatedHistory] = await Promise.all([
				getImportBatch(portfolioId, batchId),
				getImportBatches(portfolioId),
			]);
			setBatchDetails(updatedBatch);
			setImportBatches(updatedHistory);
			setHistoryError(null);
		} catch (error) {
			setApplyError(error instanceof Error ? error.message : "Unable to apply import batch. Refresh the batch status before retrying.");
			// An interrupted response may leave the outcome uncertain. Re-read persisted
			// state before deciding whether another application attempt is available.
			try {
				const [updatedBatch, updatedHistory] = await Promise.all([
					getImportBatch(portfolioId, batchId),
					getImportBatches(portfolioId),
				]);
				setBatchDetails(updatedBatch);
				setImportBatches(updatedHistory);
			} catch {
				setApplyError("The application result could not be confirmed. Batch status could not be refreshed; do not retry until its status is verified.");
			}
		} finally {
			setIsApplying(false);
		}
	}

	/** Validates and stages the selected CSV for the chosen portfolio. */
	async function handleStage() {
		if (!selectedPortfolioId || !selectedFile || isStaging) {
			return;
		}

		setIsStaging(true);
		clearStageFeedback();

		try {
			const csv = await selectedFile.text();

			const portfolioId = Number(selectedPortfolioId);
			const result = await stageMutualFundCsv(portfolioId, csv);

			setStageResult(result);
			try {
				setImportBatches(await getImportBatches(portfolioId));
				setHistoryError(null);
			} catch (historyLoadError) {
				setHistoryError(
					historyLoadError instanceof Error
						? historyLoadError.message
						: "Unable to retrieve import batches",
				);
			}
		} catch (error) {
			setStageError(
				error instanceof Error
					? error.message
					: "Unable to stage mutual fund transactions",
			);

			if (error instanceof ApiError) {
				const details = readValidationDetails(error.payload);

				if (details) {
					setValidationErrors(details.errors);

					if (details.message) {
						setStageError(details.message);
					}
				}
			}
		} finally {
			setIsStaging(false);
		}
	}

	const canStage =
		selectedPortfolioId !== "" && selectedFile !== null && !isStaging;
	const classificationCounts: Record<
		TransactionImportBatchItem["classification"],
		number
	> = {
		NEW: 0,
		DUPLICATE_APPLIED: 0,
		DUPLICATE_STAGED: 0,
		IDENTITY_CONFLICT: 0,
		REVIEW_REQUIRED: 0,
	};

	for (const item of batchDetails?.items ?? []) {
		classificationCounts[item.classification] += 1;
	}
	const canApplyBatch = Boolean(
		batchDetails &&
		batchDetails.batch.status === "STAGED" &&
		batchDetails.items.length > 0 &&
		classificationCounts.IDENTITY_CONFLICT === 0 &&
		classificationCounts.REVIEW_REQUIRED === 0 &&
		!isApplying,
	);

	const filteredBatchItems = (batchDetails?.items ?? []).filter(
		(item) => classificationFilter === "ALL" || item.classification === classificationFilter,
	);
	const totalPages = Math.max(
		1,
		Math.ceil(filteredBatchItems.length / BATCH_REVIEW_PAGE_SIZE),
	);
	const safeCurrentPage = Math.min(currentPage, totalPages);
	const pageStartIndex = (safeCurrentPage - 1) * BATCH_REVIEW_PAGE_SIZE;
	const paginatedBatchItems = filteredBatchItems.slice(
		pageStartIndex,
		pageStartIndex + BATCH_REVIEW_PAGE_SIZE,
	);
	const visibleStart = filteredBatchItems.length === 0 ? 0 : pageStartIndex + 1;
	const visibleEnd = Math.min(
		pageStartIndex + BATCH_REVIEW_PAGE_SIZE,
		filteredBatchItems.length,
	);

	return (
		<main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
			<header>
				<h2 className="text-2xl font-semibold">Data Imports</h2>
				<p className="mt-2 text-sm text-gray-600">
					Import and validate your investment transactions before applying them
					to your portfolio.
				</p>
			</header>

			<section
				aria-labelledby="mf-import-heading"
				className="space-y-5 rounded-lg border border-gray-200 p-5"
			>
				<div>
					<h3 id="mf-import-heading" className="text-lg font-semibold">
						Mutual Fund Transactions
					</h3>
					<p className="mt-1 text-sm text-gray-600">Provider: Zerodha</p>
					<p className="text-sm text-gray-600">
						Report: Mutual Fund Transactions
					</p>
				</div>

				{isLoading && (
					<p role="status" className="text-sm text-gray-600">
						Loading portfolios...
					</p>
				)}

				{!isLoading && portfolioError && (
					<p role="alert" className="text-sm text-red-700">
						{portfolioError}
					</p>
				)}

				{!isLoading && !portfolioError && portfolios.length === 0 && (
					<p className="text-sm text-gray-600">No portfolios available.</p>
				)}

				{!isLoading && !portfolioError && portfolios.length > 0 && (
					<div className="space-y-5">
						<div className="space-y-2">
							<label htmlFor="portfolio" className="block text-sm font-medium">
								Portfolio
							</label>

							<select
								id="portfolio"
								value={selectedPortfolioId}
								onChange={(event) => handlePortfolioChange(event.target.value)}
								className="w-full rounded-md border border-gray-300 bg-white p-2 text-sm"
							>
								<option value="">Select a portfolio</option>

								{portfolios.map((portfolio) => (
									<option key={portfolio.id} value={portfolio.id}>
										{portfolio.name}
									</option>
								))}
							</select>
						</div>

						<div className="space-y-2">
							<label htmlFor="csv-file" className="block text-sm font-medium">
								CSV file
							</label>

							<div className="flex items-center gap-3">
								<input
									id="csv-file"
									type="file"
									accept=".csv,text/csv"
									disabled={!selectedPortfolioId}
									className="sr-only peer"
									onChange={(event) =>
										handleFileChange(event.target.files?.[0] ?? null)
									}
								/>
								<label
									htmlFor="csv-file"
									className="cursor-pointer rounded-md border border-slate-300
                                                bg-white px-4 py-2 font-medium text-slate-700
                                                hover:bg-slate-50
                                                peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500
                                                peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
								>
									Choose CSV file
								</label>

								<span className="text-sm text-slate-600">
									{selectedFile?.name ?? "No file selected"}
								</span>
							</div>
						</div>

						<button
							type="button"
							disabled={!canStage}
							onClick={() => void handleStage()}
							className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50"
						>
							{isStaging ? "Validating & Staging..." : "Validate & Stage"}
						</button>
					</div>
				)}
			</section>

			{selectedPortfolioId && (
				<section
					role="region"
					aria-label="Import history"
					className="space-y-3 rounded-lg border border-gray-200 p-5"
				>
					<h3 className="text-lg font-semibold">Import history</h3>
					{isLoadingHistory && (
						<p role="status" className="text-sm text-gray-600">Loading import history...</p>
					)}
					{historyError && (
						<p role="alert" className="text-sm text-red-700">{historyError}</p>
					)}
					{!isLoadingHistory && !historyError && importBatches.length === 0 && (
						<p className="text-sm text-gray-600">No import batches found for this portfolio.</p>
					)}
					{importBatches.length > 0 && (
						<ul className="divide-y divide-gray-100">
							{importBatches.map((batch) => (
								<li key={batch.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
									<div className="space-y-1">
										<p className="text-sm font-medium">Batch {batch.id}</p>
										<p className="text-xs text-gray-600">{batch.report_type.replaceAll("_", " ")} · {batch.created_at}</p>
										<p className="text-xs font-medium">{batch.status}</p>
									</div>
									<button
										type="button"
										disabled={isLoadingBatch}
										onClick={() => void handleReviewBatch(batch.id)}
										className="rounded-md border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
									>
										Review Batch {batch.id}
									</button>
								</li>
							))}
						</ul>
					)}
				</section>
			)}

			{stageError && (
				<section
					aria-label="Staging errors"
					className="space-y-3 rounded-lg border border-red-200 p-5"
				>
					<h3 className="font-semibold text-red-800">
						Import validation failed
					</h3>

					<p role="alert" className="text-sm text-red-700">
						{stageError}
					</p>

					{validationErrors.length > 0 && (
						<ul className="space-y-2 text-sm">
							{validationErrors.map((issue, index) => (
								<li
									key={`${issue.rowNumber}-${index}`}
									className="rounded-md bg-red-50 p-3"
								>
									<span className="font-medium">Row {issue.rowNumber}:</span>{" "}
									{issue.message}
								</li>
							))}
						</ul>
					)}
				</section>
			)}

			{stageResult && (
				<section
					role="region"
					aria-label="Staging result"
					className="space-y-3 rounded-lg border border-gray-200 p-5"
				>
					<h3 className="text-lg font-semibold">Staging result</h3>

					<p className="text-sm">
						Batch ID: <strong>{stageResult.batchId}</strong>
					</p>

					<p className="text-sm">
						Status: <strong>{stageResult.status}</strong>
					</p>

					<p className="text-sm">
						Rows in batch: <strong>{stageResult.stagedCount}</strong>
					</p>

					<p className="text-sm text-gray-600">
						The report has been staged successfully. No financial transactions
						or holdings have been modified. Review and explicit application are
						separate steps.
					</p>

					<button
						type="button"
						disabled={isLoadingBatch}
						onClick={() => void handleReviewBatch(stageResult.batchId)}
						className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
					>
						Review Batch
					</button>
				</section>
			)}

			{isLoadingBatch && (
				<p role="status" className="text-sm text-gray-600">
					Loading batch review...
				</p>
			)}

			{batchError && (
				<p role="alert" className="text-sm text-red-700">{batchError}</p>
			)}

			{batchDetails && (
				<section
					role="region"
					aria-label="Batch review"
					className="space-y-4 rounded-lg border border-gray-200 p-5"
				>
					<div>
						<h3 className="text-lg font-semibold">Batch review</h3>
						<p className="text-sm text-gray-600">
							Batch {batchDetails.batch.id} · {batchDetails.batch.status}
						</p>
						<dl className="mt-2 grid grid-cols-1 gap-1 text-sm text-gray-600 sm:grid-cols-2">
							<div><dt className="inline font-medium">Provider: </dt><dd className="inline">{batchDetails.batch.provider}</dd></div>
							<div><dt className="inline font-medium">Report type: </dt><dd className="inline">{batchDetails.batch.report_type.replaceAll("_", " ")}</dd></div>
							<div><dt className="inline font-medium">Created: </dt><dd className="inline">{batchDetails.batch.created_at}</dd></div>
							{batchDetails.batch.applied_at && (
								<div><dt className="inline font-medium">Applied: </dt><dd className="inline">{batchDetails.batch.applied_at}</dd></div>
							)}
						</dl>
					</div>

					{batchDetails.items.length === 0 ? (
						<p className="rounded-md bg-gray-50 px-4 py-6 text-center text-sm text-gray-600">
							This batch contains no transaction rows.
						</p>
					) : (
					<>
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
						{([
							["NEW", "New"],
							["DUPLICATE_APPLIED", "Duplicate applied"],
							["DUPLICATE_STAGED", "Duplicate staged"],
							["IDENTITY_CONFLICT", "Identity conflict"],
							["REVIEW_REQUIRED", "Review required"],
						] as const).map(([classification, label]) => (
							<div key={classification} className="rounded-md bg-gray-50 p-3">
								<p className="text-sm text-gray-600">{label}</p>
								<strong className="text-xl">
									{classificationCounts[classification]}
								</strong>
							</div>
						))}
					</div>
					<p className="text-sm text-gray-600">
						Classifications are read-only. Reviewing this batch does not apply
						transactions or change portfolio holdings.
					</p>
					{applyResult && <p role="status" className="text-sm text-green-700">{applyResult}</p>}
					{applyError && <p role="alert" className="text-sm text-red-700">{applyError}</p>}
					{batchDetails.batch.status === "STAGED" && (
						<div className="space-y-2">
							{(classificationCounts.IDENTITY_CONFLICT > 0 || classificationCounts.REVIEW_REQUIRED > 0) ? (
								<p className="text-sm text-amber-700">
									{classificationCounts.IDENTITY_CONFLICT > 0
										? "Application is blocked because this batch contains identity conflicts."
										: "Application is blocked because this batch contains rows requiring review."}
								</p>
							) : (
								<button type="button" disabled={!canApplyBatch} onClick={() => { setApplyError(null); setIsApplyConfirmationOpen(true); }} className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50">
									Apply {classificationCounts.NEW} new transaction{classificationCounts.NEW === 1 ? "" : "s"}
								</button>
							)}
						</div>
					)}
					{isApplyConfirmationOpen && (
						<div role="dialog" aria-modal="true" aria-labelledby="confirm-apply-heading" className="rounded-md border border-blue-200 bg-blue-50 p-4">
							<h4 id="confirm-apply-heading" className="font-semibold">Confirm apply batch {batchDetails.batch.id}</h4>
							<p className="mt-2 text-sm">Apply {classificationCounts.NEW} new transaction{classificationCounts.NEW === 1 ? "" : "s"} to this portfolio? Only new transactions will be imported. Duplicate rows will be retained for audit and will not be imported again.</p>
							<div className="mt-3 flex gap-2">
								<button type="button" disabled={isApplying} onClick={() => setIsApplyConfirmationOpen(false)} className="rounded-md border border-gray-300 px-3 py-2 text-sm">Cancel</button>
								<button type="button" disabled={isApplying} onClick={() => void handleConfirmApply()} className="rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white">Confirm Apply</button>
							</div>
						</div>
					)}

					<div className="space-y-3">
						<div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
							<h4 className="font-semibold">Batch transactions</h4>
							<div className="flex items-center gap-2">
								<label htmlFor="classification-filter" className="text-sm font-medium">
									Filter by classification
								</label>
								<select
									id="classification-filter"
									value={classificationFilter}
									onChange={(event) => {
										setClassificationFilter(event.target.value);
										setCurrentPage(1);
									}}
									className="rounded-md border border-gray-300 bg-white p-2 text-sm"
								>
									<option value="ALL">All classifications</option>
									<option value="NEW">New</option>
									<option value="DUPLICATE_APPLIED">Duplicate applied</option>
									<option value="DUPLICATE_STAGED">Duplicate staged</option>
									<option value="IDENTITY_CONFLICT">Identity conflict</option>
									<option value="REVIEW_REQUIRED">Review required</option>
								</select>
							</div>
						</div>

						<div className="overflow-x-auto rounded-md border border-gray-200">
							<table aria-label="Batch transactions" className="min-w-full divide-y divide-gray-200 text-left text-sm">
								<thead className="bg-gray-50">
									<tr>
										{["Source row", "Date", "Security", "Asset type", "ISIN", "Type", "Quantity", "Price", "Trade ID", "Order ID", "Classification", "Reason", "Duplicate transaction"].map((heading) => (
											<th key={heading} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{heading}</th>
										))}
									</tr>
								</thead>
								<tbody className="divide-y divide-gray-100">
									{paginatedBatchItems.map((item) => (
										<tr key={item.id}>
											<td className="whitespace-nowrap px-3 py-2">{item.source_row_number ?? item.source_row}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.transaction_date}</td>
											<td className="px-3 py-2">{item.security_name || `Security #${item.security_id}`}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.asset_type}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.isin ?? "—"}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.type}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.quantity}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.price}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.trade_id ?? "—"}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.order_id ?? "—"}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.classification}</td>
											<td className="px-3 py-2">{item.classification_reason ?? "—"}</td>
											<td className="whitespace-nowrap px-3 py-2">{item.transaction_id ?? item.duplicate_of_item_id ?? "—"}</td>
										</tr>
									))}
									{filteredBatchItems.length === 0 && (
										<tr><td colSpan={13} className="px-3 py-6 text-center text-gray-600">No batch rows match this classification.</td></tr>
									)}
								</tbody>
							</table>
						</div>
						<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
							<p className="text-xs text-gray-500" aria-live="polite">
								Showing {visibleStart}–{visibleEnd} of {filteredBatchItems.length}
								{classificationFilter === "ALL" ? " rows" : " matching rows"}
							</p>
							<div className="flex items-center gap-2">
								<button
									type="button"
									aria-label="Previous page"
									disabled={safeCurrentPage <= 1}
									onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
									className="rounded-md border border-gray-300 px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50"
								>
									Previous
								</button>
								<span className="text-xs text-gray-600" aria-live="polite">
									Page {safeCurrentPage} of {totalPages}
								</span>
								<button
									type="button"
									aria-label="Next page"
									disabled={safeCurrentPage >= totalPages}
									onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
									className="rounded-md border border-gray-300 px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50"
								>
									Next
								</button>
							</div>
						</div>
					</div>
					</>
				)}
				</section>
			)}
		</main>
	);
}

export default DataImportsPage;
