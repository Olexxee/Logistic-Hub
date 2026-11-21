# HAT-DSP-01 — Automated dispatch policy and state-machine contract

**Workstream:** Hub-assisted transport dispatch automation  
**Status:** Source audit and policy contract drafted; implementation is not included in this slice.  
**Baseline:** Backend `main` after quote-recovery and booking-idempotency closeout.  
**Depends on:** ER-01–ER-05 execution readiness and immutable execution snapshots; existing delivery-leg driver dispatch; partner execution; hub custody and recovery controls.

## 1. Objective

Replace routine Admin executor selection and manual dispatch initiation for eligible hub-assisted (HAT) delivery legs with durable, deterministic, auditable orchestration.

The system may select and dispatch an executor only after the accepted shipment's route, payment/release state, package facts, serviceability, hub readiness and execution cost have been revalidated. Admin remains responsible for policy configuration and exceptions, not routine executor selection.

This contract does not authorize automatic custody transitions, payment collection, refunds, driver payouts, partner remittances or settlement transfers.

## 2. Source-audited current boundary

The current backend already has the following foundations:

- `DeliveryLeg` owns ordered route segments and uses `PLANNED`, `READY_FOR_ASSIGNMENT`, `AWAITING_PAYMENT`, `ASSIGNED`, execution and terminal statuses.
- `DeliveryLegExecutionSnapshot` stores a versioned, immutable executor/cost/route/package assessment and currently records a selecting user.
- `execution-readiness` independently revalidates accepted route/package facts, payment or integration release, driver eligibility and payout policy, partner agreement/rate coverage, active hubs and receiving capacity. It is read-only and returns `dispatchAuthorized: false`.
- `delivery-leg-dispatch` creates local-driver offers only for `LOCAL_PICKUP` and `FINAL_MILE`. HAT driver offers currently require an Admin-selected immutable `PLATFORM_DRIVER` execution snapshot. A hub operator can request matching only for the exact origin hub with active `canDispatch` membership.
- `partner-execution` assigns `HUB_TRANSFER` and `INTERSTATE_TRANSPORT` legs to a selected partner under a verified active agreement and immutable execution snapshot. Partner acceptance and transit start are separate transitions.
- Driver and partner assignment acceptance revalidate state transactionally. Assignment is not custody; hub intake, handover and recipient proof remain separate events.

The current system therefore has eligibility and assignment primitives, but not a complete durable orchestration run, automated executor selection, offer-wave policy, expiry/retry/reassignment orchestration or exception-only Admin operating model.

## 3. Executor class is determined by leg type

| Delivery leg type | Executor class | Dispatch path |
|---|---|---|
| `LOCAL_PICKUP` | `PLATFORM_DRIVER` | Eligible local driver + approved vehicle + fixed payout snapshot + driver offer/acceptance |
| `FINAL_MILE` | `PLATFORM_DRIVER` | Eligible local driver + approved vehicle + fixed payout snapshot + driver offer/acceptance |
| `HUB_TRANSFER` | `TRANSPORT_PARTNER` | Verified active partner + active agreement/rate card + partner assignment/acceptance |
| `INTERSTATE_TRANSPORT` | `TRANSPORT_PARTNER` | Verified active partner + active agreement/rate card + partner assignment/acceptance |
| `DIRECT` | Out of HAT-DSP scope | Preserve the existing direct-route dispatch lifecycle |

A local driver must never be selected for a partner-executed leg by falling back to driver matching. A partner must never be selected for a local driver leg by treating the partner rate as a driver payout.

For each leg, the executor class is derived from the persisted leg type and accepted route context. It is not client-selectable.

## 4. Dispatch run: separate orchestration state

Do not overload `DeliveryLeg.status`, `DriverAssignment.status`, `DeliveryLegOffer.status` or `PartnerDeliveryAssignment.status` to represent the orchestration process.

The implementation should introduce one durable dispatch-run record per leg attempt, with at least:

- delivery leg and booking identity;
- monotonically increasing run number;
- executor class;
- lifecycle status;
- policy version and immutable policy snapshot;
- attempt/wave counters and configured limits;
- next-action timestamp;
- claim/lease identity and lease expiry for worker recovery;
- idempotency identity and canonical request hash;
- last blocker/reason code;
- selected execution snapshot and resulting driver/partner assignment references;
- created/updated/started/finished timestamps.

