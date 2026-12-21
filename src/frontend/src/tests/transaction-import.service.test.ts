
import {
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import { ApiError, apiRequest } from "../services/api";
import {
    applyImportBatch,
    getImportBatch,
    getImportBatches,
    stageMutualFundCsv,
} from "../services/transaction-import.service";

vi.mock("../services/api", async (importOriginal) => {
    const actual = await importOriginal<
        typeof import("../services/api")
    >();

    return {
        ...actual,
        apiRequest: vi.fn(),
    };
});

const apiRequestMock = vi.mocked(apiRequest);

/**
 * Tests for the transaction-import frontend service.
 *
 * These cases verify request construction, response passthrough, and API-error
 * propagation for staging, retrieving, and applying mutual-fund import batches.
 */
describe("transaction import service", () => {
    beforeEach(() => {
        apiRequestMock.mockReset();
    });

    /**
     * Verifies that mutual-fund CSV text is sent in the staging request and
     * that the resulting batch summary is returned unchanged.
     */
    it("stages a mutual fund CSV and returns the batch summary", async () => {
        const response = {
            batchId: 42,
            status: "STAGED" as const,
            stagedCount: 488,
        };

        apiRequestMock.mockResolvedValueOnce(response);

        await expect(
            stageMutualFundCsv(1, "date,isin,quantity\n...")
        ).resolves.toEqual(response);

        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/1/transactions/import/stage",
            {
                method: "POST",
                body: JSON.stringify({
                    csv: "date,isin,quantity\n...",
                }),
            },
            "Unable to stage mutual fund transactions",
        );
    });

    it("retrieves persisted import batches for a portfolio", async () => {
        const response = {
            batches: [
                {
                    id: 42,
                    user_id: 7,
                    portfolio_id: 1,
                    content_hash: "abc123",
                    provider: "ZERODHA" as const,
                    report_type: "MUTUAL_FUND_TRANSACTIONS" as const,
                    status: "STAGED" as const,
                    created_at: "2026-12-18 10:00:00",
                    applied_at: null,
                },
            ],
        };

        apiRequestMock.mockResolvedValueOnce(response);

        await expect(getImportBatches(1)).resolves.toEqual(response.batches);

        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/1/transactions/import/batches",
            { method: "GET" },
            "Unable to retrieve import batches",
        );
    });

    it("retrieves an import batch with its staged items", async () => {
        const response = {
            batch: {
                id: 42,
                user_id: 7,
                portfolio_id: 1,
                content_hash: "abc123",
                provider: "ZERODHA",
                report_type: "MUTUAL_FUND_TRANSACTIONS",
                status: "STAGED",
                created_at: "2026-12-18 10:00:00",
                applied_at: null,
            },
            items: [
                {
                    id: 101,
                    batch_id: 42,
                    source_row: 2,
                    transaction_date: "2026-12-01",
                    security_id: 18,
                    security_name: "Example Mutual Fund",
                    asset_type: "MUTUAL_FUND",
                    type: "BUY",
                    quantity: 10,
                    price: 25.5,
                    source_file: "MF_Dec_2026_transactions.csv",
                    source_row_number: 2,
                    isin: "INF109K01W82",
                    trade_id: "123456",
                    order_id: "123456",
                    transaction_id: null,
                    classification: "NEW",
                    classification_reason: null,
                    duplicate_of_item_id: null,
                },
            ],
        };

        apiRequestMock.mockResolvedValueOnce(response);

        await expect(
            getImportBatch(1, 42)
        ).resolves.toEqual(response);

        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/1/transactions/import/batches/42",
            { method: "GET" },
            "Unable to retrieve import batch",
        );
    });

    it("applies a staged batch and returns the application summary", async () => {
        const response = {
            status: "APPLIED" as const,
            importedCount: 488,
        };

        apiRequestMock.mockResolvedValueOnce(response);

        await expect(
            applyImportBatch(1, 42)
        ).resolves.toEqual(response);

        expect(apiRequestMock).toHaveBeenCalledWith(
            "/api/portfolios/1/transactions/import/batches/42/apply",
            { method: "POST" },
            "Unable to apply import batch",
        );
    });

    it("propagates API errors without transforming them", async () => {
        const error = new ApiError(
            "Import batch is not in STAGED status",
            409,
        );

        apiRequestMock.mockRejectedValueOnce(error);

        await expect(
            applyImportBatch(1, 42)
        ).rejects.toBe(error);
    });

    it("propagates structured CSV validation errors when staging", async () => {
        const payload = {
            error: {
                code: "IMPORT_VALIDATION_FAILED",
                message: "The uploaded report contains validation errors.",
                details: {
                    errors: [
                        { rowNumber: 12, message: "Unknown ISIN" },
                    ],
                },
            },
        };

        const error = new ApiError(
            payload.error.message,
            400,
            payload,
        );

        apiRequestMock.mockRejectedValueOnce(error);

        await expect(
            stageMutualFundCsv(1, "invalid,csv")
        ).rejects.toBe(error);

        expect(error.payload).toEqual(payload);
    });
});


