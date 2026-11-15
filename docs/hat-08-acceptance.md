# HAT-08 — Operational acceptance and evidence

**Status:** Planned; no HAT-08 staging execution is claimed.  
**Prerequisite:** HAT-01 through HAT-06 merged; HAT-07 automated regression work merged on backend `main`.  
**Baseline:** backend `main` at the time this plan was prepared: `e37ceac8d9741f6ef08062af7c41d062c6c36493`.  
**Production impact:** None. This plan does not authorize production access, production data changes, migrations, tariff publication, route activation, payment/refund activation, dispatch, payout or settlement.

## 1. Purpose and acceptance standard

HAT-07 closed the identified automated regression gaps. It did not prove the operational workflow against the deployed staging service, its PostgreSQL database, configured tariffs, real Admin permissions or physical hub operations.

HAT-08 closes that gap through controlled, synthetic-data staging acceptance and explicit evidence. A scenario is accepted only when its prerequisites, deployed commit, request/response, persisted state and relevant audit evidence are recorded. A passing unit test, CI run, merge, or mocked service test is not staging evidence.

The work is split into four independently reviewable slices:

| Slice | Objective | Exit condition |
|---|---|---|
| HAT-08A | Documentation reconciliation | Mainline implementation status and acceptance boundaries accurately documented |
| HAT-08B | Staging quote acceptance | Customer and integration quote lifecycle scenarios executed and evidenced |
| HAT-08C | Execution and dispatch boundaries | Quote acceptance proven separate from executor readiness, assignment and dispatch authorization |
| HAT-08D | Operational lifecycle acceptance | Custody, handovers, completion, exceptions and financial records verified end to end |

HAT-08A is documentation-only. HAT-08B through HAT-08D require a dedicated staging run and evidence; they must not be marked complete from source inspection alone.

## 2. HAT-07 implementation evidence carried forward

The following are merged backend implementation/regression facts:

- HAT-04 customer quote lifecycle is on backend `main` through PR #170; HAT-05 integration quoting and HAT-06 Admin UI are merged.
- SFW-04A/B/C consolidates END_TO_END partner-rate assessment and tests customer/integration parity for equivalent inputs. Both callers require one active verified partner rate card to cover all packages; they do not aggregate partial coverage across cards or partners.
- SFW-04D documents the route-mode pricing contract and the distinction between customer quote persistence and integration quote-session persistence.
- PR #192 fixes integration quote expiry persistence. The expiry transition for the session and its options commits before the existing conflict response is raised. The regression asserts the persisted `EXPIRED` state.
- PR #193 adds a PostgreSQL-gated race test for two competing integration quote acceptances with distinct idempotency keys. It asserts one successful acceptance, one rejection, one selected option and one committed winning acceptance idempotency record.
- Customer and integration acceptance revalidate the applicable route and commercial inputs; changed route topology, tariff/availability or agreement/rate-card state cannot silently preserve a stale offer.

These statements describe merged code and automated regression coverage. They do not certify that staging is deployed at the relevant commit, configured correctly, or operationally accepted.

## 3. Non-negotiable domain boundaries

1. **A quote is not a dispatch authorization.** Customer or integration quote acceptance may persist an accepted commercial snapshot and create or prepare a booking/route plan according to that caller's lifecycle. It does not, by itself, prove that an executor is eligible or authorize dispatch.
2. **Execution readiness remains separate.** The HAT per-leg resolver is read-only and returns `dispatchAuthorized: false`. ER-04 owns immutable execution snapshots and transactional dispatch gates.
3. **Customer charges are not execution costs.** Customer tariffs, driver payout rules, partner agreement costs, partner payables, platform revenue and settlement are distinct records and calculations.
4. **No invented coverage or price.** Missing or ambiguous tariff, partner rate, availability, route or execution-cost coverage must fail closed or require operational review. No fallback to another route-mode pricing engine is permitted.
5. **Additional handling remains blocked.** `HubAdditionalOperation` is not package-attributed. Completed additional handling must continue to fail closed with operational review until package-level attribution and the required authorization/completion lifecycle are implemented. Do not distribute a handling charge across packages by assumption.
6. **Ordinary intake and custody are non-billable.** Receiving, inspection, storage, ordinary handling, handover and release do not become chargeable merely because they occur.
7. **No financial activation.** HAT acceptance does not authorize payment collection, refunds, driver payout, partner settlement or bank transfer. Existing disabled-by-default payment/refund gates remain in force.

## 4. HAT-08B — Staging quote acceptance

### Preconditions

Before creating test data, record:

- Staging Render service identity and deployed commit SHA.
- Staging API base URL and frontend origin, if browser acceptance is included.
- Dedicated staging PostgreSQL database identity using non-secret identifiers only.
- Migration status and schema compatibility.
- Successful staging Admin authentication and required permissions.
- Synthetic test customer and integration client identities.
- Synthetic active service zones, directed route availability, hubs and capacity where applicable.
- Synthetic tariff versions and/or partner, agreement, rate-card and package-rate records required by the chosen route.
- Payment/refund activation remains disabled; no live provider credentials or production commercial records are used.
- A secure evidence destination and redaction procedure.

If any prerequisite cannot be established through supported application/Admin workflows, record the blocker and stop that scenario. Do not use ad hoc SQL to manufacture a passing state.

### Required scenarios

