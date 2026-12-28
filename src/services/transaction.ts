import type Database from "better-sqlite3";
import { HoldingRepository } from "../repositories/holding.js";
import { PortfolioRepository } from "../repositories/portfolio.js";
import { SecurityRepository } from "../repositories/security.js";
import { TransactionRepository } from "../repositories/transaction.js";
import { currentIstDate, previousDate } from "../utils/date.js";


type LedgerTransaction = {
    id: number;
    security_id: number;
    type: "BUY" | "SELL" | "SPLIT";
    quantity: number;
    transaction_date: string;
    split_numerator: number | null;
    split_denominator: number | null;
    price: number;
};

/**
 * Coordinates transaction writes and reconstructs portfolio holdings from
 * transaction history.
 */
export class TransactionService {
    private readonly transactionRepository: TransactionRepository;
    private readonly holdingRepository: HoldingRepository;
    private readonly portfolioRepository: PortfolioRepository;
    private readonly securityRepository: SecurityRepository;

    /** Initializes the repositories used to persist and query portfolio data. */
    constructor(private readonly db: Database.Database) {
        this.transactionRepository = new TransactionRepository(db);
        this.holdingRepository = new HoldingRepository(db);
        this.portfolioRepository = new PortfolioRepository(db);
        this.securityRepository = new SecurityRepository(db);
    }

    /**
     * Orders transactions chronologically for portfolio reconstruction.
     *
     * Transactions are grouped by date, then split events are applied before
     * trades on the same date. Within each group, insertion order is preserved
     * by sorting transaction IDs in ascending order.
     */
    private orderTransactionsForReconstruction(
        transactions: LedgerTransaction[]
    ): LedgerTransaction[] {
        const transactionsByDate = new Map<string, LedgerTransaction[]>();

        for (const transaction of transactions) {
            const dailyTransactions =
                transactionsByDate.get(transaction.transaction_date) ?? [];

            dailyTransactions.push(transaction);
            transactionsByDate.set(
                transaction.transaction_date,
                dailyTransactions
            );
        }

        const ordered: LedgerTransaction[] = [];

        for (const date of [...transactionsByDate.keys()].sort()) {
            const dailyTransactions = transactionsByDate.get(date)!;

            const splits = dailyTransactions
                .filter((transaction) => transaction.type === "SPLIT")
                .sort((a, b) => a.id - b.id);

            const trades = dailyTransactions
                .filter((transaction) => transaction.type !== "SPLIT")
                .sort((a, b) => a.id - b.id);

            ordered.push(...splits, ...trades);
        }

        return ordered;
    }

    private replayLedger(
        transactions: LedgerTransaction[],
        holdingExists: boolean
    ): { quantity: number; hasBuy: boolean } {
        const quantityTolerance = 1e-9;
        let quantity = 0;
        let hasBuy = false;

        for (const transaction of transactions) {
            if (transaction.type === "BUY") {
                quantity += transaction.quantity;
                hasBuy = true;
            } else if (transaction.type === "SELL") {
                if (!holdingExists && !hasBuy) {
                    throw new Error("Holding not found");
                }
                if (transaction.quantity > quantity + quantityTolerance) {
                    throw new Error("Insufficient holding");
                }
                quantity = Math.max(0, quantity - transaction.quantity);
            } else {
                quantity *= transaction.split_numerator! / transaction.split_denominator!;
            }
        }

        return { quantity, hasBuy };
    }

    /**
     * Synchronizes the persisted holding for a portfolio/security pair with the
     * ledger balance that is effective today.
     *
     * Future-dated transactions are excluded. Existing holdings are updated even
     * when their quantity is zero; holdings that do not yet exist are created only
     * if the ledger contains a BUY that is effective today.
     *
     * @param portfolioId The portfolio that owns the holding.
     * @param securityId The security represented by the holding.
     * @param transactions Ledger transactions, ordered for reconstruction.
     * @param holdingId The existing holding ID, or undefined if no holding exists.
     */
    private synchronizeHolding(
        portfolioId: number,
        securityId: number,
        transactions: LedgerTransaction[],
        holdingId: number | undefined
    ): void {
        const today = currentIstDate();
        const currentTransactions = transactions.filter(
            (transaction) => transaction.transaction_date <= today
        );
        const { quantity, hasBuy } = this.replayLedger(currentTransactions, holdingId !== undefined);

        if (holdingId !== undefined) {
            this.holdingRepository.setQuantity(holdingId, quantity);
        } else if (hasBuy) {
            this.holdingRepository.create(portfolioId, securityId, quantity);
        }
    }

