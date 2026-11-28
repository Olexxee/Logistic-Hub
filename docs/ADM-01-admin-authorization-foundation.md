# ADM-01 — Admin authorization foundation design

**Workstream:** Admin Operations rebuild  
**Phase:** ADM-01 — authorization architecture and migration design  
**Status:** Design proposal plus ADM-01A route-level audit in progress; no application code or database schema changed  
**Source reviewed:** backend `main` on 27 November 2026, including Prisma identity/session models, auth middleware, login/refresh flow, workspace resolver, Admin user routes/service, audit model and the current Admin route inventory.

## 1. Decision baseline

The approved product model is:

- `ADMIN` remains the ordinary platform-administrator account role.
- An `ADMIN` receives one or more explicit permission bundles. An ADMIN with no active bundle has no Admin capabilities (default deny).
- `PLATFORM_OWNER` is a separate elevated account role, not a bundle and not an implicit super-admin.
- `PLATFORM_OWNER` is limited to administrator-governance functions: granting/revoking ADMIN bundles, controlled Owner transfer/recovery, and reviewing administrator-access audit history.
- A PLATFORM_OWNER account does not receive operational, financial, support, network or security/integration permissions by virtue of Owner status. If the person also performs operational duties, use a separate ADMIN account with explicitly assigned bundles.
- Owner status does not override action-specific maker-checker, resource ownership, lifecycle, evidence, reason or audit requirements.

This preserves the distinction between identity (who the account is), capability (what it may do), and workflow authorization (whether this specific action is valid now).

## 2. Source findings that shape the design

### 2.1 Current identity and session model

- Prisma `User.role` is a single `UserRole` enum. Current values include CUSTOMER, DRIVER, HUB_OPERATOR, PARTNER_OPERATOR, SUPPORT and ADMIN. There is no PLATFORM_OWNER value or Admin permission-assignment model.
- `AuthSession` is persisted and every access token contains a session ID. `requireAuth` verifies the token, reloads the current User row from the database, and checks that the session is still active.
- `requireAuth` selects the current database role and places it on `req.user` / `req.auth`. `requireRole` checks that database-loaded role, not the role claim embedded in the JWT. The JWT role claim is still required syntactically by token verification, but it is not the authorization source.
- Access tokens last 15 minutes; refresh rotates the persisted session token and reloads the current user.
- Therefore, the existing architecture can apply permission changes immediately on subsequent requests by loading current assignments from the database in the authorization middleware. No JWT permission claims or token refresh are required for authorization correctness. The frontend may need to refresh its displayed access profile, but that is not a security boundary.
- Do not cache permission assignments in process memory in the first release. If caching is introduced later, it needs explicit versioning/invalidation and a documented maximum revocation delay.
- `workspace-resolver.service.js` has an explicit role-to-workspace map and currently does not recognize PLATFORM_OWNER. The new role must be mapped to the Admin governance workspace (or equivalent restricted Admin shell) while its backend route access remains Owner-only.
- Existing ADMIN routes use exact `requireRole("ADMIN")` guards. They are not granular today.
- `admin-users.service.js` currently protects ADMIN accounts from status changes and session revocation, but does not yet know about PLATFORM_OWNER. That protection must cover both privileged account roles, and authority changes must use a separate governance workflow.
- `OperationalAuditEvent.actorUserId` is nullable, so a controlled out-of-band first-Owner bootstrap can leave a durable audit record even though there is no pre-existing Owner actor. It must identify the bootstrap method and target without recording secrets.

### 2.2 Consequences

1. Role and bundle changes can take effect at the next API request because authorization reloads current database state.
2. A signed JWT role claim must never be trusted for permission decisions.
3. Existing ADMIN-only route guards must be migrated deliberately; a new permission middleware that is not applied to every relevant route creates a false sense of security.
4. Frontend route guards and hidden navigation are presentation only. Backend enforcement is authoritative.
5. Owner must be included in the workspace resolver and frontend role routing, but must not be admitted to ordinary ADMIN endpoints unless an explicit, separately justified policy says so.

## 3. Proposed persistence model

### 3.1 User role

Add `PLATFORM_OWNER` to the existing `UserRole` enum. Keep it distinct from `ADMIN`; do not encode Owner as a boolean or as an ordinary permission bundle.

### 3.2 Current ADMIN bundle assignments

Add a normalized `AdminPermissionAssignment` model with:

| Field | Purpose |
|---|---|
| `id` | Stable assignment record ID |
| `userId` | ADMIN receiving the bundle |
| `bundle` | Typed bundle enum |
| `grantedByUserId` | PLATFORM_OWNER who granted it |
| `reason` | Mandatory grant/revocation rationale |
| `grantedAt` | Grant timestamp |
| `revokedAt` | Null while active; timestamp after revocation |
| `updatedAt` | Last assignment-state update |

Use a unique constraint on `(userId, bundle)` for one current assignment row per bundle and preserve each grant/revoke/regrant transition in immutable audit events. A regrant updates the current assignment row and appends a new audit event; it must not erase the prior audit history. Only ADMIN accounts may hold these assignments. PLATFORM_OWNER receives governance access through its account role, not by assigning itself an ADMIN bundle.

The initial bundle enum is:

- `NETWORK_ADMINISTRATION`
- `OPERATIONS_CONTROL`
- `FINANCE`
- `SUPPORT`
- `SECURITY_INTEGRATIONS`
- `AUDIT_READ`

The bundle-to-permission mapping is a version-controlled backend policy constant, not editable database JSON and not client input. This prevents administrators from inventing or broadening capabilities through arbitrary permission strings.

### 3.3 Audit requirements

Use the existing transactional `OperationalAuditEvent` mechanism for assignment and Owner lifecycle changes, with a dedicated entity type such as `ADMIN_ACCESS`. Every event must capture:

- actor user ID (nullable only for the one-time bootstrap event);
- target user ID as entity ID;
- action (bundle granted/revoked, Owner bootstrapped/transferred/recovered);
- mandatory reason;
- before/after role and bundle state;
- request ID and relevant authentication context in metadata;
- timestamp.

Do not log passwords, tokens, credential secrets, session token hashes or other authentication secrets. Access-governance audit events are append-only from application workflows; no update/delete endpoint is exposed.

## 4. Permission vocabulary and bundle mapping

Permission keys are stable backend identifiers. The initial mapping below is the design baseline; each mounted route and service mutation must be mapped to one or more of these keys before implementation.

### Network Administration

- `admin.network.hubs.read`
- `admin.network.hubs.manage`
- `admin.network.hub_applications.review`
- `admin.network.partners.read`
- `admin.network.partners.manage`
- `admin.network.memberships.manage`
- `admin.network.commercial.manage`
- `admin.network.beneficiary_identity.manage`
- `admin.coverage.geography.read`
- `admin.coverage.geography.manage`
- `admin.coverage.zones.read`
- `admin.coverage.zones.manage`
- `admin.pricing.route.manage`
- `admin.pricing.operational.manage`

### Operations Control

- `admin.operations.overview.read`
- `admin.operations.cases.read`
- `admin.operations.cases.manage`
- `admin.fulfilment.bookings.read`
- `admin.fulfilment.quotes.read`
- `admin.fulfilment.quote_author`
- `admin.fulfilment.assignment_intervene`
- `admin.fulfilment.execution_readiness`
- `admin.recovery.read`
- `admin.recovery.manage`
- `admin.drivers.read`
- `admin.drivers.verify`
- `admin.drivers.status_manage`
- `admin.drivers.coverage_manage`
- `admin.drivers.evidence_read`

### Finance

- `admin.finance.refunds.read`
- `admin.finance.refunds.review`
- `admin.finance.reconciliation.read`
- `admin.finance.payables.read`
- `admin.finance.payables.approve`
- `admin.finance.settlements.read`
- `admin.finance.settlements.approve`
- `admin.finance.settlements.reconcile`
- `admin.finance.manual_payout.read`
- `admin.finance.manual_payout.record`
- `admin.finance.payout_rules.manage`

The Finance bundle does not itself waive maker-checker. At minimum, a creator cannot approve their own payable adjustment, settlement batch or other controlled financial instruction. Before any high-risk approval endpoint is enabled under the new model, define whether create/approve/reconcile must be performed by distinct people and which operations require step-up authentication and evidence. Recording an externally completed payout must remain explicitly distinct from initiating a bank transfer.

### Support

- `admin.support.tickets.read`
- `admin.support.tickets.manage`
- `admin.support.customer_account.assist`

Support must not inherit finance, driver private-evidence, integration-credential, network-configuration or administrator-governance permissions.

### Security & Integrations

- `admin.people.read`
- `admin.people.account_status`
- `admin.people.session_revoke`
- `admin.integrations.clients.read`
- `admin.integrations.credentials.manage`
- `admin.security.access_review`

Private driver evidence should remain separately permissioned and audited; it must not be implied by general driver-directory access.

### Audit Read

- `admin.audit.read`

This bundle grants read-only audit access. It confers no mutation capability.

### Platform Owner-only governance capabilities

These are not assignable bundle permissions:

- `platform.admin_access.read`
- `platform.admin_access.grant`
- `platform.admin_access.revoke`
- `platform.owner.transfer`
- `platform.owner.recovery`

They are available only when the current database-loaded account role is PLATFORM_OWNER and the action-specific governance checks pass.

## 5. Route enforcement architecture

### 5.1 Middleware contract

Introduce a backend authorization layer with these responsibilities:

1. `requireAuth` continues to establish a current, active, email-verified user and active persisted session.
2. A permission resolver loads the current active bundle assignments for ADMIN accounts from the database on each request and expands them through the server-owned bundle map.
3. `requireAdminPermission(...keys)` applies default-deny and returns the existing standard 403 response when the authenticated ADMIN lacks the required key.
4. `requirePlatformOwner` allows only the current database-loaded PLATFORM_OWNER role; it does not accept ADMIN or a client-supplied claim.
5. Governance routes use `requireAuth` + `requirePlatformOwner` and validate reason, target, before/after state and step-up requirements.
6. Domain service methods continue to enforce resource ownership, state-machine preconditions, and separation-of-duties rules. Middleware is not a replacement for service-level checks.

For multi-key routes, define whether the guard means ALL or ANY explicitly. Default to ALL for a list of required capabilities; avoid ambiguous variadic semantics. Prefer one required permission per route where practical.

### 5.2 Route-family migration map

