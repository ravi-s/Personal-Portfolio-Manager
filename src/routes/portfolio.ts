import { type FastifyInstance } from "fastify";
import type Database from "better-sqlite3";
import { z } from "zod";
import { PortfolioService } from "../services/portfolio.js";
import db from "../db/database.ts";
import { DateOnlySchema } from "../schema/date.ts";
import { currentIstDate } from "../utils/date.js";

import { TransactionService } from "../services/transaction.js";
import { PortfolioPerformanceService } from "../services/portfolio-performance.js";

import { InvestmentEventRepository } from "../repositories/investment-event.js";
import { InvestmentEventService } from "../services/investment-event.js";
import { DividendService } from "../services/dividend.js";

import { SessionService } from "../services/session.js";
import { authenticationGuard } from "./authentication-guard.js";
import type { PriceResolutionDependencies } from "../services/price-resolver.js";

// Validate client-supplied portfolio fields before calling the service.
// Ownership is always taken from the authenticated session, not this payload.
const CreatePortfolioSchema = z.object({
    name: z.string().trim().min(1),
});

// Shared date validation keeps historical portfolio queries consistent.
const PortfolioHistoryQuerySchema = z.object({
    date: DateOnlySchema,
});

const PortfolioValuationQuerySchema = z.object({
    date: PortfolioHistoryQuerySchema.shape.date,
    exchange: z.string().min(1),
});

type PortfolioRouteOptions = {
    portfolioService?: PortfolioService;
    priceResolutionDependencies?: PriceResolutionDependencies;
    database?: Database.Database;
    transactionService?: TransactionService;
    performanceService?: PortfolioPerformanceService;
    investmentEventService?: InvestmentEventService;
    sessionService?: SessionService;
};

