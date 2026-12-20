/*
 * Maintenance documentation
 * =========================
 *
 * This module defines the HTTP surface for transaction operations. It is the
 * validation and authorization boundary between Fastify request handling and
 * the transaction/import services. Fastify routes registered here should:
 *
 * 1. apply route-appropriate Zod or primitive validation to parameters and
 *    request bodies/query strings;
 * 2. verify that the requested portfolio belongs to authenticatedUserId;
 * 3. delegate business rules and persistence to TransactionService or
 *    TransactionImportService; and
 * 4. translate known service errors into stable HTTP status codes.
 *
 * Authentication:
 *   authenticationGuard is registered as a preHandler for every route in this
 *   module. It establishes request.authenticatedUserId. Legacy routes generally
 *   use ownership checks plus 404 responses to avoid exposing resources owned
 *   by another user. Import staging routes also perform an explicit null guard
 *   for clarity and to cover direct route invocation scenarios.
 *
 * Route groups:
 *   - Transaction CRUD/reporting: create, fetch, list, holding snapshots,
 *     holding changes, and held-security queries.
 *   - Direct CSV import: /transactions/import parses and imports immediately.
 *   - Staged CSV import: /transactions/import/stage creates STAGED batch items;
 *     /import/batches and /import/batches/:batchId inspect progress/results;
 *     /import/batches/:batchId/apply commits a valid staged batch.
 *
 * Error conventions:
 *   - 400: malformed input or invalid date-range parameters.
 *   - 404: portfolio, transaction, or batch is missing or not owned by the
 *     authenticated user.
 *   - 409: business conflicts such as insufficient holdings, duplicate imports,
 *     or attempting to apply a batch in an invalid state.
 *   - 500: unexpected service failures; these should be logged and not expose
 *     internal exception details to clients.
 *
 * Maintenance cautions:
 *   - Keep Zod schemas and route response shapes synchronized with consumers.
 *   - Do not log raw CSV/import payloads; they may contain sensitive data.
 *   - Preserve portfolio ownership checks before every service call that can
 *     read or mutate portfolio-specific data.
 *   - Batch operations must verify all three identifiers: user, portfolio, and
 *     batch ownership/association before application.
 *   - Parse numeric route parameters and apply range checks where the route's
 *     database-backed service requirements call for them.
 */

import { type FastifyInstance } from "fastify";
import { z } from "zod";
import type { TransactionService } from "../services/transaction.js";
import type { SessionService } from "../services/session.js";
import {
    CsvImportValidationError,
    DuplicateImportError,
    type TransactionImportService,
} from "../services/transaction-import-service.js";
import { authenticationGuard } from "./authentication-guard.js";

import {
    MutualFundTransactionValidationError,
} from "../services/zerodha-mutual-fund-transaction-adapter.js";

/**
 * Validates the common fields and transaction-type-specific fields accepted by
 * POST /api/transactions. The discriminated union ensures that BUY/SELL require
 * quantity and price, while SPLIT requires integer numerator/denominator values
 * and neither trade shape accepts a different shape's fields.
 */
const CreateTransactionSchema = z.discriminatedUnion("type", [
    z.object({
        portfolioId: z.number().int().positive(),
        securityId: z.number().int().positive(),
        type: z.literal("BUY"),
        quantity: z.number().positive(),
        price: z.number().positive(),
        transactionDate: DateOnlySchema,
    }),

    z.object({
        portfolioId: z.number().int().positive(),
        securityId: z.number().int().positive(),
        type: z.literal("SELL"),
        quantity: z.number().positive(),
        price: z.number().positive(),
        transactionDate: DateOnlySchema,
    }),

    z.object({
        portfolioId: z.number().int().positive(),
        securityId: z.number().int().positive(),
        type: z.literal("SPLIT"),
        splitNumerator: z.number().int().positive(),
        splitDenominator: z.number().int().positive(),
        transactionDate: DateOnlySchema,
    }),
]);

import { DateOnlySchema } from "../schema/date.js";

