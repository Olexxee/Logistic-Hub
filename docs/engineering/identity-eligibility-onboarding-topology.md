# Identity, onboarding and executor-eligibility topology

**Audit date:** 1 December 2026  
**Repository:** `Olexxee/Logistic-Hub`  
**Scope:** Account activation, driver KYC/vehicles/capabilities, partner membership/contracts, hub application and integration-client eligibility  
**Mode:** Read-only source and documentation audit

## 1. Executive summary

Operational eligibility is assembled from several independent identities and approvals. A user being authenticated or having a global role does not make them eligible to dispatch, operate a hub, execute a partner leg or use an integration API.

The main actor prerequisites are:

- **Driver:** active/email-verified user → Driver workspace/profile → driver verification + KYC tier → vehicle verification → approved driver/vehicle capability → enabled service-zone coverage → online/available + fresh location → dispatch eligibility.
- **Transport partner:** partner record → eligible OWNER membership → partner active/verified → verified beneficiary identity → active agreement → published rate card/rates → partner operator membership → partner assignment eligibility.
- **Hub:** active verified partner + active OWNER member + active service zone → hub application → independent admin review → pending HubPoint + manager membership → operator verification + operational details → hub activation.
- **Integration client:** admin-created client → active credential/scopes → active billing agreement/version → quote session → selected option → external payment attestation → shipment creation → packing evidence freeze → dispatch authorization.

Global platform administration and partner operations use separate identities. The adopted rule prohibits global ADMIN accounts from partner memberships and service-level guards also recognize PLATFORM_OWNER; however, Prisma's current UserRole enum does not yet persist PLATFORM_OWNER. The complete two-role database/query invariant must not be claimed until that role is added and all predicates are expanded.

## 2. Account and primary workspace

Registration creates a `CUSTOMER` user in `PENDING` status. Email verification is required before the account becomes operationally active.

Driver onboarding can convert a CUSTOMER primary workspace to DRIVER, but only if the account has no active transport-partner or hub-operator memberships. The conversion and driver profile/initial vehicle creation occur in a transaction. Existing non-customer workspaces cannot silently convert into DRIVER.

The user role is a primary workspace discriminator, not a substitute for scoped partner/hub memberships. Partner and hub staff permissions are represented by their own membership records and are checked in the relevant service.

## 3. Driver eligibility topology

### 3.1 Onboarding and review

1. Active/email-verified account submits driver onboarding.
2. A `DriverProfile(status=PENDING)` and initial `Vehicle(status=PENDING, isActive=false)` are created.
3. Driver uploads identity and vehicle evidence; document records start `PENDING`.
4. Admin reviews documents. Expired evidence cannot be approved.
5. Admin reviews driver profile and assigns `verificationStatus` plus a KYC tier.
6. Admin reviews vehicle; strict mode requires approved vehicle registration and driver licence for motor vehicles. The vehicle cannot become active unless its driver is verified and not suspended.
7. Driver requests operational capabilities; Admin approves, rejects, suspends or revokes driver and vehicle capability grants.
8. Admin configures service-zone coverage. Driver may go online/available only after at least one verified active vehicle and eligible enabled coverage exist and there is no active assignment.

### 3.2 Verification status is not KYC tier

These fields answer different questions:
- `verificationStatus`: whether the platform has approved the driver profile.
- `kycTier`: what evidence level and operational capability the approval carries.

Existing legacy profiles can remain `UNASSESSED`; they are not silently upgraded.

| KYC tier / mode | Dispatch scope |
|---|---|
| `FULL` | Eligible for services allowed by approved capabilities, coverage, vehicle and other runtime checks |
| `TEST_LIMITED` in `DRIVER_KYC_MODE=TEST` | Parcel local dispatch only; no rides and no driver payout record creation |
| `UNASSESSED` | Not dispatch eligible |

Production configuration rejects TEST mode. TEST mode must never point at production records.

### 3.3 Runtime dispatch predicate

The dispatch query adds requirements beyond profile approval:
- active, email-verified user with global DRIVER role;
- driver profile verified and not suspended;
- allowed KYC tier for the service/mode;
- approved driver capability for the requested leg;
- active, verified vehicle with approved matching vehicle capability;
- strict-mode identity/licence/registration evidence where required and not expired;
- enabled coverage for the required service zones;
- active service zone, State/country and effective service availability;
- driver online/available and no competing active assignment; and
- location timestamp no older than five minutes and within the driver's configured pickup radius.

The exact predicate differs by dispatch lane. Rides require FULL KYC; TEST_LIMITED is a parcel-only testing allowance. Completion-linked DriverPayout creation also requires FULL KYC, so TEST_LIMITED parcel work does not create a driver payout record.

### 3.4 Availability is not dispatch eligibility

`setAvailability` checks profile verification/KYC, suspension, an active verified vehicle, enabled coverage in an active zone and absence of an active assignment. It does not replace the final dispatch query's capability, strict-document, pickup-radius and location-freshness checks.

A driver can therefore be online/available while not matching a particular dispatch request. Treat `isAvailable` as a coarse operational flag, not proof that every service capability is dispatchable.

## 4. Transport-partner onboarding and contract eligibility

### 4.1 Partner record and membership

1. Admin creates a partner record, initially pending/unverified.
2. Admin adds an active, email-verified user as partner OWNER/OPERATIONS/DISPATCHER.
3. Partner status can become ACTIVE only with VERIFIED partner status and at least one eligible active OWNER.
4. Partner execution routes require an active membership with an allowed operational role.
5. Partner member creation/reactivation and role/status changes reject global platform-administrator targets. Self-management is separately prohibited.
6. Partner suspension/closure is blocked while active assignments or unsettled operational obligations remain; suspension cascades to active agreements and partner-owned active hubs.

