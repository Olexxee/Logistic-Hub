# Current implementation status — 21 November 2026

**Audited source:** backend `main`, HEAD `c80a51be51143980698330d90f0f85d3e0a154e3` (merge of quote-recovery PR #284).

## Status rules

- **Merged / CI passed:** the referenced pull request is merged and its recorded GitHub Actions run passed.
- **Implemented in main:** the code is present in the default branch; this is not staging or production acceptance.
- **Not verified:** no sufficient staging, browser, deployment, role-separated or production evidence has been established.
- **Disabled by design:** do not activate without explicit repository-owner approval.

## Recent merged backend work verified against PRs and CI

| Area | Verified state | Evidence |
|---|---|---|
| Driver assignment lifecycle | DRV-04A, DRV-04B and DRV-04C are merged. PR #96 merged 5 November 2026; its PostgreSQL/API CI workflow passed. | PRs #93, #95, #96 |
| Hub recovery execution | D2B recovery-aware readiness, partner assignment, final-mile driver dispatch and exact-executor custody gates are merged; CI passed. | PR #184 |
| Hub-assisted execution readiness | ER-01–ER-04 and ER-05 regression coverage are merged. Live staging acceptance remains outstanding. | PR #182 and linked ER work |
| Recipient delivery attempts | Failed recipient-delivery attempts are recorded as non-terminal, idempotent events; they do not complete assignments, consume verification codes or create payouts. CI passed. | PR #216 |
| Generic integration stop/return | LI-02G-C2 authenticated, client-scoped, idempotent stop and return-request commands are merged. A return request is not proof of physical return. | PR #117 |
| Partner hub custody earnings | HAT-10C1/10C2 foundations are merged. HAT-10C3E adds one immutable custody earning assessment per accepted package when its confirmed custody interval closes. CI passed. | PR #210 |
| Sender geography | Public State/LGA lookups and backend validation of sender State/LGA assertions against coordinate-resolved geography are merged. | PRs #187 and #188 |
| Staging Admin bootstrap | Guarded additional staging Admin seed command is merged; CI passed. | PR #218 |
| Email diagnostics | Sanitized Resend rejection diagnostics are merged; provider tokens are redacted. CI passed. | PR #219 |\n| Quote acceptance revalidation | SFW-05 backend acceptance-time route, currency, commercial-version, package and amount revalidation is merged. Backend CI passed. Staging acceptance remains pending. | PR #222 |

PR #284 is merged. Its GitHub Actions result was not verified because repository billing blocked the workflow; the merge is not evidence of a passing automated check.

## Sender-to-delivery workflow: current stopping point

- **SFW-01 — public State/LGA lookup:** merged in backend PR #187.
- **SFW-02 — sender State → LGA capture:** merged in frontend PR #69.
- **SFW-03 — sender geography assertions and consistency checks:** backend PR #188 and frontend PR #70 are merged. State/LGA IDs are administrative assertions only; coordinate-based service-zone resolution remains authoritative.
- **SFW-04D — pricing contract reconciliation:** documented and merged in backend PR #191. LOCAL_DIRECT, HUB_ASSISTED and END_TO_END pricing engines remain distinct; no fallback may invent a price.
- **SFW-05 — quote acceptance/stale-state verification:** backend PR #222 and frontend PR #92 are merged; backend CI passed. Staging acceptance remains pending. Quote assessment reload/recovery and customer-safe quote response alignment are additionally merged in backend PR #284 and frontend PR #146; CI for PR #284 was blocked by repository billing, not verified. See [SFW-05 acceptance revalidation](sfw-05-quote-acceptance-stale-state.md).
- **Remaining:** SFW-06 operational acceptance and SFW-07 staging/release acceptance.

Nigeria reference geography being present or seeded does not establish serviceability. Service-zone boundaries, active parcel availability, directed corridor approval, provider eligibility/capacity and complete pricing are separate gates.

## Current HAT dispatch automation boundary

The backend still enforces a safe but partially manual hub-assisted dispatch workflow:

1. An accepted quote creates the delivery-leg plan.
2. Each hub-assisted leg must pass operational readiness assessment.
3. An ADMIN must select the executor and vehicle and persist an immutable per-leg execution snapshot.
4. ADMIN, or an explicitly authorized hub operator with active `canDispatch` membership, may request matching only after that snapshot exists.
5. Driver acceptance commits the assignment. Assignment is not custody; pickup, hub intake/release and final recipient verification remain separate transitions.

**Not implemented yet:**

- Automatic HAT executor/vehicle selection.
- Automatic routine dispatch initiation after readiness.
- Complete offer-expiry, retry and reassignment orchestration for HAT.
- Exception-only Admin operations; routine executor selection still requires Admin action.

The target is system-orchestrated routine dispatch with Admin policy configuration and exception handling. Do not remove the immutable executor-snapshot gate until automated selection provides equivalent auditability, deterministic eligibility, idempotency and concurrency safety.

The HAT-DSP-01 source-audited policy and state-machine contract is documented in [HAT-DSP-01](hat-dispatch-automation-policy.md). HAT-DSP-02 automated executor selection is under review in backend PR #286; GitHub Actions checks remain unavailable due to the repository billing issue, so implementation tests and Prisma validation are not verified. DSP-02 does not initiate dispatch. Remaining slices are DSP-03 dispatch orchestration, DSP-04 expiry/retry/reassignment, DSP-05 exception operations/observability, and DSP-06 end-to-end verification.

## Other remaining backend acceptance and implementation work

- DRV-04D–DRV-04F lifecycle integration, concurrency/replay coverage, hub-custody interaction and final API/frontend contract closeout remain separate work unless later evidence closes them.
- HAT-08 operational acceptance, ER-05 live staging acceptance, and DRV-05C/D2B cross-role recovery acceptance remain staging-dependent.
- Additional HAT-10C earning sources must not be inferred from the custody-specific C3E implementation. Qualifying-service, beneficiary and duplicate-entitlement rules must be explicit for every additional assessment source.
- SFW-05–SFW-07 remain as listed above.
- Google Maps server integration exists, but `MAPS_PROVIDER` defaults to disabled. Google Cloud API enablement, server-side key configuration, restrictions and end-to-end staging behavior must be verified separately.
- Frontend role-separated acceptance, deployment configuration, browser/mobile behavior and customer-to-recipient operational journeys remain release gates.

## Runtime and financial safety boundaries

- The API, transactional-email outbox worker and unpaid-assignment expiry worker run in one Node process using the shared Prisma client. Current Render deployment model: one Web Service with `npm start`; no separate worker service is required.
- Payment initialization remains hard-disabled. Do not enable checkout or configure live payment credentials without explicit approval.
- Refund provider submission remains independently gated.
- Partner payables, hub earnings assessments and settlement/reconciliation records are internal accounting records. They do not initiate external transfers.
- Driver payouts and partner remittances remain inactive.
- Accepted quote snapshots, internal execution costs, partner identities and private operational data must not leak into customer-facing responses.

## Verification boundary

This audit used default-branch documentation, recent commits, pull-request merge metadata and associated GitHub Actions runs for the cited PRs. It did not execute the application, inspect deployed environment values, run migrations against staging/production, or perform authenticated browser journeys. Those items remain **Not verified** until recorded with direct evidence.