| Route family | Initial permission mapping |
|---|---|
| Admin users directory | `admin.people.read` |
| User account status | `admin.people.account_status` |
| User session revocation | `admin.people.session_revoke` |
| Admin audit events | `admin.audit.read` |
| Integration client/credential routes | `admin.integrations.clients.read` / `admin.integrations.credentials.manage` |
| Hub applications | `admin.network.hub_applications.review` |
| Hub records and lifecycle | `admin.network.hubs.read` / `admin.network.hubs.manage` |
| Hub/partner memberships | `admin.network.memberships.manage` |
| Partner records and commercial terms | `admin.network.partners.read`, `admin.network.partners.manage`, `admin.network.commercial.manage` |
| Partner beneficiary identity | `admin.network.beneficiary_identity.manage` |
| Geography reference data | `admin.coverage.geography.read` / `admin.coverage.geography.manage` |
| Service zones and readiness | `admin.coverage.zones.read` / `admin.coverage.zones.manage` |
| Platform route/operational tariffs | `admin.pricing.route.manage` / `admin.pricing.operational.manage` |
| Driver payout-rule configuration | `admin.finance.payout_rules.manage` |
| Driver/vehicle directory | `admin.drivers.read` |
| Driver/vehicle verification | `admin.drivers.verify` |
| Driver status and coverage | `admin.drivers.status_manage` / `admin.drivers.coverage_manage` |
| Private driver documents/evidence | `admin.drivers.evidence_read` |
| Operations overview | `admin.operations.overview.read` |
| Operational case queue/mutations | `admin.operations.cases.read` / `admin.operations.cases.manage` |
| Booking and quote registers | `admin.fulfilment.bookings.read` / `admin.fulfilment.quotes.read` |
| Operational quote authoring | `admin.fulfilment.quote_author` |
| Partner assignment and driver matching | `admin.fulfilment.assignment_intervene` |
| Execution readiness/snapshot selection | `admin.fulfilment.execution_readiness` |
| Safety holds and recovery mutations | `admin.recovery.read` / `admin.recovery.manage` |
| Finance refunds | `admin.finance.refunds.read` / `admin.finance.refunds.review` |
| Finance reconciliation | `admin.finance.reconciliation.read` |
| Partner payables and adjustments | `admin.finance.payables.read` / `admin.finance.payables.approve` |
| Settlement batches | `admin.finance.settlements.read` / `admin.finance.settlements.approve` / `admin.finance.settlements.reconcile` |
| Manual operational payout records | `admin.finance.manual_payout.read` / `admin.finance.manual_payout.record` |
| Support tickets | `admin.support.tickets.read` / `admin.support.tickets.manage` |
| Owner access governance | PLATFORM_OWNER-only governance capabilities |

This table is a family-level mapping, not a claim that every nested route has been enumerated. ADM-01 implementation must produce a complete mounted-method/path inventory, including public/shared routes and service-level scopes, before changing guards.

### 5.3 No accidental privilege through shared routes

Some route families are mounted under shared prefixes and contain mixed audiences. For example, booking lists are role-aware and support routes permit SUPPORT. Do not add a broad Admin permission guard to a shared router prefix if it would break customer, driver, partner, hub or support access. Apply guards to the exact Admin route or retain the existing identity/membership boundary for non-Admin routes.

## 6. PLATFORM_OWNER bootstrap, transfer and recovery

### 6.1 First Owner bootstrap

There must be no public HTTP endpoint, ordinary Admin screen action or self-service request that creates the first Owner.

Proposed controlled bootstrap:
1. Create and verify a dedicated account through the normal account process.
2. An authorized deployment/database operator runs a one-time backend CLI command with the explicit target user ID and an exact typed confirmation value. Do not put credentials or tokens in command-line arguments or logs.
3. The command fails unless the target account exists, is ACTIVE, has verified email and a usable authentication credential.
4. In a serializable transaction, acquire a PostgreSQL advisory lock for the Owner bootstrap operation, verify that no PLATFORM_OWNER exists, promote the target account, revoke all its existing sessions, and append a bootstrap audit event with nullable actor and explicit bootstrap metadata.
5. The command prints only the target account identifier and completion state, never secrets.
6. The Owner signs in again and completes step-up/MFA enrollment before any governance mutation is enabled.

This is a proposed controlled procedure; the exact operational identity of the bootstrap operator and evidence-retention policy must be agreed before implementation. If the platform cannot establish reliable step-up authentication/MFA, Owner governance mutations must remain disabled rather than pretending password re-entry alone is equivalent.

### 6.2 Owner enrollment, transfer and revocation

- No Owner may grant Owner status to themselves.
- To add a second Owner when only one exists, the current Owner initiates an invitation for an existing active, verified account; the target must independently accept and complete step-up verification. The two distinct people provide the two-person approval. A single Owner cannot silently create another Owner account.
- Once at least two Owners exist, Owner transfer/revocation requires an initiating Owner and confirmation by a different Owner. The incoming Owner must also accept the transfer and complete step-up verification.
- Transfer must be atomic: the incoming Owner becomes active before the outgoing Owner loses Owner status, and the transaction must prevent a zero-Owner intermediate/final state.
- For a one-Owner deployment, use the controlled out-of-band recovery procedure; do not weaken normal transfer to permit self-promotion.
- Last-Owner removal is rejected in normal HTTP flows. Owner revocation requires another active Owner or controlled out-of-band recovery.
- Last-Owner protection must be enforced in the database transaction, not only in the UI.
- All Owner invitations, acceptances, grants, transfers, revocations and recovery events are immutable and reasoned.

### 6.3 Step-up authentication prerequisite

The current authentication system has password login, persisted refresh sessions and 15-minute access tokens, but the reviewed source does not establish MFA or a reusable step-up verification contract for sensitive Owner mutations. Owner mutations must not ship until step-up is implemented and tested. The design must specify factor enrollment, challenge binding to the exact action/target, short expiry, one-time consumption, replay prevention, and audit behavior.

## 7. Migration and rollout sequence

Do not deploy a partially migrated permission model while leaving legacy ADMIN-only routes reachable as an authorization bypass.

1. **ADM-01A — route and policy inventory:** enumerate every mounted Admin HTTP method/path, middleware order, controller, service authorization, mutation audit and tests. Mark mixed-audience routes separately.
2. **ADM-01B — schema and auth foundation:** add PLATFORM_OWNER role, normalized ADMIN bundle assignments, current-permission resolver, permission middleware, Owner-only middleware and workspace mapping. Add tests for fresh database and migration from current production schema.
3. **ADM-01C — governance/bootstrap:** implement one-time bootstrap CLI, Owner access management, step-up authentication, transfer/recovery and audit tests. No public endpoint can create the first Owner.
4. **ADM-01D — route cutover:** replace every legacy ADMIN-only guard with explicit permission/Owner guard in one controlled migration. No legacy fallback based solely on role remains for migrated Admin routes.
5. **ADM-01E — explicit initial grants:** generate a dry-run report of all active ADMIN accounts and proposed bundle assignments. Obtain human approval for each assignment; do not automatically give all existing Admins all bundles. Apply approved grants transactionally and audit them.
6. **ADM-01F — frontend access contract:** expose current account role and effective capabilities for navigation rendering only; backend remains authoritative. PLATFORM_OWNER receives a governance-only Admin workspace.
7. **ADM-01G — adversarial verification:** prove denial for missing bundles, cross-domain access, stale sessions, revoked assignments, disabled accounts, role changes, Owner self-escalation, last-Owner removal, replayed step-up challenges and maker-checker violations.

The rollout must be staged so that schema compatibility and deployment ordering are tested. A temporary legacy bypass is not acceptable. If approved initial grants are not ready at cutover, postpone the cutover rather than preserving unrestricted ADMIN access.

## 8. Required test matrix

### Authentication and freshness
- Current DB role, not JWT role claim, controls authorization.
- Grant and revoke bundle; next API request reflects the change without requiring token refresh.
- Revoke all sessions; old access token is rejected.
- Suspended/closed/unverified user cannot use Admin or Owner routes.
- PLATFORM_OWNER workspace resolves to governance-only workspace; unsupported role paths fail closed.

### Permission enforcement
- ADMIN with no assignments is denied all Admin domain routes.
- Each bundle grants only its mapped domain; all other domains return 403.
- Multi-bundle account receives only the union of assigned bundle capabilities.
- SUPPORT cannot reach Admin finance, security, private evidence or network mutation endpoints.
- Shared customer/driver/partner/hub routes retain their existing membership/ownership semantics.
- Frontend-hidden controls are not relied upon; direct HTTP calls are tested.

### Governance and Owner safety
- ADMIN cannot grant/revoke bundles or create/change Owner status.
- Owner cannot grant permissions to itself or self-escalate through role/bundle endpoints.
- Owner governance requires fresh step-up bound to exact action and target.
- One-time bootstrap fails when an Owner already exists, target is inactive/unverified, confirmation is missing, or transaction races.
- Two concurrent bootstrap attempts cannot create multiple Owners.
- Transfer is atomic and cannot leave zero Owners.
- Last-Owner removal is rejected in normal HTTP flows.
- Recovery is available only through controlled out-of-band procedure.
- Every governance mutation creates a durable audit event; failed attempts are logged without secrets.

### Existing privileged workflow invariants
- Financial maker-checker and reconciliation boundaries remain enforced in service transactions.
- Manual payout recording remains a record of an externally completed transfer, not a provider transfer.
- Recovery/custody state-machine and evidence requirements remain unchanged.
- Integration secrets remain one-time display and hash-only persistence.
- Existing Admin account protections are expanded to include PLATFORM_OWNER and cannot be bypassed through ordinary account status/session endpoints.

## 9. Open decisions before implementation

The following must be resolved before ADM-01B/C:

1. **Step-up factor:** choose a reliable MFA method supported by the current product and deployment. Do not ship Owner mutation endpoints without it.
2. **Owner cardinality:** recommend at least two active Owners for normal operations, with out-of-band recovery for the single-Owner bootstrap period.
3. **Bundle assignment policy:** confirm whether every bundle can be combined freely or whether Finance/Security require additional eligibility/approval conditions.
4. **Financial maker-checker matrix:** define which create/approve/reconcile pairs require different actors and which actions require step-up.
5. **Initial administrator mapping:** produce and approve a per-account bundle assignment list before route cutover.

## 10. ADM-01 exit criteria

- [x] Existing User role, session, auth middleware, JWT, refresh and workspace behavior inspected.
- [x] Current audit model inspected for governance event feasibility.
- [x] Approved identity/bundle/Owner separation translated into a backend architecture.
- [x] Permission vocabulary and route-family mapping proposed.
- [x] Bootstrap, transfer, recovery, rollout and test gates documented.
- [ ] Complete mounted method/path inventory and service-level authorization map (route-family and primary Admin declarations inventoried; remaining shared/nested service and test tracing still open).
- [ ] Step-up factor selected and threat model approved.
- [ ] Financial maker-checker matrix approved.
- [ ] Owner cardinality and initial ADMIN bundle assignments approved.
- [ ] ADM-01B implementation plan and schema migration reviewed.

## 11. Explicit non-changes

This phase changes documentation only. It does not:
- modify Prisma schema or create a migration;
- add PLATFORM_OWNER to the runtime enum;
- create permission tables or middleware;
- grant/revoke any user's access;
- alter any existing route guard;
- deploy or change Render configuration;
- merge any PR.


## 12. ADM-01A — route-level authorization audit (27 November 2026)

**Audit boundary:** source files on backend `main`, beginning with the actual `src/app.js` mount order and tracing the primary Admin route modules, nested routers and selected domain services. This is a source audit, not runtime proof of every route's behavior. The matrix below records the current role gates; it does not imply that the future permission middleware exists.

### 12.1 Actual Admin route groups and current guards

The following paths are relative to the `/api/v1` mount unless a longer prefix is shown. `ADMIN` means the current broad `requireRole("ADMIN")` gate. Nested routers inherit any parent `router.use(authMiddleware, adminMiddleware)` that executes before their mount.

