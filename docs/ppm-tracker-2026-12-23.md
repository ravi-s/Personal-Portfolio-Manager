# Personal Investment & Portfolio Platform — Implementation Tracker Amendment

**Amendment date:** December 23, 2026  
**Development checkpoint:** Day 56 complete; UI-3.1 cleanup complete; UI-3 Holdings & Analytics is the next active workstream  
**Project milestone:** Milestone 1 — Zerodha Portfolio Management  
**Companion requirements:** `Master_Requirements_Amendment_2026-12-23.md`  
**Previous tracker baseline:** December 12, 2026, supplemented by Day 52–56 work  
**Purpose:** Bring implementation status, data reconciliation, newly discovered holdings requirements and next-step sequencing into alignment. This amendment supplements earlier tracker history; it does not erase prior completion evidence.

## 1. Milestone scope

Milestone 1 remains a single Zerodha portfolio containing both equity/ETF and mutual-fund investments. The applied transaction ledger is authoritative. Asset classes are views/filters within the same portfolio. Equity import, additional providers and advanced analytics remain separately tracked and are not implied complete by MF import or UI work.

## 2. Verified implementation checkpoint

### 2.1 Completed workstreams

| Workstream                                | Status                                      | Evidence / notes                                                                                                                                                                               |
| ----------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication and portfolio ownership    | Complete baseline                           | Existing backend/frontend auth, session restoration, protected routes and ownership checks retained.                                                                                           |
| UI-1 application shell                    | Complete                                    | Four primary routes/views established; shared API client migration completed earlier.                                                                                                          |
| UI-2 Executive Cockpit                    | Complete and baselined                      | Empty portfolio state verified: valuation COMPLETE, total value ₹0 and no holdings.                                                                                                            |
| UI-5.1–5.5.3 Data Imports                 | Complete and baselined                      | Upload/stage, persisted batch discovery and persisted batch review delivered.                                                                                                                  |
| UI-5.5.4 Apply Staged Import              | Complete and baselined                      | Explicit confirmation, eligibility gating, in-flight protection, backend-confirmed result and refresh/recovery behavior implemented.                                                           |
| UI-3.1 cleanup                            | Complete and merged to `main` on 2026-12-23 | Removed legacy HoldingService and standalone holding routes; retained HoldingRepository for transaction processing; added repository tests and migration 021 removing legacy test market data. |
| MF historical import — portfolio 1        | Applied                                     | Batch 1 APPLIED; 488 items linked to 488 transactions; all classified NEW; no conflicts/review-required rows in integrity result.                                                              |
| MF reconciliation to 2026-11-16 statement | Complete                                    | All 10 scheme closing unit balances match ledger to three decimals, zero difference.                                                                                                           |

### 2.2 Latest developer-reported verification

Following UI-3.1 cleanup, the developer reported:

| Check              |                                 Result |
| ------------------ | -------------------------------------: |
| Backend regression | 33 test files passed; 385 tests passed |
| `npx tsc --noEmit` |                                 Passed |
| `npm run build`    |                                 Passed |

These are user-reported results, not independently executed in this tracker update. Do not replace them with older baselines. Record new outputs only after the user runs the checks on the current branch.

Earlier Day 56 baseline before cleanup was 33 backend files / 380 tests and frontend 8 files / 82 tests. The later 385-test backend result supersedes the 380-test checkpoint for the post-cleanup baseline.

## 3. Data status and reconciliation boundaries

### 3.1 Mutual-fund dataset

- Consolidated MF history: 488 transactions, 404 BUY and 84 SELL, 10 ISINs, through 2026-12-07.
- Portfolio 1 batch 1 is APPLIED; all 488 batch items are NEW and linked to transactions.
- Current persisted quantities matched full-ledger BUY-minus-SELL quantities for all 10 schemes.
- The 10 schemes reconcile exactly to the November 16, 2026 statement, to three decimal places.
- Do not state that the December 7 endpoint has been reconciled to an external statement; no later statement comparison has been completed.
- Preserve both distinct ICICI FoF executions even though their economic values look identical.

### 3.2 Deferred batches and equity history

- Batches 2 and 3 are STAGED in unused portfolio 2 and intentionally deferred. Do not apply, delete or modify them during UI-3 work.
- Historical Zerodha equity/ETF import has not started. It remains a separate workstream after the MF/holdings path is stable.

## 4. UI-3 Holdings & Analytics — active workstream

### 4.1 Goal

Deliver a trustworthy current holdings view for the single Zerodha portfolio, with equity/MF filters, security identity, units, price/NAV and valuation quality, without duplicating financial calculations or introducing unneeded schema complexity.

### 4.2 Source findings from the December 23 ZIP snapshot

The user confirmed that `Personal-Portfolio-Manager-23-Dec-latest.zip`, uploaded on December 23, remains the current source snapshot and no newer code was added at the time of review. The following were identified in that snapshot and must be checked against GitHub `main` before editing:

- `holdings` stores quantity but has no active/inactive status.
- BUY/SELL update persisted holding quantities; zero-quantity rows may remain.
- SPLIT is recorded in the transaction ledger; historical reconstruction applies the split ratio, while persisted quantity update behavior differs.
- Current holdings and as-of holdings currently use different data paths.
- `/holdings/as-of` currently requires an exchange query parameter through a shared schema, although holdings reconstruction itself does not require exchange.
- `HoldingsPage.tsx` is a placeholder; no dedicated frontend `getHoldings` helper was identified in the snapshot.
- The composition calculation's accumulated BUY amount is not a validated remaining cost basis after sales.

### 4.3 Proposed domain/API direction — decision gate

