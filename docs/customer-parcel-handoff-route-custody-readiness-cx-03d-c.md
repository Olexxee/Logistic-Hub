# CX-03D-C — Route topology and custody readiness decision

**Status:** Historical source audit (2026-12-24), reconciled against current `main` on 2027-01-02. Sections 1–6 preserve the original design decision; §8 records the current implementation baseline.
**Original audited branch:** `main` at `414028c86705e96f90278ef77dbbb98c6cb994b4`
**Original date:** 2026-12-24
**Production impact of this document:** None. This reconciliation changes documentation only.

## 1. Decision

Do not wire the persisted handoff fields into the customer booking API yet. The eligibility helper from CX-03D-B is necessary but not sufficient. The remaining gap is not just route planning: each selected handoff changes the physical custody sequence and the set of executable legs.

The next implementation must be split into independently testable backend slices. Preserve the existing address-pickup → doorstep-delivery path as the compatibility baseline. Keep recipient hub collection unavailable and represented as a disabled, clearly labelled future capability in the customer UI.

## 2. Source-verified constraints

### 2.1 Driver dispatch is leg-type constrained

Source: `src/modules/delivery-legs/delivery-leg-dispatch.service.js`.

The dispatch service defines driver-eligible leg types as exactly:

- `LOCAL_PICKUP`
- `FINAL_MILE`

Driver eligibility, payout validation, matching and LGA coverage checks use these meanings. `INTERSTATE_TRANSPORT` is not a local driver leg. The existence of a delivery-leg enum value or a hub ID does not make a leg dispatchable.

**Consequence:** sender hub drop-off must not be represented by deleting a `LOCAL_PICKUP` leg and assuming the sender's parcel has entered hub custody. Recipient hub collection must not be represented by deleting `FINAL_MILE` and treating the parcel as released.

### 2.2 Local-direct plans are synthesized

Source: `src/modules/delivery-legs/delivery-plan.service.js`.

The route planner returns no legs for `LOCAL_DIRECT`. The delivery-plan service synthesizes one `LOCAL_PICKUP` leg from the sender address to the recipient address. This is the current same-State address-to-address behavior.

**Consequence:** same-State hub handoff requires an explicit topology and custody transition. It cannot be implemented safely as a cross-State-only special case or as a simple filter over the existing three-leg hub-assisted route.

### 2.3 Existing custody is authenticated and leg-bound

Sources:

- `src/modules/custody/custody.routes.js`
- `src/modules/custody/custody.service.js`
- `src/modules/custody/custody.repository.js`

The service validates custody parties against the booking and delivery leg. A hub can participate only when it is an active origin or destination hub on that leg; an acting hub operator must have active membership. Driver and transport-partner parties must be tied to the corresponding leg's assignment.

The existing hub-recovery/intake records are part of a driver-assignment recovery workflow. They are not, by themselves, a normal customer-originated sender drop-off intake contract. Reusing recovery as ordinary intake would conflate an exception workflow with the standard parcel lifecycle.

Recipient custody currently requires an active platform user with a verified phone matching the booking recipient phone. The booking draft stores recipient contact details but does not require a recipient user account. This blocks accountless recipient collection under the current authorization contract.

### 2.4 Booking schema is strict; the handoff columns are not yet public API

Sources:

- `src/modules/parcels/parcel-bookings.schemas.js`
- `src/modules/parcels/parcel-bookings.service.js`
- Prisma `ParcelBooking` model

The draft schema uses strict validation. The additive handoff columns from CX-03D-A currently have compatibility defaults, but the public draft schema and quote/acceptance lifecycle have not been wired to accept and enforce them. The CX-03D-B eligibility helper is transaction-scoped but is not proof that quote creation, quote acceptance, route snapshots, dispatch and custody are integrated.

Do not expose the new fields to clients until the full lifecycle is implemented. Persisted defaults alone do not create a usable handoff feature.

## 3. Handoff topology requirements

The following is the target customer intent matrix, not a statement that these routes are currently supported.

| Sender handoff | Recipient handoff | Required physical flow | Current status |
|---|---|---|---|
| Address pickup | Doorstep delivery | Sender address → local pickup → transport/route → final mile → recipient address | Existing compatibility path |
| Hub drop-off | Doorstep delivery | Sender presents parcel at selected origin hub; hub intake/custody is recorded; transport/route begins from that hub; final mile to recipient | Not implemented |
| Address pickup | Hub collection | Local pickup → transport/route → destination hub intake; recipient authorization and release at hub | Not available; recipient authorization unresolved |
| Hub drop-off | Hub collection | Sender hub intake → transport/route → destination hub intake; recipient authorization and release | Not available; recipient authorization unresolved |

The route planner must represent actual custody endpoints. A hub-to-hub movement needs explicit origin and destination hub identity on the transport leg. A sender's physical deposit at a hub is a separate intake event, not a driver pickup assignment. A recipient's collection is a separate release event, not merely the absence of a final-mile leg.