| Domain / source | Mounted method and path | Current gate | Intended capability |
|---|---|---|---|
| Admin user directory — `admin-users.routes.js` | GET `/admin/users` | ADMIN, but shadowed by earlier discovery route | people.read |
| Admin user status — same | PATCH `/admin/users/:userId/status` | ADMIN | people.account_status |
| Admin session revocation — same | POST `/admin/users/:userId/sessions/revoke-all` | ADMIN | people.session_revoke |
| Discovery quote register — `discovery.routes.js` | GET `/admin/quotes` | ADMIN or SUPPORT | fulfilment.quotes.read; preserve SUPPORT scope |
| Audit — `audit.routes.js` | GET `/admin/audit-events` | Router-wide ADMIN | audit.read |
| Integrations — `integrations-admin.routes.js` | GET/POST `/admin/integrations/`; PATCH `/admin/integrations/:clientId/scopes`; PATCH `/:clientId/status`; POST `/:clientId/credentials`; POST `/credentials/:credentialId/revoke`; PATCH/POST `/:clientId/billing-agreements...` | Router-wide ADMIN | integrations.clients.read vs integrations.credentials.manage; split read and mutation guards |
| Hub applications — `hub-applications.routes.js` | GET `/admin/hub-applications`; POST `/:applicationId/approve`; POST `/:applicationId/reject` | ADMIN on each route | network.hub_applications.review |
| Geography — `geography.admin.routes.js` mounted at `/geography/admin` | GET/POST `/countries`; PATCH `/countries/:id`; PATCH `/countries/:id/status`; GET/POST `/states`; PATCH `/states/:id`; PATCH `/states/:id/status`; GET `/lgas`; GET `/lgas/:id/reference-boundary`; POST `/lgas`; PATCH `/lgas/:id`; DELETE `/lgas/:id` | Router-wide ADMIN | geography.read vs geography.manage; reference-boundary read must not imply geography mutation |
| Service zones — `service-zones.routes.js` mounted at `/service-zones` | GET `/admin/route-pricing-options`; GET `/admin/readiness`; GET `/admin/diagnostics/canonical-boundaries`; GET/POST `/admin`; PATCH `/admin/:serviceZoneId`; PATCH `/admin/:serviceZoneId/status`; PUT `/admin/:serviceZoneId/availability` | ADMIN on each route | zones.read vs zones.manage |
| Hub points — `hub-points.routes.js` mounted at `/hub-points` | GET/POST `/admin`; GET/POST `/admin/:hubPointId/operators`; PATCH `/admin/:hubPointId/operators/:memberId`; GET/PUT `/admin/:hubPointId/public-service`; PATCH `/admin/:hubPointId`; PATCH `/admin/:hubPointId/status`; PATCH `/admin/:hubPointId/operator-verification` | ADMIN on each route | hubs.read/manage and memberships.manage; separate read from mutation |
| Driver administration — `drivers.admin.routes.js`, nested under `/drivers/admin` | GET `/drivers`; GET `/vehicles`; PATCH `/drivers/:driverProfileId/status`; GET `/drivers/:driverProfileId/audit` | Router-wide ADMIN | drivers.read vs drivers.status_manage |
| Driver verification — `drivers.routes.js` | PATCH `/drivers/admin/:driverProfileId/verification`; PATCH `/drivers/admin/vehicles/:vehicleId/verification`; PUT `/drivers/admin/coverage` | ADMIN | drivers.verify / drivers.coverage_manage |
| Driver capability review — `drivers.capabilities.routes.js` | GET `/drivers/admin/drivers/:driverProfileId/capabilities`; PATCH `/drivers/admin/drivers/:driverProfileId/capabilities/:capability`; GET `/drivers/admin/vehicles/:vehicleId/capabilities`; PATCH `/drivers/admin/vehicles/:vehicleId/capabilities/:capability` | ADMIN | drivers.read / drivers.verify |
| Driver document review — `driver-documents.routes.js` | GET `/drivers/admin/documents`; PATCH `/drivers/admin/documents/:documentId/review`; GET `/drivers/admin/documents/:documentId/download` | ADMIN scoped to `/admin/documents` | evidence_read; review and private download need explicit audit and narrower access |
| Assignment recovery — `assignments.routes.js` | GET `/assignments/admin/recoveries`; POST `/assignments/admin/:assignmentId/recoveries`; POST `/assignments/admin/recoveries/:recoveryId/cancel`; POST `/assignments/admin/recoveries/:recoveryId/release-exception`; GET `/assignments/admin/execution-holds`; POST `/assignments/admin/:assignmentId/execution-hold`; POST `/assignments/admin/:assignmentId/execution-hold/release` | ADMIN on each route | recovery.read/manage |
| Execution readiness — `execution-readiness.routes.js` | GET `/admin/delivery-legs/:legId/execution-readiness`; POST `/admin/delivery-legs/:legId/execution-snapshot` | ADMIN on each route | fulfilment.execution_readiness |
| Matching intervention — `delivery-leg-dispatch.routes.js` | POST `/admin/delivery-legs/:legId/request-matching` | ADMIN on route | fulfilment.assignment_intervene |
| Operations overview — `operations-control.routes.js` | GET `/admin/operations/overview` | ADMIN on route | operations.overview.read |
| Operational cases — `operational-cases.routes.js` | GET/PATCH `/admin/operational-cases` and `/:caseId` | Router-scoped ADMIN | operations.cases.read/manage |
| Custody and hub recovery — `custody.routes.js` | GET `/admin/custody-handovers`; GET `/admin/hub-intakes`; GET `/admin/assignments/hub-recoveries`; POST `/admin/assignments/:assignmentId/hub-recoveries`; POST `/admin/hub-recoveries/:recoveryId/cancel`; POST `/admin/hub-intakes/:intakeRecordId/disposition`; PATCH `/admin/users/:userId/phone-verification`; GET/POST `/admin/hub-points/:hubPointId/operators`; PATCH `/admin/hub-points/:hubPointId/operators/:operatorId...` | ADMIN on each route | recovery.read/manage; phone verification and hub membership actions need explicit capability mapping |
| Finance — `finance.routes.js` mounted at `/finance` | GET `/admin/refunds`; POST `/admin/refunds/:refundId/reconcile`; PATCH `/admin/refunds/:refundId`; GET `/admin/reconciliation` | ADMIN on each route | refunds.read/review and reconciliation.read |
| Partner settlement — `partner-settlement.routes.js` | GET `/admin/partner-payables`; PATCH `/admin/partner-payables/:payableId/approve`; POST `/admin/partner-payables/:payableId/adjustments`; PATCH `/admin/partner-payable-adjustments/:adjustmentId/approve`; POST `/admin/transport-partners/:partnerId/settlement-batches`; GET `/admin/partner-settlement-batches`; PATCH `/admin/partner-settlement-batches/:batchId/approve`; POST `/admin/partner-settlement-batches/:batchId/reconcile` | ADMIN on each route | payables.read/approve and settlements.read/approve/reconcile |
| Partner commercial — `partner-pricing.admin.routes.js`, nested under `/admin` | GET/POST/PATCH partner records; beneficiary-identity revisions; partner agreements; rate cards and rates; agreement activation/status; rate-card publication | Parent router applies auth + ADMIN before all nested routes | partners.read/manage, memberships.manage, commercial.manage, beneficiary_identity.manage |
| Operational trip quote — nested `operational-trip-pricing.routes.js` | GET `/admin/parcel-bookings/:bookingId/operational-plan`; GET/POST `/admin/parcel-bookings/:bookingId/operational-quotes` | Inherited parent Admin middleware | fulfilment.bookings.read / fulfilment.quote_author |
| Manual platform-managed execution and payout — nested `manual-operational-settlements.admin.routes.js` | GET `/admin/delivery-legs/:legId/manual-settlement`; PATCH `/admin/delivery-legs/:legId/platform-managed-status`; POST `/admin/delivery-legs/:legId/manual-settlement/settle` | Inherited parent Admin middleware | manual_payout.read/record and assignment intervention; status mutation may need operations permission |
| Hub-service tariff — nested `hub-service-tariffs.admin.routes.js` | GET/POST agreement hub-service rate cards; GET rate card; POST rates/publish/retire | Parent Admin middleware plus nested middleware | commercial.manage |
| Partner parcel quote authoring — `partner-pricing.routes.js` | POST `/admin/parcel-bookings/:bookingId/quotes` | Auth + ADMIN | fulfilment.quote_author |
| Platform route pricing — `platform-route-pricing.routes.js` mounted at `/admin/platform-route-pricing` | GET/POST `/rates`; GET/POST `/availability`; PATCH `/rates/:rateId`; POST `/rates/:rateId/publish`; POST `/rates/:rateId/retire` | Router-wide ADMIN | pricing.route.manage |
| Platform operational tariffs — `platform-operational-tariff.routes.js` mounted at `/admin/platform-operational-pricing` | GET/POST `/tariffs`; POST `/tariffs/:tariffId/publish`; POST `/tariffs/:tariffId/retire`; GET/POST `/availability` | Router-wide ADMIN | pricing.operational.manage |
| Driver payout rules — `platform-driver-payout.routes.js` mounted at same prefix | GET/POST `/driver-payout-rules`; POST `/driver-payout-rules/:ruleId/publish`; POST `/driver-payout-rules/:ruleId/retire` | Router-wide ADMIN | finance.payout_rules.manage |

### 12.2 Mixed-audience routes that must not be swept into Admin guards

These routes are mounted in the same API application but are not Admin endpoints. Their access must remain based on authenticated identity, booking ownership, party membership or workflow role. They are listed because a careless router-wide permission middleware could break them or grant Admin access too broadly.

- Parcel bookings: GET/POST `/parcel-bookings`, GET `/parcel-bookings/:bookingId`, quote create/list/accept/reject, tracking and delivery-leg reads. Router has `requireAuth`; service/controller must preserve sender ownership and role-aware listing.
- Partner quote views: GET `/parcel-bookings/:bookingId/quotes` permits sender plus ADMIN/SUPPORT; the Admin permission design must not silently remove the existing SUPPORT read scope.
- Customer quote acceptance/rejection remains sender-controlled; it is not an Admin operation.
- Support tickets: customer create/list/messages plus Admin/Support GET/PATCH/escalate. Admin and SUPPORT currently share the same route guard; service checks ticket ownership and internal-note visibility.
- Assignment and custody: driver/hub/partner/customer-party routes are not Admin capabilities. Custody service validates active party identity, booking/leg party membership, hub operator membership and partner membership. Admin intervention routes are separate.
- Hub operations routes rely on service-level hub membership and manager-role checks; they are not equivalent to unrestricted Admin access.
- Dispatch and ride dispatch use booking ownership/party/driver checks; only the explicit delivery-leg Admin matching route is an Admin intervention.
- Public discovery routes for hubs/service zones and public geography are not Admin mutations.
- Partner payable self-service route is membership-scoped and must remain distinct from Admin payable review.

### 12.3 Confirmed defects and policy gaps

