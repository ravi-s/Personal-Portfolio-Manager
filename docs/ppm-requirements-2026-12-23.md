# Personal Investment & Portfolio Platform — Master Requirements Amendment

**Amendment date:** December 23, 2026  
**Product milestone:** Milestone 1 — Zerodha Portfolio Management  
**Companion tracker:** `Implementation_Tracker_Amendment_2026-12-23.md`  
**Previous requirements baseline:** December 10, 2026  
**Purpose:** Record the updated portfolio scope, financial-data status and holdings/analytics requirements discovered during the December 19–23 implementation and source review. This amendment supplements earlier requirements; it does not replace them.

## 1. Product scope clarifications

- The initial Zerodha portfolio is one portfolio containing both equity/ETF and mutual-fund investments.
- Asset class and instrument type are filters/classifications, not separate portfolio ownership boundaries.
- Transaction history is the authoritative financial record. Staged import rows have no financial effect until explicitly applied.
- Persisted holdings may be retained as a derived/read model for operational purposes, but must not become an independent source of truth that can diverge from the applied transaction ledger.
- Additional providers, bond valuation, family aggregation, multi-provider consolidation, broker API integration and advanced investment-intelligence features remain deferred as stated in the December 10 requirements.

## 2. Import and reconciliation status clarification

### 2.1 Mutual-fund history

- The consolidated Zerodha MF dataset now contains **488 transactions**: **404 BUY** and **84 SELL**, across 10 ISINs, through December 7, 2026.
- Portfolio 1's import batch 1 is APPLIED. Its 488 items are all classified NEW and linked to transactions; no duplicate, identity-conflict or review-required items were reported in the batch integrity query.
- Persisted current MF quantities were checked against full-ledger BUY-minus-SELL quantities and matched for all 10 schemes.
- The 10 scheme closing balances in the November 16, 2026 statement were independently reconciled to the transaction ledger, with zero difference to three decimal places.
- The reconciliation date and dataset coverage must not be conflated: the statement reconciliation is through **November 16, 2026**; additional transactions exist through **December 7, 2026** and have not yet been reconciled against a later external statement.
- Two distinct ICICI FoF executions with identical-looking economic values must both be retained; identity must not be inferred from date/security/type/quantity/price alone.
- Import batches 2 and 3 are STAGED in unused portfolio 2 and are intentionally deferred. Do not apply, delete or otherwise modify them as part of current holdings work.

### 2.2 Equity history

- Historical Zerodha equity/ETF transaction import has not started.
- It remains a separate future workstream, using the same portfolio and common transaction model as MF history.
- Do not infer equity import completion from the presence of source files or the completion of MF import.

## 3. Holdings source-of-truth and lifecycle requirements

### 3.1 Authoritative source

- Holdings must be reproducible from **applied transactions plus supported corporate actions**.
- Staged or rejected import rows must never affect holdings.
- Current and historical holdings must use consistent ledger reconstruction semantics; the current view must not disagree with the as-of view because one reads a stale persisted quantity table.
- Persisted holdings, if retained, are a derived/read model/cache and must be reconciled to the ledger. Their update path must not independently define financial truth.

### 3.2 Position lifecycle

- A position with a zero net quantity is not a current holding and must be excluded from the current holdings response and current allocation/valuation totals.
- The applied transaction history must remain intact when a position is fully sold/redeemed.
- A subsequent BUY of the same security must make the position appear in current holdings again without creating a second logical security position.
- Do not introduce a persisted `active` flag unless source inspection demonstrates a concrete requirement that cannot be derived reliably. If such a flag is later justified, it must be maintained atomically with ledger application and tested against replay/rebuild.
- Negative positions/overselling must be rejected according to existing domain rules; do not silently hide negative quantities.

### 3.3 Corporate actions and ordering

- SPLIT and other supported corporate actions must affect reconstructed quantities according to their effective dates and documented ratios.
- Current and historical holdings must apply the same corporate-action rules.
- Same-day ordering must use execution time or another reliable sequence when available; ambiguous ordering must be explicitly handled and tested.
- Mutual-fund activity in the reconciled dataset is BUY/SELL only; the user has confirmed splits do not apply to these MF transactions. Equity corporate-action requirements remain applicable to supported equity instruments.

## 4. Holdings API and UI requirements

### 4.1 Contract

The current holdings and historical holdings endpoints return the common
envelope `{ portfolioId, asOfDate, holdings }`. `asOfDate` is the current IST
calendar date for current holdings and the requested date for historical
holdings, formatted as `YYYY-MM-DD`. Current holding records contain
`holding_id`, `security_id`, `security_name`, and `quantity`; historical
records contain `security_id` and `quantity`. Empty results use an empty
`holdings` array. The historical endpoint requires a `date` query parameter
but does not require `exchange`.