Same-State and cross-State flows both require explicit treatment. The implementation must not assume that all hub-to-hub routes need an interstate leg or that all local routes need a driver pickup leg.

## 4. Required backend sequence

### CX-03D-C1 — Standard sender hub intake contract

Before enabling `HUB_DROP_OFF`, implement a normal customer-originated hub intake path that:

1. Is bound to the booking and selected sender hub, with customer ownership and booking lifecycle checks.
2. Requires an eligible, active hub and an authorized active hub operator.
3. Verifies the parcel is expected at that hub and that the hub is the intended origin custody endpoint.
4. Records an auditable intake event and custody transition atomically; duplicate requests are idempotent.
5. Does not create a driver assignment or misuse a driver-recovery record.
6. Prevents quote acceptance/dispatch from advancing the parcel as though intake occurred before the required custody event.
7. Has explicit rejected/exception handling for wrong booking, wrong hub, ineligible package, already-intaken parcel, cancelled/expired booking and conflicting custody state.

The existing hub-recovery workflow may inform implementation patterns, but must remain semantically separate.

### CX-03D-C2 — Quote and route snapshot integration

Only after the intake contract and route topology are defined:

- Accept the handoff modes and paired hub IDs in the strict draft contract.
- Invoke the CX-03D-B eligibility policy inside the same transaction as quote assessment and quote acceptance.
- Include both customer handoff choices, selected hub identities, resolved route topology and relevant pricing inputs in the immutable quote snapshot.
- Revalidate the exact selected hubs and route at acceptance; fail closed if any material input changes. Never silently substitute another hub.
- Ensure pricing rules explicitly account for collection, hub handling and destination delivery charges. Existing quote charge columns are not evidence of a complete pricing rule.
- Create only legs that represent real movement and are executable under current dispatch/custody rules.
- Ensure an accepted quote cannot dispatch onward before required sender hub intake is recorded.

### CX-03D-C3 — Dispatch and custody integration

- Define state transitions for hub intake, hub-to-hub transfer, driver pickup, final-mile receipt and exceptions.
- Preserve the driver-dispatch invariant that local driver matching only applies to supported local driver legs.
- Establish which authenticated hub operator action advances each custody transition.
- Ensure custody parties are bound to the exact booking, leg, hub and assignment.
- Test idempotency, concurrent intake, conflicting handovers, cancellation, stale quotes and operational recovery.

### Recipient collection — separate future scope

Do not enable `HUB_COLLECTION` as part of C1/C2. The future accountless phone-bound one-time collection authorization proposal remains a design placeholder only. No OTP generation, SMS delivery, challenge persistence, verification endpoint, manual bypass or sender access to a recipient code is authorized by this phase.

Before recipient collection can be enabled, the authorization model must be separately approved and implemented with challenge scoping, expiry, attempt limits, resend limits, atomic consumption, operator authorization, audit records and failure handling. It must integrate with the custody release transition. A UI-only disabled placeholder is the correct current behavior.

## 5. Acceptance tests required before customer exposure

At minimum:

- Existing address-to-address same-State and cross-State bookings remain behaviorally unchanged.
- Each supported handoff combination produces the expected route snapshot and no phantom driver legs.
- Sender drop-off cannot be selected without a valid eligible hub.
- A sender cannot intake a booking at a different hub or another sender's booking.
- Intake is idempotent and safe under concurrent duplicate submissions.
- Quote acceptance revalidates the selected hub, handoff intent, package eligibility, route topology and price.
- A hub becoming inactive/unavailable after quote assessment causes acceptance to fail closed.
- Dispatch cannot proceed before required intake/custody state.
- No accountless recipient collection succeeds under the current recipient-user custody policy.
- Recipient collection remains absent from actionable API/UI paths until its separately approved authorization implementation exists.

## 6. Scope boundary and next execution step

This document is a source-backed design gate, not a code implementation. It does not authorize a production migration or activate any hub or service area.

The next code PR should be limited to **CX-03D-C1: standard sender hub intake contract**, after the precise existing hub-intake and custody state transitions are mapped in tests and service code. Do not combine this with quote API exposure, route planner rewrites, recipient collection or frontend controls. After C1 is merged and verified, proceed to C2, then C3. Keep the address-to-address path intact throughout.


## 7. CX-03D-C1 implementation — sender hub intake route binding

**Historical implementation status at the time this section was written:** Code and focused tests added; CI review was pending at that time. See §8 for the current `main` source reconciliation.
**Scope:** Custody guard hardening only. The public booking API and route planner remain unchanged.

The existing custody flow already supports a sender-initiated handover to a hub and, after hub confirmation, creates a measured hub intake record with capacity checks, package attribution, custody interval evidence and audit events. C1 therefore reuses this lifecycle rather than creating a second intake subsystem.

The implementation now requires a sender-to-hub handover to satisfy all three conditions:

1. The booking's persisted `senderHandoffMode` is `HUB_DROP_OFF`.
2. The receiving hub exactly matches the booking's persisted `senderHubPointId`.
3. The receiving hub is the delivery leg's `originHubPointId`, never merely its destination hub.

