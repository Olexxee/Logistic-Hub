# Customer parcel handoff contract audit — CX-03D

**Status:** Historical source audit (2026-12-24), reconciled against current `main` on 2027-01-02. See §15 for authoritative current-source findings. Earlier statements in §§1–14 describe the 2026-12-24 snapshot and must not be read as current implementation status.
**Audited branch:** `main`
**Audit date:** 2026-12-24
**Scope:** Booking-bound sender handoff and recipient handoff choices, hub eligibility, quote integrity, route topology, dispatch actionability and custody.

## 1. Executive finding

The backend supports public hub discovery and automatic hub-assisted routing, but it does not support customer-selected hub handoffs as part of a parcel booking.

Adding hub selection only to the customer frontend would create a false promise: the selected hub would not be persisted on the booking, used by route planning, included in pricing, or revalidated at quote acceptance. The next implementation must therefore be backend-first.

The target customer decisions are:

- Sender handoff: `ADDRESS_PICKUP` or `HUB_DROP_OFF`.
- Recipient handoff: `DOORSTEP_DELIVERY` or `HUB_COLLECTION`.

These are customer-facing intent values. They must not be confused with internal route modes, delivery-leg types, hub executor selection, or partner assignment.

## 2. Source-verified current contract

### 2.1 Parcel draft

Files:
- `src/modules/parcels/parcel-bookings.schemas.js`
- `src/modules/parcels/parcel-bookings.service.js`
- `src/modules/parcels/parcel-bookings.repository.js`
- `prisma/schema.prisma` — `ParcelBooking`

The strict draft schema accepts:
- pickup and destination address strings and coordinates;
- optional paired pickup/destination State and LGA IDs;
- sender/recipient instructions and recipient contact;
- package facts and handling instructions.

It does not accept sender/recipient handoff modes or selected hub IDs. Unknown fields are rejected. Draft creation resolves service zones and canonical endpoint identity inside a serializable transaction, then stores a `DRAFT`. It does not create delivery legs.

### 2.2 Hub discovery

Files:
- `src/modules/hub-points/hub-points.schemas.js`
- `src/modules/hub-points/hub-points.service.js`
- `src/modules/hub-points/hub-points.routes.js`
- Prisma models `HubPoint` and `HubPublicService`

The public `GET /api/v1/hub-points/discover` contract returns discoverable active parcel hubs and public flags:
- `acceptsDropOff`
- `supportsCollection`
- public instructions/notices
- accepted parcel types, location and State/LGA context.

Discovery checks active hub status, discoverability, at least one enabled public action, effective parcel availability on the service zone, temporary unavailability and verified partner status when the hub is partner-owned.

Important limitations:
- Discovery is read-only. It does not reserve a hub, bind a hub to a booking or guarantee capacity.
- The query is not package-specific: accepted parcel categories are returned, not used to prove a particular booking's package eligibility.
- `capacityConfig.maxParcels` is configured capacity, not live available capacity or a reservation.
- The public discovery predicate is not the same as the route planner's operational eligibility predicate. In particular, the automatic planner requires `operatorVerificationStatus = VERIFIED`; public discovery does not make that same check for every hub.
- Public flags alone do not prove that the corresponding intake, custody and release workflow is operationally ready.

Therefore, the booking-time validator must use a dedicated, explicit eligibility policy; it must not treat a successful discovery result as a durable authorization.

### 2.3 Automatic route planning

File: `src/modules/delivery-legs/delivery-route-planner.js`

Current route modes:
- `LOCAL_DIRECT` for same-State routes;
- `HUB_ASSISTED` for qualifying cross-State routes when the planner finds an eligible hub pair;
- `END_TO_END` otherwise.

The automatic `HUB_ASSISTED` topology is fixed to:
1. `LOCAL_PICKUP`: sender address → origin hub;
2. `INTERSTATE_TRANSPORT`: origin hub → destination hub;
3. `FINAL_MILE`: destination hub → recipient address.