1. **Admin user-directory route collision — confirmed.** `app.js` mounts `discoveryRouter` at `/api/v1` before `adminUsersRouter` at `/api/v1/admin/users`. Both define GET `/api/v1/admin/users`. The discovery handler runs first, accepts query `q` (not `search`), and shadows the dedicated directory controller. The frontend Admin users API sends `search`. The fix must make one router the sole owner of this GET route and add a mounted-app regression test using the frontend's exact query contract. The dedicated router's PATCH status and POST revoke-all routes remain separately mounted. The existing tests do not catch this mounted-app defect: `test/admin-users.routes.test.js` mounts `createAdminUsersRouter` in isolation, while `test/admin-route-permission-inventory.test.js` only compares source-file declarations and checks for auth/role-guard symbols. Neither test mounts `src/app.js` in production order. Add an integration regression test against the composed app and assert that `?search=...` reaches the intended directory handler (or remove the duplicate discovery route and test the surviving owner).
2. **User privilege protection must expand before adding PLATFORM_OWNER.** Current `admin-users.service.js` blocks status changes and session revocation for ADMIN accounts only. A future PLATFORM_OWNER role must be protected from both operations, and Owner lifecycle must be governed by its own two-person/step-up workflow. This is a migration prerequisite.
3. **Finance separation-of-duties is inconsistent.** Partner payable adjustment approval rejects the creator approving their own adjustment. Ordinary payable approval and settlement-batch approval do not show the same independent-actor rule in the inspected service path. The new permission bundle must not be treated as a substitute for explicit maker-checker policy.
4. **Manual payout is an externally-completed-transfer record.** The route writes PAID state, payment reference, ledger entries and audit events in a transaction; it does not call a bank/payment provider. It has a mandatory reason and payment reference, but the reviewed route/service does not enforce a second approver. Keep it distinct from transfer initiation and decide whether maker-checker is required.
5. **Private driver evidence needs a distinct authorization policy.** Driver document list/review/download is currently under broad ADMIN access. A generic drivers.read permission must not imply access to sensitive document downloads.
6. **Read and write permissions are not separated in several modules.** Router-wide ADMIN middleware protects both reads and mutations for geography, hubs, integrations, partner commercial, tariffs and audit. The new policy must split exact methods/actions rather than simply mapping each router to one bundle key.
7. **Support remains a shared ADMIN/SUPPORT surface.** Its service enforces ownership, internal-note visibility, state transitions, resolution requirements and eligible assignees. The future Admin permission must not accidentally give SUPPORT finance or other Admin capabilities.
8. **Audit coverage is not equivalent to route authorization coverage.** Static inventory tests detect source changes but do not prove correct mounted middleware, object-level ownership, actor separation or immutable audit behavior for every mutation.

### 12.4 Route-level migration rules

- Apply the future capability guard at the exact Admin route or a router that contains only routes sharing that capability. Do not put a broad `requireAdminPermission` on mixed-audience prefixes such as `/api/v1`, `/api/v1/support`, `/api/v1/parcel-bookings`, `/api/v1/assignments`, `/api/v1/hub-points`, `/api/v1/drivers` or `/api/v1/finance`.
- Where a router currently uses router-wide ADMIN, split it into read and mutation middleware or use per-route guards. Examples include geography, platform pricing, partner commercial, integrations, audit and driver documents.
- A route's capability guard is only the first layer. Service-level checks for ownership, membership, lifecycle, evidence, actor separation and audit must remain.
- PLATFORM_OWNER must not pass ADMIN guards by role implication. Owner governance endpoints are separate and do not inherit operational permissions.
- No route migration is complete until a mounted Express test proves the exact route denies an ADMIN without its bundle, allows an ADMIN with the correct bundle, denies an unrelated bundle, and preserves non-Admin audience behavior where applicable.

### 12.5 Remaining ADM-01A work

The first pass has inspected the main Admin router families and the following service-level paths: custody party validation, support ownership/visibility and ticket workflow, partner payable adjustment separation, Admin user status/session protections, and manual operational settlement. Remaining work before marking the matrix complete:

- Trace every Admin controller into its service/repository and classify read vs mutation, resource-level authorization, mandatory reason/evidence, transaction boundary and audit event.
- Inspect the remaining nested Admin route files and all shared/mixed-audience routes that contain Admin exceptions.
- Map each route to existing test files and identify missing mounted-app authorization tests.
- Verify route collision behavior with a mounted-app integration test (not only source inspection).
- Decide the maker-checker matrix for payable approvals, adjustment approvals, settlement-batch approvals/reconciliation and manual driver payout recording.
- Reconcile the route matrix against OpenAPI operations and the static route inventory so no mounted Admin operation is omitted.

### 12.6 ADM-01A exit status

- [x] Confirm actual Express mount order in `src/app.js`.
- [x] Inspect primary Admin route modules and nested route guards listed above.
- [x] Identify mixed-audience routes and warn against broad prefix guards.
- [x] Confirm Admin user-directory GET collision and frontend query-name mismatch from source.
- [x] Confirm key financial and user-account protection gaps from service source.
- [ ] Full controller/service/repository authorization and audit trace for every Admin mutation.
- [ ] Complete test-file mapping and mounted-app authorization regression coverage.
- [ ] Complete OpenAPI-to-mounted-route reconciliation.
- [ ] Approve finance maker-checker matrix and sensitive-evidence access policy.



## 13. ADM-01A — platform pricing, service-zone boundary and canonical LGA service audit

**Scope:** traced the platform route-pricing service/controller/validators, service-zone Admin service/repository/controller/validators, geography Admin service/repository, canonical Nigeria boundary preparation and point resolution, parcel booking location assessment, and the directly relevant tests on backend `main`. No application source, schema, test or runtime behavior was changed.

### 13.1 Trust and authority boundaries

The code has three distinct geographic concepts and should preserve that separation:

1. **Canonical administrative geography:** verified source polygons plus explicitly approved GRID3-to-canonical State/LGA identity mappings. It resolves coordinates to canonical State/LGA IDs. It does not decide whether Logistic Hub serves that point.
2. **Operational service-zone geometry:** an Admin-maintained Polygon/MultiPolygon used to determine service coverage. A valid service zone is not itself a canonical LGA boundary.
3. **Directed platform route configuration:** explicit origin-zone → destination-zone availability and versioned parcel tariffs. It is not implied by either endpoint being serviceable.

Parcel booking correctly composes the three: resolve both coordinates against currently serviceable parcel zones; resolve both coordinates independently against the verified canonical administrative snapshot; compare the selected service-zone State/LGA identity and any LGA-specific polygon containment against the canonical result; then persist server-resolved zone IDs inside the Serializable booking transaction. Client-supplied zone IDs and State/LGA IDs are assertions to verify, not authoritative routing instructions.

### 13.2 Canonical LGA resolver — verified controls and gaps

**Verified controls**
- The resolver accepts only a dataset with `verificationStatus=VERIFIED`, `verifiedAt`, and a non-empty verification report hash.
- Every source State/LGA feature must have exactly one approved mapping for the expected canonical snapshot key.
- Duplicate source-feature mappings and duplicate canonical targets are rejected.
- LGA source parent State is resolved by source code and must have exactly one matching State feature; its approved mapped State must equal the LGA mapping's State.
- State and LGA polygon geometry is structurally validated before use.
- Coordinate resolution is fail-closed when no State/LGA match exists, multiple polygons match, or the resolved LGA and State disagree. Boundary points are included in polygon classification, so shared edges can become ambiguous rather than being assigned by feature order.
- Geographic intelligence remains deliberately independent of ServiceZone, hub, partner, route and pricing decisions.

**Confirmed hardening gap — canonical target membership is not revalidated by the runtime resolver.** The repository loads `canonicalStates` and each State's `lgas`; `prepareNigeriaAdministrativeBoundaries()` receives this data but does not use it. It validates mapping cardinality, review status, snapshot key and source parentage, but does not independently assert that each mapped `stateId` exists in the supplied canonical State snapshot or that each `lgaId` exists and belongs to the mapped State. The separate read-only identity-mapping report does check these target identities, but the runtime resolver should not rely solely on an earlier report remaining correct forever. Add direct runtime assertions and tests for unknown State IDs, unknown LGA IDs, and LGA IDs whose canonical parent State differs. Fail closed before coordinate resolution.

**Geometry/hierarchy attestation limitation:** `nigeria-boundary-topology.js` runs the shared polygon validator independently on each State and LGA feature; it does not prove each LGA is contained by its parent State. The attestation report adds a parent-State containment screen using all LGA ring vertices and segment midpoints, but explicitly describes this as screening rather than a formal proof. Therefore the current VERIFIED attestation proves individual polygon validity plus sampled LGA/State containment, not complete topological containment of every LGA edge. Keep this limitation explicit. If full administrative hierarchy topology is a release requirement, add an exact polygon-difference containment check (the codebase already uses `polygon-clipping` for service-zone containment) and a regression fixture where a narrow protrusion falls between vertex/midpoint samples.

**Verification-attestation boundary — report composition is correct, but approval has a time-of-check/time-of-use gap.** `scripts/attest-nigeria-boundary-dataset.js` builds the attestation from the exact imported source release, feature rows, approved State/LGA mappings and current canonical State/LGA snapshot. The report includes the identity-mapping findings, a digest of the feature/mapping snapshot, the expected canonical snapshot key, and a digest of canonical geography. The script also rechecks the canonical geography digest in the approval transaction. Therefore this is not merely a geometry-only attestation. However, it does **not** reload and re-hash the feature and mapping rows inside the approval transaction. Its compare-and-set checks only the parent dataset's `updatedAt` and `verificationRevision`; Prisma schema shows child feature/mapping rows have their own `updatedAt`, with no automatic parent dataset revision update. A feature or mapping row changed after `loadContext()` but before the approval transaction could therefore leave the parent dataset checks unchanged and allow a stale report digest to be attested. Fix by recomputing the complete report/dataset digest inside the Serializable approval transaction using transaction-scoped reads, or by locking and verifying every child row's identity/version before the parent compare-and-set. Add a race test proving any feature or mapping change between report generation and approval aborts attestation.

**Runtime freshness gap:** even after a valid attestation, `prepareNigeriaAdministrativeBoundaries()` does not compare the current canonical State/LGA records against the canonical snapshot digest included in the attested report. It also does not revalidate that every mapped target still exists in the loaded canonical snapshot and that each mapped LGA belongs to its mapped State. The schema's LGA mapping foreign key includes `[lgaId, stateId]`, which protects that relationship for the mapping row itself, but the runtime resolver still needs explicit target-membership checks and a freshness policy for canonical geography edits. Decide how canonical name/code/identity changes invalidate or re-attest the dataset; do not silently treat the static seed-version key as proof that the live canonical records have not changed.

### 13.3 Service-zone Admin lifecycle

| Operation | Current service behavior | Authorization implication |
|---|---|---|
| Create | Requires active parent State/country, validates LGA belongs to State, forces zone inactive; direct active creation rejected | network.zones.create |
| Update metadata | Validates LGA belongs to zone State; blocks LGA reassignment while active hubs exist; records before/after audit | split metadata update from boundary and LGA reassignment capabilities |
| Update boundary on active zone | Re-runs activation-readiness checks for every enabled service before persisting; boundary change and audit share a Serializable transaction | network.zones.boundary_manage; potentially high-impact change |
| Activate | Requires active State/country, at least one enabled service, valid boundary, effective availability, applicable pricing, canonical LGA containment and overlap policy | network.zones.activate |
| Deactivate | Blocks while active hubs remain; records audit | network.zones.deactivate |
| Enable availability on active zone | Re-runs readiness checks before upsert; audit captures before/after and config-change flag | network.zones.availability_manage |
| Disable/schedule parcel availability | Blocks while active hubs remain if the resulting availability is not effective | network.zones.availability_manage |

All mutations use Serializable transactions, retry P2034 serialization conflicts up to two times, and write the operational audit event within the same transaction. The Admin schemas do not currently require a human reason for geography hierarchy or service-zone create/update/status/availability actions. This is a policy gap: boundary, LGA association, activation and corridor availability changes should carry a mandatory reason; ordinary label-only edits can be considered separately.

**Confirmed service-zone LGA reassignment gap.** `update()` validates that a non-null new LGA belongs to the zone's State and prevents reassignment while active hubs exist. However, when an already-active zone's `lgaId` changes without `boundaryGeoJson` also changing, the service does not call `assertServiceActivationReady()`. It therefore does not re-check the existing polygon against the newly selected canonical LGA boundary. The same gap applies when converting an active state-wide zone into an LGA-specific zone. Booking-time checks will fail closed for points served by a mismatched zone, but the Admin mutation can leave an active, apparently configured zone unusable. Re-run readiness for every currently enabled service whenever `lgaId` changes on an active zone; add tests for reassignment to another LGA and null-to-LGA conversion, including no mutation/audit on rejection.

