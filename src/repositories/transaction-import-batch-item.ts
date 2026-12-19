
import type Database from "better-sqlite3";

export type TransactionImportBatchItem = {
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
    classification: "NEW" | "DUPLICATE_APPLIED" | "DUPLICATE_STAGED" | "IDENTITY_CONFLICT" | "REVIEW_REQUIRED";
    classification_reason: string | null;
    duplicate_of_item_id: number | null;
};

export type NewTransactionImportBatchItem = {
    source_row: number;
    transaction_date: string;
    security_id: number;
    type: "BUY" | "SELL";
    quantity: number;
    price: number;
    source_file?: string | null;
    source_row_number?: number | null;
    isin?: string | null;
    trade_id?: string | null;
    order_id?: string | null;
    classification?: TransactionImportBatchItem["classification"];
    classification_reason?: string | null;
    duplicate_of_item_id?: number | null;
};

export type ExistingExecutionMatch =
    TransactionImportBatchItem & {
        batch_status: "STAGED" | "APPLIED";
    };

export class TransactionImportBatchItemRepository {
    /** Creates a repository backed by the provided SQLite database. */
    constructor(private readonly db: Database.Database) { }

    /**
     * Retrieves all items for a batch, ordered by source row.
     * @param batchId The ID of the batch to search.
     * @returns The matching items, or an empty array if none exist.
     */
    findByBatchId(batchId: number): TransactionImportBatchItem[] {
        return this.db
            .prepare(`
                SELECT
                    items.id,
                    items.batch_id,
                    items.source_row,
                    items.transaction_date,
                    items.security_id,
                    securities.name AS security_name,
                    securities.asset_type AS asset_type,
                    items.type,
                    items.quantity,
                    items.price,
                    items.source_file,
                    items.source_row_number,
                    items.isin,
                    items.trade_id,
                    items.order_id,
                    items.transaction_id,
                    items.classification,
                    items.classification_reason,
                    items.duplicate_of_item_id
                FROM transaction_import_batch_items AS items
                JOIN securities ON securities.id = items.security_id
                WHERE items.batch_id = ?
                ORDER BY items.source_row
            `)
            .all(batchId) as TransactionImportBatchItem[];
    }

    /**
     * Updates an item's classification and duplicate reference.
     * @throws If the item does not exist or a database constraint is violated.
     */
    updateClassification(
        itemId: number,
        classification: TransactionImportBatchItem["classification"],
        classificationReason: string | null,
        duplicateOfItemId: number | null
    ): void {
        const result = this.db
            .prepare(`
                UPDATE transaction_import_batch_items
                SET classification = ?,
                    classification_reason = ?,
                    duplicate_of_item_id = ?
                WHERE id = ?
            `)
            .run(classification, classificationReason, duplicateOfItemId, itemId);

        if (result.changes !== 1) {
            throw new Error(
                `Failed to update classification for transaction import batch item ${itemId}: item not found`
            );
        }
    }

    /**
     * Atomically associates an item with a transaction only if it is unassociated.
     * @param itemId The ID of the batch item to update.
     * @param transactionId The ID of the transaction to associate.
     * @throws If the item does not exist or is already associated. Database
     * constraint errors, such as an invalid or already-associated transaction,
     * also propagate to the caller.
     */
    associateWithTransaction(itemId: number, transactionId: number): void {
        const result = this.db
            .prepare(`
                UPDATE transaction_import_batch_items
                SET transaction_id = ?
                WHERE id = ?
                  AND transaction_id IS NULL
            `)
            .run(transactionId, itemId);

        if (result.changes !== 1) {
            throw new Error(
                `Failed to associate transaction import batch item ${itemId}: item not found or already associated`
            );
        }
    }

    /**
     * Inserts multiple items for a batch atomically.
     * @param batchId The ID of the batch to associate with the items.
     * @param items The item data to insert.
     * Classification defaults to REVIEW_REQUIRED unless explicitly supplied.
     * @returns All items for the batch after insertion, or an empty array if
     * no items were provided.
     */
    createMany(
        batchId: number,
        items: NewTransactionImportBatchItem[]
    ): TransactionImportBatchItem[] {
        if (items.length === 0) {
            return [];
        }

        return this.db.transaction(() => {
            const insert = this.db.prepare(`
                INSERT INTO transaction_import_batch_items (
                batch_id,
                source_row,
                transaction_date,
                security_id,
                type,
                quantity,
                price,
                source_file,
                source_row_number,
                isin,
                trade_id,
                order_id,
                classification,
                classification_reason,
                duplicate_of_item_id
            )
            
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);

            for (const item of items) {
                insert.run(
                    batchId,
                    item.source_row,
                    item.transaction_date,
                    item.security_id,
                    item.type,
                    item.quantity,
                    item.price,
                    item.source_file ?? null,
                    item.source_row_number ?? null,
                    item.isin ?? null,
                    item.trade_id ?? null,
                    item.order_id ?? null,
                    item.classification ?? "REVIEW_REQUIRED",
                    item.classification_reason ?? null,
                    item.duplicate_of_item_id ?? null,
                );
            }

            return this.findByBatchId(batchId);
        })();
    }

    /**
 * Finds existing occurrences of a provider execution identity
 * within a portfolio.
 *
 * Rejected batches are excluded because their transactions are
 * no longer pending application.
 *
 * @param portfolioId The portfolio containing the execution.
 * @param provider The transaction source/provider.
 * @param tradeId The provider-assigned execution identifier.
 * @returns Matching items from STAGED or APPLIED batches.
 */
    findByExecutionIdentity(
        portfolioId: number,
        provider: "ZERODHA",
        tradeId: string
    ): ExistingExecutionMatch[] {
        return this.db
            .prepare(`
            SELECT
                item.id,
                item.batch_id,
                item.source_row,
                item.transaction_date,
                item.security_id,
                item.type,
                item.quantity,
                item.price,
                item.source_file,
                item.source_row_number,
                item.isin,
                item.trade_id,
                item.order_id,
                item.transaction_id,
                item.classification,
                item.classification_reason,
                item.duplicate_of_item_id,
                batch.status AS batch_status
            FROM transaction_import_batch_items AS item
            INNER JOIN transaction_import_batches AS batch
                ON batch.id = item.batch_id
            WHERE batch.portfolio_id = ?
              AND batch.provider = ?
              AND batch.status IN ('STAGED', 'APPLIED')
              AND item.trade_id = ?
            ORDER BY
                CASE batch.status
                    WHEN 'APPLIED' THEN 0
                    WHEN 'STAGED' THEN 1
                END,
                batch.id,
                item.source_row
        `)
            .all(portfolioId, provider, tradeId) as ExistingExecutionMatch[];
    }
}