/** Optional inclusive date bounds used by transaction-list and holding-change routes. */
const TransactionQuerySchema = z.object({
    from: DateOnlySchema.optional(),
    to: DateOnlySchema.optional(),
});

const HoldingAsOfQuerySchema = z.object({
    asOf: DateOnlySchema,
});

const AsOfQuerySchema = z.object({
    asOf: DateOnlySchema,
});

/**
 * Registers all transaction routes on a Fastify instance.
 *
 * @param app Fastify instance that owns the routes and application logger.
 * @param options Authenticated-session and transaction/import dependencies.
 * @returns This registration function is asynchronous for Fastify plugin
 *          compatibility; it returns void after registering hooks and routes.
 *
 * Registration contract:
 * - sessionService supplies authenticationGuard and its authenticated user id.
 * - service contains portfolio ownership and transaction/presence operations.
 * - importService owns direct and staged CSV import behavior.
 *
 * Route handlers intentionally repeat the portfolio ownership check instead of
 * hiding it in middleware, because transaction routes support several resource
 * shapes (transaction, portfolio, security, and import batch). New handlers
 * should add the same check before exposing or mutating any of those resources.
 */
export async function transactionRoutes(
    app: FastifyInstance,
    options: {
        service: TransactionService;
        sessionService: SessionService;
        importService: TransactionImportService;
    }
) {
    const { service, sessionService, importService } = options;
    const requireAuthentication = authenticationGuard(sessionService);
    app.addHook("preHandler", requireAuthentication);

    // Create a buy, sell, or split transaction after validating its portfolio ownership.
    app.post("/api/transactions", async (request, reply) => {
        const result = CreateTransactionSchema.safeParse(request.body);

        if (!result.success) {
            return reply.code(400).send({
                error: "Invalid transaction data",
                details: result.error,
            });
        }

        const portfolio = service.findPortfolioById(
            result.data.portfolioId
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
            let transaction;

            if (result.data.type === "SPLIT") {
                transaction = service.createSplit(
                    result.data.portfolioId,
                    result.data.securityId,
                    result.data.splitNumerator,
                    result.data.splitDenominator,
                    result.data.transactionDate
                );
            } else {
                transaction = service.create(
                    result.data.portfolioId,
                    result.data.securityId,
                    result.data.type,
                    result.data.quantity,
                    result.data.price,
                    result.data.transactionDate
                );
            }

            return reply.code(201).send(transaction);
        } catch (error) {
            if (
                error instanceof Error &&
                error.message === "Portfolio not found"
            ) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            if (
                error instanceof Error &&
                error.message === "Security not found"
            ) {
                return reply.code(404).send({
                    error: "Security not found",
                });
            }
            if (
                error instanceof Error &&
                error.message === "Holding not found"
            ) {
                return reply.code(409).send({
                    error: "Holding not found",
                });
            }

            if (
                error instanceof Error &&
                error.message === "Insufficient holding"
            ) {
                return reply.code(409).send({
                    error: "Insufficient holding",
                });
            }

            throw error;
        }
    });

    // Return a transaction only when it belongs to the authenticated user.
    app.get("/api/transactions/:id", async (request, reply) => {
        const { id } = request.params as { id: string };

        const transaction = service.findByIdWithOwner(Number(id));

        if (
            !transaction ||
            transaction.user_id !== request.authenticatedUserId
        ) {
            return reply.code(404).send({
                error: "Transaction not found",
            });
        }

        const { user_id: _userId, ...result } = transaction;
        return result;
    });

    // List a portfolio's transactions, optionally filtered by a date range.
    app.get(
        "/api/portfolios/:portfolioId/transactions",
        async (request, reply) => {
            const { portfolioId } = request.params as {
                portfolioId: string;
            };

            const result = TransactionQuerySchema.safeParse(request.query);

            if (!result.success) {
                return reply.code(400).send({
                    error: "Invalid query parameters",
                    details: result.error,
                });
            }
            const portfolio = service.findPortfolioById(Number(portfolioId));

            if (
                !portfolio ||
                portfolio.user_id !== request.authenticatedUserId
            ) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            try {
                return service.findByPortfolioId(
                    Number(portfolioId),
                    result.data.from,
                    result.data.to
                );
            } catch (error) {
                if (
                    error instanceof Error &&
                    error.message === "Invalid date range"
                ) {
                    return reply.code(400).send({
                        error: "Invalid date range",
                    });
                }

                throw error;
            }
        }
    );

    // Report the quantity of a security held in a portfolio on a given date.
    app.get(
        "/api/portfolios/:portfolioId/securities/:securityId/holding",
        async (request, reply) => {
            const { portfolioId, securityId } = request.params as {
                portfolioId: string;
                securityId: string;
            };

            const result = HoldingAsOfQuerySchema.safeParse(request.query);

            if (!result.success) {
                return reply.code(400).send({
                    error: "Invalid query parameters",
                    details: result.error,
                });
            }

            const portfolio = service.findPortfolioById(
                Number(portfolioId)
            );

            if (
                !portfolio ||
                portfolio.user_id !== request.authenticatedUserId
            ) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }
            const quantity = service.getHoldingAsOf(
                Number(portfolioId),
                Number(securityId),
                result.data.asOf
            );

            return {
                portfolio_id: Number(portfolioId),
                security_id: Number(securityId),
                as_of: result.data.asOf,
                quantity,
            };
        }
    );

    // Report the change in a security's holding between two dates.
    app.get(
        "/api/portfolios/:portfolioId/securities/:securityId/holding/change",
        async (request, reply) => {
            const { portfolioId, securityId } = request.params as {
                portfolioId: string;
                securityId: string;
            };

            const result = TransactionQuerySchema.safeParse(request.query);

            if (!result.success) {
                return reply.code(400).send({
                    error: "Invalid query parameters",
                    details: result.error,
                });
            }

            if (!result.data.from || !result.data.to) {
                return reply.code(400).send({
                    error: "Both 'from' and 'to' query parameters are required",
                });
            }

            const portfolio = service.findPortfolioById(
                Number(portfolioId)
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
                const quantityChange = service.getHoldingChange(
                    Number(portfolioId),
                    Number(securityId),
                    result.data.from,
                    result.data.to
                );

                return {
                    portfolio_id: Number(portfolioId),
                    security_id: Number(securityId),
                    from: result.data.from,
                    to: result.data.to,
                    quantity_change: quantityChange,
                };
            } catch (error) {
                if (
                    error instanceof Error &&
                    error.message === "Invalid date range"
                ) {
                    return reply.code(400).send({
                        error: "Invalid date range",
                    });
                }

                throw error;
            }
        }
    );

    // List transactions for one security in a portfolio, optionally by date range.
    app.get(
        "/api/portfolios/:portfolioId/securities/:securityId/transactions",
        async (request, reply) => {
            const { portfolioId, securityId } = request.params as {
                portfolioId: string;
                securityId: string;
            };

            const result = TransactionQuerySchema.safeParse(request.query);

            if (!result.success) {
                return reply.code(400).send({
                    error: "Invalid query parameters",
                    details: result.error,
                });
            }
            const portfolio = service.findPortfolioById(
                Number(portfolioId)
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
                return service.findTransactionsForSecurity(
                    Number(portfolioId),
                    Number(securityId),
                    result.data.from,
                    result.data.to
                );
            } catch (error) {
                if (
                    error instanceof Error &&
                    error.message === "Invalid date range"
                ) {
                    return reply.code(400).send({
                        error: "Invalid date range",
                    });
                }

                throw error;
            }
        }
    );

    // List the securities held in a portfolio as of the requested date.
    app.get(
        "/api/portfolios/:portfolioId/securities",
        async (request, reply) => {
            const { portfolioId } = request.params as {
                portfolioId: string;
            };

            const result = AsOfQuerySchema.safeParse(request.query);

            if (!result.success) {
                return reply.code(400).send({
                    error: "Invalid query parameters",
                    details: result.error,
                });
            }
            const portfolio = service.findPortfolioById(
                Number(portfolioId)
            );

            if (
                !portfolio ||
                portfolio.user_id !== request.authenticatedUserId
            ) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            return service.findSecuritiesHeldAsOf(
                Number(portfolioId),
                result.data.asOf
            );
        }
    );

    // Import portfolio transactions from CSV and report validation or conflict errors.
    app.post<{
        Params: { portfolioId: string };
        Body: { csv: string };
    }>(
        "/api/portfolios/:portfolioId/transactions/import",
        async (request, reply) => {
            const portfolioId = Number(request.params.portfolioId);

            if (!Number.isSafeInteger(portfolioId) || portfolioId <= 0) {
                return reply.code(400).send({ error: "Invalid portfolio ID" });
            }

            const bodySchema = z.object({
                csv: z.string().min(1),
            }).strict();

            const parsedBody = bodySchema.safeParse(request.body);

            if (!parsedBody.success) {
                return reply.code(400).send({ error: "Invalid request body" });
            }

            const portfolio = service.findPortfolioById(portfolioId);

            if (
                !portfolio ||
                portfolio.user_id !== request.authenticatedUserId
            ) {
                return reply.code(404).send({ error: "Portfolio not found" });
            }

            try {
                const imported = importService.importCsv(
                    request.authenticatedUserId,
                    portfolioId,
                    parsedBody.data.csv
                );

                return reply.code(201).send({
                    importedCount: imported.length,
                });
            } catch (error) {
                if (error instanceof CsvImportValidationError) {
                    return reply.code(400).send({ error: error.message });
                }

                if (error instanceof DuplicateImportError) {
                    return reply.code(409).send({ error: error.message });
                }

                const message =
                    error instanceof Error ? error.message : "Import failed";

                if (
                    message.includes("Insufficient holding") ||
                    message.includes("Holding not found")
                ) {
                    return reply.code(409).send({ error: message });
                }

                request.log.error({ err: error }, "CSV transaction import failed");

                return reply.code(500).send({
                    error: "Internal server error",
                });
            }
        }
    );

    app.post<{
        Params: { portfolioId: string };
        Body: { csv: string };
    }>(
        "/api/portfolios/:portfolioId/transactions/import/stage",
        async (request, reply) => {
            const portfolioId = Number(request.params.portfolioId);

            if (!Number.isSafeInteger(portfolioId) || portfolioId <= 0) {
                return reply.code(400).send({ error: "Invalid portfolio ID" });
            }

            const bodySchema = z.object({
                csv: z.string().min(1),
            }).strict();
            const parsedBody = bodySchema.safeParse(request.body);

            if (!parsedBody.success) {
                return reply.code(400).send({ error: "Invalid request body" });
            }

            const userId = request.authenticatedUserId;

            if (userId === null) {
                return reply.code(401).send({
                    error: "Authentication required",
                });
            }

            const portfolio = service.findPortfolioById(portfolioId);

            if (!portfolio || portfolio.user_id !== userId) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            try {
                const result = importService.stageCsv(
                    userId,
                    portfolioId,
                    parsedBody.data.csv
                );

                return reply.code(201).send({
                    batchId: result.batch.id,
                    status: result.batch.status,
                    stagedCount: result.items.length,
                });
            } catch (error) {
                if (error instanceof MutualFundTransactionValidationError) {
                    return reply.code(400).send({
                        error: {
                            code: "IMPORT_VALIDATION_FAILED",
                            message: "The uploaded report contains validation errors.",
                            details: {
                                errors: error.errors,
                            },
                        },
                    });
                }

                if (error instanceof DuplicateImportError) {
                    return reply.code(409).send({ error: error.message });
                }

                request.log.error({ err: error }, "CSV transaction staging failed");

                return reply.code(500).send({
                    error: "Internal server error",
                });
            }
        }
    );

    app.get<{
        Params: {
            portfolioId: string;
        };
    }>(
        "/api/portfolios/:portfolioId/transactions/import/batches",
        async (request, reply) => {
            const portfolioId = Number(request.params.portfolioId);

            if (!Number.isSafeInteger(portfolioId) || portfolioId <= 0) {
                return reply.code(400).send({
                    error: "Invalid portfolio ID",
                });
            }

            const userId = request.authenticatedUserId;

            if (userId === null) {
                return reply.code(401).send({
                    error: "Authentication required",
                });
            }

            const portfolio = service.findPortfolioById(portfolioId);

            if (!portfolio || portfolio.user_id !== userId) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            const batches = importService.getImportBatches(userId, portfolioId);

            return reply.code(200).send({ batches });
        }
    );

    app.get<{
        Params: {
            portfolioId: string;
            batchId: string;
        };
    }>(
        "/api/portfolios/:portfolioId/transactions/import/batches/:batchId",
        async (request, reply) => {
            const portfolioId = Number(request.params.portfolioId);
            const batchId = Number(request.params.batchId);

            if (
                !Number.isSafeInteger(portfolioId) ||
                portfolioId <= 0 ||
                !Number.isSafeInteger(batchId) ||
                batchId <= 0
            ) {
                return reply.code(400).send({
                    error: "Invalid portfolio or batch ID",
                });
            }

            const userId = request.authenticatedUserId;

            if (userId === null) {
                return reply.code(401).send({
                    error: "Authentication required",
                });
            }

            const portfolio = service.findPortfolioById(portfolioId);

            if (!portfolio || portfolio.user_id !== userId) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            const batch = importService.findBatchById(batchId);

            if (
                !batch ||
                batch.user_id !== userId ||
                batch.portfolio_id !== portfolioId
            ) {
                return reply.code(404).send({
                    error: "Import batch not found",
                });
            }

            const items = importService.findBatchItems(batchId);

            return reply.code(200).send({
                batch,
                items,
            });
        }
    );

    app.post<{
        Params: {
            portfolioId: string;
            batchId: string;
        };
    }>(
        "/api/portfolios/:portfolioId/transactions/import/batches/:batchId/apply",
        async (request, reply) => {
            const portfolioId = Number(request.params.portfolioId);
            const batchId = Number(request.params.batchId);

            // Validate route parameters
            if (
                !Number.isSafeInteger(portfolioId) ||
                portfolioId <= 0 ||
                !Number.isSafeInteger(batchId) ||
                batchId <= 0
            ) {
                return reply.code(400).send({
                    error: "Invalid portfolio or batch ID",
                });
            }

            // Authentication
            const userId = request.authenticatedUserId;

            if (userId === null) {
                return reply.code(401).send({
                    error: "Authentication required",
                });
            }

            // Verify portfolio ownership
            const portfolio = service.findPortfolioById(portfolioId);

            if (!portfolio || portfolio.user_id !== userId) {
                return reply.code(404).send({
                    error: "Portfolio not found",
                });
            }

            // Verify batch ownership and association
            const batch = importService.findBatchById(batchId);

            if (
                !batch ||
                batch.user_id !== userId ||
                batch.portfolio_id !== portfolioId
            ) {
                return reply.code(404).send({
                    error: "Import batch not found",
                });
            }

            // Apply the staged batch atomically through the service
            try {
                const importedTransactions =
                    importService.applyStagedBatch(
                        userId,
                        portfolioId,
                        batchId
                    );

                return reply.code(200).send({
                    status: "APPLIED",
                    importedCount: importedTransactions.length,
                });
            } catch (error) {
                const message =
                    error instanceof Error ? error.message : "";

                if (message === "Import batch is not in STAGED status") {
                    return reply.code(409).send({
                        error: message,
                    });
                }

                if (
                    message ===
                    "Import batch contains identity conflicts or rows requiring review"
                ) {
                    return reply.code(409).send({
                        error: message,
                    });
                }

                if (
                    message === "Insufficient holding"
                ) {
                    return reply.code(409).send({
                        error: message,
                    });
                }

                request.log.error(
                    { err: error },
                    "Staged transaction batch application failed"
                );

                return reply.code(500).send({
                    error: "Internal server error",
                });
            }
        }
    );
}