The planner selects its own hub pair using service-zone membership, active hub status, verified hub operator, accepted parcel categories and configured `capacityConfig.maxParcels`. It does not accept customer-selected hub IDs and does not use `acceptsDropOff` or `supportsCollection` to establish customer intent.

A persisted `HUB_ASSISTED` route snapshot is pinned and revalidated at acceptance. The resolver verifies the three-leg topology and rechecks that both hubs remain active, verified, in the expected zones and eligible for the package facts. This is a useful integrity mechanism to extend, not bypass.

### 2.4 Quote lifecycle and acceptance

File: `src/modules/parcels/customer-shipment-quotes.service.js`

- Quote creation resolves zones and route inside a serializable transaction.
- A new assessment supersedes previously offered quotes.
- Quote options persist a route snapshot and pricing/input snapshot.
- Acceptance re-resolves the route, compares the stored route snapshot and revalidates the source-specific price, availability, package and agreement facts.
- The accepted quote is then used to create delivery legs in the same transaction.

The acceptance comparison currently compares the automatically resolved route with the stored snapshot. It cannot validate customer handoff intent or selected hub identity because neither is part of the draft/quote contract.

The `ShipmentQuote` model already contains `collectionChargeMinor`, `hubHandlingChargeMinor` and `destinationDeliveryChargeMinor`, in addition to transport/platform/other charges. Their existence does not prove that customer-selected handoff combinations are priced correctly. Each charge must be traced to an actual tariff/assessment rule before it is reused.

### 2.5 Delivery plan and dispatch

Files:
- `src/modules/delivery-legs/delivery-plan.service.js`
- `src/modules/delivery-legs/delivery-leg-dispatch.service.js`
- `src/modules/delivery-legs/delivery-leg-dispatch.routes.js`

The delivery-plan service creates legs from the accepted quote's route snapshot. Existing customer dispatch is guarded by booking ownership/payment state, leg readiness, pricing snapshot, active route/service availability and executor authority.

Local driver assignment is limited to `LOCAL_PICKUP` and `FINAL_MILE`. A hub-assisted operational leg can require an immutable administrator-selected execution snapshot and hub/admin dispatch authority. A customer UI must not infer requestability from leg type alone.

The existing `POST /api/v1/delivery-legs/:legId/request-matching` acts on an existing leg. It is not a generic pre-booking pickup endpoint and must not create a duplicate parcel booking.


### 2.6 Existing custody and hub-intake operations

Files:
- `src/modules/custody/custody.routes.js`
- `src/modules/custody/custody.service.js`
- `src/modules/custody/custody.repository.js`

The backend already has durable custody handovers and hub-intake operations. Authenticated custody routes include:
- `POST /api/v1/custody/handovers` and `POST /api/v1/custody/handovers/:handoverId/decision`;
- hub-operator `POST /api/v1/hub-operations/handovers` and its decision endpoint;
- hub intake and handover read endpoints for hub operations.

These operations are party- and leg-bound. A hub can only act as a custody party when it is an active origin/destination hub on the delivery leg, and an acting hub operator must have active membership. Driver and transport-partner parties must be tied to the leg's active assignment. This means the route must create the correct hub-bound leg endpoints before custody operations can be used.

Recipient identity is a material product constraint: the current custody service validates a `RECIPIENT` party against an active user account with a verified phone matching the booking recipient phone. The customer booking draft currently accepts recipient name/phone but does not require or persist a recipient user ID. Therefore, recipient hub collection cannot be treated as a simple public hub pickup code flow. CX-03D must decide whether collection requires recipient account onboarding/phone verification or a separate secure one-time collection authorization model. Do not bypass the current custody-party checks or expose a recipient's private account details to the sender.

Hub intake/release records and custody handovers are distinct persisted events. The implementation must connect customer-selected hub handoffs to those existing custody transitions and ensure the selected hub is an origin/destination hub on the relevant leg. A public capability flag is not a substitute for the custody workflow.

