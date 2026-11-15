# HAT-10B — Partner hub-service tariff and agreement snapshot design

**Status:** Design and contract definition only. No Prisma schema, runtime, API, migration, tariff publication, earning assessment, collection or settlement changes are authorized by this phase.

**Prerequisites:** HAT-10A is merged. HAT-10A locks the commercial policy: partner entitlements are distinct from customer charges; the sender is not separately charged for intermediate multi-leg storage; eligible gross partner earnings attract a 5% commission under the agreement; direct hub collection accrues commission into a periodically reconciled partner account.

## 1. Objective

Define a typed, versioned tariff contract for partner-operated hub services:
- receiving accepted parcels/packages;
- custody entitlement for qualifying custody intervals;
- hub-operated driver assignment/dispatch coordination.

The contract must be separate from directed transport pricing. It must snapshot the exact agreement, rate-card version, rate row, service unit, amount, currency, effective period and hub/partner beneficiary used for a later earning assessment.

This phase does not create the earning assessment or financial records. It defines the commercial inputs that HAT-10C will consume.

## 2. Existing model boundary

Source inspection on `main` confirms:

- `PartnerAgreement` has status, currency, effective dates and a JSON `custodyClaimsTerms` field.
- `PartnerRateCard` is versioned under a `PartnerAgreement` and currently owns `PartnerRate` rows.
- `PartnerRate` describes directed origin/destination service-zone transport rates, parcel category, weight/dimension constraints and `transportChargeMinor`.
- Existing Admin APIs create/publish agreement rate cards and route rates. Published route rate cards are immutable and a new version is required for changes.
- `HubPoint.partnerId` is optional. A hub location is not itself the legal beneficiary.
- `HubIntakeRecord` supplies booking, delivery-leg, hub, receiver, measured package data, received timestamp and optional release timestamp. It is operational evidence, not a tariff or financial record.
- `PartnerPayable` is assignment-scoped to `PartnerDeliveryAssignment`; it is not a generic hub-service payable.
- `PlatformOperationalTariff` is a platform/customer operational tariff and includes customer/platform charge components. It must not be reused as a partner entitlement tariff.

**Decision:** do not add receiving, custody or hub-assignment rates to `PartnerRate`, and do not overload `custodyClaimsTerms` with untyped money values. A separately typed partner hub-service rate-card domain is required.

## 3. Proposed domain model (design only)

The preferred shape is:

### 3.1 PartnerHubServiceRateCard

A versioned card owned by one `PartnerAgreement`.

Required attributes:
- stable ID;
- `agreementId`;
- monotonically increasing `version` within the agreement;
- lifecycle status: DRAFT, ACTIVE, RETIRED;
- currency (must match the agreement currency);
- effective-from and optional effective-until timestamps;
- created/published timestamps and actor/reason audit references;
- immutable published contents.

A new card version is created for any rate change. Published cards and their rows are never edited or deleted. Publishing a new version retires the prior active version for that agreement using the same audited lifecycle discipline as existing partner route-rate cards.

Do not allow overlapping active hub-service card effective periods within one agreement. Agreement effective dates bound card effective dates. A card cannot be used outside the agreement's effective interval or while the agreement/partner/hub is ineligible.

### 3.2 PartnerHubServiceRate

A typed row within a DRAFT card.

Required attributes:
- rate-card ID;
- service category enum;
- service unit enum;
- positive `unitAmountMinor` as integer minor units;
- currency inherited from the card or redundantly snapshotted with a database equality invariant;
- optional hub scope (partner-wide or one exact hub);
- parcel category and optional package-weight band where the contracted service varies by package;
- effective constraints inherited from the card, not independently mutable after publication;
- active/retired row state only if row-level retirement is needed before card publication; otherwise card publication controls row availability.

Proposed enums:

`PartnerHubServiceCategory`
- `RECEIVING`
- `CUSTODY`
- `DRIVER_ASSIGNMENT`

