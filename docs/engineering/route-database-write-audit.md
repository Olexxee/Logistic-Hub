# Direct database writes in route modules — audit register

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Source baseline:** `2941402797ac1089774a0a38584a554fa862d6d8`  
**Topology evidence run:** Application Topology run `46642601142`, artifact `logistic-hub-application-topology`, backend source SHA `22d90269f9ae2aef3327fb66cb43a8f45dd0f365`.

## 1. Exact inventory

The model-ownership report records **14 distinct Prisma write call sites**, **23 source occurrences**, across **11 Prisma models** and **three route files**. This is not 14 files and not necessarily 14 independent business operations.

| Route file | Prisma write call sites | Source occurrences | Models touched | Assessment |
|---|---:|---:|---|---|
| `src/modules/auth/auth.routes.js` | 5 | 11 | User, AuthActionToken, AuthSession | Security-sensitive auth workflows are implemented directly inside route handlers. |
| `src/modules/partner-pricing/manual-operational-settlements.admin.routes.js` | 6 | 9 | DeliveryLeg, BookingEvent, LedgerAccount, LedgerEntry, ManualOperationalSettlement, OperationalAuditEvent | Financial/operational state mutation and ledger posting are implemented inside route handlers. Highest-risk layering violation. |
| `src/modules/partner-pricing/partner-pricing.routes.js` | 3 | 3 | ParcelBooking, ShipmentQuote | Quote-version allocation and quote persistence are implemented inside route handlers. |
| **Total** | **14** | **23** | **11** | |

The 14 call sites are:

### Authentication route

| Method | Delegate | Occurrences | Source |
|---|---|---:|---|
| `create` | `user` | 1 | `auth.routes.js:127` |
| `create` | `authActionToken` | 3 | `auth.routes.js:131, 233, 321` |
| `updateMany` | `authActionToken` | 4 | `auth.routes.js:190, 229, 373, 380` |
| `update` | `user` | 2 | `auth.routes.js:195, 379` |
| `updateMany` | `authSession` | 1 | `auth.routes.js:380` |

### Manual operational settlement route

| Method | Delegate | Occurrences | Source |
|---|---|---:|---|
| `updateMany` | `deliveryLeg` | 1 | `manual-operational-settlements.admin.routes.js:56` |
| `create` | `bookingEvent` | 2 | `manual-operational-settlements.admin.routes.js:66, 129` |
| `upsert` | `ledgerAccount` | 2 | `manual-operational-settlements.admin.routes.js:102` |
| `updateMany` | `manualOperationalSettlement` | 1 | `manual-operational-settlements.admin.routes.js:109` |
| `createMany` | `ledgerEntry` | 1 | `manual-operational-settlements.admin.routes.js:118` |
| `create` | `operationalAuditEvent` | 2 | `manual-operational-settlements.admin.routes.js:72, 123` |

### Partner quote route

| Method | Delegate | Occurrences | Source |
|---|---|---:|---|
| `updateMany` | `parcelBooking` | 1 | `partner-pricing.routes.js:137` |
| `updateMany` | `shipmentQuote` | 1 | `partner-pricing.routes.js:183` |
| `create` | `shipmentQuote` | 1 | `partner-pricing.routes.js:192` |

**Note:** `drivers.routes.js` contributes direct route-layer delegate access in the broader report but has no Prisma write operation in the audited main source. It is not part of the 14-write inventory.

## 2. Risk classification and disposition

### A. Manual operational settlement — priority 1

The route currently performs the whole settlement operation:

- Reads and validates the delivery leg and manual settlement.
- Checks the operational trip classification and paid-booking prerequisite.
- Checks completed leg state and pending settlement state.
- Checks payment-reference reuse.
- Upserts ledger accounts.
- Computes available operational funds from ledger entries.
- Conditionally marks the settlement `PAID`.
- Posts balanced debit/credit ledger entries.
- Writes operational audit and booking events.