| ID | Scenario | Expected evidence |
|---|---|---|
| HAT08B-01 | Customer requests a quote for a supported LOCAL_DIRECT route | Correct directed platform tariff and immutable offered quote snapshot |
| HAT08B-02 | Customer requests a supported HUB_ASSISTED route | Complete required per-leg operational tariff coverage; no direct-route fallback |
| HAT08B-03 | Customer requests a supported END_TO_END route | One eligible partner rate card covers all packages; platform connection fee applied once |
| HAT08B-04 | Integration client requests equivalent eligible quote | Client-scoped quote session and options; no client control over partner, route, price or tariff |
| HAT08B-05 | Change route availability/topology after quote issue, before acceptance | Stale option/quote rejected or fresh quote required; no silent acceptance |
| HAT08B-06 | Change tariff version/effective state after quote issue | Stale quote rejected; accepted historical snapshots are not rewritten |
| HAT08B-07 | Suspend partner or deactivate/expire agreement/rate card after quote issue | Integration/customer acceptance fails closed under the current caller contract |
| HAT08B-08 | Accept an expired customer quote | Conflict response; persisted quote state reflects expiry where applicable |
| HAT08B-09 | Accept an expired integration quote | Conflict response; session and options persist as `EXPIRED` |
| HAT08B-10 | Replay the same acceptance with the same idempotency key and payload | Original result replayed; no duplicate selection, booking or side effect |
| HAT08B-11 | Reuse an idempotency key with a different payload | Stable conflict; original result remains unchanged |
| HAT08B-12 | Submit incomplete/ambiguous package coverage or missing tariff | No quote/acceptance; explicit no-coverage or operational-review outcome |

For every scenario, retain the exact request, response status/body with secrets and personal data redacted, correlation ID, quote/session identifiers, relevant audit-event IDs and read-only persisted-state evidence.

The PostgreSQL concurrent-acceptance race remains an automated CI regression. If operational concurrency is separately exercised in staging, use two isolated requests against one synthetic quote and capture both outcomes and the final persisted state. Do not describe the CI test as a staging race test.

## 5. HAT-08C — Execution and dispatch boundaries

Use accepted synthetic quotes from HAT-08B.

- Confirm quote acceptance does not itself mark a driver or partner assigned unless the documented caller-specific workflow explicitly creates a reservation/assignment at a later gate.
- Confirm the HAT execution-readiness resolver is read-only and reports `dispatchAuthorized: false`.
- Confirm missing driver payout rules or partner execution coverage do not get inferred from customer tariffs.
- Change driver eligibility, vehicle suitability, partner status/agreement, hub status/capacity or route state after assessment; verify the applicable assignment/dispatch gate revalidates and rejects stale execution authority.
- Confirm immutable execution snapshots and preceding-leg completion requirements remain enforced.
- Confirm customer/support roles cannot perform Admin execution selection or dispatch operations.

Capture the exact state transition and audit evidence. A successful quote or execution-readiness assessment is not a successful dispatch.

## 6. HAT-08D — Operational lifecycle acceptance

Only proceed after HAT-08C is accepted for the relevant route type.

- Verify physical hub receipt is recorded by an authorized operator and custody handover requires the receiving party's confirmation.
- Verify multi-leg route progression follows the persisted route plan and does not skip an incomplete preceding leg.
- Verify delivery completion is recorded by the authorized actor and supported confirmation process.
- Exercise a controlled exception (for example, failed handover or unavailable receiving hub) and verify the shipment remains in a truthful, recoverable state with an operational case/audit trail.
- Verify no customer tariff is written as driver payout or partner payable.
- Verify no payment, refund, external payout or settlement side effect occurs during this acceptance run.
- Verify ordinary hub intake/custody remains non-billable and additional handling remains blocked unless its full package-level authorization and completion prerequisites have been implemented in a separately approved change.

Do not simulate physical custody or completion by directly changing database rows. Use supported API/Admin/operator workflows and synthetic records.

## 7. Evidence record format

For each scenario, record:

- Scenario ID and PASS / FAIL / BLOCKED / NOT RUN.
- UTC timestamp and operator role.
- Backend deployment commit and deployment ID.
- Staging database identity and migration status (non-secret identifiers only).
- Synthetic actor, booking, quote/session, option, leg, hub and partner identifiers as applicable.
- HTTP method/path, correlation ID, redacted request and response.
- Expected versus actual result.
- Relevant audit-event IDs and read-only database evidence reference.
- Any financial side effects observed (expected: none for this acceptance plan).
- Defect reference and remediation owner for every FAIL/BLOCKED result.

Never include bearer tokens, cookies, passwords, API keys, connection strings, private media URLs, unnecessary addresses, phone numbers or real customer data.

## 8. Exit criteria and release decision

- HAT-08A is complete when this plan and the linked design/README accurately distinguish merged implementation, automated tests, deferred behavior and unverified staging.
- HAT-08B–08D are complete only when all mandatory scenarios for the declared scope are PASS, staging preconditions are evidenced, all persisted transitions and audit records are consistent, and no unexplained financial side effect exists.
- Any mandatory FAIL, BLOCKED or NOT RUN scenario means the corresponding operational acceptance slice remains incomplete.
- The acceptance report must identify the exact tested deployment and database. A later deployment invalidates the claim unless the affected scenarios are rerun or a documented impact analysis proves they are unaffected.
- Production activation, tariff publication, service-zone activation, payment/refund enablement, payouts and settlement require separate explicit approval and are outside HAT-08.

**Current decision:** HAT-07 automated regression work is merged. HAT-08A documentation reconciliation is prepared in this branch. HAT-08B, HAT-08C and HAT-08D have not been executed; operational acceptance is therefore **NOT ACCEPTED**.
