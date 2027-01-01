# Personal Investment & Portfolio Platform --- Implementation Tracker Prioritisation Amendment

**Amendment date:** January 1, 2027\
**Development checkpoint:** Day 59 --- UI-4.1 and UI-4.2 complete,
browser-verified, baselined and synced\
**Product milestone:** Milestone 1 --- Zerodha Portfolio Management\
**Companion requirements:**
`Master_Requirements_Prioritisation_Amendment_2027-01-01.md`\
**Previous tracker baseline:** December 23, 2026\
**Purpose:** Record Day 59 completion and reprioritise upcoming sprints
using the principle "substance first, style next." This amendment
supplements earlier tracker history and supersedes only the
next-workstream sequencing where stated.

## 1. Prioritisation decision

The project will prioritise financial correctness, reliable data and
core investor-facing capability before broad cross-view presentation
hardening.

The revised sequence is: 1. Market-data ingestion and source contracts.
2. Portfolio valuation integration and validation. 3. Executive Cockpit
completion using actual valuation outputs. 4. Financial performance
validation and reporting. 5. Broad responsive/accessibility/E2E
hardening.

Critical accessibility, responsive, security, privacy and
workflow-blocking defects remain in scope whenever discovered. UI-6 is
deferred as a broad cross-view workstream, not cancelled.

## 2. Day 59 completed work

### 2.1 UI-4.1 --- Frontend transaction service

**Status:** Complete, tested and baselined/synced to GitHub `main`.

-   Implemented the frontend transaction service using the shared
    `apiRequest` convention.
-   Added transaction response types including security name, nullable
    ISIN and SPLIT metadata.
-   Supports portfolio transaction retrieval with optional inclusive
    `from` and `to` query parameters.
-   Targeted tests: 6/6 passed.

### 2.2 UI-4.2 --- Activity Page

**Status:** Complete, tested, browser-verified and baselined/synced to
GitHub `main`.

Delivered: - Portfolio selection and switching. - Transaction listing in
newest-first order. - Backend date-range filtering. - Client-side
security-name and ISIN search. - Client-side BUY/SELL/SPLIT type
filtering. - Transaction details including SPLIT ratio fields when
present. - Loading, API error, no-portfolio, empty-transaction and
no-match states. - Protection against stale asynchronous results when
portfolio/date selection changes.

Browser verification reported: - Security-name search passed. - ISIN
search passed. - BUY and SELL filters passed. - SPLIT filter returned no
matching rows in the current mutual-fund dataset; this is expected
because the imported MF activity contains BUY/SELL only. Equity SPLIT
display remains to be verified when equity transactions are imported. -
Combined security search, transaction type and date-range filtering
passed. - Newest-first ordering passed. - Switching from populated
portfolio 1 to empty portfolio 2 showed the correct empty state without
stale Zerodha transactions. - Switching back to portfolio 1 restored the
expected filtered results. - Security name and ISIN initially appeared
absent because the backend server was running a stale build; rebuilding
the backend resolved the discrepancy. The source/API contract was not
changed for that symptom.

### 2.3 Day 59 verification baseline

Developer-reported: - UI-4.1 targeted tests: 6/6 passed. - UI-4.2
targeted tests: 17/17 passed. - Full frontend regression: 11 test files
passed; 167 tests passed. - `npx tsc --noEmit`: passed. -
`npm run build`: passed; Vite transformed 116 modules. - Browser
verification: completed for the scenarios listed above.

UI-4.1 and UI-4.2 were baselined and synced by the user. Do not claim a
new backend regression run as part of Day 59; none was reported in this
checkpoint.

