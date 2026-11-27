# Current Admin route and permission inventory — 27 November 2026

**Workstream:** ADM-00 Admin Operations rebuild  
**Repository:** `Olexxee/Logistic-Hub`  
**Source reviewed:** `main` — `src/app.js`, mounted route modules, selected service implementations and tests  
**Purpose:** current source-level route-family inventory for Admin product and frontend planning. This is not a granular authorization policy or proof that every object-level check is correct.

## Authorization baseline

- Authentication middleware reloads the active account, checks email verification and session validity, and attaches the authenticated user.
- `requireRole(...)` is an exact role allow-list.
- Admin route families below are generally guarded by `requireRole("ADMIN")` at router or route level.
- Support queue routes intentionally permit ADMIN and SUPPORT.
- Some authenticated routes have no global ADMIN guard because they are scoped execution routes. Their service-level user identity, active membership, resource ownership and state-machine checks are the actual boundary.
- No centralized granular Admin action-permission registry was found in the reviewed source. Every active ADMIN can therefore access the Admin-guarded routes listed below.

## 1. Current Admin route families

| Domain | Mounted path / route family | Current guard | Capability notes |
|---|---|---|---|
| User directory | `GET /api/v1/admin/users` | ADMIN in both discovery and admin-users routers | Duplicate GET route exists; see confirmed collision below. |
| User account controls | `PATCH /api/v1/admin/users/:userId/status`; `POST /api/v1/admin/users/:userId/sessions/revoke-all` | ADMIN | Reason required; protects Admin accounts and self-modification; suspension revokes active sessions. |
| User phone verification | `PATCH /api/v1/admin/users/:userId/phone-verification` | ADMIN | Separate verification operation with audit trail. |
| Admin audit history | `GET /api/v1/admin/audit-events` | ADMIN router-wide | Read-only audit register. |
| Integration administration | `/api/v1/admin/integrations` | ADMIN router-wide | Client create/list, scope/status updates, credential issue/revoke and billing-agreement management. Credential secret is returned once; service stores a hash and writes audit events. |
| Hub applications | `/api/v1/admin/hub-applications` | ADMIN | List, approve and reject; approval creates a PENDING hub, not an active hub. |
| Hub records | `/api/v1/hub-points/admin` | ADMIN | Hub list/create/update/status, operator verification, public-service configuration and scoped operator membership. |
| Partner records and commercial terms | `/api/v1/admin/transport-partners...`; `/api/v1/admin/partner-agreements...`; `/api/v1/admin/partner-rate-cards...` | ADMIN inherited from Admin partner-pricing router | Partner lifecycle, beneficiary identity revisions, agreements, parcel/hub service rate cards and publication. |
| Partner operational pricing | `/api/v1/admin/.../operational-plan`; `operational-quotes`; partner assignment/manual settlement paths | ADMIN inherited from Admin partner-pricing router | Booking-specific operational pricing and partner execution selection; not reusable platform route tariffs. |
| Partner payables and settlement batches | `/api/v1/admin/partner-payables...`; `/api/v1/admin/partner-settlement-batches...` | ADMIN | Payable approval, adjustment creation/approval, batch creation/approval and reconciliation. |
| Geography reference data | `/api/v1/geography/admin/countries...`; `states...`; `lgas...` | ADMIN router-wide | Reference geography is not operational service coverage. |
| Service zones | `/api/v1/service-zones/admin...` | ADMIN | Zone CRUD/lifecycle, availability, readiness and canonical-boundary diagnostics. |
| Platform direct-route tariffs | `/api/v1/admin/platform-route-pricing/rates...`; `availability...` | ADMIN router-wide | Directed route availability and platform tariff lifecycle. |
| Platform hub-assisted tariffs | `/api/v1/admin/platform-operational-pricing/tariffs...`; `availability...` | ADMIN router-wide | LOCAL_ZONE, HUB_PAIR and HUB_HANDLING tariff configuration. |
| Platform driver payout rules | `/api/v1/admin/platform-operational-pricing/driver-payout-rules...` | ADMIN router-wide | Draft/create/publish/retire payout-rule configuration. This is not the driver payout transfer itself. |
| Driver and vehicle administration | `/api/v1/drivers/admin/drivers...`; `vehicles...`; status/audit routes | ADMIN router-wide | Driver/vehicle directory, status and audit. |
| Driver documents | `/api/v1/drivers/admin/documents...` | ADMIN | Private evidence list/review/download. Sensitive access requires least-privilege and access-audit review. |
| Driver/vehicle capabilities | `/api/v1/drivers/admin/drivers/:id/capabilities...`; `/vehicles/:id/capabilities...` | ADMIN | Capability review and lifecycle. |
| Driver coverage | `PUT /api/v1/drivers/admin/coverage` | ADMIN | Configured zone/service coverage; not proof of live availability. |
| Operations overview | `GET /api/v1/admin/operations/overview` | ADMIN | Aggregate operational metrics with generated timestamp. |
| Operational cases | `GET/PATCH /api/v1/admin/operational-cases...` | ADMIN | Queue, assignment/priority/status and resolution management. |
| Booking and quote oversight | `GET /api/v1/parcel-bookings`; `GET /api/v1/admin/quotes` | Booking list uses role-aware service scoping; quote list permits ADMIN and SUPPORT | Admin/SUPPORT can inspect platform quote register. Booking list is not an Admin-only route by path; its service determines platform-wide vs sender scope. |
| Admin operational quote creation | `POST /api/v1/admin/parcel-bookings/:bookingId/quotes`; Admin operational plan/quote routes under `/api/v1/admin` | ADMIN | One-off operational quote authoring is separate from reusable tariff configuration and customer acceptance. |
| Delivery-leg assignment/matching | `POST /api/v1/admin/delivery-legs/:legId/partner-assignment`; `POST /api/v1/admin/delivery-legs/:legId/request-matching` | ADMIN | Admin intervention/assignment requests; driver execution and hub custody remain separate. |
| Execution readiness | `GET /api/v1/admin/delivery-legs/:legId/execution-readiness`; `POST .../execution-snapshot` | ADMIN | Readiness evaluation and immutable continuation-executor selection. |
| Driver safety holds and recovery | `/api/v1/assignments/admin/execution-holds...`; `/api/v1/assignments/admin/recoveries...` | ADMIN | Place/release holds, initiate/cancel recovery and authorize release exceptions. |
| Custody and hub recovery | `/api/v1/admin/custody-handovers`; `hub-intakes`; `assignments/hub-recoveries`; recovery and disposition mutations | ADMIN | Read-only queues plus Admin recovery initiation/cancellation and hub-intake disposition. Hub operator receipt/handover remains membership-scoped execution. |
| Finance refunds | `/api/v1/finance/admin/refunds...` | ADMIN only in current finance router | Review, provider reconciliation and refund list. Provider submission remains controlled by `REFUNDS_ENABLED`. |
| Finance reconciliation | `GET /api/v1/finance/admin/reconciliation` | ADMIN | Read-only ledger/settlement exception checks. |
| Partner payables/settlement | `/api/v1/admin/partner-payables...`; `partner-settlement-batches...` | ADMIN | Accounting approval and reconciliation; matched batch reconciliation does not initiate a bank transfer. |
| Manual platform-driver settlement record | `/api/v1/admin/delivery-legs/:legId/manual-settlement...` | ADMIN inherited from partner-pricing Admin router | Records an externally completed manual payout as PAID, stores a payment reference, posts ledger entries and writes an audit event. It does not call a payment provider. |
| Staff support | `/api/v1/support/admin/tickets...` | ADMIN or SUPPORT | Ticket queue, assignment, status/priority, replies/notes and operational escalation. |
| Platform settings | No generic Admin settings API found | N/A | Do not expose environment variables or arbitrary settings mutation from the browser. |