`PartnerHubServiceUnit`
- `PER_ACCEPTED_PACKAGE`
- `PER_CUSTODY_INTERVAL_PACKAGE`
- `PER_QUALIFYING_ASSIGNMENT`

Do not add a generic free-form service name or arbitrary JSON pricing formula. New earning categories require an explicit enum/domain review and a migration.

### 3.3 Hub scope and rate resolution

A rate may be scoped to:
- the partner under the agreement (partner-wide); or
- one exact `HubPoint` operated by that partner.

A hub-specific row is more specific than a partner-wide row. Resolution must be deterministic:
1. verify active partner, active hub, hub ownership by that partner, active agreement and active published service rate card at the source-event time;
2. find rows matching service category, unit, currency, package category and any configured weight band;
3. prefer one exact hub-specific match;
4. otherwise use one partner-wide match;
5. if the winning specificity has zero or multiple matches, fail closed; never select the cheapest row, combine rows, or fall back to another partner/agreement/currency.

A hub-specific row for a hub not owned by the agreement's partner is invalid. Changing `HubPoint.partnerId` must not change historical snapshots.

The same agreement cannot contain two simultaneously applicable rows at the same specificity for the same service, unit, currency, package selector and effective interval. Database constraints should enforce what is expressible; transactional validation must protect interval overlap and specificity ambiguity.

## 4. Service units and recommended commercial semantics

Rate units must represent a completed service, not an API call, retry or arbitrary status update.

| Category | Recommended unit | Earning evidence | Duplicate/abuse control |
|---|---|---|---|
| Receiving | `PER_ACCEPTED_PACKAGE` | Confirmed intake tied to booking, leg, hub, receiver and package attribution | One earning per accepted package/intake event; idempotent source identity |
| Custody | `PER_CUSTODY_INTERVAL_PACKAGE` | Complete, valid custody interval for a package at one hub, with matching intake and release/handover | One entitlement per qualifying interval; no daily accrual by default |
| Driver assignment | `PER_QUALIFYING_ASSIGNMENT` | Hub-originated assignment committed for a delivery leg and satisfying the agreement's completion rule | One earning for the qualifying assignment; retries/offers/rejected assignments are not billable |

### 4.1 Receiving

The default unit is per accepted package, not per booking or intake API call. The source must prove which packages were accepted. If the current intake record only provides booking-level measurements and cannot establish package identity, a per-package tariff cannot be assessed until the operational source model provides package-level attribution. Never multiply a booking-level intake event by the package count as a guess.

The agreement must state whether a partial intake creates entitlement for only accepted packages. Rejected packages do not earn receiving entitlement.

### 4.2 Custody

**Recommended default: one custody entitlement per completed custody interval per package, not one fee per calendar day.**

A custody interval begins when the partner hub accepts custody and ends when the parcel is formally handed to the next authorized custodian or otherwise released through a valid terminal disposition. The earning is assessed once, after the interval is complete and its source evidence is consistent.

Why this default:
- It compensates the partner for taking responsibility for the goods.
- It avoids unbounded daily entitlement growth from platform, carrier or recipient delays.
- It is compatible with the HAT-10A decision that intermediate multi-leg custody is partner-compensated but not separately charged to the sender.

The sender's multi-leg storage charge is always suppressed for an intermediate custody interval. The partner's custody entitlement remains valid and is incorporated into agreed multi-leg operational pricing/commercial funding.

If a commercial agreement genuinely requires time-based extended-storage compensation, it must be a separately approved rate unit and policy with:
- a defined free/contractual allowance;
- an explicit billable time increment and rounding rule;
- a maximum payable duration or amount;
- clear responsibility rules for platform-, carrier-, sender- and partner-caused delay;
- operational approval/evidence for exceptions;
- explicit statement whether the cost is borne by the platform, partner or another contracted party.

Do not silently convert the default custody unit into per-day accrual. Do not charge the sender for intermediate multi-leg storage through an extended-storage exception.