export async function portfolioRoutes(
    app: FastifyInstance,
    options: PortfolioRouteOptions = {}
) {
    const database = options.database ?? db;

    // The default service cannot be created without explicit freshness
    // dependencies, preventing production routes from silently skipping staleness checks.
    let portfolioService = options.portfolioService;
    if (!portfolioService) {
        const priceResolutionDependencies =
            options.priceResolutionDependencies;
        if (!priceResolutionDependencies) {
            throw new Error(
                "Price resolution dependencies are required for portfolio routes"
            );
        }
        portfolioService = new PortfolioService(
            database,
            priceResolutionDependencies
        );
    }

    const transactionService =
        options.transactionService ?? new TransactionService(database);

    const performanceService =
        options.performanceService ?? new PortfolioPerformanceService();

    const investmentEventService =
        options.investmentEventService ??
        new InvestmentEventService(
            new InvestmentEventRepository(database),
            transactionService,
            new DividendService(),
        );

    // Routes must not be registered without a session service: every endpoint
    // below relies on the authentication guard to establish the user's identity.
    if (!options.sessionService) {
        throw new Error(
            "SessionService is required for portfolio routes",
        );
    }

    const requireAuthentication = authenticationGuard(
        options.sessionService,
    );

    app.get(
        "/api/portfolios",
        { preHandler: requireAuthentication },
        async (request, reply) => {
            const userId = request.authenticatedUserId;

            if (userId === null) {
                return reply.code(401).send({
                    error: "Authentication required",
                });
            }

            return portfolioService.getPortfoliosForUser(userId);
        },
    );

    // Create a portfolio for the signed-in user; never trust a user ID from the body.
    app.post("/api/portfolios",
        { preHandler: requireAuthentication },
        async (request, reply) => {
            const result = CreatePortfolioSchema.safeParse(request.body);

            if (!result.success) {
                return reply.code(400).send({
                    error: "Invalid portfolio data",
                    details: result.error,
                });
            }

            const userId = request.authenticatedUserId;

            if (userId === null) {
                return reply.code(401).send({
                    error: "Authentication required",
                });
            }

            const portfolio = portfolioService.createPortfolio(
                userId,
                result.data.name,
            );

            if (!portfolio) {
                return reply.code(404).send({
                    error: "User not found",
                });
            }

            return reply
                .code(201)
                .send(portfolio);
        });

    // Verify ownership before returning portfolio data, including nested resources.
    app.get("/api/portfolios/:id",
        { preHandler: requireAuthentication },
        async (request, reply) => {
            const { id } = request.params as { id: string };

            const portfolio = portfolioService.getPortfolio(Number(id));

            if (
                !portfolio ||
                portfolio.user_id !== request.authenticatedUserId
            ) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            return portfolio;
        });

    // Return current holdings only after confirming the portfolio belongs to the caller.
    app.get(
        "/api/portfolios/:id/holdings",
        { preHandler: requireAuthentication },
        async (request, reply) => {
            const { id } = request.params as { id: string };

            const portfolio = portfolioService.getPortfolio(Number(id));

            if (
                !portfolio ||
                portfolio.user_id !== request.authenticatedUserId
            ) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            const asOfDate = currentIstDate();
            return {
                portfolioId: portfolio.id,
                asOfDate,
                holdings: portfolioService.getHoldings(portfolio.id, asOfDate),
            };
        }
    );

    // Reconstruct holdings at a validated date; ownership checks match the live holdings route.
    app.get(
        "/api/portfolios/:id/holdings/as-of",
        { preHandler: requireAuthentication },
        async (request, reply) => {
            const { id } = request.params as { id: string };

            const result =
                PortfolioHistoryQuerySchema.safeParse(
                    request.query
                );

            if (!result.success) {
                return reply.code(400).send({
                    error: "Invalid date",
                    details: result.error,
                });
            }

            const { date } = result.data;

            const portfolio = portfolioService.getPortfolio(
                Number(id)
            );

            if (
                !portfolio ||
                portfolio.user_id !== request.authenticatedUserId
            ) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            return {
                portfolioId: portfolio.id,
                asOfDate: date,
                holdings: portfolioService.getHoldingsAsOf(portfolio.id, date),
            };
        }
    );

    // Calculate portfolio market value for a date and exchange; missing historical prices are unprocessable.
    app.get(
        "/api/portfolios/:id/valuation",
        { preHandler: requireAuthentication },
        async (request, reply) => {
            const { id } = request.params as { id: string };

            const result =
                PortfolioValuationQuerySchema.safeParse(
                    request.query
                );

            if (!result.success) {
                return reply.code(400).send({
                    error: "Invalid valuation parameters",
                    details: result.error,
                });
            }

            const portfolio = portfolioService.getPortfolio(
                Number(id)
            );

            if (
                !portfolio ||
                portfolio.user_id !== request.authenticatedUserId
            ) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            try {
                return portfolioService.getPortfolioValuation(
                    Number(id),
                    result.data.date,
                    result.data.exchange
                );
            } catch (error) {
                if (
                    error instanceof Error &&
                    error.message.startsWith("Historical price not found")
                ) {
                    return reply.code(422).send({
                        error: error.message,
                    });
                }

                return reply.code(404).send({
                    error:
                        error instanceof Error
                            ? error.message
                            : "Unable to calculate portfolio valuation",
                });
            }
        }
    );

    // Calculate annualized return from dated transactions, dividend cash flows, and ending market value.
    app.get(
        "/api/portfolios/:id/performance",
        { preHandler: requireAuthentication },
        async (request, reply) => {
            const { id } = request.params as { id: string };

            const result = PortfolioValuationQuerySchema.safeParse(
                request.query
            );

            if (!result.success) {
                return reply.code(400).send({
                    error: "Invalid performance parameters",
                    details: result.error,
                });
            }

            const portfolioId = Number(id);
            const { date, exchange } = result.data;

            const portfolio = portfolioService.getPortfolio(portfolioId);

            if (!portfolio || portfolio.user_id !== request.authenticatedUserId) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            try {
                // Build dated cash flows from transactions and dividends, then
                // calculate XIRR against the portfolio's market value on the requested date.
                const transactions = transactionService.findByPortfolioId(
                    portfolioId,
                    undefined,
                    date
                ) as Array<{
                    type: "BUY" | "SELL" | "SPLIT";
                    transaction_date: string;
                    quantity: number | null;
                    price: number | null;
                    split_numerator: number | null;
                    split_denominator: number | null;
                }>;

                const valuation = portfolioService.getPortfolioValuation(
                    portfolioId,
                    date,
                    exchange
                );
                if (valuation.valuation_status === "PARTIAL") {
                    return reply.code(422).send({
                        error: "Portfolio valuation is incomplete. XIRR cannot be calculated.",
                        valuation,
                    });
                }
                const dividends =
                    investmentEventService.getDividendCashFlows(portfolioId);


                const xirr = performanceService.calculateXirr({
                    transactions: transactions.map((transaction) => ({
                        type: transaction.type,
                        date: transaction.transaction_date,
                        ...(transaction.quantity !== null && {
                            quantity: transaction.quantity,
                        }),
                        ...(transaction.price !== null && {
                            price: transaction.price,
                        }),
                        ...(transaction.split_numerator !== null && {
                            split_numerator: transaction.split_numerator,
                        }),
                        ...(transaction.split_denominator !== null && {
                            split_denominator: transaction.split_denominator,
                        }),
                    })),
                    dividends,
                    valuationDate: date,
                    endingMarketValue: valuation.total_market_value,
                });

                return {
                    portfolio_id: portfolioId,
                    date,
                    exchange,
                    ending_market_value: valuation.total_market_value,
                    xirr,
                };
            } catch (error) {
                if (
                    error instanceof Error &&
                    error.message.startsWith("Historical price not found")
                ) {
                    return reply.code(422).send({
                        error: error.message,
                    });
                }

                if (
                    error instanceof Error &&
                    error.message.startsWith("Listing not found")
                ) {
                    return reply.code(404).send({
                        error: error.message,
                    });
                }

                return reply.code(422).send({
                    error:
                        error instanceof Error
                            ? error.message
                            : "Unable to calculate portfolio performance",
                });
            }
        }
    );



}