**Readiness inconsistency to correct:** `assertServiceActivationReady()` ignores an overlapping active candidate when its stored boundary is invalid (`continue` after validation failure). Booking-time `prepareServiceZoneBoundaries()`, by contrast, fails the entire parcel-zone resolution if any currently serviceable zone has an invalid boundary. This means Admin readiness can permit activation while booking subsequently fails closed because of another invalid active zone. The readiness path should explicitly report/block on invalid active candidate boundaries rather than silently skipping them. Add a regression test where an active serviceable candidate has malformed saved geometry.

**Availability window semantics differ:** service-zone Admin readiness treats `endsAt === now` as effective (`>=`), while platform route availability and booking-side active parcel availability use an exclusive end (`>` in route pricing and `gte` in parcel repository query). Choose one consistent half-open interval convention, preferably `[startsAt, endsAt)`, and align all repositories/services/tests. The parcel repository's `endsAt: { gte: now }` currently conflicts with the route-pricing service's `endsAt > now` and the expected exclusive expiry.

### 13.4 Platform route pricing — service trace

- All routes currently sit behind router-wide `requireAuth + requireRole("ADMIN")`; read and write actions are not separated.
- Rate creation makes a DRAFT version after checking both endpoint records exist and have structurally valid saved boundaries. It does not require endpoints to be active/serviceable at draft time, which is acceptable for preparation, provided publish remains the activation gate.
- Draft updates are full-schema replacement, only DRAFT is editable, and changing route/category/currency identity allocates the next version. Published/retired rates are immutable.
- Publish requires a supported canonical weight band, valid effective window, effective directed route availability, active endpoint zones and effective service availability, and no overlapping ACTIVE tariff for the same directed route/category/currency/weight/effective period.
- Retire accepts only ACTIVE rates.
- Availability enablement requires active endpoint zones, active parent geography, valid boundaries and effective endpoint service availability. It also checks other currently active zones for overlap.
- Monetary values are converted from validated minor-unit strings to BigInt; audit snapshots serialize money back to strings.
- Mutations write operational audit events with before/after snapshots and mandatory reason from the validator.

**Confirmed policy mismatch — route availability overlap check rejects the allowed LGA-over-state-wide hierarchy.** Service-zone activation/readiness explicitly permits a parcel LGA-specific zone fully contained inside a same-State state-wide zone, with the LGA zone taking precedence. Platform route `setAvailability()` instead compares each endpoint against every other active serviceable zone and rejects any overlap/touch. It does not load `stateId` or `lgaId`, so it cannot apply the approved nested-zone exception. If a State-wide zone and a valid contained LGA-specific zone are both active, enabling a directed corridor involving either zone can be blocked by the permitted nested zone. Align route-availability validation with the service-zone overlap policy, including canonical containment and same-State checks; add tests for allowed nested LGA overlap, disallowed partial overlap, cross-State overlap and shared-edge touch.

**Route pricing maker-checker is absent.** The rate records include `createdByUserId`, but publish does not reject the creator publishing their own tariff. Availability changes similarly have no second-actor approval. This is not a proven defect until policy is chosen, but it is a high-impact pricing-governance decision. Decide whether tariff creation/update and publication require separate actors, and whether corridor enablement/disablement requires independent approval. Permission bundles alone do not implement maker-checker.

**Route pricing test coverage is thin.** `test/platform-route-pricing.service.test.js` currently tests draft update persistence and refusal to edit an active rate. Validator tests cover core schema constraints. The service's create, setAvailability, publish, retire, overlap detection, endpoint state/availability checks, tariff version races, and audit atomicity are not covered by that service test file. Add isolated service tests plus at least one mounted-route test for each mutation family.

### 13.5 Canonical LGA Admin boundary reference endpoint

The `GET /geography/admin/lgas/:id/reference-boundary` endpoint is a reference overlay, not the canonical runtime resolver. It finds the latest dataset by case-insensitive exact LGA name and parent State name, takes at most two matches, and returns geometry only when exactly one match has `validationStatus=STRUCTURE_VALIDATED`. It does not require the dataset-level VERIFIED attestation or an approved identity mapping. This is acceptable only if the UI and API documentation clearly label the result as a non-authoritative reference suggestion and never treat it as a saved service-zone boundary or proof of coverage.

The Admin LGA CRUD service:
- requires an active State/country for creation;
- uppercases optional codes;
- blocks deletion when service zones reference the LGA;
- writes before/after audit events for updates and deletes;
- does not require a reason for create/update/delete;
- does not currently alter LGA State via the validator, which is good.

The reference-boundary test currently proves exact name/parent matching and ambiguous-match rejection, but not that the returned geometry is non-authoritative, sourced from a VERIFIED dataset, or explicitly prevented from being auto-applied. Add tests and UI contract labeling so the reference endpoint cannot be mistaken for canonical geometry.

### 13.6 Booking-time geographic enforcement

The parcel booking assessment:
1. Loads active Nigeria parcel zones whose service availability is enabled and effective.
2. Validates each zone boundary and resolves pickup and destination independently. Any invalid active parcel boundary fails closed; multiple matching zones fail closed except for the same-State LGA-specific-over-state-wide precedence.
3. Loads the verified canonical administrative snapshot and resolves both coordinates independently.
4. For LGA-specific zones, proves the full service-zone polygon is contained in the resolved canonical LGA polygon.
5. Checks service-zone State and optional LGA IDs match the canonical coordinate resolution.
6. Validates any customer-supplied State/LGA assertions against the coordinate-derived IDs.
7. Repeats the complete assessment inside the booking repository's Serializable transaction immediately before persistence, so preflight results are not trusted as a booking promise.

This is the correct overall authority order. Keep booking-time checks even after Admin readiness improves; readiness is operational guidance, not a durable authorization token or coverage guarantee.

### 13.7 Test map and missing adversarial cases

| Area | Existing tests inspected | Missing high-value cases |
|---|---|---|
| Canonical resolver | `nigeria-administrative-coordinate-resolution.test.js`; `geographic-intelligence.service.test.js`; `geographic-intelligence.batch.test.js` | mapped IDs absent from canonical snapshot; LGA mapped to a different existing State; stale canonical snapshot attestation; dataset VERIFIED but identity report not bound |
| Identity mapping report | `nigeria-boundary-identity-mapping.test.js` | prove production dataset attestation is bound to report hash/key, not only read-only report output |
| Boundary geometry | `service-zones-readiness.test.js`; geometry tests | candidate validation budget exceeded during Admin overlap scan; malformed active candidate blocks readiness |
| Service-zone lifecycle | `service-zones-admin.service.test.js`; `service-zones-readiness.test.js` | active LGA reassignment re-runs canonical containment; reason requirement; malformed overlapping active candidate; transaction audit rollback on failure |
| Booking geography | `geo03-service-zone-resolution.test.js`; `parcel-booking-location-assessment.test.js`; booking freshness tests | full app integration for stale zone/LGA identity after Admin mutation; invalid zone among multiple active zones; canonical mapping target mismatch |
| Platform route pricing | `platform-route-pricing.service.test.js`; `platform-route-pricing.validators.test.js`; `platform-route-tariff-assessment.service.test.js` | service tests for create/availability/publish/retire; permitted nested zone overlap; partial/cross-State overlap; creator self-publish; route version concurrency; audit atomicity |
| Geography Admin | `geography-admin.service.test.js`; `phase-3b-geography-authorization.test.js` | reason/evidence; reference boundary source attestation/labeling; full mounted app authorization matrix per read/write method |

### 13.8 Prioritized findings

**P1 — resolve before the new authorization migration**
1. Revalidate canonical target State/LGA membership and define runtime canonical-snapshot freshness in the resolver, despite the separate mapping report.
2. Re-run service-zone readiness whenever an active zone's LGA association changes.
3. Align platform route corridor overlap checks with the explicitly permitted same-State LGA-specific-over-state-wide parcel policy.
4. Make service-zone readiness fail closed on malformed active serviceable candidate boundaries, matching booking behavior.
5. Standardize availability end-time semantics across service-zone Admin, route availability and booking repository.
6. Close the attestation TOCTOU gap by rechecking feature/mapping digests inside the approval transaction; define runtime invalidation when the canonical snapshot changes.
7. Decide whether full LGA-within-parent-State topology must be proven exactly; current attestation uses vertex/midpoint screening, not a formal polygon containment proof.

**P2 — authorization and governance policy**
1. Split geography/service-zone/platform-pricing read and mutation capabilities.
2. Require reasons for material geography, boundary, LGA association, service activation and route availability mutations.
3. Decide maker-checker for platform tariff publication and corridor availability.
4. Label and constrain LGA reference boundary as non-authoritative.

**P3 — test and observability completeness**
1. Expand platform route service tests to every mutation and failure path.
2. Add the missing canonical mapping target, LGA reassignment and nested-zone corridor regression tests.
3. Add mounted Express tests proving unauthorized bundle denial and correct bundle access once the permission middleware exists.

### 13.9 ADM-01A exit status update

- [x] Trace platform route-pricing service, validators, controller and primary test coverage.
- [x] Trace service-zone Admin lifecycle, repository, validators and readiness tests.
- [x] Trace canonical State/LGA preparation, identity mapping, point resolution and booking-time composition.
- [x] Trace geography Admin LGA CRUD and reference-boundary endpoint.
- [x] Identify concrete service-level consistency gaps and missing adversarial tests.
- [x] Verify the attestation report includes identity-mapping findings and a canonical snapshot digest.
- [x] Confirm the topology report validates individual polygons but not full parent-State containment; attestation hierarchy containment is a vertex/midpoint screen only.
- [x] Identify the attestation approval TOCTOU gap: child feature/mapping rows are not re-hashed inside the approval transaction and do not automatically bump the parent dataset revision.
- [ ] Fix and test the attestation TOCTOU gap and runtime canonical-snapshot freshness.
- [ ] Trace remaining Admin services (finance, partner settlement, manual payout, integrations, support and operational recovery) through repositories and tests.
- [ ] Complete route-to-service-to-test and OpenAPI reconciliation.
- [ ] Approve maker-checker, mandatory reason and sensitive-evidence policies.


### 14. ADM-01A remaining Admin service audit — finance, settlement, support, integrations and custody

Audit scope for this pass: current `main` source for route → controller → service → repository/transaction behavior, with focused review of service tests. Findings below are source-verified; no test suite was executed during this audit.

#### 14.1 Finance and refund lifecycle

**Route and audience**
- `POST /finance/refund-requests` is authenticated CUSTOMER-only, requires the finance idempotency key, and validates the refund request.
- Admin refund listing, review, provider reconciliation and ledger reconciliation routes are authenticated ADMIN-only.
- The older driver-payout list/confirmation methods remain in `finance.service.js`, but no route in the mounted Finance router exposes them. Keep them dormant; do not infer a payout capability from their presence.

**Verified controls**
- Refund request creation checks that the payment attempt belongs to the caller's parcel sender or ride passenger, requires a succeeded payment, bounds the amount against captured funds and already pending/processing/processed refunds, and persists the request plus audit event inside a Serializable transaction.
- Idempotency replay requires the same payment attempt, amount, requester and reason. Concurrent serialization conflicts are retried with a bounded limit.
- Refund review uses a conditional status update, records reviewer identity and writes the audit event in the same transaction. Cancellation-linked rejection also restores the booking state and creates a booking event transactionally.
- Provider submission is deliberately outside the database transaction. Before the external call, the request is moved to PROCESSING and an attempt token is persisted. Ambiguous network/provider outcomes are marked UNKNOWN and held for reconciliation rather than automatically resubmitted. Provider response recording and audit are transactional.
- Reconciliation searches Paystack using a local request marker and requires exactly one match; zero matches remain locked and multiple matches require manual investigation.