## 3. Required target booking contract

The booking must persist both intent and selected hub references. Candidate shape for review:

| Field | Values / semantics |
|---|---|
| `senderHandoffMode` | `ADDRESS_PICKUP` or `HUB_DROP_OFF` |
| `senderHubPointId` | Required only for `HUB_DROP_OFF`; otherwise null |
| `recipientHandoffMode` | `DOORSTEP_DELIVERY` or `HUB_COLLECTION` |
| `recipientHubPointId` | Required only for `HUB_COLLECTION`; otherwise null |

Compatibility defaults should preserve the existing address-to-address flow for old clients and existing bookings. The migration must be additive and must not reinterpret historical records. The final field names/defaults require a schema and API review before implementation.

Strict validation invariants:
- `HUB_DROP_OFF` requires exactly one sender hub ID; other sender mode requires it to be null.
- `HUB_COLLECTION` requires exactly one recipient hub ID; other recipient mode requires it to be null.
- The sender and recipient hub IDs must not be accepted as untrusted zone hints.
- The hub's persisted service zone and canonical State/LGA context must be checked against the corresponding booking endpoint.
- A hub selected for both roles, if ever allowed, must pass both role-specific capability checks independently.
- Customer ownership and booking lifecycle checks remain unchanged.

## 4. Hub eligibility and revalidation policy

Create one backend-owned eligibility policy used by quote creation and quote acceptance. It should validate the selected hub in the same transaction as the booking/quote operation.

At minimum:
1. Hub exists and is `ACTIVE`.
2. Hub is in active service geography and its service zone has effective `PARCEL_DELIVERY` availability.
3. Hub has a current `HubPublicService` record for `PARCEL_DELIVERY`, `isDiscoverable = true`, and the exact role capability required:
   - sender drop-off → `acceptsDropOff = true`;
   - recipient collection → `supportsCollection = true`.
4. The public service is not currently unavailable under its time window.
5. The selected hub accepts every package category in the booking.
6. Partner-owned hubs require the partner to remain active and verified.
7. Operator verification and custody/intake operational readiness must be explicitly decided and enforced. Do not silently inherit the weaker public discovery predicate.
8. The hub's service zone and canonical administrative location must match the selected booking endpoint under the agreed location policy.

Do not claim live capacity. If capacity is required as a hard admission gate, the platform needs an atomic reservation/consumption model with concurrency protection and expiry/release semantics. A JSON `maxParcels` setting is not that model.

Revalidate at:
- draft creation, if selected hub IDs are accepted there;
- quote creation;
- quote acceptance;
- any later operational transition where a still-valid hub capability is a prerequisite.

A changed/closed/ineligible hub must fail closed with a stable, customer-safe conflict code and require a fresh choice/quote. Do not silently substitute another hub after the customer has selected one.

## 5. Route topology implications

Route planning must be derived from the pair of handoff modes, endpoint geography and executable transport arrangement. The selected hub is a physical custody endpoint, not merely a display preference.

| Sender handoff | Recipient handoff | Required topology implication |
|---|---|---|
| Address pickup | Doorstep delivery | Preserve current address-to-address behavior |
| Hub drop-off | Doorstep delivery | No sender pickup leg; transport begins at the selected origin hub; retain a destination last-mile leg where required |
| Address pickup | Hub collection | Retain sender pickup; no recipient last-mile leg; shipment terminates at selected destination hub |
| Hub drop-off | Hub collection | No sender pickup or recipient last-mile leg; transport runs between selected custody hubs |

These are topology requirements, not a final assignment of enum values. The existing `DeliveryLegType` enum includes `DIRECT`, `LOCAL_PICKUP`, `HUB_TRANSFER`, `INTERSTATE_TRANSPORT` and `FINAL_MILE`. Before implementation, inspect all consumers and define exact same-State and cross-State semantics. Do not reuse `LOCAL_PICKUP` to mean customer drop-off or hub collection.