The following is the recommended direction, but must be explicitly agreed before implementation is treated as committed:

1. Treat applied transactions plus supported corporate actions as the authoritative source for current and historical holdings.
2. Use consistent ledger reconstruction semantics for current and as-of holdings; current holdings exclude zero-quantity positions.
3. Retain transaction history when a position reaches zero; a later BUY naturally restores the position to the current view.
4. Keep the persisted `holdings` table only as a derived operational read model if still useful; do not introduce an `active` flag unless source review demonstrates a concrete need.
5. Remove the exchange requirement from the as-of holdings query only if route/service inspection confirms it is unused for reconstruction. Keep exchange requirements where valuation actually needs exchange/listing resolution.
6. Do not expose cost basis/unrealized P&L until FIFO remaining-lot semantics are validated.

### 4.4 UI-3.2 — Current holdings contract and reconstruction (next implementation increment)

**Status:** Not started. Contract/design review in progress.

Tasks:

1. Inspect exact current `main` implementations of HoldingRepository, transaction repository/service, portfolio/valuation services, routes, migration history and tests.
2. Document current versus as-of data paths and confirm transaction ordering, split handling, decimal precision and oversell protections.
3. Agree the current/as-of holdings response contract, including security identity, asset type, quantity, price/NAV metadata and valuation status.
4. Define zero-quantity and subsequent-BUY behavior explicitly.
5. Add RED tests for BUY, partial SELL, full SELL, subsequent BUY, SPLIT and same-day ordering as applicable.
6. Implement the smallest backend change, reusing existing repositories/services and avoiding a migration unless justified.
7. Simplify the as-of query contract so it requests only inputs actually needed by reconstruction.
8. Verify existing portfolio valuation behavior and regression suites.

**Exit criteria:** Current and historical holdings are ledger-consistent; zero-quantity positions are excluded from current holdings; split-adjusted quantities are correct; query contracts contain no irrelevant required inputs; tests cover lifecycle and ordering; no unvalidated P&L is exposed.

### 4.5 UI-3.3 — Holdings presentation

**Status:** Not started; blocked on stable API contract.

Tasks:

1. Implement frontend service helper against the agreed contract using the shared `apiRequest` client. **Status:** Completed.
2. Build searchable/sortable holdings presentation.**Status:** Completed.
3. Add Equity / Mutual Funds / All filters over the same portfolio.**Status:** Completed.
4. Display name, identity/classification, quantity, latest price/NAV, effective date, market value and allocation where available.
5. Represent missing/stale valuation data and loading/empty/error/partial states.
6. Provide a mobile layout that preserves essential financial information.
7. Add focused component/service tests and browser verification.

**Exit criteria:** UI matches backend values, filters do not create separate portfolios, incomplete valuation is visible, and no unsupported cost basis/P&L is presented.

## 5. Later workstreams — status unchanged

| Workstream                                        | Status / sequencing                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| UI-4 Activity / Transactions                      | Planned after the holdings contract/presentation is stable, unless a dependency requires earlier work.                    |
| UI-6 responsive/accessibility/E2E hardening       | Continue incrementally; final cross-view verification after core views are complete.                                      |
| Historical equity/ETF import                      | Not started; separate adapter/staging/reconciliation slice after current holdings path.                                   |
| MF reconciliation after 2026-11-16                | Pending a later external statement; December 7 transaction coverage exists.                                               |
| WI-7.1 FIFO lots and realized/unrealized P&L      | Foundations exist; independently validate remaining-lot semantics before exposing holding-level cost basis/P&L.           |
| WI-7.2 portfolio XIRR/performance validation      | Pending validation of dated cash flows, terminal valuation and corporate-action treatment. Reuse existing implementation. |
| WI-7.3 historical portfolio valuation series      | Planned after reliable holdings and historical price/NAV semantics.                                                       |
| WI-7.4 benchmark comparison                       | Deferred until benchmark and total-return methodology are defined.                                                        |
| WI-7.5 tax/after-tax views                        | Deferred.                                                                                                                 |
| MF X-Ray, thesis tagging, alerts, recommendations | Deferred future investment-intelligence work.                                                                             |
| Portfolio rename/delete/archive                   | Explicitly deferred; do not use portfolio cleanup as part of current work.                                                |

## 6. Immediate next actions

1. Confirm the proposed UI-3 source-of-truth and zero-quantity lifecycle direction.
2. Inspect exact source and tests in the December 23 ZIP snapshot/current `main` before changing anything.
3. Write the current/as-of holdings contract and RED tests.
4. Implement the smallest backend vertical slice, then build the Holdings UI against that stable contract.
5. Keep equity import and later-statement MF reconciliation separate; do not alter portfolio 2 or staged batches 2 and 3.

## 7. Continuing engineering guardrails

- Workflow-driven vertical slices; agree API/domain contract before screen implementation.
- RED → GREEN → REFACTOR.
- GitHub `main` is canonical; uploaded ZIP and Library files are reference snapshots, not a live working tree.
- Preserve tested foundations and avoid over-engineering.
- Ledger is financial truth; derived holdings must be reproducible and reconcilable.
- Backend services own calculations; frontend displays results and calculation context.
- Staging has no financial side effects; application is explicit, atomic and backend-confirmed.
- Never deduplicate solely on date/security/type/quantity/price; preserve source identity and provenance.
- Record exact test/build outputs and identify them as user-reported or freshly executed.

---

**Checkpoint:** Day 56 complete; UI-3.1 cleanup complete and merged.  
**Next active increment:** UI-3.2 — Agree and test current/as-of holdings contract and ledger reconstruction.