**Governance gaps**
1. Refund review does not reject the original refund requester as reviewer. A customer who is also an ADMIN in a test or exceptional account state is not prevented by the service from reviewing their own request. Define and enforce maker-checker for material refunds; at minimum require reviewerId ≠ requestedByUserId.
2. Refund review schema accepts a review note, but the service does not require a non-empty reason for approve/reject. The audit event's reason can therefore be null.
3. Refund reconciliation has no explicit second-actor or independent reviewer control. Decide whether provider reconciliation is an operational read/verification permission or a financial mutation permission, and enforce the chosen boundary.
4. `recordRefundProviderResult` and webhook status updates are separate transaction paths. They are individually transactional, but reconciliation's provider-result persistence and terminal status application are not one transaction. Preserve idempotent retry behavior and test partial completion explicitly.
5. `confirmPayout` and `listPayouts` in the Finance service are dormant legacy methods; they must not be re-exposed as the new manual-settlement workflow.

#### 14.2 Partner payables and settlement batches

**Route and audience**
- `GET /partner/payables` is partner-member self-service. The service derives partner IDs from the authenticated user's active memberships and restricts results to active, verified partners.
- Admin payable listing, payable approval, adjustment creation/approval, batch creation/listing/approval and reconciliation are ADMIN-only.
- Do not apply a broad Admin guard to the partner self-service route.

**Verified controls**
- Adjustment creation requires a positive minor-unit amount, a mandatory reason and idempotency key; it records creator identity and an audit event in the same transaction.
- Adjustment approval rejects self-approval, checks the current payable state and applies the adjustment, payable mutation and audit event in one transaction. Full reversal moves the payable to VOIDED.
- Batch creation validates the period, checks idempotency, selects only approved/unbatched positive payables for one partner and one currency, creates batch items, conditionally claims all selected payables, and writes the audit event in one transaction. A partial claim aborts the transaction.
- Reconciliation stores actor, expected/actual amount, outcome, optional external reference/evidence/note, payable state changes and audit event transactionally. MATCHED requires exact amount and an external reference; VARIANCE requires a differing amount.
- Matched reconciliation may post an internal ledger reclassification for qualifying operational payables, but does not initiate a bank transfer. An external reference is evidence of a reported transfer/reconciliation, not proof that Logistic Hub initiated it.

**Governance gaps**
1. Payable approval does not reject the payable's creator; the route has no reason field. This is inconsistent with adjustment approval's explicit maker-checker.
2. Settlement-batch approval does not reject the batch creator and has no mandatory reason. The creator is not currently persisted as a first-class batch creator field in the service's create path; if policy requires independent approval, persist and enforce the maker identity rather than infer it from audit history.
3. Batch reconciliation does not reject the batch creator/approver or require an independent actor. It also permits note omission for VARIANCE and DISPUTED outcomes. Require a meaningful reason and evidence policy for non-matched outcomes.
4. Reconciliation can be repeated while status is RECONCILIATION_REQUIRED. Each attempt creates another reconciliation record. This may be intentional, but define whether a previous variance/dispute must be explicitly resolved and ensure repeated attempts cannot silently overwrite the audit interpretation.
5. Current service tests are extremely thin: two tests cover batch total/item derivation and matched reconciliation exactness. There are no focused service tests in this file for payable approval, adjustment maker-checker, batch approval actor separation, duplicate/concurrent batch claims, variance/dispute evidence, audit rollback or reconciliation replay.

#### 14.3 Support and operational cases

**Route and audience**
- Customer ticket creation/listing/message routes are authenticated and ownership-scoped in the service.
- Admin/support queue, update and escalation routes deliberately share `ADMIN` and `SUPPORT`; this is a mixed-audience surface.
- Operational-case queue and update routes are ADMIN-only today. Case assignment accepts an eligible ADMIN or SUPPORT user, but the authority to administer the case remains Admin-only.

**Verified controls**
- Ticket creation verifies linked parcel/ride booking ownership.
- Ticket message reads hide INTERNAL messages from customers; message creation prevents customers from writing INTERNAL messages.
- Message creation and audit are in one transaction.
- Support escalation verifies the parcel booking belongs to the ticket customer, creates the operational case, links the ticket, and writes both audit events in one transaction.
- Ticket status transitions are explicit; closed tickets cannot be changed; resolution/closure requires a resolution summary.
- Operational cases enforce a strict lifecycle (OPEN → TRIAGED → IN_PROGRESS → RESOLVED → CLOSED), require a resolution summary, validate assignee role/status/email verification, and update plus audit in a Serializable transaction with bounded serialization retries.

**Governance gaps**
1. Support ticket assignment validates assignee role but does not validate ACTIVE status or email verification. This is weaker than operational-case assignment.
2. Support ticket update accepts no independent mandatory reason for status, priority or assignment changes. The service places resolution text in the audit reason field; that is not a substitute for the operator's decision rationale.
3. Operational-case update likewise has no separate reason field. Resolution is required for RESOLVED but priority/assignment/status changes can occur without a decision reason.
4. Support queue access returns ticket subject/description and operational linkage to both ADMIN and SUPPORT. Sensitive attachments/evidence must remain separately permissioned; do not infer that SUPPORT queue access authorizes private driver documents, financial records or internal platform configuration.
5. Support escalation is idempotent when the ticket already links to an existing case, but the current support service test file was not found at the guessed path during this pass. Confirm actual test inventory and mounted-route coverage before claiming full support regression coverage.

#### 14.4 Integration client and credential governance

**Route and audience**
- The entire `/admin/integrations` router is authenticated ADMIN-only.
- Generic integration shipment, packing evidence, webhook and quote routes are separate integration-facing routes and must not inherit the Admin router's permission policy.

**Verified controls**
- Client creation, scope changes, status changes, credential issue/revoke and billing-agreement create/status changes use repository transactions and write operational audit events within those transactions.
- Client responses are allowlisted through `safeClient`; credential issuance stores a hash, returns the secret once, and does not return it in subsequent list responses.
- Revoked clients cannot be reactivated; a new client must be registered.
- Credentials can only be issued to active clients; billing agreements have versioned lifecycle checks and effective-window checks.
- Credential and client status/scope changes carry a mandatory reason in validators and audit snapshots.

**Governance gaps**
1. No maker-checker is enforced for scope expansion, client activation, credential issuance/revocation or billing-agreement activation. These actions can materially expand external system authority. Decide which require independent approval, especially scope expansion and credential issuance.
2. Credential revoke replay returns without a new audit event; this is reasonable for an idempotent no-op, but tests should explicitly prove no secret material is ever logged or included in audit snapshots.
3. Billing-agreement version allocation reads MAX(version) then creates the next version inside a transaction, but the service-level audit did not establish a serializable isolation level or an explicit uniqueness-race retry. Verify database uniqueness constraints and concurrent create behavior.
4. Existing service tests cover client creation, one-time secret issuance, revoked-client terminality and agreement version increments. They do not cover scope/status mutation reason enforcement, credential revocation audit, credential/client ownership consistency, active agreement sibling race, or transaction rollback of audit failures.

#### 14.5 Custody and operational recovery

**Route and audience**
- Admin custody handover/intake/recovery lists, recovery initiation/cancellation, recovered-intake disposition, phone verification and hub operator governance are ADMIN-only.
- Hub recovery receipt, hub operational reads, handovers and physical custody decisions are authenticated party/member workflows. The receiving hub operator—not Admin—confirms physical receipt; a releasing actor cannot confirm their own handover.
- Hub operator self-service is scoped to active membership and exact hub IDs; manager staff administration is scoped to the caller's MANAGER membership.
- These routes are mixed-audience operational workflows. Do not convert all custody paths into Admin-only permissions.

**Verified controls**
- Custody handover creation and confirmation use transaction-scoped checks, row locks and explicit party validation. The service rejects self-confirmation, validates active/verified parties and assignments, checks payment and lifecycle state, and writes audit events in the same transaction.
- Rejected handovers create an operational case transactionally. Hub intake confirmation validates measured weight, optional complete dimensions, hub capacity, parcel category and exact package-attribution coverage.
- Package-level custody interval events and partner earning assessments are created in the same transaction as the custody confirmation.
- Admin hub recovery initiation requires a paid parcel assignment already in custody, an active safety hold linked to a matching active SAFETY_INCIDENT case, no active recovery/competing custody, and a selected active hub within the source leg's service zones. It locks leg then assignment and writes reasoned audit evidence.
- Hub recovery receipt is performed by an active member of the selected hub, validates source assignment/hold/case state and capacity, and persists intake and recovery state transactionally.
- Admin recovered-intake disposition requires a confirmed recovery intake and a paid IN_TRANSIT booking, locks leg/intake/capacity, checks there are no pending handovers or conflicting active intakes, and requires a reason. Continuation validates zones/hubs, route state, later legs and blocking operational cases before creating the next leg and approving the disposition.
- Recovery cancellation is limited to pending, not-yet-received recovery and requires a reason. It does not release the original safety hold.
- Hub operator membership/status/role/dispatch changes require reasons, are transactionally audited, protect the last active manager, and prevent self-service manager membership changes.

**Governance gaps and boundary notes**
1. Admin phone verification is a sensitive identity assertion. The route requires a reason and verification method, but current service behavior accepts a declared method; the audit did not find a separately enforced evidence artifact or independent reviewer. Define permitted evidence and review standards before assigning this to a broad operational bundle.
2. Admin custody/recovery list routes expose detailed operational and evidence-linked records. Keep read permission separate from recovery mutation and sensitive evidence access.
3. Recovery disposition is a consequential operational override but is not a financial action; it still needs a distinct operational intervention permission and mandatory reason.
4. The generic custody workflow correctly preserves physical two-party receipt/handover. Admin must not be allowed to fabricate physical confirmation or bypass hub operator receipt.
5. The custody service test file is substantial (over 1,300 lines) and covers party ownership, self-confirmation, package attribution, recovery eligibility, hub receipt, continuation, selected executor matching and safety-hold preservation. Mounted-app authorization and adversarial concurrency tests still need explicit confirmation.

#### 14.6 Operational-trip pricing, platform-managed execution and manual settlement — mounted implementation verified

The earlier conclusion that these endpoints were absent from current-main's mounted route tree was incorrect. The first audit inspected the parent partner-pricing router but missed its nested Admin child routers. Current `main` mounts them through this chain:

- `src/app.js` mounts `partnerPricingRouter` at `/api/v1`.
- `partner-pricing.routes.js` mounts `createPartnerPricingAdminRouter` under `/admin`.
- `partner-pricing.admin.routes.js` applies `authMiddleware` and `requireRole("ADMIN")` before mounting `createOperationalTripPricingRouter`, `createManualOperationalSettlementRouter` and `createHubServiceTariffsAdminRouter`.
- Therefore all six operational-trip/status/manual-settlement routes are mounted and inherit ADMIN authentication/authorization. The six OpenAPI operations are not orphaned.

