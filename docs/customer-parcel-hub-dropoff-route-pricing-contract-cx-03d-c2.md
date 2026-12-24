# CX-03D-C2 — Sender hub-drop-off route and pricing contract

Status: implementation contract / not yet customer-bookable  
Scope: sender `HUB_DROP_OFF` only. Recipient `HUB_COLLECTION` remains unavailable and is not part of this phase.

## 1. Objective

Allow a sender to choose an eligible public parcel hub as the parcel's physical origin, then obtain and accept a quote whose route, customer charges, dispatch legs and custody records all begin at that exact hub.

This is not a pickup-instruction flag. It changes the priced origin and removes sender-address collection from the operational route.

The existing address-to-address journey remains the default and must remain behaviourally unchanged.

## 2. Existing implementation constraints verified on main

- `createParcelBookingSchema` is strict and currently accepts neither sender handoff mode nor a sender hub ID.
- `ParcelBooking` persists `senderHandoffMode` and `senderHubPointId` (CX-03D-A).
- `parcel-handoff-eligibility.js` validates the selected hub in a transaction (CX-03D-B), but is not yet wired into public booking/quote flow.
- Standard sender-to-hub custody intake now checks that the booking selected `HUB_DROP_OFF`, that the intake hub equals `senderHubPointId`, and that the delivery leg's `originHubPointId` is that same hub (CX-03D-C1).
- `resolveDeliveryRoute` currently returns an empty `LOCAL_DIRECT` route for same-State routes. The plan creator then synthesizes one address-origin `LOCAL_PICKUP` leg.
- Cross-State `HUB_ASSISTED` currently plans `LOCAL_PICKUP → INTERSTATE_TRANSPORT → FINAL_MILE`.
- The operational tariff assessor currently accepts only `HUB_ASSISTED` routes with one `LOCAL_PICKUP`, one or more `INTERSTATE_TRANSPORT` legs, and one `FINAL_MILE`. It prices each leg independently using local-zone/LGA and hub-pair tariff scopes.
- Driver dispatch supports `LOCAL_PICKUP` and `FINAL_MILE`; hub-origin dispatch requires the leg's origin hub and an active hub operator with dispatch permission. Interstate transport follows its separate partner execution path.
- Quote acceptance re-resolves the route and compares its persisted route snapshot before creating delivery legs. This is the correct fail-closed seam for revalidating the selected hub and route topology.

## 3. Target route topology

### 3.1 Same-State sender hub drop-off

Proposed route mode: `HUB_DROP_OFF_DIRECT`.

One local driver leg:

| Sequence | Leg type | Origin | Destination |
|---|---|---|---|
| 1 | `FINAL_MILE` | Exact selected sender hub | Recipient address |

There is no sender-address `LOCAL_PICKUP` leg. The selected hub is the custody origin. The local driver leg must be dispatchable from the hub and must use the destination service zone / canonical endpoint tariff locator consistently.

### 3.2 Cross-State sender hub drop-off

Proposed route mode: `HUB_DROP_OFF_HUB_ASSISTED`.

| Sequence | Leg type | Origin | Destination |
|---|---|---|---|
| 1 | `INTERSTATE_TRANSPORT` | Exact selected sender hub | Eligible destination hub |
| 2 | `FINAL_MILE` | Destination hub | Recipient address |

There is no sender-address `LOCAL_PICKUP` leg. The destination hub may be selected by the route planner, but must be pinned in the quote snapshot and revalidated at acceptance. The planner must not silently substitute a different origin hub.

The destination hub's configured capacity is not a live reservation and must not be represented as one.

### 3.3 Address pickup

Existing `LOCAL_DIRECT`, `HUB_ASSISTED`, and `END_TO_END` behaviour remains unchanged for `ADDRESS_PICKUP`. Existing quotes must not be reinterpreted using the new route modes.

## 4. Booking contract

- Default `senderHandoffMode` is `ADDRESS_PICKUP`.
- `HUB_DROP_OFF` requires exactly one non-empty `senderHubPointId`.
- `ADDRESS_PICKUP` forbids `senderHubPointId`.
- Recipient mode remains `DOORSTEP_DELIVERY`; no recipient hub ID is accepted in this release.
- The selected hub must be checked through `assertEligibleParcelHandoffHub` (or its current exported equivalent) inside the same serializable transaction as the booking/quote operation.
- Eligibility must include active status, discoverability, parcel service availability, `acceptsDropOff`, temporary availability, verification, exact State/LGA/service-zone alignment and acceptance of every declared package category.
- Public hub discovery is a directory, not authorization. Never trust a client-supplied hub name, address, service zone, coordinates or capability flags.
- If the current booking is already created as `ADDRESS_PICKUP`, do not mutate it implicitly. Any draft update/requote semantics must be explicit, ownership-checked and idempotent.

## 5. Quote and acceptance invariants

