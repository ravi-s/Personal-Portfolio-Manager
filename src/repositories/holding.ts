import type { Database } from "better-sqlite3";


type Holding = {
    id: number;
    portfolio_id: number;
    security_id: number;
    quantity: number;
};
export class HoldingRepository {
    constructor(private readonly db: Database) { }

    findById(id: number): Holding | undefined {
        return this.db
            .prepare(`
            SELECT id, portfolio_id, security_id, quantity
            FROM holdings
            WHERE id = ?
        `)
            .get(id) as Holding | undefined;
    }

    findByPortfolioId(portfolioId: number) {
        return this.db
            .prepare(`
        SELECT
          id,
          portfolio_id,
          security_id,
          quantity
        FROM holdings
        WHERE portfolio_id = ?
        ORDER BY id
      `)
            .all(portfolioId);
    }



    findByPortfolioAndSecurity(
        portfolioId: number,
        securityId: number
    ): Holding | undefined {

        return this.db
            .prepare(`
          SELECT
            id,
            portfolio_id,
            security_id,
            quantity
          FROM holdings
          WHERE portfolio_id = ?
            AND security_id = ?
          `)
            .get(portfolioId, securityId) as Holding | undefined;
    }

    create(
        portfolioId: number,
        securityId: number,
        quantity: number
    ) {
        const result = this.db
            .prepare(`
        INSERT INTO holdings (
          portfolio_id,
          security_id,
          quantity
        )
        VALUES (?, ?, ?)
      `)
            .run(portfolioId, securityId, quantity);

        return this.findById(Number(result.lastInsertRowid));
    }

    updateQuantity(id: number, delta: number) {
        this.db.prepare(`
    UPDATE holdings
    SET quantity = quantity + ?
    WHERE id = ?
    `).run(delta, id);

        return this.findById(id);
    }

    setQuantity(id: number, quantity: number) {
        this.db.prepare(`
    UPDATE holdings
    SET quantity = ?
    WHERE id = ?
    `).run(quantity, id);

        return this.findById(id);
    }
}