The valuation endpoint returns an `isin` field for every position, whether
its price is resolved or missing. The field is `null` if the security or its
ISIN is unavailable; ISIN availability does not affect valuation status.

Before implementing the Holdings page, document and test a stable backend response that provides, at minimum:
- portfolio identity;
- security identity (preferably ISIN as the stable external identifier), instrument name and asset/instrument classification;
- positive current or as-of quantity and unit context;
- valuation status and, where available, latest applicable price/NAV, its effective date and market value;
- enough metadata to distinguish complete valuation from missing security/listing/price/NAV data.

The historical holdings query must accept an as-of date without requiring an exchange parameter when exchange is not used for holdings reconstruction. Exchange remains relevant to exchange-priced valuation where the underlying contract requires it.

### 4.2 Presentation

- Search and sorting are required.
- Equity and mutual-fund filters must operate over the same portfolio.
- Show instrument name/classification, units, latest price or NAV, effective price/NAV date, market value and portfolio allocation when supported.
- Exclude zero-quantity positions from the default current-holdings view.
- Make missing/stale price or NAV information explicit; do not silently omit unvalued positions.
- Provide loading, empty, error, partial-data and mobile-appropriate states.
- Keep financial calculations in backend services; the frontend formats and presents returned values.

### 4.3 Cost basis and performance boundary

- Do not expose holding-level cost basis or unrealized P&L until remaining-lot cost basis is validated against deterministic FIFO accounting, including partial sales/redemptions, splits and relevant corporate actions.
- A simple sum of BUY consideration is not a valid remaining cost basis after SELL activity.
- Do not expose individual-security XIRR, benchmark alpha, STCG/LTCG or tax estimates without separately documented and tested calculation semantics.
- Portfolio XIRR, realized/unrealized P&L, historical valuation and benchmark comparison remain governed by the December 10 requirements.

## 5. Current source assessment — known gaps to resolve

The December 23 source snapshot review identified the following points for validation against the current GitHub `main` branch before implementation:

1. The `holdings` table currently stores quantity without an explicit active/inactive lifecycle field.
2. BUY/SELL processing updates persisted quantities; SPLIT is recorded in the ledger but historical reconstruction applies the split ratio.
3. Current holdings and as-of holdings use different data paths; the persisted holdings path may retain zero-quantity rows.
4. The as-of holdings route currently shares a query schema that requires exchange, although exchange is not needed for holdings reconstruction.
5. The Holdings frontend page remains a placeholder and no dedicated frontend `getHoldings` helper was identified in the reviewed snapshot.
6. The transaction-composition path's accumulated purchase amount must not be treated as remaining cost basis after sales without validated lot accounting.

These are source-review findings, not authorization to change code or schema without checking the current checked-in branch and tests.

On transaction or split creation, the affected security's ledger is replayed
chronologically, with same-day splits before trades. A write that causes an
oversell at any point, including future dates, is rejected atomically. The
persisted holding is reconciled to the balance as of the current IST date on
each successful write to that security. Current-holdings requests also reconcile
the portfolio, creating metadata for newly effective positive positions and
updating closed positions to zero. Historical holdings requests remain read-only.
There is no global backfill or background refresh.

## 6. Engineering and delivery guardrails

- Continue workflow-driven vertical slices with agreed user workflow, API contract, domain rules, tests and end-to-end acceptance criteria.
- Follow RED → GREEN → REFACTOR.
- Inspect current GitHub `main`, schema, migrations, repositories, services, routes and tests before editing.
- Reuse existing transaction, valuation, PriceResolver and performance boundaries; do not create duplicate financial engines or endpoints merely to satisfy a screen sketch.
- Add a migration only when a concrete persisted requirement is established.
- Test current and as-of reconstruction against BUY, partial SELL, full SELL, subsequent BUY, SPLIT and same-day ordering cases as applicable.
- Record exact test/build output. Distinguish developer-reported verification from independently performed checks.

## 7. Deferred scope remains unchanged

- Historical equity/ETF import and reconciliation.
- Reconciliation of MF activity after November 16, 2026 against a later statement.
- Wint Wealth bonds and other providers.
- Advanced tax, benchmark, MF look-through/X-Ray, investment thesis tagging, automated alerts and recommendations.
- Portfolio rename/delete/archive convenience features previously deferred; portfolio deletion must not be used to clean up portfolio 2 or staged batches during the current work.