### 4.3 Hub driver assignment

The default unit is one qualifying hub assignment for one delivery leg. The assignment must be committed by an authorized hub actor and satisfy the contract's service completion rule. The recommended completion rule is a committed, valid assignment that is accepted/confirmed by the assigned driver or otherwise reaches the contractually specified handoff milestone. Merely creating an offer or trying to assign a driver is not sufficient.

A reassignment is not automatically a second earning. A second assignment fee is permitted only if the agreement explicitly identifies a distinct chargeable service and the source records the reason, prior assignment outcome and new qualifying assignment. Driver fare/payout remains separate and must never be folded into the hub assignment entitlement.

## 5. Agreement terms and rate-card governance

The agreement must make these commercial terms explicit and versioned:
- eligible hub-service categories;
- rate-card currency and effective dates;
- applicable partner-wide or hub-specific scope;
- service unit per category;
- receiving partial-intake treatment;
- custody interval definition and any approved extended-storage exception;
- hub assignment completion milestone and reassignment treatment;
- 5% commission applicability to the category (default eligible; any exclusion must be explicit);
- who bears platform-caused, partner-caused and carrier-caused exception costs;
- whether service entitlements are funded inside route/multi-leg operational pricing or by another named contracting party;
- customer platform fee remains separate and is not included in the partner entitlement rate;
- required evidence and approval authority.

The current agreement JSON `custodyClaimsTerms` may remain a legacy/read-compatible field during migration, but it is not the authoritative typed tariff source for HAT-10. No money, percentage or effective-date rule should be hidden in unvalidated JSON.

The 5% commission rate is governed by the HAT-10A agreement decision and must be snapshotted with the earning in HAT-10C. HAT-10B should not permit a rate-card editor to silently change the commission percentage. Any future negotiated commission exception requires a separately authorized agreement-level term and an explicit commercial decision; it must not be inferred from the service rate.

## 6. Tariff matching and deterministic calculation

A candidate row must match all applicable dimensions:
- exact agreement and active published service card;
- exact service category and service unit;
- exact currency;
- partner-wide or exact hub scope under the specificity rule;
- exact package category where configured;
- weight band where configured;
- effective timestamp within card and agreement windows.

Rules:
- Use event time (the authoritative service timestamp) to select the effective agreement/card/rate, not the later assessment time.
- Missing or ambiguous rate means no entitlement assessment; route to operational review.
- Never aggregate multiple rate rows to cover one service.
- Never choose the lowest rate as a fallback.
- Never fall back to a different partner, hub, currency, service category or route rate.
- All money uses integer minor units. No JavaScript floating-point arithmetic.
- If a rate is per package, multiply only by the number of packages proven by source evidence.
- If a rate is per qualifying assignment, multiply only by the number of distinct qualifying assignment events.
- If a rate is per custody interval package, multiply only by the number of packages in that verified interval.
- Rounding is irrelevant for a flat unit amount multiplied by integer units; any future percentage or fractional-unit tariff requires a separately specified deterministic rounding rule before implementation.

## 7. Snapshot contract for HAT-10C

Every future partner earning assessment must persist an immutable snapshot containing at least:

**Source event**
- source event type and stable source record identity;
- booking, delivery leg, hub and package identity where applicable;
- authoritative service event timestamp;
- source evidence/approval references and integrity identifiers.

**Beneficiary and contract**
- partner ID and legal beneficiary identity snapshot;
- hub ID and ownership/partner ID snapshot;
- agreement ID, reference and version/contract revision;
- agreement effective interval and currency;
- rate-card ID, version and published timestamp;
- rate-row ID and full matching dimensions;
- service category and unit.

**Calculation**
- unit amount in minor units;
- quantity and evidence basis;
- gross partner entitlement in minor units;
- currency;
- commission rate in basis points (500 by default), commission amount and rounding policy version;
- net partner amount as a derived display value, never as a replacement for gross entitlement.

