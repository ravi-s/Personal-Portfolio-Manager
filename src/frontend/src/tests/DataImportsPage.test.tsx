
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
    stageMutualFundCsv,
} from "../services/transaction-import.service";

vi.mock("../services/portfolio.service", () => ({
    getPortfolios: vi.fn(),
}));

vi.mock("../services/transaction-import.service", () => ({
    stageMutualFundCsv: vi.fn(),
    getImportBatch: vi.fn(),
    applyImportBatch: vi.fn(),
}));

const getPortfoliosMock = vi.mocked(getPortfolios);
const stageMutualFundCsvMock = vi.mocked(stageMutualFundCsv);
const applyImportBatchMock = vi.mocked(applyImportBatch);

const portfolios: Portfolio[] = [
    { id: 1, user_id: 7, name: "Zerodha MF" },
    { id: 2, user_id: 7, name: "Other Portfolio" },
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

        stageMutualFundCsvMock.mockResolvedValue({
            batchId: 42,
            status: "STAGED",
            stagedCount: 1,
        });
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