**Operational-trip quote path**
- `GET /admin/parcel-bookings/:bookingId/operational-plan`
- `GET /admin/parcel-bookings/:bookingId/operational-quotes`
- `POST /admin/parcel-bookings/:bookingId/operational-quotes`
- `operational-trip-pricing.service.js` checks that the booking is DRAFT, both endpoint zones are active and available for parcel delivery, the current route topology matches the submitted plan, hubs remain eligible, partner agreements are active/verified/in currency, and internal execution cost does not exceed the customer total.
- Quote creation runs in a Serializable transaction with bounded P2034 retries. It supersedes prior OFFERED quotes, increments the booking quote version, stores the operational plan/private payee and payout snapshot, and writes both booking event and operational audit event transactionally. A human reason is mandatory.
- The customer-facing quote view omits driver payee and payout details. Acceptance revalidates the operational quote before creating the delivery plan.
- Focused service tests exist in `test/operational-trip-pricing.service.test.js`; delivery-plan behavior is tested in `test/delivery-plan.test.js`. The audit did not locate a mounted HTTP route test for the three Admin quote endpoints.

**Platform-managed leg progression**
- `PATCH /admin/delivery-legs/:legId/platform-managed-status`
- Requires a reason and allows only ASSIGNED → IN_TRANSIT → COMPLETED/FAILED. It verifies the leg is tagged `ADMIN_OPERATIONAL_TRIP` + `PLATFORM_MANAGED_DRIVER` and the parcel booking is paid.
- The initial read occurs before the write transaction; the transaction uses conditional `updateMany({ where: { id, status } })` and writes the booking event and operational audit event atomically. Concurrent state changes are rejected.
- No separate evidence artifact or independent reviewer is required. A reason alone is the current evidence record for a manually asserted execution status. This needs an explicit operational evidence policy.

**Manual settlement**
- `GET /admin/delivery-legs/:legId/manual-settlement`
- `POST /admin/delivery-legs/:legId/manual-settlement/settle`
- The GET reads the settlement by unique delivery-leg ID and returns payee name/phone, amount, status, reason and external payment reference to Admin.
- The POST requires an external `paymentReference` and reason. It does not initiate a bank transfer. It accepts only PENDING settlements attached to COMPLETED legs on paid bookings; it rejects a reused payment reference; same-reference replay for an already-PAID settlement returns the existing result.
- The transaction conditionally changes PENDING → PAID, posts a ledger journal moving the amount from operational customer funds to manual driver settlement clearing, writes the operational audit event and booking event, then returns the updated settlement. The Prisma schema makes both `deliveryLegId` and non-null `paymentReference` unique.
- The action is a record of an externally completed payment, not proof that the payment provider/bank transfer was independently verified. The system trusts the Admin-supplied reference.

**Material control gaps / questions**
1. No maker-checker or independent reviewer is enforced for marking the settlement PAID. Any ADMIN who can reach the route can record the external payment. The earlier policy review already identified Finance maker-checker as unresolved; this route must be included explicitly.
2. `ManualOperationalSettlement.createdByUserId` is populated by `createMultiLegPlan` during customer quote acceptance using the accepting customer's `actorUserId`. It is not the Admin who authored the operational quote. Do not use this field as the operational quote maker identity. The Admin quote actor is recorded on booking/audit events; the settlement record does not directly retain that actor.
3. Settlement balance sufficiency is calculated with a ledger-entry aggregate inside a transaction, but the route does not explicitly request Serializable isolation or acquire a documented account lock. The account upsert may serialize concurrent work through database conflict locking, but that is an implicit behavior and not a concurrency guarantee established by the current tests. Add a concurrent-settlement test proving available funds cannot be spent twice.
4. The unique payment-reference constraint protects against duplicate references at the database level, but concurrent duplicate-reference behavior and conversion of a unique-constraint race into a stable 409 response were not established by the reviewed route tests.
5. Manual settlement and platform-managed status route-level tests were not located in this pass. The existing operational-trip test covers service quote creation/revalidation, not mounted route authorization, manual status transitions, external settlement replay, ledger posting, audit rollback or concurrency.
6. The manual settlement route accepts a human-entered payment reference without external evidence attachment/verification. Define what reference format, evidence artifact, review and retention are required before granting this capability to a broad Operations bundle.
7. Keep the UI label explicit: “Record externally completed payout”. Never describe this action as “Pay driver” or “Initiate transfer”.

**Contract and validator findings**
- OpenAPI marks these routes implemented and they are mounted through nested routers.
- `validate-route-contract.js` is still incomplete as a proof of route parity:
  - It only checks mounted → documented; it does not check documented `implemented` → mounted.
  - Its `app.use(prefix, router)` parser captures only the first argument after the prefix. Mounts such as `app.use("/api/v1/maps", requireAuth, mapsRouter)` and `app.use("/api/v1/parcel-bookings", requireAuth, parcelBookingsRouter) and app.use("/api/v1/ride-bookings", requireAuth, rideBookingsRouter)` capture `requireAuth`, not the router, so those mounted routers are not traversed.
  - It stores actual routes in a `Set`, which collapses duplicate method/path declarations and therefore cannot detect shadowing or route collisions.
  - Its nested-router parser supports only a narrow literal-prefix form and does not prove middleware order or inherited authorization.
- Confirmed live collision: `src/app.js` mounts `discoveryRouter` at `/api/v1` before `adminUsersRouter` at `/api/v1/admin/users`. Both declare `GET /api/v1/admin/users`. Express reaches the discovery handler first; its strict query schema accepts `q`, not the dedicated Admin directory's `search` parameter. The intended AdminUsers list handler is shadowed. The dedicated router's tests mount it in isolation, so they do not catch production mount order. The route inventory test compares declarations/guard symbols and also does not mount `src/app.js`.
- The validator's current green result must not be described as complete bidirectional or collision-free API parity.

**Required disposition**
1. P1: resolve the `GET /admin/users` collision by giving the path one owner and add a mounted-`app` regression test for the exact frontend `search` query contract.
2. P1: strengthen route discovery to resolve middleware-wrapped mounts and nested routers, preserve duplicate declarations, and compare both directions. Every OpenAPI operation marked `implemented` must map to exactly one mounted method/path; every mounted method/path must be documented with an allowed status. Explicitly model separately mounted OpenAPI files.
3. Add mounted HTTP tests for operational-trip quote read/create, status progression and manual settlement, including non-Admin denial, booking/leg scope, state preconditions, replay, reference uniqueness, ledger/audit atomicity and concurrent funds protection.
4. Decide maker-checker, evidence requirements and quote-maker identity retention for manual payout recording before permission-bundle migration.
5. Preserve the current Admin-only inherited guard and do not move these nested routes into a mixed-audience router.

#### 14.7 Cross-service policy decisions and priorities

**P1 — before authorization migration**
1. Enforce independent actors for refund review, payable approval and settlement-batch approval; decide whether manual external payout recording also requires an independent reviewer and define the exception policy for reconciliation.
2. Separate Admin/support queue read, ticket mutation, case mutation and sensitive evidence access; validate active/verified support assignees.
3. Preserve integration routes as a separate machine-identity surface; do not apply human Admin bundles to generic integration authentication.
4. Preserve custody's two-party physical receipt and membership scope; separate Admin recovery authorization/disposition from hub receipt.
5. Add explicit reason fields for refund review, payable/batch approval, settlement variance/dispute, support ticket changes and operational-case changes.
6. Define sensitive evidence requirements for phone verification, settlement reconciliation and operational recovery.

**P2 — high-impact governance**
1. Maker-checker for integration scope expansion, credential issue and billing-agreement activation.
2. Define approval and evidence thresholds by financial/operational risk rather than giving every mutation one generic ADMIN permission.
3. Establish read-only vs mutation vs sensitive-evidence permission keys for Finance, Support, Integrations and Recovery.
4. Persist maker identity for settlement batches if independent approval is required.

**P3 — tests and verification**
1. Expand partner-settlement tests beyond the current two tests to approval, actor separation, adjustments, concurrency, variance/dispute and audit rollback.
2. Expand integration Admin tests to scope/status/revoke/audit and concurrent agreement versioning.
3. Add mounted-app authorization tests for all mixed-audience support/custody/integration paths.
4. Add service tests for reason enforcement and support assignee eligibility.
5. Add mounted HTTP and concurrency tests for operational-trip quote creation, platform-managed status transitions and manual settlement, including funds-balance protection and unique-reference races.
6. Resolve the mounted GET /admin/users collision and test the production app mount order.
7. Replace the one-way, middleware-blind, Set-based route scanner with bidirectional, collision-aware route reconciliation.



#### 14.9 Hub application and hub-point governance — service audit extension

**Hub applications**
- Partner application submission is authenticated and service-authorized: applicant must be an active, email-verified user, an active OWNER member of the partner, the partner must be active/verified, and the service zone plus parent geography must be active.
- Applicant history is scoped by applicant user ID. Withdrawal is scoped to the applicant and PENDING state.
- Admin list, approve and reject are ADMIN-only. Approve/reject require a reason. Approval rechecks partner, applicant, OWNER membership and zone state, then creates a PENDING hub point, assigns the applicant as MANAGER, updates the application and writes both application/hub audit events in one Serializable transaction.
- Approval is replay-safe after an application is APPROVED and has a hubPointId. Repository transaction uses Serializable isolation but does not implement bounded P2034 retry; concurrent submission/approval failure behavior is not covered by the reviewed tests.
- **Self-approval gap (directly reachable):** approve() does not reject reviewerUserId === applicantUserId. The Admin partner-member route can add any active, email-verified user as OWNER and does not prevent an Admin from assigning their own account; partner-execution.service.addMember does not enforce target role compatibility or actor/target separation. That Admin can then submit a hub application (the application service checks membership, not User.role) and approve it with the same account. Add an explicit reviewer/applicant prohibition, review whether ADMIN accounts may hold partner OWNER memberships, and add an adversarial end-to-end test covering the Admin self-assignment → application submission → attempted self-approval sequence.
- Existing tests: test/hub-applications.routes.test.js covers non-Admin denial, applicant-scoped history and strict payload validation; test/hub-applications.service.test.js covers OWNER-only submission, atomic submit audit, approval and manager assignment, owner revalidation, reasoned rejection and applicant-only withdrawal. No mounted src/app.js test or self-approval/concurrent-approval test was located.

**Hub-point lifecycle**
- Admin hub list/create/update/status, operator verification review and public-service configuration are ADMIN-only. Hub-operator membership add/update is also Admin-only and uses a separate service.
- Activation validates partner status/verification, at least one active verified MANAGER, active parent geography, parcel service availability, verified operator details, opening hours, accepted parcel types and capacity configuration. Closing is blocked while there are open delivery legs, received/exception intakes, pending custody handovers or open operational cases. Lifecycle transitions are monotonic; ACTIVE hubs must be suspended before certain changes.
- Hub-point create/update/status and public-service changes are transactionally audited with before/after state. Status/create/update/public-service validators do not require a human reason, so the audit reason is null. Operator-verification notes are optional and become the audit reason when supplied. These material network/readiness/customer-discoverability mutations need a reason policy.
- Hub-operator membership changes require a reason, require active email-verified users, prevent removing/demoting the only eligible manager of an active hub, and are transactionally audited.
- Hub-point service availability currently treats endsAt === now as active (gte), while other audited route/booking availability paths use an exclusive end boundary. Standardize the [start,end) convention across hub operations.
- test/hub-points-admin.routes.test.js exists but only proves that the hub Admin list route denies CUSTOMER and allows ADMIN. It does not exercise create/update/status/public-service mutations, lifecycle gates, last-manager protection, reason requirements, concurrent status changes or audit rollback. Add service and mounted-route coverage for those paths.

**Authorization design implications**
- Keep hub application review distinct from routine hub-point administration; add a no-self-approval invariant.
- Separate hub-point read, lifecycle mutation, operator verification and hub-operator membership management permissions if risk-based bundles are adopted.
- Require reasons for status, operational-detail, public-service/discoverability and operator-verification decisions; preserve two-party custody receipt as a hub-operator action, never an Admin simulation.