## 2. Confirmed route collision — Admin user directory

`src/app.js` currently mounts:

1. `app.use("/api/v1", discoveryRouter)`
2. `app.use("/api/v1/admin/users", adminUsersRouter)`

Both routers define `GET /api/v1/admin/users`.

The first-mounted discovery route validates a strict query schema containing `q`, `role`, `status`, `page` and `limit`. The frontend Admin API sends `search`; the newer AdminUsers router also expects `search`. Because the discovery route handles the matching GET first, the intended AdminUsers list handler is shadowed and a search request containing `search` is rejected as an unknown query field (400).

**Required correction:** establish one owner for the GET route (prefer the dedicated AdminUsers router), remove the duplicate discovery handler or otherwise eliminate shadowing, and add a mounted-app regression test that verifies the frontend's `search` query contract reaches the intended handler. Do not treat this as a visual issue.

## 3. High-risk workflow observations

### 3.1 Finance and settlement are not one permission boundary

- Current finance routes expose refund review, refund reconciliation and ledger reconciliation to ADMIN only.
- Old Finance payout list/confirmation routes are not mounted in the current finance router.
- `finance.service.js` still contains `listPayouts`/`confirmPayout` methods and `finance-audit.test.js` still tests the dormant confirmation method. They are not active HTTP routes and should not be accidentally re-exposed.
- Partner payable approvals and settlement batches are separate from driver payout execution. Batch approval and matched/variance reconciliation are accounting controls; the service does not initiate a bank transfer.
- The service prevents an adjustment creator from approving their own adjustment. The current payable approval and settlement-batch approval paths do not enforce an independent approver and do not require an audit reason in their route contracts. This needs policy review.
- Manual driver settlement is a separate path that records an externally completed transfer as PAID, posts ledger entries and writes an audit event. It is not a provider transfer API. It has no separate maker/checker step in the reviewed route contract.