A database constraint must prevent more than one active run for the same delivery leg. A retry after a terminal run creates a new run number; it must not mutate or erase the prior run. A repeated command with the same idempotency key and same payload replays the original run. Reusing the key with a different leg or policy payload is a conflict.

### Run statuses

| Status | Meaning | Allowed next statuses |
|---|---|---|
| `QUEUED` | Durable run accepted; no evaluation claimed yet | `ASSESSING`, `CANCELLED` |
| `ASSESSING` | Worker owns a live lease and is checking current eligibility | `SELECTING_EXECUTOR`, `BLOCKED`, `CANCELLED` |
| `SELECTING_EXECUTOR` | Candidate set is being ranked and an immutable snapshot is being created | `OFFERING`, `BLOCKED`, `RETRY_WAIT`, `CANCELLED` |
| `OFFERING` | One driver offer wave or partner request is being issued | `AWAITING_RESPONSE`, `ASSIGNED`, `RETRY_WAIT`, `BLOCKED`, `CANCELLED` |
| `AWAITING_RESPONSE` | At least one offer/request is active | `ASSIGNED`, `RETRY_WAIT`, `EXHAUSTED`, `BLOCKED`, `CANCELLED` |
| `RETRY_WAIT` | Current wave ended without acceptance; next attempt is scheduled | `ASSESSING`, `EXHAUSTED`, `BLOCKED`, `CANCELLED` |
| `ASSIGNED` | A driver assignment or partner assignment has committed | Terminal for this dispatch run |
| `BLOCKED` | A non-retryable prerequisite or safety condition prevents dispatch | Terminal; requires an authorized new run after correction |
| `EXHAUSTED` | Configured attempt/radius/time budget ended without an executor | Terminal; requires an explicit new run after review/policy |
| `CANCELLED` | Run cancelled before assignment under an authorized command or superseding lifecycle event | Terminal |

A worker lease expiring does not itself fail a run. Another worker may reclaim it using a compare-and-set lease update, then resume from persisted run/offer state. It must not create a duplicate wave or executor snapshot.

## 5. Preconditions before a run can be queued

All conditions must be checked server-side:

1. The booking and leg exist, are linked, and the leg is the next eligible segment in the accepted route.
2. The leg is `READY_FOR_ASSIGNMENT`; no active assignment, active offer wave, pending custody handover or unresolved execution hold conflicts with dispatch.
3. Every preceding leg required by the route is physically completed. A merely accepted assignment or a planned successor is insufficient.
4. The accepted quote/route snapshot and package facts still match the persisted leg.
5. The booking has successful payment and, for integration-owned shipments, an explicit integration dispatch authorization timestamp. Integration payment attestation alone is not dispatch release.
6. Execution readiness is `READY`; all current service-zone, route, package, hub/capacity, driver or partner commercial conditions pass.
7. The leg type maps to exactly one executor class in section 3.
8. No terminal cancellation, stop, return, recovery or safety disposition supersedes the leg.

The existing manual Admin-selected snapshot path remains supported during rollout. Automated dispatch must not run concurrently with a manual selection or an existing active dispatch run.

## 6. Candidate selection and deterministic ranking

### Platform-driver candidates

Only `LOCAL_PICKUP` and `FINAL_MILE` are eligible. Candidates must satisfy the same canonical dispatch predicates used by offer acceptance:

- active, verified driver account and FULL KYC;
- approved capability for the exact leg type;
- active, approved and suitable vehicle;
- required parcel/service-zone coverage;
- online and available, with fresh non-future location;
- within configured pickup radius;
- no active conflicting assignment, safety hold or execution hold;
- exact payout assessment resolves for every package using the applicable immutable payout-rule versions.

The candidate set must be filtered before ranking. Ranking cannot make an ineligible driver eligible.

### Partner candidates

Only `HUB_TRANSFER` and `INTERSTATE_TRANSPORT` are eligible. Candidates must satisfy:

- partner is ACTIVE and VERIFIED;
- agreement is ACTIVE and effective at selection time;
- exact directed origin/destination scope is covered;
- one valid rate-card version covers every package;
- package measurements and dimensions required by the rate are present;
- relevant hub and receiving capacity checks pass;
- no active conflicting partner assignment or operational suspension exists.

### Ranking contract

