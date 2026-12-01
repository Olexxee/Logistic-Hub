# Application topology — initial findings

**Audit date:** 1 December 2026  
**Analyzed branch:** engineering/application-topology-foundation  
**Analyzed commit:** 7a44829e8182caa4dd7137ca0414b4bf1e2897bf  
**Report source:** GitHub Actions artifact from the Application topology workflow  
**Disposition:** Diagnostic only; no domain refactor approved by this report.

## 1. Baseline

| Measure | Result |
|---|---:|
| JavaScript source files scanned | 418 |
| Local dependency edges | 787 |
| Architecture groups | 48 |
| Cross-group dependencies | 234 |
| Unresolved relative imports | 0 |
| File-level import cycles | 0 |
| Express router mounts | 45 |
| Prisma models | 104 |
| Explicit Prisma foreign-key relation fields | 275 |
| Unique model dependency edges | 243 |

The file-level import graph is acyclic. The aggregated architecture-group graph has one strongly connected component containing 14 groups. This is mutual cross-group coupling, not proof of a file-level circular import.

## 2. Mutually coupled architecture groups

The initial component contains:

- assignments
- auth
- delivery-legs
- drivers
- execution-readiness
- geography
- integrations
- media
- notifications
- parcels
- partner-pricing
- platform-operational-pricing
- platform-route-pricing
- shared/jobs

This component is too broad to treat as one bounded context. It reflects multiple different reasons for coupling, some expected and some requiring ownership review.

## 3. Coupling categories to investigate

### 3.1 Cross-cutting authorization

The auth middleware is imported by many route modules. That is an expected cross-cutting dependency, but the current graph treats the auth implementation as a domain module.

Review whether authentication/authorization middleware should be represented as a platform capability with a stable contract, separate from auth-session and identity workflows. Do not move code merely to make the graph appear acyclic.

### 3.2 Shared jobs and domain modules

The source graph shows dependencies between shared/jobs and domain modules, including assignments and notifications/auth route composition. The key review question is whether shared job infrastructure imports domain repositories/routes directly while domain services also import job infrastructure.

Target architecture: domain services publish typed job/outbox intents through stable ports; worker handlers depend on domain application services or narrowly scoped repositories. Avoid shared infrastructure importing route modules.

### 3.3 Parcel, delivery-leg and pricing boundaries

The graph shows mutual dependencies among parcels, delivery-legs and partner/platform pricing. These modules are related by business workflow, but they should not acquire circular ownership of each other's schemas, route handlers or view helpers.

Review these imports individually and classify each as:
- shared contract/type,
- orchestration dependency,
- domain policy dependency,
- persistence shortcut,
- accidental layering violation.

Do not collapse booking, delivery leg, quote, tariff and execution snapshot into one aggregate to remove graph edges.

### 3.4 Driver eligibility, assignments and execution readiness

Drivers, assignments, delivery-legs and execution-readiness form a tightly connected operational cluster. This may reflect legitimate eligibility orchestration, but eligibility rules need one authoritative owner and stable inputs. Review whether drivers expose capability/eligibility facts while assignment and readiness services orchestrate decisions.

### 3.5 Geography and pricing

Geography is consumed by parcel and pricing code, which is expected for location resolution and route eligibility. The boundary to preserve is that geographic reference identity, operational service zones, route availability, provider capacity and pricing are independent facts. A shared geography service may expose facts; it must not become a hidden universal activation gate.

### 3.6 Integrations and core fulfilment

Integration event projection touches assignments and delivery legs, while core workflows consume integration services. Keep external integration adapters at the boundary. Domain workflows should consume normalized commands/events, not depend on external API route modules.

## 4. Prisma self-relation

The Prisma topology contains one self-relation:

- Model: HubCustodyPackageEvent
- Field: openingEvent
- Foreign key: openingEventId -> id
- Relation: HubCustodyPackageEventChain

This represents the opening/closing custody-event chain. It is an intentional relational self-reference and is not a schema defect. The model graph reports it as one strongly connected component because a strict topological ordering cannot place a model before itself.

## 5. Runtime composition finding

The runtime inventory records 45 router mounts in Express registration order and four embedded worker factories:

| Worker factory | Explicit startup call in server.js |
|---|---|
| createOutboxWorker | Yes |
| createDriverAssignmentExpiryWorker | Yes |
| createIntegrationWebhookDeliveryWorker | Yes |
| createDriverEligibilityAlertWorker | No |

The driver-eligibility alert worker has an imported factory and a defined start function but no explicit startup invocation in the inspected server entrypoint. Confirm whether this worker is intentionally dormant, started through another supported path, or missing startup wiring. Do not enable it without checking idempotency, poll overlap, shutdown and operational ownership.

## 6. Remediation sequence

1. Build the repository/service-to-Prisma-model ownership matrix with read/write classification.
2. Trace the 14-group component to concrete import sites and classify intentional versus accidental coupling.
3. Audit shared/jobs dependencies and remove any route-layer imports from infrastructure.
4. Define stable cross-module contracts for parcel quote planning, delivery-leg planning, driver eligibility, pricing assessment and integration event projection.
5. Model workflow/state-machine/event dependencies separately from code imports.
6. Add architecture tests only after approved boundaries are documented; do not freeze the current coupling graph as the desired architecture.

## 7. Safety

This audit is source-derived and read-only. It does not inspect production database contents, execute migrations, modify service zones, approve administrative mappings, enable payments or initiate external transfers. The findings are hypotheses for targeted review, not permission for broad refactoring.