#### 14.10 Driver administration and private verification evidence — service audit extension

**Admin driver/vehicle operations**
- Admin driver directory, vehicle directory and driver audit reads are behind the nested ADMIN-only drivers Admin router.
- Driver suspend/reinstate requires a reason. The service transaction updates suspension/reinstatement fields, forces the driver offline/unavailable and writes before/after operational audit in the same transaction.
- Driver profile verification, vehicle verification and service-zone coverage mutations are ADMIN-only and require a reason. Driver/vehicle verification reviews write decision reasons through their service path.
- Driver capability/vehicle capability Admin review routes are separately declared in the nested capabilities router and require ADMIN. Review payloads require a reason.
- The driver Admin status service reads current state and then updates by ID inside a default-isolation transaction; it does not use a conditional update/CAS on the observed suspension state. Concurrent suspend/reinstate requests can race and produce conflicting or duplicate audit outcomes. Add a concurrency test and conditional transition update.
- Existing tests include test/drivers-admin.routes.test.js (driver/vehicle directory authorization and pagination) and test/drivers-admin-suspension.routes.test.js (suspension, audit and audit-history read). They do not cover concurrent status transitions, verification, coverage or capability review. test/driver-documents.service.test.js exercises service behavior, but no mounted Admin document-review/download HTTP test was located.

**Private driver verification documents**
- Driver applicants upload/list/download their own documents under authenticated DRIVER/CUSTOMER routes; Admin document list/review/download routes are behind an ADMIN guard.
- Admin review requires a reason, validates pending-only review and expiry, then updates document status and writes an audit event transactionally.
- Download verifies that the caller is ADMIN or the document owner's user, returns private bytes with no-store/nosniff headers, and writes a download audit event. The route currently treats every ADMIN as eligible for sensitive document download; it does not distinguish ordinary driver-directory access from private evidence access.
- Permission design must separate driver directory read, driver/vehicle mutation, document review and private document evidence download. SUPPORT must not inherit private driver document access through a broad support or user-assistance bundle.



#### 14.11 Customer parcel quote lifecycle — duplicate mounted route collision

A second, higher-impact duplicate route owner exists in addition to GET /admin/users.

**Confirmed mount order**
- src/app.js mounts partnerPricingRouter at /api/v1 before parcelBookingsRouter at /api/v1/parcel-bookings (the latter is mounted with requireAuth middleware).
- partner-pricing.routes.js declares:
  - POST /parcel-bookings/:bookingId/quotes
  - GET /parcel-bookings/:bookingId/quotes
  - POST /parcel-bookings/:bookingId/quotes/:quoteId/accept
  - POST /parcel-bookings/:bookingId/quotes/:quoteId/reject
- parcel-bookings.routes.js declares the same four final method/path pairs under its /api/v1/parcel-bookings mount.
- Express reaches the partner-pricing handlers first. The corresponding parcel-bookings controller handlers are shadowed for these paths.

**Behavioral divergence**
1. Quote creation in the first router calls the same createCustomerShipmentQuotesService.createQuote function as the parcel-bookings controller, so the core creation service is shared, although validators and response/error handling are separately implemented.
2. Quote listing differs. The first router permits the sender plus ADMIN/SUPPORT, queries shipmentQuote directly and returns only items. The parcel-bookings controller delegates to service.listQuotes, which enforces sender ownership and returns latestAssessment metadata as well as items. The first handler therefore drops the persisted latest quote-assessment recovery data from the customer response.
3. Quote acceptance differs materially:
   - The first router reimplements acceptance inline.
   - The parcel-bookings controller delegates to customer-shipment-quotes.service.acceptQuote, which re-resolves the route, checks currency and package facts, revalidates PLATFORM_OPERATIONAL_TARIFF assessment signatures/totals, revalidates PLATFORM_ROUTE_RATE and PARTNER_RATE_CARD versions/amounts, and uses a Serializable transaction with bounded retry.
   - The first handler has explicit revalidation branches for PLATFORM_ROUTE_RATE, PARTNER_RATE_CARD and ADMIN_OPERATIONAL_TRIP, but no PLATFORM_OPERATIONAL_TARIFF branch. For that source it skips the corresponding current-tariff assessment/signature/total checks and proceeds through acceptance. This is a fail-open gap for tariff changes after quote issuance.
   - Conversely, customer-shipment-quotes.service.acceptQuote currently treats ADMIN_OPERATIONAL_TRIP as an unsupported source, while the first router has a dedicated validateOperationalTripQuote branch. Neither handler alone covers every source correctly; the logic needs one unified acceptance service with all supported quote-source branches.
   - The first acceptance handler uses a default-isolation Prisma transaction and has no bounded P2034 retry; the customer quote service uses Serializable isolation with bounded retry. This is another reason the two implementations cannot remain competing owners.\nBooking status also differs: the first handler selects AWAITING_PARTNER_ASSIGNMENT only for PLATFORM_ROUTE_RATE and AWAITING_PAYMENT for other quote sources; the service handler currently selects AWAITING_PARTNER_ASSIGNMENT. The correct transition must be explicitly decided per quote source and contract, not left to whichever router wins mount order.
4. Quote rejection is also duplicated. The first handler writes a booking event in its transaction; the service rejectQuote path changes quote state but does not write the same event. Audit/event behavior therefore differs by handler.
5. The first GET handler's broader ADMIN/SUPPORT audience may be intentional, but that access rule and latestAssessment response must be preserved deliberately when consolidating. Do not simply remove the first handler and silently remove support/admin visibility.

**Tests and severity**
- test/customer-shipment-quotes.service.test.js covers the service path, including platform tariff revalidation, ownership, expiry, replay and rejection behavior. It does not prove the production route reaches that service.
- The reviewed partner-pricing Admin tests do not exercise the customer quote lifecycle through src/app.js. No mounted-app regression test was located for the duplicate routes or their order.
- P1: route order currently selects an acceptance implementation that does not revalidate PLATFORM_OPERATIONAL_TARIFF quotes, and it shadows the more complete service path for that source. A stale tariff can therefore be accepted through the mounted route.
- Resolve by assigning one owner to the four customer quote paths and implementing one unified service that supports PLATFORM_OPERATIONAL_TARIFF, PLATFORM_ROUTE_RATE, PARTNER_RATE_CARD and ADMIN_OPERATIONAL_TRIP; preserve sender ownership, intentional Admin/Support read access, latestAssessment response, booking-event audit, idempotency/replay and the approved per-source booking lifecycle.
- Add mounted src/app.js tests that prove the chosen handler is reached for each quote source and that tariff changes after issuance are rejected.




#### 14.13 Platform pricing and payout-rule publication — maker-checker audit

- Platform operational tariffs and platform driver payout rules are router-wide ADMIN-only. Create, publish, retire and availability mutations require a reason and write before/after operational audit events in Serializable transactions.
- Both tariff and payout-rule create paths store createdByUserId. Their publish services do not compare the publisher with createdByUserId, so the same ADMIN can create and publish their own draft.
- Retire and availability changes also have no independent approver. A reason and immutable audit record are not substitutes for separation of duties.
- The platform route-pricing service has the same policy gap: rate records retain createdByUserId, but publish does not reject the creator; route availability changes have no maker-checker.
- These are configuration controls that determine customer charges and/or internal driver payout amounts. They must be included in the finance/platform-pricing maker-checker matrix, with risk-based treatment for draft creation, publication, retirement and emergency availability withdrawal.
- The reviewed platform-route-pricing service test file covers draft update and active-rate edit refusal only; it does not cover create/publish/retire/availability actor separation or concurrent publication. No focused operational-tariff or driver-payout-rule test files were located by the candidate-path search in this pass.



#### 14.15 Partner commercial governance — beneficiary identity, agreements and rate-card publication

- Partner profile/status mutations are transactionally audited and require reasons. Partner status transitions recheck verification, active OWNER membership and active assignment constraints; suspending a partner can suspend active agreements.
- Beneficiary identity revision creation is a high-risk financial identity assertion. The service stores a verification evidence reference, immediately sets verifiedByUserId/verifiedAt/effectiveFrom to the creating Admin, and writes an audit event with a required reason. There is no independent verifier or second approval. Evidence is referenced by a string; this service does not itself validate the external evidence artifact.
- Agreement creation produces a DRAFT agreement and audit event. Activation checks partner eligibility, effective dates, a verified beneficiary revision and absence of another active agreement; it snapshots the beneficiary and terms into a revision and stores approvedByUserId. It does not enforce that the activating Admin differs from the Admin who created the agreement.
- Rate-card creation and rate addition are reasonless draft-building operations but audited. Publication requires a reason and validates active agreement, partner, effective dates and non-empty rates; it retires prior active cards and activates the new version in one Serializable transaction. It does not prevent the same Admin who created the card/rates from publishing it.
- Hub service rate cards are another Admin-managed commercial schedule. Creation and rate addition are audited draft operations without a human reason; publication and retirement require a reason and run in Serializable transactions with bounded retries. Publication validates agreement/partner/hub eligibility, effective windows, rate shape, selector ambiguity and overlapping active-card windows, but does not require a publisher distinct from the draft/rate author. Include hub-service tariff publication in the same maker-checker policy.
- The current partner-pricing Admin tests cover role denial, pagination, partner profile/status reasons, agreement/rate-card lifecycle reasons and publication prerequisites. They do not establish independent actor separation for beneficiary verification, agreement activation, parcel rate-card publication or hub-service rate-card publication.
- Define risk-based maker-checker for beneficiary identity verification, agreement activation and rate-card publication. Draft creation can remain a maker action; activation/publication should require a different authorized reviewer or a tightly scoped, audited emergency exception. Preserve immutable beneficiary and agreement revision snapshots.

#### 14.16 ADM-01A service-audit exit status update

- [x] Trace Finance refund route, service, repository and provider reconciliation path.
- [x] Trace partner payable, adjustment, settlement-batch creation/approval/reconciliation service and transaction boundaries.
- [x] Trace Support ticket/message/escalation and operational-case services.
- [x] Trace Integration Admin client, scope, credential and billing-agreement lifecycle.
- [x] Trace custody handover, hub intake, Admin recovery authorization, hub receipt and recovery disposition.
- [x] Inspect focused service test inventory for partner settlement, integration Admin, custody and operational cases.
- [x] Record manual external payout as a separate previously audited operational financial action and preserve its boundary.
- [x] Locate and trace the nested operational-trip, platform-managed status and manual-settlement route/controller/service/transaction paths.
- [ ] Add mounted HTTP and concurrency tests for operational-trip and manual-settlement routes.
- [ ] Add hub-application self-approval denial and concurrent approval tests.
- [ ] Add hub-point lifecycle/reason/last-manager tests and align availability end-boundary semantics.
- [ ] Add driver-admin conditional transition/concurrency tests and separate private driver-document read permission.
- [ ] Define maker-checker for platform route tariffs, operational tariffs, availability and driver payout-rule publication.
- [ ] Define maker-checker for beneficiary identity verification, partner agreement activation and partner rate-card publication.
- [ ] Resolve the GET /admin/users mount collision and add an app-level regression test.
- [ ] Consolidate duplicate parcel quote lifecycle routes and add app-level acceptance tests for every supported quote source.
- [ ] Replace the route-contract scanner's middleware-blind and duplicate-collapsing logic; prove bidirectional route parity.
- [ ] Complete route-to-service-to-test and OpenAPI reconciliation for every Admin route.
- [ ] Approve maker-checker, mandatory reason, sensitive-evidence and initial Admin bundle policies.