## 3. Revised workstream status

  -------------------------------------------------------------------------------
  Workstream                     Status                   Notes / next action
  ------------------------------ ------------------------ -----------------------
  UI-1 Application Shell         Complete baseline        Retain.

  UI-2 Executive Cockpit         Partially complete       Shell/initial dashboard
                                                          exists, but actual
                                                          current portfolio
                                                          valuation is not yet
                                                          reflected. Reopen for
                                                          completion after
                                                          valuation integration.

  UI-3 Holdings & Analytics      Core holdings view       Holdings
                                 baselined                identity/quantity
                                                          presentation exists;
                                                          valuation remains
                                                          incomplete because
                                                          market-data
                                                          fetching/integration is
                                                          not complete.

  UI-4 Activity / Transactions   Complete and baselined   UI-4.1 and UI-4.2
                                                          completed on Day 59.

  UI-5 Data Imports              Core MF import workflow  Historical equity/ETF
                                 complete and baselined   import remains not
                                                          started.

  Market Data                    Next active workstream   Define source contracts
                                                          and ingestion pipelines
                                                          for MF NAV and
                                                          equity/ETF prices.

  Portfolio Valuation            Pending                  Reuse existing
                                 integration/completion   valuation foundations;
                                                          implement current and
                                                          historical as-of
                                                          valuation with explicit
                                                          data-quality states.

  Historical equity/ETF import   Not started              Coordinate
                                                          security/listing
                                                          identity with
                                                          market-data work;
                                                          retain staging and
                                                          explicit apply
                                                          workflow.

  FIFO / P&L / XIRR              Foundations exist;       Reuse existing
                                 validation pending       implementations; do not
                                                          expose unvalidated
                                                          results.

  Historical valuation series    Planned                  Depends on reliable
                                                          historical holdings and
                                                          price/NAV semantics.

  UI-6                           Deferred broad pass      Resume after core
  responsive/accessibility/E2E                            financial functionality
  hardening                                               is stable; continue
                                                          fixing critical defects
                                                          incrementally.

  Benchmark, tax, MF X-Ray and   Deferred                 Require separate
  investment intelligence                                 methodology and scope
                                                          decisions.
  -------------------------------------------------------------------------------

## 4. Next active workstream --- Market Data and Valuation Foundation

**Proposed workstream identifier:** MDV-1\
**Status:** Next; architecture/source-contract review first.

### 4.1 MDV-1.1 --- Source and architecture review

Inspect current GitHub `main` before editing: - Market-price schema and
migrations. - Existing market-price repository/service. - PriceResolver
and valuation-service integration. - Security, ISIN, exchange and
listing models. - Current holdings/valuation API contracts and tests. -
Existing manual refresh or ingestion scripts and runtime constraints.

Agree: - MF NAV provider and source contract (MFAPI is the initial
candidate). - Equity/ETF price source and coverage policy (NSE Bhavcopy
is the initial candidate; define BSE fallback where needed). -
Security/listing mapping rules. - Observation uniqueness/idempotency
rules. - Effective-date semantics, market holidays and NAV gaps. -
Refresh invocation, retry/error reporting and operational ownership. -
Data-quality and freshness status semantics.

**Exit criteria:** A documented source/data contract, verified reuse
points, dependency map and test plan. No implementation assumptions
based solely on older ZIP snapshots.

### 4.2 MDV-1.2 --- Mutual-fund NAV ingestion

-   Implement or complete historical and incremental NAV ingestion for
    held MF schemes.
-   Resolve schemes using ISIN and provider identifiers.
-   Persist NAV, effective date, source and ingestion metadata.
-   Make ingestion idempotent and observable.
-   Test duplicate observations, missing schemes, malformed data,
    provider failures and historical retrieval.

**Exit criteria:** Reproducible NAV history for the required schemes,
with source provenance and deterministic as-of lookup.

### 4.3 MDV-1.3 --- Equity/ETF price ingestion

-   Implement or complete exchange-price ingestion for supported
    listings.
-   Define NSE primary coverage and BSE fallback/coverage policy.
-   Map instruments by stable identifiers and listing/exchange identity.
-   Persist close price, trading date, source and ingestion metadata.
-   Test exchange holidays, missing observations, duplicate/replayed
    files and symbol/listing mapping.

