# Personal Investment & Portfolio Platform --- Master Requirements Prioritisation Amendment

**Amendment date:** January 1, 2027\
**Product milestone:** Milestone 1 --- Zerodha Portfolio Management\
**Companion tracker:**
`Implementation_Tracker_Prioritisation_Amendment_2027-01-01.md`\
**Supersedes:** No prior requirements. This amendment supplements the
December 23, 2026 requirements baseline and changes implementation
priority only where explicitly stated.

## 1. Purpose and prioritisation principle

The product shall be developed using the principle **substance first,
style next**.

This is a sequencing principle, not a reduction in the importance of
usability or presentation:

1.  Establish financial correctness and trustworthy data.
2.  Complete core financial capabilities and workflows.
3.  Present reliable financial information through useful
    investor-facing views.
4.  Apply cross-application responsive, accessibility and end-to-end
    hardening after core functionality is stable.

Usability, accessibility, security and operational defects that block or
materially compromise a core workflow must still be addressed when
discovered. The principle does not justify deferring critical defects.

## 2. Current product and implementation position

The December 23, 2026 requirements remain authoritative for product
scope, ledger semantics, holdings lifecycle, import safety and financial
calculation boundaries.

The following Day 59 work is now complete and baselined on GitHub
`main`:

-   UI-4.1 frontend transaction service.
-   UI-4.2 Activity page, including portfolio selection, transaction
    listing, date filtering, client-side security-name/ISIN search and
    transaction-type filtering.
-   Browser verification confirmed security name and ISIN display, date
    filtering, combined filters, empty-portfolio state and switching
    between populated and empty portfolios.
-   Mutual-fund activity contains BUY/SELL transactions; SPLIT browser
    verification is not applicable to the currently imported MF dataset.
    Equity SPLIT presentation must be verified when equity history is
    available.
-   Frontend regression: 11 test files and 167 tests passed.
-   TypeScript check and production build passed.

These are developer-reported results for the current Day 59 baseline.

## 3. Core financial-data and valuation requirements

### 3.1 Market-data ingestion

The platform shall support ingestion and persistence of market data
required to value supported portfolio positions.

**Mutual funds** - Use a NAV data provider such as MFAPI, subject to
source-contract and reliability review. - Identify schemes using ISIN
wherever available; retain provider scheme identifiers as source
metadata where useful. - Store NAV value, effective NAV date,
source/provider and ingestion metadata. - Support historical NAV
retrieval and repeatable refreshes. - Ingestion shall be idempotent:
reprocessing the same provider/date/security observation must not create
duplicate effective observations. - Preserve source provenance and
distinguish missing data from ingestion failures.

**Equity and ETFs** - Use an exchange price source such as NSE Bhavcopy
for NSE-listed instruments, with a defined BSE fallback/coverage policy
where required. - Resolve instruments through stable security/listing
identifiers, including ISIN and exchange/listing identity; do not rely
on display names alone. - Store the applicable closing price, trading
date, exchange, source and ingestion metadata. - Account for exchange
holidays, unavailable files, symbol changes and listing/exchange
mapping. - Do not treat an absent observation as a zero price.

Provider selection, licensing/terms, file/API format, refresh cadence
and operational access method must be confirmed during source-contract
design before implementation is committed.

### 3.2 Price/NAV resolution semantics

For a valuation date, the resolver shall select the latest valid price
or NAV whose effective date is on or before the requested valuation
date.

-   Never use a future-dated observation for a historical valuation.
-   Distinguish no observation, stale observation, unresolved
    security/listing and provider/ingestion failure.
-   Define freshness thresholds by instrument/data source rather than
    assuming that calendar-day age has the same meaning for exchange
    prices and mutual-fund NAVs.
-   Preserve the effective date and source of the selected observation
    in valuation output or its diagnostic metadata.
-   Apply deterministic behaviour across weekends, exchange holidays and
    NAV publication gaps.

### 3.3 Valuation integration

Portfolio valuation shall derive position quantities from the
authoritative applied transaction ledger and supported corporate
actions, and obtain market values from resolved price/NAV observations.

-   Reuse existing holdings reconstruction, market-price service,
    PriceResolver and valuation-service boundaries.
-   Avoid introducing duplicate financial engines or screen-specific
    calculations.
-   Value each supported position as quantity multiplied by the
    applicable price/NAV, subject to the instrument's documented unit
    and price semantics.
-   Return explicit valuation quality/status information, including
    complete, partial and unavailable cases.
-   Missing market data must not silently remove a positive holding from
    holdings presentation.
-   Historical valuation must use only observations effective on or
    before the requested as-of date.
-   Lazy valuation and caching may be used, but cache keys and
    invalidation must preserve as-of correctness and respond to newly
    ingested observations.
-   Valuation totals must be reconcilable to the included positions and
    their returned values.

### 3.4 Valuation and data-quality validation

Acceptance tests shall cover, as applicable:

-   Correct security-to-ISIN/listing mapping.
-   NAV and exchange-price ingestion, parsing and validation.
-   Duplicate/replayed ingestion and idempotency.
-   Missing, stale, malformed and unavailable provider data.
-   Weekends, market holidays and NAV gaps.
-   Current valuation and historical as-of valuation.
-   A position with no available price/NAV remains visible with an
    explicit status.
-   Mixed portfolios containing mutual funds, equity and ETFs.
-   Quantity, unit, price precision and INR value precision.
-   Cache correctness after a new price/NAV is ingested.
-   Deterministic valuation totals and per-position reconciliation.

## 4. Historical equity/ETF transaction import dependency

Historical Zerodha equity/ETF transaction import remains not started and
is a separate required workstream within Milestone 1.

It shall use the existing staged-import workflow and common transaction
model. It must not bypass staging, validation, duplicate classification,
explicit application or atomicity controls.

The equity import workstream shall be coordinated with market-data
mapping so that transaction security identity, ISIN, exchange/listing
identity and price observations can be resolved consistently.

MF import completion must not be treated as completion of equity import.
Staged batches 2 and 3 in portfolio 2 remain untouched unless the user
explicitly authorises otherwise.

## 5. Executive Cockpit completion

The Executive Cockpit is considered **partially complete**, not
functionally complete for live portfolio valuation.

After market-data ingestion and valuation integration are reliable,
update the Cockpit to present supported live portfolio information,
including as applicable:

-   Total portfolio market value and valuation as-of/effective context.
-   Asset-class allocation across the same Zerodha portfolio.
-   Valuation completeness and missing/stale data indicators.
-   Position/holding summaries based on the authoritative holdings and
    valuation APIs.

Do not invent, estimate or silently omit values where source data is
missing. Do not expose unvalidated cost basis, unrealised P&L, realised
P&L or XIRR merely to fill dashboard cards.

## 6. Performance and advanced financial calculations

Existing performance foundations should be reused and validated after
reliable holdings and valuation semantics are established.

-   Validate FIFO remaining-lot cost basis, realised and unrealised P&L,
    including partial sales/redemptions, splits and relevant corporate
    actions, before exposing holding-level results.
-   Validate portfolio XIRR using dated cash flows, terminal valuation
    and corporate-action treatment.
-   Historical portfolio valuation series shall follow the same as-of
    price/NAV resolution rules.
-   Benchmark comparison and tax/after-tax views remain deferred until
    their methodologies and data requirements are separately documented
    and tested.

## 7. Responsive, accessibility and E2E hardening priority

UI-6 responsive/accessibility/E2E hardening remains required, but its
broad cross-view pass is sequenced **after core market-data, valuation
and investor-facing functionality is sufficiently complete and stable**.

This does not defer: - Accessibility semantics and keyboard usability
for newly implemented controls. - Responsive behaviour needed to use a
core workflow. - Security, privacy or data-integrity fixes. - Defects
that prevent a user from completing a core workflow.

The later UI-6 pass shall audit all primary views, shared navigation,
loading/error/empty/partial states, keyboard navigation, focus
management, responsive layouts and critical end-to-end workflows.

## 8. Revised implementation priority

The intended sequence is:

1.  Market-data architecture and provider/source contracts.
2.  Mutual-fund NAV ingestion and validation.
3.  Equity/ETF price ingestion and security/listing mapping.
4.  Historical equity/ETF transaction import, coordinated with the
    market-data identity model.
5.  Portfolio valuation integration for current and historical as-of
    dates.
6.  Executive Cockpit completion using reliable valuation outputs.
7.  FIFO/P&L and portfolio XIRR validation and presentation.
8.  Historical valuation series and other reporting capabilities.
9.  Cross-view UI-6 responsive, accessibility and E2E hardening.
10. Deferred advanced features according to their separately agreed
    scope.

This sequence is a planning baseline, not a requirement to block
independent work where dependencies permit parallel implementation. Each
sprint must explicitly state dependencies and acceptance criteria.

## 9. Engineering guardrails

-   GitHub `main` is canonical; uploaded ZIPs and Library documents are
    reference snapshots.
-   Inspect current checked-in code and tests before editing.
-   Use workflow-driven vertical slices and RED → GREEN → REFACTOR.
-   Agree provider, data and API contracts before implementing dependent
    screens.
-   Preserve source provenance and idempotency.
-   Keep financial calculations in backend domain/service boundaries.
-   Keep the applied transaction ledger authoritative.
-   Do not add schema or infrastructure complexity without a concrete
    requirement.
-   Record exact test, build, ingestion and reconciliation evidence;
    distinguish user-reported outputs from independently executed
    checks.
-   Treat financial correctness and reconciliation as release gates, not
    optional polish.

------------------------------------------------------------------------

**Prioritisation decision:** Core financial data and valuation substance
precede broad cross-application style/hardening work. Both remain
required for a production-grade platform.