Important edge cases:
- Same-State routes with one or both hub handoffs need an explicit executable local transfer topology; the current `LOCAL_DIRECT` resolver returns no legs and the plan service synthesizes a single `LOCAL_PICKUP` leg for the address-to-address case.
- Cross-State routes must not assume both local legs exist. A hub-to-hub transport plan must be valid without a final-mile driver leg.
- A route with no local driver leg must not be rejected by the current platform-route dispatch invariant that assumes exactly one `LOCAL_PICKUP` leg.
- The plan's origin/destination hubs must represent customer-selected custody points where the customer selected them. Automatic operational hubs must remain distinguishable from customer-selected hubs.
- A customer-selected hub must never be replaced by a planner-selected hub without a new quote and explicit customer consent.

## 6. Pricing and quote integrity

Pricing must reflect the actual topology. Before implementation, map each handoff combination to a tariff owner and charge basis:
- sender local pickup;
- sender hub receiving/drop-off;
- hub custody/handling;
- line-haul/interstate transport;
- destination hub collection/release;
- destination final-mile delivery;
- platform fee and any other explicitly disclosed charges.

The existing quote model has separate collection, hub handling and destination delivery charge columns. Confirm whether the existing assessment services populate these fields for the target combinations. Do not assume the columns are already wired to customer-selected handoffs.

Quote input/route snapshots must include:
- both handoff modes;
- selected sender/recipient hub IDs;
- customer-safe hub identity and service-zone identity needed to explain the quote;
- exact route topology and leg endpoints;
- package facts and tariff/rate versions;
- relevant hub public-service capability/availability evidence and its evaluation timestamp or version.

Acceptance must re-read the selected hubs and compare current eligibility and topology against the quote snapshot. If capability, serviceability, package acceptance, tariff, route, or total changes, reject acceptance and require a fresh quote. Do not mutate a quote's route or total in place.

## 7. Customer API and actionability contract

The customer read model should expose:
- persisted sender/recipient handoff modes;
- selected hub public identity and address where applicable;
- the quoted route/handoff summary;
- per-leg server-derived customer actions, such as `canRequestMatching`, with a reason code when false;
- custody milestones only when backed by persisted intake/handover records.

The UI must not infer `canRequestMatching` from `leg.type`, `status` alone, or the presence of a hub. The backend must derive actionability from ownership, lifecycle/payment state, quote source, execution snapshot, dispatch authority, route availability and leg status.

Existing bookings without new handoff fields must continue to render and behave as the current address-based flow. No new booking or duplicate draft should be created to request pickup for an existing parcel.

## 8. Implementation sequence

Backend-first, in reviewable increments:

1. **CX-03D-A — Contract and model foundation:** add persisted sender/recipient handoff modes with address-to-address compatibility defaults, nullable selected-hub references, restrictive foreign keys and mode/reference integrity checks. The API does not yet accept customer-selected hub values; that remains disabled until the eligibility and quote safeguards are ready.
2. **CX-03D-B — Hub eligibility service:** implement transactional role-specific validation for drop-off and collection; cover public service capability, time availability, package categories, partner/operator verification and geography.
3. **CX-03D-C — Route topology:** make route planning handoff-aware for all four combinations and same-State/cross-State routes. Pin the exact topology in route snapshots.
4. **CX-03D-D — Quote and acceptance:** include handoff intent/hub IDs in quote snapshots, revalidate hub/route/tariff facts at acceptance and create exactly the quoted plan.
5. **CX-03D-E — Dispatch and read model:** expose server-derived actionability and ensure local pickup/final-mile matching only appears for executable legs.
6. **CX-03D-F — Customer frontend:** only after backend contracts merge, add selectable hub handoffs and review summaries using the exact persisted quote/booking contract.