The immutable quote snapshot must include:
- sender handoff mode;
- selected sender hub ID and server-resolved public identity;
- route mode and route-plan version;
- exact ordered legs, leg types, service zones, hub IDs and endpoint coordinates;
- package facts and the tariff identifiers/versions/rates used for every charge;
- canonical geographic resolution evidence where applicable.

At quote assessment and again at acceptance:
1. Revalidate the exact selected origin hub using the transaction-scoped eligibility helper.
2. Resolve the route from the selected hub; do not resolve from the sender's street address.
3. Revalidate any planner-selected destination hub and the directed route/tariff availability.
4. Recalculate every applicable leg tariff and compare the resulting route and charge snapshot with the offered quote.
5. Reject with a stable conflict code if the selected hub, destination hub, endpoint serviceability, route topology, tariff availability or tariff version changed.
6. Never silently replace the sender-selected hub or fall back to address pickup / partner pricing / a different tariff scope.

The accepted quote must create exactly the legs described by its validated snapshot. Payment must not be enabled for an unsupported or unpriced route.

## 6. Tariff semantics

- A sender hub drop-off does not incur a sender-address collection charge.
- Same-State hub-origin delivery needs an explicit tariff for the hub-origin local driver leg. The implementation must use the existing supported tariff scope only if its locator semantics genuinely describe that leg; do not relabel a hub-origin leg as sender pickup.
- Cross-State pricing requires the hub-pair interstate tariff and the destination local-delivery tariff. Missing either tariff/availability means no quote.
- Customer charge, platform charge and driver/partner execution cost remain separate concepts. Do not infer driver payout from customer-facing tariff fields.
- No implicit zero charge for an omitted leg; the leg is omitted from both route and charge assessment.
- No live capacity reservation is introduced in C2.

Before coding, inspect and test the tariff schema's allowed `scope` / `legType` combinations and the execution-readiness rules for the interstate leg. If the current tariff model cannot represent the proposed same-State hub-origin leg without semantic ambiguity, add a narrowly scoped tariff locator/enum migration with constraints and backfill safety; do not overload `LOCAL_PICKUP`.

## 7. Custody and dispatch

- Sender-to-hub intake is permitted only at the exact selected sender hub and against a delivery leg whose origin is that hub.
- The hub-to-driver or hub-to-partner custody transition must be explicitly confirmed before the parcel advances. Dispatching an offer is not proof of custody transfer.
- The cross-State interstate leg must retain its existing partner execution and operational review requirements.
- The destination hub-to-driver final-mile handover must use the existing custody lifecycle with the exact destination hub.
- No sender drop-off route may become dispatchable while its sender-hub intake is missing.
- Do not use the recovery intake endpoint as the normal sender drop-off path.

## 8. Required automated tests

### Booking and eligibility
- default address pickup remains unchanged;
- valid selected hub accepted;
- missing hub, unexpected hub for address pickup, inactive/undiscoverable/unverified hub, unavailable hub, wrong State/LGA/zone, unsupported parcel category and disabled parcel availability rejected;
- public discovery result alone does not bypass eligibility.

### Same-State route and pricing
- route has exactly one hub-origin `FINAL_MILE` leg;
- no `LOCAL_PICKUP` leg or sender-address collection tariff;
- missing local tariff/availability returns no quote;
- accepted quote creates exactly the snapshotted leg;
- driver dispatch uses the selected hub as origin and requires hub dispatch authority;
- sender intake at another hub is rejected.

### Cross-State route and pricing
- route begins at the exact selected origin hub;
- destination hub is eligible and pinned;
- exact ordered `INTERSTATE_TRANSPORT → FINAL_MILE` legs;
- missing hub-pair or destination local tariff/availability returns no quote;
- partner execution/readiness checks remain enforced;
- changed destination hub, origin hub, route availability or tariff causes acceptance conflict.

### Regression and safety
- address-to-address quotes and accepted plans remain byte-for-byte topology compatible;
- no customer hub collection or OTP behaviour is exposed;
- no silent fallback to address pickup, legacy partner rates or a different hub;
- quote idempotency, expiry, concurrent acceptance and payment-state rules remain intact.

## 9. Delivery sequencing

1. Confirm tariff schema constraints and execution-readiness contract for hub-origin local and interstate legs.
2. Implement planner and tariff assessor support with isolated unit tests.
3. Wire strict booking input and transaction-scoped hub eligibility; preserve address-pickup defaults.
4. Persist and compare the complete quote snapshot at assessment and acceptance.
5. Wire custody and dispatch lifecycle invariants for both topologies.
6. Run backend regression, Prisma/PostgreSQL migration validation and route/tariff/custody integration tests.
7. Only after backend merge and verified contract, expose the sender hub-drop-off control in the customer frontend.

C2 is not complete until all seven steps pass. The customer UI must keep hub drop-off unavailable until then.

## 10. Explicit non-goals

- Recipient hub collection, recipient OTP, SMS delivery or accountless recipient authorization.
- Live hub capacity reservation.
- Customer-selected destination hub.
- Changes to address-to-address route pricing.
- Production data changes or production migration execution as part of source implementation.
