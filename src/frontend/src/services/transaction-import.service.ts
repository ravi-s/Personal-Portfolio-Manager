import { apiRequest } from "./api";

/** Result returned after a transaction report CSV is staged for import. */
export interface StageImportResponse {
    batchId: number;
    status: "STAGED";
    stagedCount: number;
}

/** Metadata describing a transaction import batch. */
export interface TransactionImportBatch {
    id: number;
    user_id: number;
    portfolio_id: number;
    content_hash: string;
    provider: "ZERODHA";
    report_type: "UNKNOWN" | "EQUITY_TRANSACTIONS" | "MUTUAL_FUND_TRANSACTIONS";
    status: "STAGED" | "APPLIED" | "REJECTED";
    created_at: string;
    applied_at: string | null;
}

/** A transaction row and its validation classification within an import batch. */
export interface TransactionImportBatchItem {
    id: number;
    batch_id: number;
    source_row: number;
    transaction_date: string;
    security_id: number;
    security_name: string;
    asset_type: "EQUITY" | "ETF" | "MUTUAL_FUND";
    type: "BUY" | "SELL";
    quantity: number;
    price: number;
    source_file: string | null;
    source_row_number: number | null;
    isin: string | null;
    trade_id: string | null;
    order_id: string | null;
    transaction_id: number | null;
    classification:
    | "NEW"
    | "DUPLICATE_APPLIED"
    | "DUPLICATE_STAGED"
    | "IDENTITY_CONFLICT"
    | "REVIEW_REQUIRED";
    classification_reason: string | null;
    duplicate_of_item_id: number | null;
}

/** Complete metadata and items for a staged transaction import batch. */
export interface ImportBatchDetails {
    batch: TransactionImportBatch;
    items: TransactionImportBatchItem[];
}

/** Result returned after a staged import batch is applied. */
export interface ApplyImportResponse {
    status: "APPLIED";
    importedCount: number;
}

/** Stages a Zerodha mutual fund transaction CSV for review and import. */
export async function stageMutualFundCsv(
    portfolioId: number,
    csv: string,
): Promise<StageImportResponse> {
    return apiRequest<StageImportResponse>(
        `/api/portfolios/${portfolioId}/transactions/import/stage`,
        {
            method: "POST",
            body: JSON.stringify({ csv }),
        },
        "Unable to stage mutual fund transactions",
    );
}

/** Retrieves persisted import batches for the specified portfolio. */
export async function getImportBatches(
    portfolioId: number,
): Promise<TransactionImportBatch[]> {
    const response = await apiRequest<{ batches: TransactionImportBatch[] }>(
        `/api/portfolios/${portfolioId}/transactions/import/batches`,
        { method: "GET" },
        "Unable to retrieve import batches",
    );

    return response.batches;
}

/** Retrieves a staged import batch and all of its transaction items. */
export async function getImportBatch(
    portfolioId: number,
    batchId: number,
): Promise<ImportBatchDetails> {
    return apiRequest<ImportBatchDetails>(
        `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}`,
        { method: "GET" },
        "Unable to retrieve import batch",
    );
}

/** Applies a staged import batch to the specified portfolio. */
export async function applyImportBatch(
    portfolioId: number,
    batchId: number,
): Promise<ApplyImportResponse> {
    return apiRequest<ApplyImportResponse>(
        `/api/portfolios/${portfolioId}/transactions/import/batches/${batchId}/apply`,
        { method: "POST" },
        "Unable to apply import batch",
    );
}