Do not bundle a broad schema migration, route planner rewrite, pricing change and customer UI in one unreviewable PR. Keep each phase small, testable and documented. Do not start a later phase while a prior phase PR remains open.

## 9. Minimum test matrix

### Booking validation
- Defaults preserve address pickup + doorstep delivery.
- Each valid handoff mode accepts/requires exactly the corresponding hub ID.
- Missing, extra or contradictory hub IDs reject.
- A hub from the wrong endpoint State/LGA/service zone rejects.
- Cross-customer booking access rejects.

### Hub eligibility
- inactive, suspended, closed or undiscoverable hub rejects;
- wrong/missing public-service capability rejects;
- temporary unavailability boundaries are tested before, during and after the window;
- package category mismatch rejects;
- partner suspension/unverified status rejects;
- operator/custody readiness policy is enforced;
- service-zone parcel availability loss rejects;
- configured capacity is never represented as a live reservation.

### Route topology
- all four handoff combinations;
- same-State and cross-State for each supported combination;
- missing eligible hub and changed hub;
- no phantom pickup/final-mile legs;
- hub-to-hub topology without local legs;
- stable sequence and physical continuity across leg endpoints;
- selected hub IDs remain pinned and are not replaced by automatic hub selection.

### Quote and acceptance
- exact handoff/hub choices are included in quote snapshot;
- hub capability/availability/package eligibility changes between quote and acceptance;
- selected hub is suspended or moved to another service zone;
- route/tariff/partner option changes;
- expired and superseded quotes;
- acceptance is idempotent and creates exactly one plan;
- rejected acceptance creates no partial booking/leg changes.

### Dispatch and custody
- customer matching only for eligible existing local legs;
- hub-assisted operational legs still require executor authority/snapshot;
- no customer matching for a hub-drop-off action (the customer is the carrier to the hub);
- collection completion requires a persisted recipient handover/custody confirmation;
- booking tracking distinguishes quote, payment, pickup, hub intake, hub release, partner transfer, collection and completion.

## 10. Explicit non-goals and safety boundaries

- No live hub capacity reservation in this audit.
- No automatic hub substitution after customer choice.
- No claim that public discovery means bookable service.
- No customer selection of internal executor, driver or transport partner through hub selection.
- No production data edits or migrations in the audit phase.
- No frontend controls until the backend booking, quote, topology and dispatch contracts are implemented and merged.

## 11. Audit closeout

This audit confirms that CX-03D is a backend domain change, not a frontend-only feature. CX-03D-A has established the additive persistence foundation. Its migration is pending CI review and has not been applied to any database. Customer-selected hub fields remain unavailable at the API boundary until CX-03D-B implements and tests transactional hub eligibility.




## 12. Proposed accountless recipient collection authorization

**Status:** Future design proposal; not implemented or approved for the current release.

### 12.0 Current-release treatment: placeholder only

The current customer parcel-booking work must treat recipient collection authorization as a **non-functional placeholder**. The OTP mechanism below is documented for future planning only; it is not part of the current implementation scope.

For the current release:
- Do not generate, send, verify, store or consume collection OTPs.
- Do not add collection-challenge tables, endpoints, SMS workflows or custody authorization logic for this proposal.
- Do not present hub collection as an available, bookable or operationally supported customer option unless the complete backend handoff and custody contract has separately been implemented and merged.
- If the design needs to show the future capability, label it clearly as **Coming soon** or **Not available in this release**. The placeholder must be visibly disabled or informational; it must not look like a selectable action or imply that a parcel can be released.
- Keep the existing supported address-to-address flow intact. Do not bypass current custody authorization or invent a manual recipient-release path.

The placeholder is a product-scope boundary, not a partially implemented security control. The future OTP design in this section must be re-reviewed against the actual notification provider, custody model and threat assumptions before implementation.

### 12.1 Decision

Do not require a recipient to register, sign in, install the app, complete KYC or create a platform identity merely to collect a parcel. Treat the recipient as a booking-scoped contact, not as a platform user.