The snapshot must remain understandable after the partner, hub, agreement or rate card changes. It must not depend on joining to a mutable current rate row to reconstruct a historical amount.

A snapshot is an assessment, not a payable, collection, commission remittance, ledger posting or settlement instruction.

## 8. Publication, change control and concurrency

The later implementation must preserve the existing audited Admin commercial workflow:
- ADMIN-only create/update/publish operations;
- DRAFT-only row edits;
- reason required for publish/retire and any agreement status change;
- actor-attributed audit event with before/after references;
- monotonically increasing version within agreement;
- published content immutable;
- transactional retirement of the previous active version and activation of the new version;
- reject overlapping effective periods and ambiguous row selectors;
- reject a card whose agreement, partner or applicable hub is inactive/suspended or whose effective window is invalid;
- concurrent publish attempts must produce one deterministic winner and no two active cards for the same agreement/effective time.

Do not change existing `PartnerRateCard` lifecycle semantics to implement hub-service rates. Reuse the governance principles, not the route-rate table or its meaning.

## 9. Required invariants

- Hub-service rates are not transport route rates.
- Platform customer tariffs are not partner entitlement rates.
- One active agreement and one unambiguous published service card/rate must govern an event.
- A physical hub is not a legal beneficiary; beneficiary is the verified contracting partner under the effective agreement.
- A hub-specific rate must belong to the partner operating that hub at the event time.
- Receiving is assessed only for accepted packages proven by source evidence.
- Custody is assessed once per qualifying completed custody interval/package by default.
- Intermediate multi-leg custody never creates a separate sender storage charge; it can still create partner entitlement.
- No unapproved per-day custody accrual or unbounded extended-storage entitlement.
- Hub assignment entitlement is separate from driver fare/payout.
- Commission is 5% of eligible gross entitlement under the agreement, separately snapshotted.
- A rate-card change never changes an already assessed earning.
- Missing/ambiguous rate or beneficiary fails closed.
- Replays/concurrent assessment are prevented by a source identity/idempotency constraint in HAT-10C.
- Published cards and earning snapshots are immutable; corrections use explicit superseding versions or compensating financial records, never edits.

## 10. HAT-10B scope and next work

HAT-10B defines the tariff domain and snapshot contract only.

| Slice | Scope | Explicitly excluded |
|---|---|---|
| HAT-10B | Typed partner hub-service rate-card and agreement snapshot design | No schema/API/runtime implementation or tariff publication |
| HAT-10C1 | Persist and govern typed partner hub-service rate cards and deterministic tariff resolution | No earning assessment or financial activation |
| HAT-10C2 | Add package-attributed receiving/custody evidence and a distinct hub-originated assignment event | No earning assessment or financial activation |
| HAT-10C3 | Verified source-event earning assessment and immutable gross entitlement records | No collection, commission remittance, payable, payout or settlement |
| HAT-10D | 5% commission subledger, partner remittance reconciliation and statements | No bank transfer or automatic account restriction |
| HAT-10E | Separate customer platform-fee assessment/disclosure and collection boundary | No live payment-provider calls |
| HAT-10F | Partner payable/settlement integration and balanced ledger design | No production settlement activation |

## 11. Explicit non-goals

This phase does not:
- modify Prisma schema, enums, indexes, constraints or migrations;
- add Admin endpoints or frontend commercial screens;
- publish or seed tariffs;
- assess partner earnings;
- create commission balances, partner payables, platform fees, payment attempts, refunds, ledger entries, payouts or settlement batches;
- call Paystack or any other provider;
- change payment/refund feature flags;
- deploy, migrate or operate staging/production;
- claim a particular provider supports marketplace split settlement, escrow or transfers;
- settle merchant-of-record, tax, processing-fee, refund/chargeback or revenue-recognition policy.

A successful documentation review or CI run is not evidence of provider eligibility, legal approval or production financial readiness.