**Exit criteria:** Deterministic, idempotent price history for supported
equity/ETF listings.

### 4.4 MDV-1.4 --- Historical equity/ETF transaction import coordination

This is a parallel/adjacent workstream, not implied complete by
market-price ingestion.

-   Inspect available consolidated equity/ETF source files and existing
    adapter/staging contracts.
-   Define transaction-to-security/listing mapping and source identity.
-   Preserve the existing preview, validation, duplicate classification,
    explicit apply and atomicity workflow.
-   Do not alter staged batches 2 and 3 in portfolio 2.
-   Reconcile applied transactions to source reports and resulting
    holdings.

**Exit criteria:** Historical equity/ETF transactions are safely staged,
applied and reconciled in the intended Zerodha portfolio.

### 4.5 MDV-1.5 --- Portfolio valuation integration

-   Reuse existing holdings reconstruction, market-price service,
    PriceResolver and valuation-service boundaries.
-   Resolve latest applicable price/NAV on or before valuation date.
-   Never use future observations in historical valuation.
-   Return explicit complete/partial/unavailable status and effective
    price/NAV date.
-   Keep positive unvalued positions visible with diagnostic status.
-   Validate quantity × price/NAV, precision, portfolio totals and cache
    invalidation.
-   Verify current and historical as-of valuation.

**Exit criteria:** Current and historical valuations are deterministic,
explainable, testable and reconcilable to positions and selected market
observations.

## 5. Executive Cockpit completion --- UI-2 follow-up

**Status:** Reopen after MDV-1.5.

-   Replace incomplete/placeholder valuation presentation with actual
    valuation API outputs.
-   Present total portfolio value and as-of/effective context.
-   Present asset allocation across the single Zerodha portfolio.
-   Show partial/unavailable valuation clearly.
-   Do not display unsupported cost basis, P&L or XIRR.
-   Test empty, complete, partial and unavailable valuation states.

**Exit criteria:** Cockpit values reconcile to backend valuation results
and clearly communicate data completeness.

## 6. Financial performance and reporting sequence

After market data and valuation are reliable:

1.  Validate FIFO remaining-lot cost basis, realised/unrealised P&L and
    corporate-action handling.
2.  Validate portfolio XIRR using dated cash flows and terminal
    valuation.
3.  Implement/validate historical portfolio valuation series.
4.  Consider benchmark comparison and tax views only after methodologies
    and data requirements are separately agreed.

Do not expose unsupported financial metrics to make the UI appear
complete.

## 7. UI-6 broad quality hardening --- deferred

The cross-view responsive/accessibility/E2E audit is deferred until the
core financial capabilities and principal investor-facing views are
stable.

When resumed, cover: - Shared shell/navigation and all primary views. -
Mobile/tablet/desktop layouts. - Semantic HTML, accessible names,
keyboard navigation and focus behaviour. - Loading, empty, error and
partial-data states. - Critical import, holdings, valuation and
transaction workflows. - End-to-end regression and browser verification.

Fix any critical accessibility, responsiveness or workflow-blocking
defect immediately when encountered; do not wait for UI-6.

## 8. Sprint planning guardrails

For each new sprint: - State the user/business outcome and financial
correctness objective. - Identify dependencies and source/API
contracts. - Inspect current GitHub `main` before edits. - Define
acceptance criteria and negative/failure cases. - Follow RED → GREEN →
REFACTOR. - Prefer bounded vertical slices and minimal
schema/infrastructure changes. - Verify data provenance, idempotency and
reconciliation where data ingestion is involved. - Record exact tests,
build outputs and browser evidence. - Baseline and sync completed
increments before starting unrelated scope.

------------------------------------------------------------------------

**Checkpoint:** Day 59 UI-4.1 and UI-4.2 complete, browser-verified,
baselined and synced.\
**Next active increment:** MDV-1.1 --- Market-data source and
architecture review.\
**Prioritisation principle:** Substance first, style next; both remain
required.