- Use an explicitly versioned, explainable policy. Persist the policy version and score components with the run and selected snapshot.
- Driver ranking may consider pickup distance/ETA, location freshness, vehicle suitability, current workload and service reliability. Partner ranking may consider verified capacity, operational suitability, committed transit estimate and internal contracted cost.
- Do not use protected characteristics, customer-facing charges, driver payout as a customer price, or unverified inferred capacity.
- Tie-break with stable candidate IDs so identical inputs and policy versions produce the same ordering.
- Ranking must not expose candidate identities or internal costs to the sender.
- Exact score weights, fairness controls and policy ownership must be finalized before implementation. Do not bury tunable business policy in ad hoc query ordering.

## 7. Dispatch execution and offer waves

### Driver path

1. Re-run readiness inside the transaction that creates the immutable execution snapshot.
2. Pin the selected driver, vehicle, payout rule versions, fixed payout, currency, route and package facts.
3. Create a bounded offer wave for the selected candidate set only; every offer references the dispatch run.
4. Use server-generated expiry timestamps and a persisted wave number. Never wait synchronously in a worker.
5. On decline or expiry, mark the offer terminal and schedule the next wave only if the run budget remains.
6. Driver acceptance revalidates the selected executor, vehicle, payout snapshot, route, payment/release, safety and predecessor conditions inside the existing assignment transaction.
7. The run becomes `ASSIGNED` only in the same transaction that commits the driver assignment.

### Partner path

1. Re-run readiness and select one partner/rate-card candidate.
2. Pin partner, agreement, rate-card version, package rates, total internal execution cost and route/package facts in the immutable execution snapshot.
3. Create the partner assignment/request through the existing partner execution boundary, with an explicit response deadline and run reference.
4. Partner acceptance revalidates membership, partner status, agreement, rate-card and leg state.
5. The run becomes `ASSIGNED` only in the same transaction that commits the partner acceptance/assignment state required by the final contract.

Partner assignment must not be emulated as a driver offer. Whether a partner may receive sequential candidate requests or only one active request at a time is a policy decision to settle before DSP-03.

### Wave controls

Persist maximum waves, candidate limit per wave, offer/request TTL, radius progression (drivers only), overall run deadline and retry backoff. No worker sleeps while waiting. Every wave creation is idempotent and guarded by a unique run/wave identity. A retry after process crash resumes or reconciles the existing wave instead of duplicating it.

## 8. Expiry, retry, reassignment and exception boundaries

- A declined/expired driver offer or declined/expired partner request may advance to the next configured candidate/wave only while the leg remains `READY_FOR_ASSIGNMENT`, the run is current and all preconditions still pass.
- Reassess live eligibility and commercial versions before every new wave. Never reuse a stale readiness result or stale candidate list.
- If a selected driver becomes ineligible before accepting, withdraw/expire the offer and retry within policy limits. Do not change the accepted customer quote.
- If an assignment has committed, the dispatch run is terminal. Do not silently replace the executor. Use the existing assignment cancellation/recovery and custody-safe disposition flows.
- After pickup, hub intake, custody transfer or any other physical possession event, automatic reassignment is prohibited unless an explicit recovery workflow authorizes a new continuation leg and preserves custody history.
- A safety hold, route mismatch, missing package measurement, missing payout/rate coverage, inactive hub, insufficient capacity, payment/release failure or conflicting assignment produces a typed blocker. Retry only transient blockers with a bounded schedule; configuration/safety blockers require human resolution.
- Exhaustion raises an actionable Admin exception with reason codes and history. It does not create a fake assignment, mark the leg completed, charge the sender or create a payout/payable.

## 9. Concurrency, idempotency and transaction boundaries

- Queue/run creation is idempotent by client/actor-scoped key and canonical payload hash.
- One active dispatch run per leg is enforced in PostgreSQL, not only in application code.
- Workers claim due runs with bounded leases and compare-and-set updates. A stale worker cannot commit after losing its lease.
- Snapshot creation, run transition and wave/assignment creation use bounded transactions with explicit row locks or serializable isolation where existing invariants require it.
- Offer/assignment acceptance, dispatch-run completion and leg transition commit atomically.
- Database uniqueness prevents duplicate run/wave records, duplicate active assignment and duplicate offers for the same run/candidate/wave.
- Retries after serialization conflicts are bounded and rerun the entire transaction; no side effects occur outside the transaction before commit.
- Do not hold a database transaction open while waiting for driver/partner responses.
- Outbox notifications are written transactionally and delivered asynchronously; duplicate delivery is safe.