No account with global ADMIN or PLATFORM_OWNER role may hold an active partner membership under the adopted governance policy. Current database predicates exclude ADMIN; PLATFORM_OWNER is not yet a persisted Prisma enum value and must be added consistently before that part of the invariant is claimed as production-enforced.

### 4.2 Commercial contract chain

1. A verified active partner receives a draft `PartnerAgreement`.
2. Agreement activation requires a different approver from the creator, an active/verified partner, a valid effective window and a verified beneficiary identity revision.
3. Activation creates an immutable agreement revision and applies the configured platform commission (currently 500 basis points in the inspected activation path).
4. Admin creates a draft `PartnerRateCard` under the active agreement.
5. Admin adds directed partner rates against active service zones.
6. Publishing validates partner/agreement status, currency/effective dates and active-rate-card conflict rules.
7. Quote assessment matches the directed corridor, service, package category, weight/dimensions and effective rate.
8. Partner assignment revalidates the agreement and partner status again at execution time.

A partner being ACTIVE/VERIFIED does not imply it has an active agreement, a published rate card, coverage for a corridor or an eligible operator.

### 4.3 Public directory is a separate approval

A partner public profile requires OWNER consent and an admin-approved listing. Directory inclusion also requires active verified partner status, active agreement/rate card and active parcel rates. Public visibility is not the same as operational partner eligibility.

## 5. Hub application and operator eligibility

1. Applicant must be active and email verified, and not a platform administrator.
2. Applicant must be an active OWNER of an ACTIVE, VERIFIED transport partner.
3. Target service zone and its State/country must be active.
4. Hub application is created as `PENDING`.
5. A different administrator approves/rejects it; approval rechecks applicant role, OWNER membership, partner status and service-zone status.
6. Approval creates a `HubPoint(status=PENDING)` and a hub MANAGER membership for the applicant. Operator verification remains pending.
7. Hub operator identity is reviewed separately.
8. Hub activation requires valid point-in-zone geometry, active/verified partner if partner-owned, active verified MANAGER, active zone/State/country and parcel availability, verified operational details, all-week opening hours, accepted parcel types and valid capacity configuration.

A hub application approval is not hub activation. Hub activation is not proof that a route has sufficient tariffs, custody capacity or dispatch coverage.

## 6. Integration client and billing eligibility

Integration clients are created by Admin with explicit scopes and status. Credentials are issued separately and can be revoked. Billing agreements are also separate records with their own status, version, currency, billing model and effective dates.

The quote service requires:
- active client and valid credential/scope;
- active billing agreement and effective window;
- route/serviceability and package assessment;
- quote session idempotency key and unique external reference.

Quote option selection revalidates the agreement version, route, package-rate snapshot and amounts. Shipment creation then revalidates the selected option and requires an external payment attestation for exact delivery charge and currency. The resulting booking is integration-owned, payment-succeeded and carries the accepted quote snapshot. Packing evidence must be frozen and dispatch explicitly authorized before execution.

Integration credentials, billing agreements, quote sessions and shipments are distinct aggregates; do not treat credential activation as commercial authorization or quote selection as shipment creation.

## 7. Cross-domain prerequisite DAG

| Rank | Prerequisite | Enables |
|---:|---|---|
| 0 | Active, email-verified user and correct primary workspace | User-scoped onboarding |
| 1 | Driver profile / partner record / integration client created | Domain application |
| 2 | Profile KYC, partner verification, or client credential/scope approval | Actor eligibility |
| 3 | Vehicle/capability/partner membership/billing agreement | Scoped operational authority |
| 4 | Service-zone coverage, partner agreement/rate card, or billing model | Commercial and geographic eligibility |
| 5 | Route pricing / operational tariff / driver payout rule / partner rate | Quote and execution assessment |
| 6 | Accepted quote and route snapshot | Booking/leg materialization |
| 7 | Executor readiness and exact actor membership | Dispatch/assignment |
| 8 | Payment or integration authorization | Execution |
| 9 | Custody evidence and completion | Financial obligation and settlement |

The branches are not interchangeable: partner membership does not grant global admin authority; hub operator membership does not grant partner dispatch authority; driver verification does not imply a vehicle or capability is approved; quote acceptance does not imply payment or executor readiness.

## 8. Findings and review candidates

1. **Eligibility is layered.** Admin UI must not use a single `verified` badge to imply KYC tier, vehicle approval, capability approval, coverage, live availability and location freshness.
2. **Availability and dispatch predicates differ intentionally.** Add an explicit admin readiness projection that explains which predicate blocks a driver instead of relying on `isAvailable` alone.
3. **Time-boundary consistency:** driver coverage predicates use inclusive `endsAt >= now`, while shared service availability is half-open `endsAt > now`. Align with the shared helper to avoid an exact-end interval where a driver appears eligible after zone serviceability has expired.
4. **Platform identity separation:** preserve ADM-10C's invariant. When PLATFORM_OWNER becomes a persisted role, update every Prisma query predicate and test all partner membership, OWNER counts, assignment, settlement and public-listing boundaries in the same release.
5. **Partner onboarding has multiple gates.** Keep partner verification, OWNER membership, agreement activation, beneficiary identity, rate-card publication, public listing and execution membership separate in APIs and admin workflows.
6. **Hub approval is not activation.** The pending HubPoint, pending operator verification and operational readiness checks are separate prerequisites.

This audit read source and existing policy docs/tests. It did not query production users, driver profiles, partner memberships, agreements, hubs, integration clients or credentials and did not run the test suite. No application code or production data was changed.
