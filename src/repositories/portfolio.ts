import type { Database } from "better-sqlite3";

type PortfolioHolding = {
    holding_id: number;
    security_id: number;
    security_name: string;
    isin: string | null;
    quantity: number;
};

export class PortfolioRepository {
    constructor(private readonly db: Database) { }
    create(userId: number, name: string) {
        const result = this.db
            .prepare(`
                INSERT INTO portfolios (user_id, name)
                VALUES (?, ?)
            `)
            .run(userId, name);

        return this.findById(Number(result.lastInsertRowid));
    }

    findById(id: number): { id: number; user_id: number; name: string } | undefined {
        return this.db
            .prepare(`
                SELECT id, user_id, name
                FROM portfolios
                WHERE id = ?
            `)
            .get(id) as { id: number; user_id: number; name: string } | undefined;
    }

    findByUserId(userId: number) {
        return this.db
            .prepare(`
                SELECT id, user_id, name
                FROM portfolios
                WHERE user_id = ?
                ORDER BY id
            `)
            .all(userId) as { id: number; user_id: number; name: string }[];
    }

    findHoldings(portfolioId: number): PortfolioHolding[] {
        return this.db
            .prepare(`
                SELECT
                    holdings.id AS holding_id,
                    securities.id AS security_id,
                    securities.name AS security_name,
                    securities.isin AS isin,
                    holdings.quantity AS quantity
                FROM holdings
                JOIN securities
                    ON holdings.security_id = securities.id
                WHERE holdings.portfolio_id = ?
                ORDER BY securities.name
            `)
            .all(portfolioId) as PortfolioHolding[];
    }
}