For the initial release, use a phone-bound, one-time passcode (OTP) at the point of physical collection. This is a possession check for the phone number supplied by the sender; it is not legal identity verification or KYC.

This design deliberately avoids introducing a general recipient account, recipient profile, public tracking portal or multi-factor identity framework before there is a demonstrated product need.

### 12.2 Collection flow

1. At booking, the sender supplies the recipient's display name and mobile number. Store a normalized phone number and the recipient details as a booking-scoped contact snapshot. Do not create a User row or require the recipient to consent to an account.
2. The selected destination hub receives the parcel and records the existing hub intake/custody event. Collection is not available before the parcel is physically received and marked ready for release.
3. The recipient appears at the hub. An authenticated hub operator initiates a collection challenge from the specific booking/leg/hub context.
4. The system generates a cryptographically secure six-digit code and sends it only to the booking's verified delivery destination phone. The sender-facing API and tracking projection must never return the code.
5. The recipient presents the code to the operator. The operator submits it through an authenticated hub operation.
6. The backend validates the challenge and, in one database transaction, consumes it and records the recipient custody handover. The challenge cannot authorize any other parcel, leg, hub, recipient phone or action.

The hub operator must already be authorized for the selected hub. A valid OTP does not grant hub staff additional booking or operational permissions.

### 12.3 Challenge security policy

Initial policy values for review:

| Control | Proposed value |
|---|---|
| Code | Cryptographically random six-digit numeric OTP |
| Lifetime | 5 minutes from issuance |
| Failed verification attempts | 5 per challenge, then invalidate |
| Resend cooldown | 60 seconds |
| Resend limit | 3 sends per hour per booking/recipient |
| Storage | HMAC/hash with server-side secret; never store or log plaintext |
| Consumption | Atomic, one-time, transactional |
| Scope | Booking + delivery leg + selected hub + recipient phone snapshot + collection action |
| Visibility | Never exposed to sender, public tracking, logs or analytics |

Rate limits must also apply across repeated challenge creation, not only within one challenge, to prevent attackers from bypassing attempt limits by repeatedly requesting new codes. Responses should not reveal whether a phone number is registered to any platform user.

Use the existing notification/SMS provider integration where it supports reliable transactional delivery. Provider failure must leave the parcel in custody and collection unauthorized. Do not introduce manual OTP bypass as a normal fallback. A separately authorized, reason-coded support exception may be considered later, with dual control and immutable audit, but is not required for the initial release.

### 12.4 Recipient phone changes and recovery

- Before hub intake, a sender-initiated phone correction may be allowed under booking ownership and lifecycle rules. It must invalidate all outstanding challenges and update the recipient contact snapshot atomically.
- After hub intake or once a collection challenge has been issued, do not allow a sender to silently change the recipient phone. Require a controlled support process with reason, actor, old/new contact audit and revocation of all outstanding challenges.
- If the recipient cannot access the registered phone or SMS delivery fails, do not release the parcel based solely on the sender's assurance or a name match. Keep the parcel in custody pending a separately approved recovery procedure.

### 12.5 What the mechanism proves—and does not prove

A successful OTP demonstrates current access to the phone number recorded for the recipient. It does not establish the collector's legal identity, prove that the SIM has not been transferred, or defeat social engineering and SIM-swap attacks.

For the initial release, the proportionate control is:
- registered recipient name and phone on the booking;
- authenticated hub operator;
- parcel-specific OTP sent to the registered phone;
- existing custody-party and handover rules;
- immutable audit of the collection event.

Do not label this process KYC, identity verification or proof of legal identity. Higher-risk parcel categories or values may later require stronger verification, but that must be an explicit policy decision rather than a blanket requirement for every recipient.

### 12.6 Minimal data model direction

Keep the recipient contact as a booking-scoped snapshot. Do not add a required `recipientUserId` or create a recipient account.