## 10. System actor and audit attribution

Automation must not impersonate an Admin, hub operator, partner member or driver.

Before automated snapshot/assignment writes are implemented, define a durable system-actor strategy compatible with current required audit foreign keys. Acceptable approaches include a dedicated service-principal actor with tightly restricted identity, or explicit nullable human actor plus a typed `SYSTEM` source and run reference where the schema permits it. Do not insert a fake human user or attribute an automated choice to the last Admin who configured policy.

Every decision records:
- dispatch run ID, source and policy version;
- triggering actor or system principal;
- candidate set/result counts and non-sensitive rejection codes;
- selected executor and snapshot version;
- wave number, offer/request IDs, expiry and outcome;
- retry/exhaustion/blocker reason;
- correlation and idempotency identities.

## 11. Customer, financial and custody boundaries

- Customer-facing quote, booking and tracking resources expose no driver payout, partner execution cost, agreement/rate-card identity, candidate ranking, private executor readiness or internal snapshot.
- Customer transport charges and platform fees are not inputs to executor ranking or internal execution-cost resolution.
- No dispatch run creates a driver payout, partner payable, commission balance, remittance, refund, payment attempt or ledger entry.
- Assignment is not pickup. Driver acceptance is not custody. Partner acceptance is not custody. Hub release and receipt remain separate two-party, auditable handover events.
- A completed incoming leg does not automatically make the next leg assigned or dispatch-ready. The next leg must pass its own fresh readiness and snapshot process.
- Existing payout-review holds remain independent from physical delivery completion. Delivery must not be stranded because a later payout decision is pending.

## 12. Required regression and acceptance matrix

| Scenario | Expected result |
|---|---|
| Local pickup with two eligible drivers | Deterministic first-wave candidate order; only selected wave receives offers |
| Final-mile with no eligible driver | Typed blocker or bounded retry; no partner fallback |
| Hub transfer with two eligible partners | Partner-only candidate evaluation; no driver offers |
| Interstate transport with no full-card partner coverage | Blocked; no partial assignment |
| Driver payout rule changes after selection | Old snapshot remains immutable; acceptance fails stale revalidation |
| Partner agreement/rate changes after selection | Acceptance fails stale revalidation; no assignment |
| Payment succeeded but integration release missing | No dispatch run may progress to executor selection |
| Integration release exists but payment not succeeded | No dispatch run may progress |
| Previous leg is assigned but not completed | Successor remains blocked |
| Duplicate run request with same key/payload | Original run is replayed |
| Same key with different leg/payload | Conflict |
| Two workers claim the same due run | One lease owner; no duplicate wave |
| Worker crashes after creating a wave | Recovery reconciles existing offers and continues without duplication |
| All offers declined/expired | Bounded retry, then `EXHAUSTED` and Admin exception |
| Driver/partner becomes suspended mid-run | Reassessment blocks selection/acceptance |
| Assignment committed, then executor becomes unavailable | No silent reassignment; explicit recovery workflow |
| Custody event exists | Automated reassignment prohibited outside recovery |
| Customer API reads booking/quote/tracking | No internal cost, snapshot or candidate data leakage |
| Dispatch completes | No payment, payout, payable, commission or settlement side effect |

## 13. Phased implementation

- **HAT-DSP-01 — this contract:** source audit, executor-class mapping, durable run lifecycle, policy and safety boundaries.
- **HAT-DSP-02 — automated executor selection:** implementation is under review in [PR #286](https://github.com/Olexxee/Logistic-Hub/pull/286). It adds deterministic candidate ranking, system-attributed immutable snapshots and driver/partner selection regressions; automated tests and Prisma validation are not verified because repository billing blocks CI.
- **HAT-DSP-03 — dispatch orchestration:** durable run creation, worker claim/lease, driver offer waves and partner assignment requests.
- **HAT-DSP-04 — expiry/retry/reassignment:** bounded backoff, stale candidate revalidation, recovery and exhaustion behavior.
- **HAT-DSP-05 — exception operations/observability:** Admin queue, reason codes, audit timeline, safe retry controls and metrics.
- **HAT-DSP-06 — end-to-end verification:** multi-leg, partner/driver mixed routes, concurrency, crashes, custody and financial-boundary regressions.

DSP-01 does not remove the current Admin executor-snapshot prerequisite or enable automated dispatch. Those gates remain until DSP-02–DSP-06 are implemented and verified.
