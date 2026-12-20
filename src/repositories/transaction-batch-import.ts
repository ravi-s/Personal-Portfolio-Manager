
import type Database from "better-sqlite3";

/** The lifecycle states allowed for a transaction import batch. */
export type TransactionImportBatchStatus =
    | "STAGED"
    | "APPLIED"
    | "REJECTED";

/** Providers supported by the transaction import pipeline. */
export type TransactionImportProvider = "ZERODHA";

/**
 * Report types that may exist in persisted batches.
 * UNKNOWN is retained for legacy batches migrated without report metadata.
 */
export type TransactionImportReportType =
    | "UNKNOWN"
    | "EQUITY_TRANSACTIONS"
    | "MUTUAL_FUND_TRANSACTIONS";

/** Report types permitted when creating new batches. */
export type NewTransactionImportReportType =
    Exclude<TransactionImportReportType, "UNKNOWN">;

/** A persisted transaction import batch. */
export type TransactionImportBatch = {
    id: number;
    user_id: number;
    portfolio_id: number;
    content_hash: string;
    provider: TransactionImportProvider;
    report_type: TransactionImportReportType;
    status: TransactionImportBatchStatus;
    created_at: string;
    applied_at: string | null;
};

/** Provides database access for transaction import batches. */
export class TransactionImportBatchRepository {
    constructor(private readonly db: Database.Database) { }

    /** Retrieves a batch by ID, or undefined when no row matches. */
    findById(batchId: number): TransactionImportBatch | undefined {
        return this.db
            .prepare(`
                SELECT
                    id,
                    user_id,
                    portfolio_id,
                    content_hash,
                    provider,
                    report_type,
                    status,
                    created_at,
                    applied_at
                FROM transaction_import_batches
                WHERE id = ?
            `)
            .get(batchId) as TransactionImportBatch | undefined;
    }

    /** Retrieves all batches for a user's portfolio, newest first. */
    findByUserAndPortfolio(
        userId: number,
        portfolioId: number
    ): TransactionImportBatch[] {
        return this.db
            .prepare(`
                SELECT
                    id,
                    user_id,
                    portfolio_id,
                    content_hash,
                    provider,
                    report_type,
                    status,
                    created_at,
                    applied_at
                FROM transaction_import_batches
                WHERE user_id = ?
                  AND portfolio_id = ?
                ORDER BY created_at DESC, id DESC
            `)
            .all(userId, portfolioId) as TransactionImportBatch[];
    }

    /** Checks whether this portfolio has a staged batch for the CSV content. */
    exists(
        userId: number,
        portfolioId: number,
        contentHash: string
    ): boolean {
        const row = this.db
            .prepare(`
                SELECT 1 AS found
                FROM transaction_import_batches
                WHERE user_id = ?
                  AND portfolio_id = ?
                  AND content_hash = ?
                  AND status = 'STAGED'
                LIMIT 1
            `)
            .get(userId, portfolioId, contentHash) as
            | { found: number }
            | undefined;

        return row !== undefined;
    }

    /** Creates a staged batch and returns its persisted row. */
    create(
        userId: number,
        portfolioId: number,
        contentHash: string,
        provider: TransactionImportProvider,
        reportType: NewTransactionImportReportType
    ): TransactionImportBatch {
        const result = this.db
            .prepare(`
                INSERT INTO transaction_import_batches (
                    user_id,
                    portfolio_id,
                    content_hash,
                    provider,
                    report_type
                )
                VALUES (?, ?, ?, ?, ?)
            `)
            .run(userId, portfolioId, contentHash, provider, reportType);

        const batch = this.findById(Number(result.lastInsertRowid));

        if (batch === undefined) {
            throw new Error(
                "Created transaction import batch could not be found"
            );
        }

        return batch;
    }

    /**
     * Transitions a batch from STAGED to APPLIED or REJECTED.
     * Returns false if the batch does not exist or is no longer STAGED.
     */
    transitionStatus(
        batchId: number,
        status: "APPLIED" | "REJECTED"
    ): boolean {
        const result = this.db
            .prepare(`
                UPDATE transaction_import_batches
                SET
                    status = ?,
                    applied_at = CASE
                        WHEN ? = 'APPLIED' THEN datetime('now')
                        ELSE NULL
                    END
                WHERE id = ?
                  AND status = 'STAGED'
            `)
            .run(status, status, batchId);

        return result.changes > 0;
    }
}