The transaction boundary is valuable and must be preserved. The defect is ownership: the route handler owns accounting decisions and writes. Move this use case behind a service and transaction-scoped repository without changing the ledger formula, reference uniqueness, conditional update or audit/event atomicity.

**Additional financial concurrency risk:** the funds-availability check aggregates existing ledger entries, then conditionally updates only the individual settlement row. The transaction does not request Serializable isolation or explicitly lock a shared operational-funds account/balance before reading it. The per-settlement compare-and-set prevents two requests from paying the *same* settlement twice, but it does not by itself serialize two *different* settlements competing for the same funds. Concurrent distinct settlements could therefore both pass against the same observed balance unless another DB-level lock/constraint provides the missing serialization. Treat this as a high-priority invariant gap to prove with a real PostgreSQL race test; do not claim it is a confirmed production overpayment without that test. The fix should serialize on the currency funds account (or use an equivalent atomic reservation/ledger design) and preserve balanced journal posting.

**Required acceptance tests before refactor:**

1. Same payment reference replay returns the existing paid settlement without a second journal.
2. Reusing a payment reference for another settlement conflicts.
3. Insufficient operational funds creates no paid settlement and no ledger entries.
4. Concurrent duplicate requests for the same settlement produce exactly one paid settlement and one journal.
5. Concurrent distinct settlements cannot collectively spend more than the available operational-funds balance; a PostgreSQL race test must prove that shared-balance serialization works.
6. Journal debits equal credits for every currency.
7. A completed leg and succeeded customer payment are both required.
8. Audit and booking event are committed if and only if the ledger/settlement transaction commits.

### B. Partner quote issuance — priority 2

The route performs a transaction that:

- Requires a draft booking.
- Serializes quote version allocation using a conditional booking update.
- Resolves partner rate/agreement eligibility.
- Supersedes existing offered quotes.
- Resolves and snapshots the delivery route.
- Creates the next shipment quote version.

This is business logic, not HTTP wiring. Move it to a quote service and transaction-scoped repository. Preserve the Serializable transaction, draft-state conditional update, quote supersession and version uniqueness behavior. Do not split quote supersession and quote creation across transactions.

### C. Authentication route workflows — priority 3

The auth router owns registration, email verification, resend and password reset persistence:

- Registration creates the pending user, email verification token and outbox email in one transaction.
- Verification conditionally consumes the token and activates the user.
- Resend revokes prior active tokens, creates a new token and queues email.
- Password reset conditionally consumes the token, updates password, revokes sessions and consumes outstanding reset tokens.

These are security-sensitive workflows. Refactor into auth service/repository only after capturing the current behavior with tests for token single-use, expiry races, account enumeration behavior, outbox atomicity, session revocation and password-reset replay. Do not casually replace conditional updates with read-then-write logic.

## 3. Architecture target

Target flow:

`route → validator/middleware → controller → service → repository → Prisma transaction`

- Route: declares method, path and middleware only.
- Validator: parses and normalizes HTTP input.
- Controller: maps request fields to service input and maps service outcomes to HTTP responses.
- Service: owns authorization/business decisions and transaction orchestration.
- Repository: owns persistence queries and writes; accepts the transaction client explicitly.
- Transaction: spans every state, event, audit, ledger and outbox write that must commit atomically.

The repository does not own business decisions. The controller does not own business logic. The route does not own persistence.

## 4. Refactor sequencing

1. **Manual operational settlement:** financial invariant and race tests first; then service/repository/controller extraction.
2. **Partner quote issuance:** quote-version concurrency tests first; then service/repository/controller extraction.
3. **Authentication workflows:** security regression tests first; then service/repository extraction in small bounded slices.

No broad mass-move is approved by this audit. Each refactor must preserve transaction boundaries, compare-and-set predicates, idempotency semantics, audit/event writes and public API response contracts.

## 5. Refactor progress — 1 December 2026