Add a separate, short-lived collection challenge record linked to the booking, delivery leg and selected destination hub. It should contain only the recipient phone snapshot/reference, code hash, expiry, attempt/send counters, status, issuer and timestamps. Store no plaintext code. Keep the challenge separate from the durable custody handover record: a challenge proves authorization, while the handover records the actual transfer of custody.

The handover must be created only after successful verification, and the challenge consumption plus handover write must be atomic. Idempotency must prevent a retry from creating duplicate custody transfers.

A future recipient account/profile may optionally be linked to the booking, but account creation must not be a prerequisite for this flow. A future stronger verification channel should be additive and must not weaken the initial phone-bound authorization.

### 12.7 Required tests

- OTP is delivered only to the recipient phone snapshot, never to the sender.
- Correct OTP succeeds only for the exact booking, leg, hub and collection action.
- Wrong, expired, consumed, revoked and over-attempt OTPs fail.
- Repeated requests cannot evade aggregate rate limits.
- Concurrent successful submissions produce at most one custody handover.
- Hub operator without selected-hub authority cannot initiate or complete collection.
- Collection before hub intake/ready-for-release is rejected.
- Sender phone edits before intake invalidate outstanding challenges.
- Sender cannot silently change recipient phone after intake or challenge issuance.
- SMS provider failure does not authorize collection.
- OTP values never appear in API responses, application logs, tracking projections or analytics.
- No recipient platform account is required.
- Existing authenticated-recipient custody behavior remains compatible for other supported workflows.

### 12.8 Deliberate non-goals

- No recipient account creation or onboarding.
- No recipient KYC or mandatory government ID check.
- No public recipient portal or QR-based collection system.
- No biometric, authenticator-app or multi-channel verification.
- No automatic fallback to sender authorization.
- No live hub capacity reservation.
- No generic support override until a separate audited recovery policy is approved.

## CX-03D-B — Transaction-scoped hub eligibility foundation

**Implementation branch:** `feat/cx-03d-b-hub-handoff-eligibility`

The backend now contains an internal eligibility helper at
`src/modules/parcels/parcel-handoff-eligibility.js`. It requires a transaction-scoped
Prisma client and the exact pickup/destination service zones plus canonical
State/LGA identities resolved by `assessParcelBookingLocations` inside that
same transaction.

For a selected sender drop-off or recipient collection hub, the helper checks:

- the hub exists and is `ACTIVE`;
- a discoverable `PARCEL_DELIVERY` public-service record exists;
- the role-specific action is enabled (`acceptsDropOff` or `supportsCollection`);
- the hub is not inside its configured temporary-unavailability window;
- partner-owned hubs have an active, verified transport partner; independent
  hubs have a verified operator;
- the hub belongs to the exact resolved endpoint service zone and State, and
  that zone explicitly covers the endpoint LGA;
- every package category is accepted by the hub.

The helper returns only the hub ID and display name. It does not return internal
partner or verification metadata. It deliberately does not inspect or reserve
live capacity; static capacity configuration is not a reservation.

### Deliberate integration boundary

This helper is not yet wired to the public parcel-booking API. The API continues
to accept address-to-address bookings only. Exposing hub selection before the
route planner, quote snapshot/acceptance and dispatch/custody flows honor the
selected modes would create drafts that cannot be executed correctly. CX-03D-C
must integrate the handoff choices with route topology before the API accepts
them. Recipient OTP remains a future, non-functional placeholder.

### Verification added

`test/parcel-handoff-eligibility.test.js` covers paired mode/reference rules,
the address-to-address default, both role actions, temporary unavailability,
operator/partner verification, exact State/LGA service-zone membership,
package-category acceptance, and missing hubs. No production data or database
migration was changed in CX-03D-B.


## 15. Current-source reconciliation — 2027-01-02