    /**
     * Validates the complete ledger before synchronizing the holding as of today.
     */
    private reconcileHolding(portfolioId: number, securityId: number): void {
        const transactions = (
            this.transactionRepository.findByPortfolioId(portfolioId) as LedgerTransaction[]
        ).filter((transaction) => transaction.security_id === securityId);
        const orderedTransactions = this.orderTransactionsForReconstruction(transactions);
        const holding = this.holdingRepository.findByPortfolioAndSecurity(portfolioId, securityId);
        this.replayLedger(orderedTransactions, holding !== undefined);

        this.synchronizeHolding(
            portfolioId,
            securityId,
            orderedTransactions,
            holding?.id
        );
    }

    /**
     * Creates a transaction and atomically reconciles the corresponding holding.
     * Rejects transactions that would cause an oversell anywhere in the ledger.
     */
    create(
        portfolioId: number,
        securityId: number,
        type: "BUY" | "SELL",
        quantity: number,
        price: number,
        transactionDate: string
    ) {
        if (quantity <= 0) {
            throw new Error("Quantity must be greater than 0");
        }

        if (price <= 0) {
            throw new Error("Price must be greater than 0");
        }

        const portfolio = this.portfolioRepository.findById(portfolioId);
        if (!portfolio) {
            throw new Error("Portfolio not found");
        }

        const security = this.securityRepository.findById(securityId);
        if (!security) {
            throw new Error("Security not found");
        }

        return this.db.transaction(() => {
            const transaction = this.transactionRepository.create(
                portfolioId,
                securityId,
                type,
                quantity,
                price,
                transactionDate
            );

            this.reconcileHolding(portfolioId, securityId);
            return transaction;
        })();
    }

    /**
     * Records a stock split and atomically reconciles the affected holding.
     * The effective date determines which transactions the split affects.
     */
    createSplit(
        portfolioId: number,
        securityId: number,
        numerator: number,
        denominator: number,
        transactionDate: string
    ) {
        if (numerator <= 0 || !Number.isInteger(numerator)) {
            throw new Error(
                "Split numerator must be a positive integer"
            );
        }

        if (denominator <= 0 || !Number.isInteger(denominator)) {
            throw new Error(
                "Split denominator must be a positive integer"
            );
        }

        const portfolio = this.portfolioRepository.findById(portfolioId);
        if (!portfolio) {
            throw new Error("Portfolio not found");
        }

        const security = this.securityRepository.findById(securityId);
        if (!security) {
            throw new Error("Security not found");
        }

        return this.db.transaction(() => {
            const transaction = this.transactionRepository.createSplit(
                portfolioId,
                securityId,
                numerator,
                denominator,
                transactionDate
            );
            this.reconcileHolding(portfolioId, securityId);
            return transaction;
        })();
    }

    /** Returns a transaction by ID, or `undefined` when no match exists. */
    findById(id: number) {
        return this.transactionRepository.findById(id);
    }

    findByIdWithOwner(id: number) {
        return this.transactionRepository.findByIdWithOwner(id);
    }
    /**
     * Returns a portfolio's transactions, optionally limited to a date range.
     * Throws when both bounds are supplied and the start is after the end.
     */
    findByPortfolioId(
        portfolioId: number,
        from?: string,
        to?: string
    ) {
        if (from !== undefined && to !== undefined && from > to) {
            throw new Error("Invalid date range");
        }

        return this.transactionRepository.findByPortfolioId(
            portfolioId,
            from,
            to
        );
    }

    findPortfolioById(portfolioId: number) {
        return this.portfolioRepository.findById(portfolioId);
    }