The manual operational settlement slice has now been extracted from the route module on branch `refactor/manual-operational-settlement-service`:

- Route file now wires validators, controller and service; it no longer performs Prisma reads or writes.
- Business rules and transaction orchestration live in `manual-operational-settlements.service.js`.
- Persistence operations live in `manual-operational-settlements.repository.js`.
- HTTP mapping and response serialization live in `manual-operational-settlements.controller.js`.
- Zod schemas and middleware live in `manual-operational-settlements.validators.js`.
- The settlement transaction now requests Serializable isolation, locks the currency-specific operational-funds ledger account row before reading its balance, and retries bounded Prisma serialization failures (`P2034`).

New tests cover replay behavior, payment-reference reuse, insufficient funds, conditional settlement claims, ledger debit/credit symmetry, event/audit writes, serialization retry and the explicit account row lock. These are unit-level tests. A concurrent PostgreSQL integration test is still required before declaring the shared-funds race closed.

The original baseline inventory above remains as historical evidence. The Application Topology workflow on this branch has now independently regenerated the model-ownership report and confirms the manual-settlement route contributes zero direct route-write usage groups. The whole backend report moved from 14 route-write usage groups / 23 source occurrences across three route files to 8 usage groups / 14 source occurrences across two route files. The subsequent partner quote extraction has also removed all three partner-pricing route write usage groups. The latest model-ownership report now records **5 route-write usage groups / 11 source occurrences**, all in `src/modules/auth/auth.routes.js`; partner pricing and manual settlement routes contribute zero direct writes. Artifact: workflow run `46655136660`, source SHA `e53513575188c451f314094803fd3332a1eb7198`.

## 6. Partner quote extraction progress — 1 December 2026

The admin partner quote issuance path has been moved behind a service boundary:

- `partner-pricing.routes.js` now wires authentication, admin authorization, request validation and the controller; it no longer issues or supersedes quotes directly.
- `partner-pricing.quote.service.js` owns draft-state, partner-rate/agreement eligibility, quote totals, route snapshots, version allocation and supersession orchestration.
- `partner-pricing.quote.repository.js` owns Prisma reads/writes and transaction execution.
- `partner-pricing.quote.controller.js` maps service outcomes to the existing HTTP contract.
- `partner-pricing.quote.validators.js` owns request validation.
- Existing public helper exports are preserved through re-exports.

The Application Topology report independently confirms the partner-pricing route contributes zero direct writes. The remaining five route write call sites are all in authentication routes. Existing PostgreSQL quote lifecycle integration tests plus new service tests are required to pass before merge.

## 7. Authentication workflow extraction progress — 1 December 2026

The remaining auth route writes have been extracted into an account lifecycle service boundary:

- `auth.routes.js` now wires middleware, validators and controller actions for registration, email verification, verification resend, password-reset request and password reset.
- `auth-account.service.js` owns account lifecycle decisions, password hashing, opaque-token generation, expiry policy, anti-enumeration behavior and transactional outbox orchestration.
- `auth-account.repository.js` owns user, action-token and session persistence.
- `auth-account.controller.js` maps service outcomes to the existing HTTP response contract.
- `auth-account.validators.js` owns the Zod request schemas and validation middleware.
- Login, refresh, logout and `/me` behavior were intentionally left unchanged in this slice.

The Application Topology model-ownership artifact now reports **zero direct Prisma writes in route modules**. The two remaining route-layer delegate accesses are read-only. Artifact: workflow run `46655938866`, source SHA `227ea0546fc63b763dac9df7a40a9bc89b2f17ec`.

This establishes the target route → validator/middleware → controller → service → repository flow for all previously identified route-layer write hotspots. It does not mean all business logic has been removed from all routes or that all service-layer direct Prisma writes have been eliminated.
## 8. Verification status

This is a source inventory and risk assessment. It does not claim that these route writes are currently exploitable or that the existing transactions are incorrect. It establishes where persistence/business logic is owned and what must be preserved before changing it.