### 3.2 Recovery and fulfilment intervention

- Admin can place/release safety holds, initiate/cancel driver recovery, authorize driver release exceptions, initiate/cancel hub recovery, set recovery intake disposition and select a continuation executor.
- Admin can request platform-driver matching, assign partner execution and issue booking-specific operational quotes.
- Admin does not perform the hub operator's physical receipt/handover or driver-side execution confirmation.
- Driver recovery tests cover held/in-custody prerequisites, eligible replacement checks, release evidence, release exceptions and cancellation behavior. Hub recovery tests cover paid/in-custody eligibility, service-zone selection, intake, disposition and continuation-leg constraints.
- Each Admin intervention must remain explicit in the UI and must not be labelled as passive monitoring.

### 3.3 Integration and private financial identity

- Integration credential creation/revocation and scope/status changes are ADMIN-only and audited. Credential secret is returned once and only its hash is persisted.
- Partner beneficiary identity revisions are ADMIN-managed, immutable revisions used by agreement activation. No frontend integration was found in the reviewed Admin pages/API clients.
- Platform driver payout-rule configuration is ADMIN-only and uses the shared operational audit writer.

## 4. Audit coverage and test limitations

- The current `docs/admin-audit-coverage.md` is dated 31 October 2026 and does not list the manual operational driver settlement route or newer platform driver payout-rule operations.
- Manual operational settlement writes an audit event in the same transaction as the PAID state and ledger journal, but no dedicated manual-settlement test was identified in the reviewed backend test-file inventory. Add focused route/service tests.
- Partner-settlement service tests currently cover payable-derived batch totals and matched reconciliation requirements. The service code has a different-admin guard for adjustment approval; add direct tests for that guard and for missing reason/dual-control policy decisions on payable and batch approval.
- Integration Admin route/service tests cover non-Admin denial, audit reasons, and one-time credential material.
- Assignment/custody recovery tests cover multiple Admin intervention preconditions and state transitions.
- The static `admin-route-permission-inventory.test.js` is a source-change detector; it is not a substitute for HTTP tests of every route or service-level object-scope tests.
- The old permission inventory is a 31 October baseline and must not be used as the sole current API contract.

## 5. Granular permission design requirement

Current Admin authorization is coarse: an active ADMIN can access every Admin-guarded route. Before expanding financial, integration, beneficiary-identity or recovery controls, define a backend-enforced action permission model with at least these conceptual domains:

- `admin.people.read`, `admin.people.account_status`, `admin.people.session_revoke`
- `admin.network.hubs.read`, `admin.network.hubs.lifecycle`, `admin.network.memberships.manage`
- `admin.network.partners.read`, `admin.network.partners.lifecycle`, `admin.network.partners.commercial`, `admin.network.beneficiary_identity.manage`
- `admin.coverage.geography.manage`, `admin.coverage.zones.manage`, `admin.pricing.platform.manage`, `admin.pricing.payout_rules.manage`
- `admin.fulfilment.read`, `admin.fulfilment.quote_author`, `admin.fulfilment.assignment_intervene`, `admin.recovery.manage`
- `admin.drivers.verify`, `admin.drivers.status_manage`, `admin.drivers.evidence_read`
- `admin.finance.refunds_review`, `admin.finance.payables_approve`, `admin.finance.settlements_approve`, `admin.finance.manual_payout_record`, `admin.finance.reconcile`
- `admin.support.manage`
- `admin.integrations.credentials_manage`
- `admin.audit.read`, `admin.settings.manage`

These names are conceptual design inputs, not implemented permissions. The backend must enforce them; frontend visibility is not authorization. High-risk financial and credential actions should have explicit maker/checker or exception approval rules.

## 6. Next phase gates

ADM-00 can close only after:
- The duplicate user-directory route is fixed and regression-tested.
- High-risk service-level ownership/state checks and audit events are reviewed against actual tests.
- Financial approval and manual payout-recording policy is decided.
- The final Admin persona/permission matrix is approved.
- The Command Centre contract reuses existing Operations Overview metrics and identifies any genuinely missing aggregate APIs.
- The final feature prioritization and ADM-01 design scope are approved.


## 7. Approved Admin authority decision — 27 November 2026

The product decision is one ordinary ADMIN identity with backend-enforced permission bundles plus a separate elevated PLATFORM_OWNER account role. PLATFORM_OWNER is not a permission bundle and must not be assignable through the ordinary Admin permission editor.

### Permission bundles

- NETWORK_ADMINISTRATION: hubs/partners, commercial agreements, geography, service zones, readiness and platform pricing configuration.
- OPERATIONS_CONTROL: booking/fulfilment oversight, operational cases, driver/vehicle administration, assignment interventions, recovery administration and execution-readiness decisions.
- FINANCE: refund review, payable/settlement approvals, reconciliation, payout-rule governance and recording externally completed manual payouts, each subject to action-specific controls.
- SUPPORT: support queue management and explicitly permitted customer-account assistance; no implicit finance, private driver evidence, integration credential or platform-configuration access.
- SECURITY_INTEGRATIONS: administrator/user access controls, session revocation, integration-client/credential administration and security review.
- AUDIT_READ: read-only audit access, independently grantable and never conferring mutation authority.

An ADMIN may hold multiple bundles. Bundle membership does not override resource ownership, state-machine preconditions, reason/evidence requirements or maker-checker controls.

### PLATFORM_OWNER authority and invariants

PLATFORM_OWNER is a distinct elevated account role with narrowly defined authority to grant/change/revoke ADMIN bundles, manage Owner status through a separately protected governance procedure, manage administrator access recovery, prevent lockout and review administrator-access audit history. It does not automatically bypass finance maker-checker, operational state machines, resource ownership, evidence or audit requirements.

Required invariants:
1. Backend authorization is authoritative; frontend guards are usability only.
2. Default deny for every action without its mapped permission.
3. Permissions are loaded from trusted server-side account state, not client-supplied claims.
4. An ordinary ADMIN cannot grant permissions, grant Owner status or change their own authority.
5. Owner changes require fresh authentication/step-up verification, mandatory reason and immutable audit events recording actor, target, before/after state, timestamp and request context.
6. Prevent last-Owner lockout; define a controlled Owner transfer/recovery protocol.
7. Owner status does not waive maker-checker or separation-of-duties controls.
8. Existing ADMIN-only routes remain a migration risk until each is explicitly mapped and tested. Partial middleware adoption is not authorization completion.

### ADM-01 gate

Before implementation, produce a complete route-to-permission matrix for mounted Admin reads and mutations; identify every legacy ADMIN-only route; decide trusted permission persistence and session/token refresh semantics; specify Owner bootstrap, transfer and recovery; and add route-level allow/deny tests. Do not rely on frontend permission hiding.