The same invariant is checked again when the hub confirms receipt, before an intake record is created. The custody repository now loads the booking's handoff fields in its leg context. Tests cover missing handoff selection, attempting to deposit at a destination hub, and the valid selected-origin-hub path.

This closes a custody authorization gap but does **not** yet make sender hub drop-off customer-bookable: the public draft API does not accept the handoff selection and quote/route planning does not yet create the required selected-hub-origin leg. Those remain C2 scope. No new endpoint, schema migration, production data mutation or frontend control is included in C1.


## 8. Current-source reconciliation — 2027-01-02

This section supersedes outdated implementation-status statements in §§1–7 where they conflict with the current `main` source. The earlier sections remain as the dated design and audit record.

### 8.1 Sender hub drop-off is now wired beyond the original C1 guard

Current source inspected:

- `src/modules/parcels/parcel-bookings.schemas.js`
- `src/modules/parcels/parcel-bookings.service.js`
- `src/modules/parcels/parcel-handoff-eligibility.js`
- `src/modules/delivery-legs/delivery-route-planner.js`
- `src/modules/custody/custody.service.js`

The current strict booking schema accepts `senderHandoffMode` and `senderHubPointId`, with the paired-field invariant enforced. Booking creation and draft update invoke transaction-scoped hub eligibility validation for `HUB_DROP_OFF`. The route planner has sender-specific `HUB_DROP_OFF_DIRECT` and `HUB_DROP_OFF_HUB_ASSISTED` route paths and pins the selected origin hub in its route snapshot.

The custody guard requires the booking's persisted sender mode to be `HUB_DROP_OFF`, the receiving hub to match the persisted `senderHubPointId`, and the receiving hub to be the delivery leg's origin hub. This preserves the distinction between a physical hub intake and a driver pickup assignment.

Therefore, the older statement in §7 that the public draft API does not accept sender handoff selection is no longer current. The original C1 custody guard and subsequent sender booking/route integration are present in current source.

### 8.2 Sender customer UI exists in a compatibility surface

The current `logistic-frontend` source contains a customer booking compatibility surface:

- `src/features/parcel-bookings/pages/NewBookingPage.tsx` exposes address pickup and sender hub drop-off choices.
- It calls `src/features/customer/api/hub-discovery.api.ts` to discover hubs by sender State/LGA.
- It filters hubs by `acceptsDropOff` and all selected package categories.
- It persists the selected sender handoff mode and hub through the booking create/update contract.

This supersedes the older statement that the customer form has no customer-visible sender hub discovery. The target Customer repository `logistichub` also contains a sender hub drop-off implementation: `src/features/customer/deliveries/sender-hub-dropoff-selector.tsx` uses `customer-hub-discovery.api.ts`, `parcel-draft-form.tsx` exposes the sender choice, and `use-parcel-draft-creation.ts` persists the selected hub. `e2e/parcel-hub-dropoff.spec.ts` covers hub filtering and draft persistence. Therefore sender drop-off is represented in both the compatibility surface and the target Customer application. The target Customer API inspected here exposes draft creation; draft-edit parity is not established by this evidence.

### 8.3 Recipient collection remains unimplemented

The current public booking schema and both inspected customer booking API types still do not expose `recipientHandoffMode` or `recipientHubPointId`. The target Customer form does not expose recipient hub selection. The route planner has sender hub-drop-off paths, but no complete recipient hub-collection topology has been verified.

The existing `validateParcelHandoffHubEligibility()` helper already accepts both sender and recipient handoff modes, and `test/parcel-handoff-eligibility.test.js` covers a combined sender-origin/recipient-destination hub lookup plus unavailable recipient-hub rejection. This is reusable eligibility logic, not an end-to-end recipient feature: `customer-shipment-quotes.service.js` currently calls the helper through `validateSenderHandoffSelection()` with recipient mode fixed to `DOORSTEP_DELIVERY`, and the quote route snapshot currently pins sender handoff fields only.

The following remain separate requirements:

1. Recipient handoff selection and selected destination-hub persistence.
2. Same-State and cross-State route planning for destination hub collection.
3. Quote snapshot, pricing and acceptance revalidation for the selected destination hub.
4. Dispatch compatibility when no recipient final-mile driver leg is required.
5. Hub intake/readiness and accountless recipient authorization.
6. Atomic recipient release and custody recording.

Do not expose recipient collection as a bookable customer option until the complete Phase 1 route/quote/execution contract is implemented. Accountless authorization and release remain Phase 2 and must not be conflated with Phase 1 route selection.

### 8.4 Current next implementation boundary

The next backend implementation should focus on the recipient side of the handoff contract, using the current sender path as the compatibility reference. Before adding public fields, map and test the exact quote snapshot, route planner, dispatch, hub intake and custody transition points. Avoid a broad route-planner rewrite or a schema migration unless the audited database contract proves one is necessary.

This source reconciliation does not establish production database migration parity or authenticated production acceptance. Verify the actual target database schema and migration ledger before any production migration or deployment that depends on recipient fields.