**Authority:** This section supersedes conflicting implementation-status statements in §§1–14. The earlier audit remains as historical design evidence; it is not silently rewritten.

### 15.1 Booking contract

The current Prisma `ParcelBooking` model contains:
- `senderHandoffMode` and `senderHubPointId`;
- `recipientHandoffMode` and `recipientHubPointId`.

The sender handoff fields are wired into the current booking create and draft-update services. The strict public booking schema accepts `senderHandoffMode` and `senderHubPointId`, validates the mode/reference pair, and the service persists and revalidates the selected sender hub.

The current public booking schema does **not** accept `recipientHandoffMode` or `recipientHubPointId`. The booking create/update service does not persist customer-selected recipient collection intent. Recipient handoff remains unavailable through the public booking API.

### 15.2 Hub eligibility helper

`validateParcelHandoffHubEligibility()` supports both sender and recipient modes and checks role-specific public action, active hub, operator/partner verification, active Parcel Delivery service availability, exact endpoint service-zone/State/LGA membership and package-category acceptance.

Current booking creation and draft update call this helper for sender hub drop-off. Current quote assessment has a sender-specific validation path. Recipient collection is not integrated into the create/update/quote/acceptance lifecycle.

The helper does not reserve live capacity. `capacityConfig.maxParcels` is configuration, not a live reservation or inventory count.

### 15.3 Route planner and quote lifecycle

The route planner currently implements:
- `LOCAL_DIRECT`;
- automatic `HUB_ASSISTED`;
- sender-selected `HUB_DROP_OFF_DIRECT`;
- sender-selected `HUB_DROP_OFF_HUB_ASSISTED`;
- `END_TO_END`.

The sender-selected route modes are pinned and revalidated against the selected origin hub and any required destination hub. The route snapshot currently records sender handoff mode and sender hub ID only.

Recipient collection has no corresponding route modes or route-snapshot fields. The current route planner does not construct a destination-hub collection topology. Quote assessment and acceptance therefore do not establish recipient hub eligibility, preserve a selected recipient hub or prove that the accepted route ends at that hub.

### 15.4 Custody boundary

The current custody service still requires a recipient custody party to be an active platform user with a verified phone matching the booking recipient phone. This is an authenticated-recipient flow and is not accountless authorization.

Do not weaken this check. Accountless recipient release requires a separate booking-, leg-, hub-, action- and recipient-contact-scoped authorization mechanism, followed by a durable custody handover. An OTP challenge is authorization evidence, not the custody event itself.

### 15.5 Public discovery boundary

The public hub discovery response includes `acceptsDropOff` and `supportsCollection`. A public capability flag is not evidence that a booking can select the hub, that the route ends at the hub, that hub intake is ready, or that an accountless recipient can be authorized for release.

Until recipient collection passes the complete booking → quote → route → intake → authorization → custody-release lifecycle, customer-facing surfaces must not present it as a bookable service.

### 15.6 Phase 1 implementation boundary

The first code phase must implement recipient collection end-to-end across:
1. strict booking create/update contract and persistence;
2. transaction-scoped recipient hub eligibility;
3. route planning for all four sender/recipient combinations, including same-State and cross-State topologies;
4. route snapshot persistence and exact revalidation at quote acceptance;
5. tariff assessment for each resulting physical leg and hub-handling action;
6. delivery-plan and dispatch compatibility for routes with no recipient final-mile leg;
7. backend integration tests for route, pricing, stale hub, quote, and idempotency cases.

The public API and customer UI must not expose recipient hub selection until all required backend stages are supported. The accountless OTP/release implementation is Phase 2 and must not be conflated with Phase 1 route selection.

### 15.7 Database migration boundary

The Prisma source already declares recipient handoff columns. This source audit does not verify that the current production database has the matching columns, constraints or migration ledger state. Before any production migration or deployment that depends on those fields, inspect the actual target database schema and `_prisma_migrations` ledger. Do not infer production parity from `schema.prisma` alone.