    /** Reconstructs the quantity of a security held through the specified date. */
    getHoldingAsOf(
        portfolioId: number,
        securityId: number,
        date: string
    ): number {
        const transactions =
            this.transactionRepository.findByPortfolioId(
                portfolioId,
                undefined,
                date
            ) as LedgerTransaction[];

        let quantity = 0;

        for (const transaction of
            this.orderTransactionsForReconstruction(transactions)) {
            if (transaction.security_id !== securityId) {
                continue;
            }
            if (transaction.type === "BUY") {
                quantity += transaction.quantity;
            } else if (transaction.type === "SELL") {
                quantity -= transaction.quantity;
            }
            else if (transaction.type === "SPLIT") {
                // Adjust the quantity based on the split ratio
                quantity = quantity * (transaction.split_numerator! / transaction.split_denominator!);
            }
        }

        return quantity;
    }

    /** Returns the net change in a security holding over the inclusive date range. */
    getHoldingChange(
        portfolioId: number,
        securityId: number,
        from: string,
        to: string
    ): number {
        if (from > to) {
            throw new Error("Invalid date range");
        }

        const beforeStart = this.getHoldingAsOf(
            portfolioId,
            securityId,
            previousDate(from)
        );

        const atEnd = this.getHoldingAsOf(
            portfolioId,
            securityId,
            to
        );

        return atEnd - beforeStart;
    }

    /** Finds a portfolio's transactions for one security, with optional date bounds. */
    findTransactionsForSecurity(
        portfolioId: number,
        securityId: number,
        from?: string,
        to?: string
    ) {
        const transactions = this.findByPortfolioId(
            portfolioId,
            from,
            to
        );

        return (
            transactions as Array<{ security_id: number }>
        ).filter(
            (transaction) =>
                transaction.security_id === securityId
        );
    }

    /** Reconstructs security quantities, including closed positions, as of the date. */
    findSecurityQuantitiesAsOf(
        portfolioId: number,
        date: string
    ) {
        const transactions =
            this.transactionRepository.findByPortfolioId(
                portfolioId,
                undefined,
                date
            ) as LedgerTransaction[];

        const quantities = new Map<number, number>();

        for (const transaction of
            this.orderTransactionsForReconstruction(transactions)) {
            const currentQuantity =
                quantities.get(transaction.security_id) ?? 0;

            if (transaction.type === "BUY") {
                quantities.set(
                    transaction.security_id,
                    currentQuantity + transaction.quantity
                );
            } else if (transaction.type === "SELL") {
                quantities.set(
                    transaction.security_id,
                    currentQuantity - transaction.quantity
                );
            } else if (transaction.type === "SPLIT") {
                quantities.set(
                    transaction.security_id,
                    currentQuantity *
                    (transaction.split_numerator! /
                        transaction.split_denominator!)
                );
            }
        }

        return Array.from(quantities.entries())
            .map(([security_id, quantity]) => ({
                security_id,
                quantity,
            }));
    }

    /** Returns securities with positive reconstructed quantities as of the date. */
    findSecuritiesHeldAsOf(portfolioId: number, date: string) {
        return this.findSecurityQuantitiesAsOf(portfolioId, date)
            .filter(({ quantity }) => quantity > 0);
    }

    /**
     * Reconstructs positive portfolio positions and their acquisition amounts
     * as of the specified date, applying transaction and split history.
     */
    getPortfolioCompositionAsOf(
        portfolioId: number,
        date: string
    ) {
        const transactions =
            this.transactionRepository.findByPortfolioId(
                portfolioId,
                undefined,
                date
            ) as LedgerTransaction[];

        const composition = new Map<
            number,
            {
                quantity: number;
                acquisition_amount: number;
            }
        >();

        for (const transaction of
            this.orderTransactionsForReconstruction(transactions)) {
            const current =
                composition.get(transaction.security_id) ?? {
                    quantity: 0,
                    acquisition_amount: 0,
                };

            if (transaction.type === "BUY") {
                current.quantity += transaction.quantity;
                current.acquisition_amount +=
                    transaction.quantity * transaction.price;
            } else if (transaction.type === "SELL") {
                current.quantity -= transaction.quantity;
            } else if (transaction.type === "SPLIT") {
                current.quantity =
                    current.quantity *
                    (transaction.split_numerator! /
                        transaction.split_denominator!);
            }

            composition.set(
                transaction.security_id,
                current
            );
        }

        return Array.from(composition.entries())
            .filter(
                ([, position]) =>
                    position.quantity > 0
            )
            .map(([security_id, position]) => ({
                security_id,
                quantity: position.quantity,
                acquisition_amount:
                    position.acquisition_amount,
            }));
    }
}