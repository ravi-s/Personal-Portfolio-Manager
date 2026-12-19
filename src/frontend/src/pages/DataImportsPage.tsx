import { useEffect, useState } from "react";

import { ApiError } from "../services/api";
import { getPortfolios, type Portfolio } from "../services/portfolio.service";
import {
	stageMutualFundCsv,
	type StageImportResponse,
} from "../services/transaction-import.service";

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

	/** Clears feedback left by a previous staging attempt. */
	function clearStageFeedback() {
		setStageResult(null);
		setStageError(null);
		setValidationErrors([]);
	}

	/** Updates the selected portfolio and resets import feedback. */
	function handlePortfolioChange(value: string) {
		setSelectedPortfolioId(value);
		clearStageFeedback();
	}

	/** Updates the selected CSV report and resets import feedback. */
	function handleFileChange(file: File | null) {
		setSelectedFile(file);
		clearStageFeedback();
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

			const result = await stageMutualFundCsv(Number(selectedPortfolioId), csv);

			setStageResult(result);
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
				</section>
			)}
		</main>
	);
}

export default DataImportsPage;
