
/*
 * DataImportsPage test suite
 *
 * Verifies the data-import workflow from portfolio and CSV selection through
 * staging and error handling. Import services are mocked so these tests focus
 * on page state, user interactions, rendered feedback, and submission guards.
 */

import {
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";

import { beforeEach, describe, expect, it, vi } from "vitest";

import DataImportsPage from "../pages/DataImportsPage";
import {
    getPortfolios,
    type Portfolio,
} from "../services/portfolio.service";

import { ApiError } from "../services/api";

import {
    applyImportBatch,
    getImportBatch,
    getImportBatches,
    stageMutualFundCsv,
} from "../services/transaction-import.service";

vi.mock("../services/portfolio.service", () => ({
    getPortfolios: vi.fn(),
}));

vi.mock("../services/transaction-import.service", () => ({
    stageMutualFundCsv: vi.fn(),
    getImportBatch: vi.fn(),
    getImportBatches: vi.fn(),
    applyImportBatch: vi.fn(),
}));

const getPortfoliosMock = vi.mocked(getPortfolios);
const stageMutualFundCsvMock = vi.mocked(stageMutualFundCsv);
const applyImportBatchMock = vi.mocked(applyImportBatch);
const getImportBatchMock = vi.mocked(getImportBatch);
const getImportBatchesMock = vi.mocked(getImportBatches);

const portfolios: Portfolio[] = [
    { id: 1, user_id: 7, name: "Zerodha MF" },
    { id: 2, user_id: 7, name: "Other Portfolio" },
];

const persistedBatches = [
    {
        id: 41,
        user_id: 7,
        portfolio_id: 1,
        content_hash: "hash-41",
        provider: "ZERODHA" as const,
        report_type: "MUTUAL_FUND_TRANSACTIONS" as const,
        status: "APPLIED" as const,
        created_at: "2026-12-18 10:00:00",
        applied_at: "2026-12-18 10:05:00",
    },
    {
        id: 42,
        user_id: 7,
        portfolio_id: 1,
        content_hash: "hash-42",
        provider: "ZERODHA" as const,
        report_type: "MUTUAL_FUND_TRANSACTIONS" as const,
        status: "STAGED" as const,
        created_at: "2026-12-19 10:00:00",
        applied_at: null,
    },
];

// Shared CSV fixture and deterministic file text reader used by staging tests.
const csvContent = [
    "date,type,isin,quantity,price",
    "2026-12-01,BUY,INF109K01W82,10,25.50",
].join("\n");

/** Creates a CSV File and supplies a stable text() implementation for JSDOM. */
function createCsvFile() {
    const file = new File(
        [csvContent],
        "MF_Dec_2026_transactions.csv",
        { type: "text/csv" },
    );

    // Provide deterministic file reading in the test environment.
    Object.defineProperty(file, "text", {
        value: vi.fn().mockResolvedValue(csvContent),
    });

    return file;
}

async function selectPortfolio(portfolioId = "1") {
    const selector = await screen.findByRole("combobox", {
        name: /portfolio/i,
    });

    fireEvent.change(selector, {
        target: { value: portfolioId },
    });
}

function selectCsvFile() {
    const file = createCsvFile();

    fireEvent.change(
        screen.getByLabelText(/csv file/i),
        { target: { files: [file] } },
    );

    return file;
}

/**
 * Covers loading and empty states, staged-batch feedback, validation failures,
 * generic staging errors, and protection against duplicate submissions.
 */
describe("Data Imports", () => {
    beforeEach(() => {
        vi.clearAllMocks();

        getPortfoliosMock.mockResolvedValue(portfolios);
        getImportBatchesMock.mockResolvedValue([]);

        stageMutualFundCsvMock.mockResolvedValue({
            batchId: 42,
            status: "STAGED",
            stagedCount: 1,
        });
    });


    it("offers an explicit apply action for an eligible staged batch", async () => {
        getImportBatchesMock.mockResolvedValue([persistedBatches[1]]);
        getImportBatchMock.mockResolvedValue({
            batch: persistedBatches[1],
            items: [{ id: 1, batch_id: 42, source_row: 2, transaction_date: "2026-12-01", security_id: 1, security_name: "Fund A", asset_type: "MUTUAL_FUND", type: "BUY", quantity: 10, price: 25, source_file: "mf.csv", source_row_number: 2, isin: "INF000000001", trade_id: "T1", order_id: "O1", transaction_id: null, classification: "NEW", classification_reason: null, duplicate_of_item_id: null }],
        });

        render(<DataImportsPage />);
        await selectPortfolio();
        fireEvent.click(await screen.findByRole("button", { name: /review batch 42/i }));

        const review = await screen.findByRole("region", { name: /batch review/i });
        expect(within(review).getByRole("button", { name: /apply/i })).toBeInTheDocument();
        expect(applyImportBatchMock).not.toHaveBeenCalled();
    });

    it("requires confirmation and reports the backend-confirmed application result", async () => {
        getImportBatchesMock.mockResolvedValue([persistedBatches[1]]);
        getImportBatchMock.mockResolvedValue({
            batch: persistedBatches[1],
            items: [{ id: 1, batch_id: 42, source_row: 2, transaction_date: "2026-12-01", security_id: 1, security_name: "Fund A", asset_type: "MUTUAL_FUND", type: "BUY", quantity: 10, price: 25, source_file: "mf.csv", source_row_number: 2, isin: "INF000000001", trade_id: "T1", order_id: "O1", transaction_id: null, classification: "NEW", classification_reason: null, duplicate_of_item_id: null }],
        });
        applyImportBatchMock.mockResolvedValue({ status: "APPLIED", importedCount: 1 });

        render(<DataImportsPage />);
        await selectPortfolio();
        fireEvent.click(await screen.findByRole("button", { name: /review batch 42/i }));
        fireEvent.click(await screen.findByRole("button", { name: /apply/i }));

        expect(await screen.findByRole("dialog", { name: /confirm.*apply/i })).toBeInTheDocument();
        expect(applyImportBatchMock).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", { name: /confirm apply/i }));
        await waitFor(() => expect(applyImportBatchMock).toHaveBeenCalledWith(1, 42));
        expect(await screen.findByText(/1 transaction.*applied/i)).toBeInTheDocument();
        expect(getImportBatchMock).toHaveBeenCalledTimes(2);
        expect(getImportBatchesMock).toHaveBeenCalledTimes(2);
    });

    it.each([
        ["IDENTITY_CONFLICT", /application is blocked.*identity conflicts/i],
        ["REVIEW_REQUIRED", /application is blocked.*rows requiring review/i],
    ] as const)("does not offer application for a batch containing %s rows", async (classification, message) => {
        getImportBatchesMock.mockResolvedValue([persistedBatches[1]]);
        getImportBatchMock.mockResolvedValue({
            batch: persistedBatches[1],
            items: [
                { id: 1, batch_id: 42, source_row: 2, transaction_date: "2026-12-01", security_id: 1, security_name: "Fund A", asset_type: "MUTUAL_FUND", type: "BUY", quantity: 10, price: 25, source_file: "mf.csv", source_row_number: 2, isin: "INF000000001", trade_id: "T1", order_id: "O1", transaction_id: null, classification: "NEW", classification_reason: null, duplicate_of_item_id: null },
                { id: 2, batch_id: 42, source_row: 3, transaction_date: "2026-12-01", security_id: 1, security_name: "Fund A", asset_type: "MUTUAL_FUND", type: "BUY", quantity: 10, price: 25, source_file: "mf.csv", source_row_number: 3, isin: "INF000000001", trade_id: "T2", order_id: "O2", transaction_id: null, classification, classification_reason: "Needs attention", duplicate_of_item_id: null },
            ],
        });

        render(<DataImportsPage />);
        await selectPortfolio();
        fireEvent.click(await screen.findByRole("button", { name: /review batch 42/i }));

        const review = await screen.findByRole("region", { name: /batch review/i });
        expect(within(review).queryByRole("button", { name: /apply/i })).not.toBeInTheDocument();
        expect(within(review).getByText(message)).toBeInTheDocument();
        expect(applyImportBatchMock).not.toHaveBeenCalled();
    });

    it("shows a loading state while portfolios are retrieved", () => {
        getPortfoliosMock.mockReturnValue(
            new Promise(() => {}),
        );

        render(<DataImportsPage />);

        expect(
            screen.getByRole("heading", { name: /data imports/i }),
        ).toBeInTheDocument();

        expect(screen.getByText(/loading portfolios/i))
            .toBeInTheDocument();
    });

    it("shows an empty state when no portfolios are available", async () => {
        getPortfoliosMock.mockResolvedValue([]);

        render(<DataImportsPage />);

        expect(
            await screen.findByText(/no portfolios available/i),
        ).toBeInTheDocument();

        expect(stageMutualFundCsvMock).not.toHaveBeenCalled();
    });

    it("displays the portfolio selector and Zerodha mutual-fund report type", async () => {
        render(<DataImportsPage />);

        expect(
            await screen.findByRole("combobox", {
                name: /portfolio/i,
            }),
        ).toBeInTheDocument();

        expect(
            screen.getAllByText((_, element) => {
                const hasZerodha = (node: Element) =>
                    /zerodha/i.test(node.textContent ?? "");

                return element !== null
                    && element.tagName !== "OPTION"
                    && hasZerodha(element)
                    && !Array.from(element.children).some(hasZerodha);
            }).length,
        ).toBeGreaterThan(0);

        expect(
            screen.getAllByText(/mutual fund transactions/i).length,
        ).toBeGreaterThan(0);

        expect(
            screen.getByLabelText(/csv file/i),
        ).toBeInTheDocument();
    });

    it("loads and displays persisted import batches when a portfolio is selected", async () => {
        getImportBatchesMock.mockResolvedValue(persistedBatches);

        render(<DataImportsPage />);
        await selectPortfolio("1");

        expect(getImportBatchesMock).toHaveBeenCalledWith(1);

        const history = await screen.findByRole("region", {
            name: /import history/i,
        });
        expect(within(history).getByText("Batch 41")).toBeInTheDocument();
        expect(within(history).getByText("APPLIED")).toBeInTheDocument();
        expect(within(history).getByText("Batch 42")).toBeInTheDocument();
        expect(within(history).getByText("STAGED")).toBeInTheDocument();
    });

    it("opens a persisted batch from import history without requiring a new staging result", async () => {
        getImportBatchesMock.mockResolvedValue([persistedBatches[1]]);
        getImportBatchMock.mockResolvedValue({
            batch: persistedBatches[1],
            items: [],
        });

        render(<DataImportsPage />);
        await selectPortfolio("1");

        fireEvent.click(await screen.findByRole("button", {
            name: /review batch 42/i,
        }));

        await waitFor(() => {
            expect(getImportBatchMock).toHaveBeenCalledWith(1, 42);
        });
        expect(await screen.findByRole("region", {
            name: /batch review/i,
        })).toHaveTextContent("Batch 42 · STAGED");
    });

    it("shows an actionable error when persisted import history cannot be loaded", async () => {
        getImportBatchesMock.mockRejectedValue(
            new Error("Unable to retrieve import batches"),
        );

        render(<DataImportsPage />);
        await selectPortfolio("1");

        expect(await screen.findByRole("alert")).toHaveTextContent(
            /unable to retrieve import batches/i,
        );
    });

    it("keeps staging disabled until a portfolio and CSV file are selected", async () => {
        render(<DataImportsPage />);

        const stageButton = await screen.findByRole("button", {
            name: /validate & stage/i,
        });

        expect(stageButton).toBeDisabled();

        await selectPortfolio();
        expect(stageButton).toBeDisabled();

        selectCsvFile();
        expect(stageButton).toBeEnabled();
    });

    it("enables CSV selection only while a portfolio is selected", async () => {
        render(<DataImportsPage />);

        const fileInput = await screen.findByLabelText(/csv file/i);
        expect(fileInput).toBeDisabled();

        await selectPortfolio();
        expect(fileInput).toBeEnabled();

        selectCsvFile();
        await selectPortfolio("");
        expect(fileInput).toBeDisabled();
        expect(screen.getByRole("button", { name: /validate & stage/i }))
            .toBeDisabled();

        await selectPortfolio("2");
        expect(fileInput).toBeEnabled();
    });

    it("visibly labels the file-selection control Choose CSV file", async () => {
        render(<DataImportsPage />);

        const label = await screen.findByText("Choose CSV file");
        expect(label).toBeVisible();
        expect(screen.getByLabelText("Choose CSV file"))
            .toBe(screen.getByLabelText("CSV file"));
    });

    it("activates the file input when Choose CSV file is clicked", async () => {
        render(<DataImportsPage />);

        await selectPortfolio();
        const fileInput = screen.getByLabelText("Choose CSV file");
        const handleClick = vi.fn();
        fileInput.addEventListener("click", handleClick);

        fireEvent.click(screen.getByText("Choose CSV file"));

        expect(handleClick).toHaveBeenCalledOnce();
    });

    it("displays the selected filename", async () => {
        render(<DataImportsPage />);

        await selectPortfolio();
        const file = selectCsvFile();

        expect(screen.getByText(file.name)).toBeVisible();
    });

    it("updates the filename when another file is selected", async () => {
        render(<DataImportsPage />);

        await selectPortfolio();
        const firstFile = selectCsvFile();
        const secondFile = new File(["date,type"], "another-report.csv", {
            type: "text/csv",
        });

        fireEvent.change(screen.getByLabelText("CSV file"), {
            target: { files: [secondFile] },
        });

        expect(screen.getByText(secondFile.name)).toBeVisible();
        expect(screen.queryByText(firstFile.name)).not.toBeInTheDocument();
    });

    it("stages the selected CSV for the selected portfolio", async () => {
        render(<DataImportsPage />);

        await selectPortfolio("2");
        selectCsvFile();

        fireEvent.click(
            screen.getByRole("button", {
                name: /validate & stage/i,
            }),
        );

        await waitFor(() => {
            expect(stageMutualFundCsvMock).toHaveBeenCalledWith(
                2,
                csvContent,
            );
        });
    });

    it("displays the batch summary after successful staging", async () => {
        stageMutualFundCsvMock.mockResolvedValue({
            batchId: 42,
            status: "STAGED",
            stagedCount: 488,
        });

        render(<DataImportsPage />);

        await selectPortfolio();
        selectCsvFile();

        fireEvent.click(
            screen.getByRole("button", {
                name: /validate & stage/i,
            }),
        );

        const result = await screen.findByRole("region", {
            name: /staging result/i,
        });

        expect(within(result).getByText(/42/)).toBeInTheDocument();
        expect(within(result).getByText(/^staged$/i)).toBeInTheDocument();
        expect(within(result).getByText(/488/)).toBeInTheDocument();

        // Staging must never apply transactions automatically.
        expect(applyImportBatchMock).not.toHaveBeenCalled();
    });

    it("loads batch details when the user opens a staged batch for review", async () => {
        let resolveBatch!: (value: Awaited<ReturnType<typeof getImportBatch>>) => void;
        getImportBatchMock.mockReturnValue(
            new Promise((resolve) => {
                resolveBatch = resolve;
            }),
        );

        render(<DataImportsPage />);
        await selectPortfolio();
        selectCsvFile();
        fireEvent.click(screen.getByRole("button", { name: /validate & stage/i }));

        const reviewButton = await screen.findByRole("button", {
            name: /review batch/i,
        });
        fireEvent.click(reviewButton);

        expect(getImportBatchMock).toHaveBeenCalledWith(1, 42);
        expect(await screen.findByRole("status")).toHaveTextContent(/loading batch/i);

        resolveBatch({
            batch: {
                id: 42,
                user_id: 7,
                portfolio_id: 1,
                content_hash: "test-hash",
                provider: "ZERODHA",
                report_type: "MUTUAL_FUND_TRANSACTIONS",
                status: "STAGED",
                created_at: "2026-12-19T10:00:00.000Z",
                applied_at: null,
            },
            items: [],
        });

        const review = await screen.findByRole("region", { name: /batch review/i });
        expect(within(review).getByText(/batch 42/i)).toBeInTheDocument();
    });

    it("displays classification counts for a staged batch", async () => {
        getImportBatchMock.mockResolvedValue({
            batch: {
                id: 42,
                user_id: 7,
                portfolio_id: 1,
                content_hash: "test-hash",
                provider: "ZERODHA",
                report_type: "MUTUAL_FUND_TRANSACTIONS",
                status: "STAGED",
                created_at: "2026-12-19T10:00:00.000Z",
                applied_at: null,
            },
            items: [
                { id: 1, batch_id: 42, source_row: 2, transaction_date: "2026-12-01", security_id: 1, security_name: "Fund A", asset_type: "MUTUAL_FUND", type: "BUY", quantity: 10, price: 25, source_file: "mf.csv", source_row_number: 2, isin: "INF000000001", trade_id: "T1", order_id: "O1", transaction_id: null, classification: "NEW", classification_reason: null, duplicate_of_item_id: null },
                { id: 2, batch_id: 42, source_row: 3, transaction_date: "2026-12-02", security_id: 1, security_name: "Fund A", asset_type: "MUTUAL_FUND", type: "BUY", quantity: 10, price: 25, source_file: "mf.csv", source_row_number: 3, isin: "INF000000001", trade_id: "T2", order_id: "O2", transaction_id: 2, classification: "DUPLICATE_APPLIED", classification_reason: "Already imported", duplicate_of_item_id: null },
                { id: 3, batch_id: 42, source_row: 4, transaction_date: "2026-12-03", security_id: 1, security_name: "Fund A", asset_type: "MUTUAL_FUND", type: "BUY", quantity: 10, price: 25, source_file: "mf.csv", source_row_number: 4, isin: "INF000000001", trade_id: "T3", order_id: "O3", transaction_id: null, classification: "DUPLICATE_STAGED", classification_reason: "Repeated in batch", duplicate_of_item_id: 1 },
                { id: 4, batch_id: 42, source_row: 5, transaction_date: "2026-12-04", security_id: 1, security_name: "Fund A", asset_type: "MUTUAL_FUND", type: "BUY", quantity: 10, price: 25, source_file: "mf.csv", source_row_number: 5, isin: "INF000000001", trade_id: "T4", order_id: "O4", transaction_id: null, classification: "IDENTITY_CONFLICT", classification_reason: "ISIN mismatch", duplicate_of_item_id: null },
                { id: 5, batch_id: 42, source_row: 6, transaction_date: "2026-12-05", security_id: 1, security_name: "Fund A", asset_type: "MUTUAL_FUND", type: "BUY", quantity: 10, price: 25, source_file: "mf.csv", source_row_number: 6, isin: "INF000000001", trade_id: "T5", order_id: "O5", transaction_id: null, classification: "REVIEW_REQUIRED", classification_reason: "Needs review", duplicate_of_item_id: null },
            ],
        });

        render(<DataImportsPage />);
        await selectPortfolio();
        selectCsvFile();
        fireEvent.click(screen.getByRole("button", { name: /validate & stage/i }));
        fireEvent.click(await screen.findByRole("button", { name: /review batch/i }));

        const review = await screen.findByRole("region", { name: /batch review/i });
        for (const label of [
            "New",
            "Duplicate applied",
            "Duplicate staged",
            "Identity conflict",
            "Review required",
        ]) {
            const countLabel = within(review).getByText(label, { selector: "p" });
            expect(countLabel.nextElementSibling).toHaveTextContent(/^1$/);
        }
    });

    it("displays transaction and security details for batch rows", async () => {
        getImportBatchMock.mockResolvedValue({
            batch: {
                id: 42,
                user_id: 7,
                portfolio_id: 1,
                content_hash: "test-hash",
                provider: "ZERODHA",
                report_type: "MUTUAL_FUND_TRANSACTIONS",
                status: "STAGED",
                created_at: "2026-12-19T10:00:00.000Z",
                applied_at: null,
            },
            items: [
                {
                    id: 11,
                    batch_id: 42,
                    source_row: 8,
                    transaction_date: "2026-12-03",
                    security_id: 101,
                    security_name: "Example Equity Fund",
                    asset_type: "MUTUAL_FUND",
                    type: "BUY",
                    quantity: 12.5,
                    price: 160.25,
                    source_file: "MF_Dec_2026_transactions.csv",
                    source_row_number: 8,
                    isin: "INF000000001",
                    trade_id: "TRADE-008",
                    order_id: "ORDER-008",
                    transaction_id: null,
                    classification: "NEW",
                    classification_reason: null,
                    duplicate_of_item_id: null,
                },
            ],
        });

        render(<DataImportsPage />);
        await selectPortfolio();
        selectCsvFile();
        fireEvent.click(screen.getByRole("button", { name: /validate & stage/i }));
        fireEvent.click(await screen.findByRole("button", { name: /review batch/i }));

        const table = await screen.findByRole("table", { name: /batch transactions/i });
        expect(within(table).getByText("2026-12-03")).toBeInTheDocument();
        expect(within(table).getByText("Example Equity Fund")).toBeInTheDocument();
        expect(within(table).getByText("MUTUAL_FUND")).toBeInTheDocument();
        expect(within(table).getByText("INF000000001")).toBeInTheDocument();
        expect(within(table).getByText("BUY")).toBeInTheDocument();
        expect(within(table).getByText("12.5")).toBeInTheDocument();
        expect(within(table).getByText("160.25")).toBeInTheDocument();
    });

    it("displays source-row traceability and classification reasons", async () => {
        getImportBatchMock.mockResolvedValue({
            batch: {
                id: 42,
                user_id: 7,
                portfolio_id: 1,
                content_hash: "test-hash",
                provider: "ZERODHA",
                report_type: "MUTUAL_FUND_TRANSACTIONS",
                status: "STAGED",
                created_at: "2026-12-19T10:00:00.000Z",
                applied_at: null,
            },
            items: [
                {
                    id: 12,
                    batch_id: 42,
                    source_row: 9,
                    transaction_date: "2026-12-04",
                    security_id: 101,
                    security_name: "Example Equity Fund",
                    asset_type: "MUTUAL_FUND",
                    type: "BUY",
                    quantity: 5,
                    price: 100,
                    source_file: "MF_Dec_2026_transactions.csv",
                    source_row_number: 9,
                    isin: "INF000000001",
                    trade_id: "TRADE-009",
                    order_id: "ORDER-009",
                    transaction_id: 77,
                    classification: "DUPLICATE_APPLIED",
                    classification_reason: "Already imported",
                    duplicate_of_item_id: null,
                },
            ],
        });

        render(<DataImportsPage />);
        await selectPortfolio();
        selectCsvFile();
        fireEvent.click(screen.getByRole("button", { name: /validate & stage/i }));
        fireEvent.click(await screen.findByRole("button", { name: /review batch/i }));

        const table = await screen.findByRole("table", { name: /batch transactions/i });
        expect(within(table).getByText("9")).toBeInTheDocument();
        expect(within(table).getByText("TRADE-009")).toBeInTheDocument();
        expect(within(table).getByText("ORDER-009")).toBeInTheDocument();
        expect(within(table).getByText("Already imported")).toBeInTheDocument();
        expect(within(table).getByText("77")).toBeInTheDocument();
    });

    it("filters batch rows by classification", async () => {
        const baseItem = {
            batch_id: 42,
            transaction_date: "2026-12-03",
            security_id: 101,
            security_name: "Example Equity Fund",
            asset_type: "MUTUAL_FUND" as const,
            type: "BUY" as const,
            quantity: 1,
            price: 100,
            source_file: "MF_Dec_2026_transactions.csv",
            source_row_number: 8,
            isin: "INF000000001",
            trade_id: null,
            order_id: null,
            transaction_id: null,
            classification_reason: null,
            duplicate_of_item_id: null,
        };
        getImportBatchMock.mockResolvedValue({
            batch: {
                id: 42,
                user_id: 7,
                portfolio_id: 1,
                content_hash: "test-hash",
                provider: "ZERODHA",
                report_type: "MUTUAL_FUND_TRANSACTIONS",
                status: "STAGED",
                created_at: "2026-12-19T10:00:00.000Z",
                applied_at: null,
            },
            items: [
                { ...baseItem, id: 21, source_row: 8, security_name: "New Fund", classification: "NEW" },
                { ...baseItem, id: 22, source_row: 9, security_name: "Duplicate Fund", classification: "DUPLICATE_APPLIED" },
            ],
        });

        render(<DataImportsPage />);
        await selectPortfolio();
        selectCsvFile();
        fireEvent.click(screen.getByRole("button", { name: /validate & stage/i }));
        fireEvent.click(await screen.findByRole("button", { name: /review batch/i }));

        const filter = await screen.findByRole("combobox", { name: /filter by classification/i });
        fireEvent.change(filter, { target: { value: "NEW" } });

        const table = screen.getByRole("table", { name: /batch transactions/i });
        expect(within(table).getByText("New Fund")).toBeInTheDocument();
        expect(within(table).queryByText("Duplicate Fund")).not.toBeInTheDocument();
    });


    it("shows only the first 50 rows and reports the visible range", async () => {
        const baseItem = {
            batch_id: 42, transaction_date: "2026-12-03", security_id: 101,
            security_name: "Pagination Fund", asset_type: "MUTUAL_FUND" as const,
            type: "BUY" as const, quantity: 1, price: 100,
            source_file: "MF_Dec_2026_transactions.csv", source_row_number: 1,
            isin: "INF000000001", trade_id: null, order_id: null,
            transaction_id: null, classification: "NEW" as const,
            classification_reason: null, duplicate_of_item_id: null,
        };
        getImportBatchMock.mockResolvedValue({
            batch: { id: 42, user_id: 7, portfolio_id: 1, content_hash: "test-hash",
                provider: "ZERODHA", report_type: "MUTUAL_FUND_TRANSACTIONS",
                status: "STAGED", created_at: "2026-12-19T10:00:00.000Z", applied_at: null },
            items: Array.from({ length: 55 }, (_, index) => ({
                ...baseItem, id: index + 1, source_row: index + 2,
                source_row_number: index + 2, trade_id: `TRADE-${index + 1}`,
            })),
        });
        render(<DataImportsPage />);
        await selectPortfolio(); selectCsvFile();
        fireEvent.click(screen.getByRole("button", { name: /validate & stage/i }));
        fireEvent.click(await screen.findByRole("button", { name: /review batch/i }));
        const table = await screen.findByRole("table", { name: /batch transactions/i });
        expect(within(table).getByText("TRADE-1")).toBeInTheDocument();
        expect(within(table).getByText("TRADE-50")).toBeInTheDocument();
        expect(within(table).queryByText("TRADE-51")).not.toBeInTheDocument();
        expect(screen.getByText(/showing 1–50 of 55 rows/i)).toBeInTheDocument();
    });

    it("navigates between pages and disables pagination at the boundaries", async () => {
        const baseItem = {
            batch_id: 42, transaction_date: "2026-12-03", security_id: 101,
            security_name: "Pagination Fund", asset_type: "MUTUAL_FUND" as const,
            type: "BUY" as const, quantity: 1, price: 100,
            source_file: "MF_Dec_2026_transactions.csv", source_row: 2,
            source_row_number: 2, isin: "INF000000001", trade_id: null,
            order_id: null, transaction_id: null, classification: "NEW" as const,
            classification_reason: null, duplicate_of_item_id: null,
        };
        getImportBatchMock.mockResolvedValue({
            batch: { id: 42, user_id: 7, portfolio_id: 1, content_hash: "test-hash",
                provider: "ZERODHA", report_type: "MUTUAL_FUND_TRANSACTIONS",
                status: "STAGED", created_at: "2026-12-19T10:00:00.000Z", applied_at: null },
            items: Array.from({ length: 55 }, (_, index) => ({
                ...baseItem, id: index + 1, source_row: index + 2,
                source_row_number: index + 2, trade_id: `TRADE-${index + 1}`,
            })),
        });
        render(<DataImportsPage />);
        await selectPortfolio(); selectCsvFile();
        fireEvent.click(screen.getByRole("button", { name: /validate & stage/i }));
        fireEvent.click(await screen.findByRole("button", { name: /review batch/i }));
        const table = await screen.findByRole("table", { name: /batch transactions/i });
        const previous = screen.getByRole("button", { name: /previous/i });
        const next = screen.getByRole("button", { name: /next/i });
        expect(previous).toBeDisabled();
        fireEvent.click(next);
        expect(within(table).getByText("TRADE-51")).toBeInTheDocument();
        expect(within(table).getByText("TRADE-55")).toBeInTheDocument();
        expect(within(table).queryByText("TRADE-50")).not.toBeInTheDocument();
        expect(screen.getByText(/showing 51–55 of 55 rows/i)).toBeInTheDocument();
        expect(next).toBeDisabled();
        fireEvent.click(previous);
        expect(within(table).getByText("TRADE-1")).toBeInTheDocument();
        expect(within(table).queryByText("TRADE-51")).not.toBeInTheDocument();
    });

    it("resets to the first page when the classification filter changes", async () => {
        const baseItem = {
            batch_id: 42, transaction_date: "2026-12-03", security_id: 101,
            security_name: "Pagination Fund", asset_type: "MUTUAL_FUND" as const,
            type: "BUY" as const, quantity: 1, price: 100,
            source_file: "MF_Dec_2026_transactions.csv", source_row: 2,
            source_row_number: 2, isin: "INF000000001", trade_id: null,
            order_id: null, transaction_id: null, classification_reason: null,
            duplicate_of_item_id: null,
        };
        getImportBatchMock.mockResolvedValue({
            batch: { id: 42, user_id: 7, portfolio_id: 1, content_hash: "test-hash",
                provider: "ZERODHA", report_type: "MUTUAL_FUND_TRANSACTIONS",
                status: "STAGED", created_at: "2026-12-19T10:00:00.000Z", applied_at: null },
            items: [
                ...Array.from({ length: 55 }, (_, index) => ({
                    ...baseItem, id: index + 1, source_row: index + 2,
                    source_row_number: index + 2, trade_id: `NEW-${index + 1}`,
                    classification: "NEW" as const,
                })),
                { ...baseItem, id: 56, source_row: 57, source_row_number: 57,
                    trade_id: "CONFLICT-1", classification: "IDENTITY_CONFLICT" as const },
            ],
        });
        render(<DataImportsPage />);
        await selectPortfolio(); selectCsvFile();
        fireEvent.click(screen.getByRole("button", { name: /validate & stage/i }));
        fireEvent.click(await screen.findByRole("button", { name: /review batch/i }));
        fireEvent.click(await screen.findByRole("button", { name: /next/i }));
        expect(screen.getByText(/showing 51–56 of 56 rows/i)).toBeInTheDocument();
        const filter = screen.getByRole("combobox", { name: /filter by classification/i });
        fireEvent.change(filter, { target: { value: "NEW" } });
        const table = screen.getByRole("table", { name: /batch transactions/i });
        expect(within(table).getByText("NEW-1")).toBeInTheDocument();
        expect(within(table).queryByText("NEW-51")).not.toBeInTheDocument();
        expect(screen.getByText(/showing 1–50 of 55 matching rows/i)).toBeInTheDocument();
        fireEvent.change(filter, { target: { value: "IDENTITY_CONFLICT" } });
        expect(within(table).getByText("CONFLICT-1")).toBeInTheDocument();
        expect(within(table).queryByText("NEW-51")).not.toBeInTheDocument();
        expect(screen.getByText(/showing 1–1 of 1 matching rows/i)).toBeInTheDocument();
    });

    it("displays structured validation errors with original CSV row numbers", async () => {
        const payload = {
            error: {
                code: "IMPORT_VALIDATION_FAILED",
                message: "The uploaded report contains validation errors.",
                details: {
                    errors: [
                        { rowNumber: 12, message: "Invalid quantity" },
                        { rowNumber: 22, message: "Invalid validation_flag" },
                    ],
                },
            },
        };

        stageMutualFundCsvMock.mockRejectedValue(
            new ApiError(
                payload.error.message,
                400,
                payload,
            ),
        );

        render(<DataImportsPage />);

        await selectPortfolio();
        selectCsvFile();

        fireEvent.click(
            screen.getByRole("button", {
                name: /validate & stage/i,
            }),
        );

        expect(
            await screen.findByText(
                /uploaded report contains validation errors/i,
            ),
        ).toBeInTheDocument();

        expect(screen.getByText(/row 12/i)).toBeInTheDocument();
        expect(screen.getByText(/invalid quantity/i)).toBeInTheDocument();

        expect(screen.getByText(/row 22/i)).toBeInTheDocument();
        expect(screen.getByText(/invalid validation_flag/i))
            .toBeInTheDocument();

        expect(applyImportBatchMock).not.toHaveBeenCalled();
    });

    it("displays a staging error and retains the selected filename", async () => {
        stageMutualFundCsvMock.mockRejectedValue(
            new Error("Unable to stage mutual fund transactions"),
        );

        render(<DataImportsPage />);

        await selectPortfolio();
        selectCsvFile();

        fireEvent.click(
            screen.getByRole("button", {
                name: /validate & stage/i,
            }),
        );

        expect(
            await screen.findByText(
                /unable to stage mutual fund transactions/i,
            ),
        ).toBeInTheDocument();

        expect(
            screen.getByText(/MF_Dec_2026_transactions\.csv/i),
        ).toBeInTheDocument();
    });

    it("displays provider, report type, creation date, and application date in persisted batch metadata", async () => {
        getImportBatchesMock.mockResolvedValue([persistedBatches[0]]);
        getImportBatchMock.mockResolvedValue({ batch: persistedBatches[0], items: [] });

        render(<DataImportsPage />);
        await selectPortfolio("1");
        fireEvent.click(await screen.findByRole("button", { name: /review batch 41/i }));

        const review = await screen.findByRole("region", { name: /batch review/i });
        expect(within(review).getByText(/zerodha/i)).toBeInTheDocument();
        expect(within(review).getByText(/mutual fund transactions/i)).toBeInTheDocument();
        expect(within(review).getByText(/2026-12-18 10:00:00/)).toBeInTheDocument();
        expect(within(review).getByText(/2026-12-18 10:05:00/)).toBeInTheDocument();
    });

    it("shows a dedicated empty state when a persisted batch contains no transaction rows", async () => {
        getImportBatchesMock.mockResolvedValue([persistedBatches[1]]);
        getImportBatchMock.mockResolvedValue({ batch: persistedBatches[1], items: [] });

        render(<DataImportsPage />);
        await selectPortfolio("1");
        fireEvent.click(await screen.findByRole("button", { name: /review batch 42/i }));

        const review = await screen.findByRole("region", { name: /batch review/i });
        expect(within(review).getByText(/this batch contains no transaction rows/i)).toBeInTheDocument();
    });

    it("clears previously displayed details when a later batch review request fails", async () => {
        getImportBatchesMock.mockResolvedValue(persistedBatches);
        getImportBatchMock
            .mockResolvedValueOnce({ batch: persistedBatches[0], items: [] })
            .mockRejectedValueOnce(new Error("Batch details unavailable"));

        render(<DataImportsPage />);
        await selectPortfolio("1");
        fireEvent.click(await screen.findByRole("button", { name: /review batch 41/i }));
        expect(await screen.findByRole("region", { name: /batch review/i })).toHaveTextContent("Batch 41");

        fireEvent.click(screen.getByRole("button", { name: /review batch 42/i }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Batch details unavailable");
        expect(screen.queryByRole("region", { name: /batch review/i })).not.toBeInTheDocument();
    });

    it("ignores a late batch-detail response after switching portfolios", async () => {
        let resolveFirstBatch!: (value: Awaited<ReturnType<typeof getImportBatch>>) => void;
        getImportBatchesMock.mockImplementation(async (portfolioId) =>
            portfolioId === 1 ? [persistedBatches[1]] : [],
        );
        getImportBatchMock.mockReturnValue(new Promise((resolve) => { resolveFirstBatch = resolve; }));

        render(<DataImportsPage />);
        await selectPortfolio("1");
        fireEvent.click(await screen.findByRole("button", { name: /review batch 42/i }));
        expect(getImportBatchMock).toHaveBeenCalledWith(1, 42);

        await selectPortfolio("2");
        resolveFirstBatch({ batch: persistedBatches[1], items: [] });

        await waitFor(() => {
            expect(screen.queryByRole("region", { name: /batch review/i })).not.toBeInTheDocument();
        });
        expect(screen.queryByText(/batch 42 · staged/i)).not.toBeInTheDocument();
    });

    it("does not invoke the apply endpoint when reviewing a persisted batch", async () => {
        getImportBatchesMock.mockResolvedValue([persistedBatches[1]]);
        getImportBatchMock.mockResolvedValue({ batch: persistedBatches[1], items: [] });

        render(<DataImportsPage />);
        await selectPortfolio("1");
        fireEvent.click(await screen.findByRole("button", { name: /review batch 42/i }));
        await screen.findByRole("region", { name: /batch review/i });

        expect(getImportBatchMock).toHaveBeenCalledWith(1, 42);
        expect(applyImportBatchMock).not.toHaveBeenCalled();
    });

    it("prevents repeated submissions while staging is in progress", async () => {
        let resolveStage!: (value: {
            batchId: number;
            status: "STAGED";
            stagedCount: number;
        }) => void;

        stageMutualFundCsvMock.mockReturnValue(
            new Promise(resolve => {
                resolveStage = resolve;
            }),
        );

        render(<DataImportsPage />);

        await selectPortfolio();
        selectCsvFile();

        const stageButton = screen.getByRole("button", {
            name: /validate & stage/i,
        });

        fireEvent.click(stageButton);

        await waitFor(() => {
            expect(stageMutualFundCsvMock).toHaveBeenCalledTimes(1);
        });

        expect(stageButton).toBeDisabled();

        resolveStage({
            batchId: 42,
            status: "STAGED",
            stagedCount: 1,
        });

        expect(
            await screen.findByRole("region", {
                name: /staging result/i,
            }),
        ).toBeInTheDocument();
    });
});
