# Logistic Hub — Application-wide architecture topology

**Status:** Static source, runtime, data, ownership, layer, workflow, HTTP, external-integration and initial durable-event inventories; full business-workflow reconciliation remains incomplete.  
**Source baseline:** `main` at `86b5c2c887a46498c6e438bf28e0e3922e5ef5f6` (1 December 2026).  
**Scope:** Backend application under `src/`.

## Objective

Maintain an evidence-backed model of the whole backend rather than a collection of disconnected module diagrams. The topology must distinguish:

1. **Code dependency topology** — which source files import which other files.
2. **Runtime composition topology** — entrypoints, Express middleware, mounted routers and embedded workers.
3. **Data ownership topology** — which modules own and mutate each database aggregate.
4. **Business workflow topology** — state transitions, prerequisites, events, jobs and cross-module orchestration.
5. **External integration topology** — databases, payment/email/maps providers and partner APIs.

These are related graphs, not one interchangeable graph. A source import edge does not prove a business prerequisite.

## Product-wide system boundary

The backend analyzer is not, by itself, the whole Logistic Hub product map. The product spans the backend API, the operational web application and the separate Customer web application. See [Cross-repository system topology](system-topology.md) for repository ownership, deployment boundaries, external dependencies and the remaining frontend topology work.

## Current application composition observed in source

- `src/server.js` starts the HTTP application, Prisma connection and embedded polling workers.
- `src/app.js` configures Express middleware, mounts API routers, and installs not-found/error handlers.
- API modules are grouped under `src/modules/`; cross-cutting capabilities are under `src/shared/`.
- Prisma is the persistence boundary. Module repositories perform database access; services coordinate business rules; controllers/routes expose HTTP behavior.
- Background work currently runs in the same Node process. The architecture map must not assume separately deployed workers.

## Domain/module inventory

The current source tree contains these backend module directories:

| Domain group | Module directories |
|---|---|
| Identity and access | `auth`, `admin-users`, `security`, `audit` |
| Customer and discovery | `customer`, `customer-addresses`, `customer-transport-partners`, `discovery`, `maps`, `media`, `support`, `notifications` |
| Geography and serviceability | `geography` |
| Booking and fulfilment | `parcels`, `rides`, `assignments`, `dispatch`, `delivery-legs`, `custody`, `cancellations`, `execution-readiness`, `partner-execution`, `operational-cases` |
| Partner and hub operations | `hub-applications`, `hub-points`, `hub-additional-operations`, `hub-additional-operation-charges`, `drivers`, `operations-control` |
| Commercial and finance | `partner-pricing`, `platform-route-pricing`, `platform-operational-pricing`, `partner-settlement`, `finance`, `payments` |
| Integrations and platform | `integrations`, `health` |

This is a directory inventory, not a declaration that every module is an independent bounded context. Ownership boundaries require service/repository/schema inspection.

## Static source dependency graph

Run:

```sh
npm run architecture:topology
npm run architecture:topology:summary
npm run architecture:topology:dot
```

The analyzer scans local JavaScript files below `src/`, `seed/` and `scripts/`, resolves relative ESM imports/exports (including runtime dependencies imported from the root seed directory), and creates dependency-first edges:

`dependency -> consumer`

It runs Kahn's topological sorting and reports strongly connected components when cycles prevent a complete ordering. It also aggregates source edges into architecture groups (application, platform, shared capability and domain module).

### Interpretation

- A complete file-level topological order means the analyzed static import graph is acyclic.
- The architecture-group graph is an aggregation of many files into domain groups. It can show a strongly connected group component even when the file-level import graph is acyclic: this means there are dependencies in both directions between groups, not necessarily a direct file-import cycle.
- Group-level mutual coupling is an architectural finding to inspect, not automatically a defect; it may arise from shared middleware, cross-domain orchestration or misplaced ownership.
- Unresolved relative imports are reported separately.
- Third-party package imports are not graph nodes.
- The graph is deterministic and intended for CI artifact generation and architectural review.

### Explicit limitations

Static import analysis does **not** infer runtime function calls, database foreign keys, repository ownership, dependency injection, event/outbox delivery, queue consumers, HTTP calls, configuration gates, or business prerequisites. It does not prove that a workflow is safe or that a module can operate independently. Dynamic/computed imports and non-JavaScript resources are outside the initial analyzer.

## Runtime composition topology

Run:

```sh
npm run architecture:runtime
npm run architecture:runtime:summary
```

The runtime inventory reads the actual Express application and server entrypoint. It records 45 mounted router registrations at the inspected baseline, their registration order, base paths, router import paths, explicit mount guards, terminal handlers and embedded worker factories/startup calls. Express registration order is a sequence and is deliberately not passed through topological sorting.

This also distinguishes a worker factory that is imported or a start function that is defined from a worker that is explicitly invoked at startup. At the inspected source baseline, the outbox, driver-assignment expiry and integration-webhook delivery workers have explicit startup calls. The driver-eligibility alert worker has a factory and start function but no explicit startup invocation in server.js; this is a review finding, not an automatic conclusion that the worker is defective.

## Prisma relational topology

Run:

```sh
npm run architecture:data
npm run architecture:data:summary
```

The data inventory parses Prisma models and relation fields that declare both local foreign-key fields and referenced fields. Edges point from referenced parent model to the model containing the foreign key. It reports model counts, relation counts, self-relations, unresolved relation targets and strongly connected components.

This is a relational dependency graph, not a model-ownership map. It does not infer which module is allowed to mutate a model, which transaction boundary governs a write, or whether cascade behavior is safe. Those require repository/service call-site inspection and explicit ownership decisions. The current schema includes one self-relation on HubCustodyPackageEvent (the opening/closing custody-event chain); its strongly connected component is a legitimate relational self-reference, not evidence of a schema defect.

## Layer dependency topology

Run `npm run architecture:layers` to inspect import boundaries between repositories, routes, controllers, validators, middleware, services, workers and shared infrastructure. This complements the model-ownership report: the former analyzes code dependencies; the latter observes Prisma delegate access. Candidate boundary findings are diagnostic until reviewed against runtime behavior and approved layering rules. See [Layer dependency audit](layer-dependency-audit.md).

## External integration topology

Run `npm run architecture:integrations` to inventory provider configuration keys, source references, literal endpoint hosts, network call sites, inbound webhook routes and activation/security gates. The analyzer covers PostgreSQL, Google Maps, Resend, Paystack, Cloudinary, Firebase/Google Cloud Storage and partner-configured webhook destinations. It distinguishes inbound provider callbacks (such as Paystack) from partner webhook endpoint-management routes; partner webhook delivery is outbound. It reports environment variable names only; it never reads or emits secret values, connection strings or dynamic webhook URLs. This is a source inventory, not a live provider-account or production-configuration check. See [External integration topology](external-integration-topology.md).

## Route security topology

Run `npm run architecture:route-security` to join Express mounts, router-level middleware and literal endpoint registrations. The report inventories authentication, authorization, CSRF, validation, rate-limit, idempotency, webhook-signature and async-error-wrapper signals per endpoint. It produces review candidates for human inspection; it does not certify authorization or automatically classify an endpoint as vulnerable. Dynamic and chained route declarations remain explicit limitations. See [Route security topology](route-security-topology.md).

## Runtime event topology

Run `npm run architecture:events` to trace the two currently evidenced durable event pipelines: transactional notification email through the outbox, and integration shipment events through webhook fan-out and delivery. It also checks embedded worker factory startup and shutdown calls in `src/server.js`. The initial inventory flags the driver-eligibility alert worker as defined but not started or stopped by the inspected entrypoint. This is a review finding, not permission to enable it. See [Runtime event topology](runtime-event-topology.md).

## Current source-derived domain topology audits

The following focused source audits now supplement the static analyzers and policy-derived graphs:

- [Cross-domain prerequisite DAG](cross-domain-prerequisite-dag.md) — conditional prerequisite ordering across identity, geography, pricing, quote, execution, custody and settlement. It records a blocked customer END_TO_END partner payment bootstrap.
- [Financial lifecycle topology](financial-lifecycle-topology.md) — collection, refunds, payouts, partner payables, settlement batches and ledger postings.
- [Assignment and dispatch topology](assignment-dispatch-topology.md) — legacy parcel, ride and route-aware leg matching, assignment reservations and cancellation invariants.
- [Partner and custody execution topology](partner-custody-execution-topology.md) — partner assignments, physical handovers, hub intake and separate recovery workflows.
- [Quote and pricing topology](quote-pricing-route-topology.md) — pricing authorities, route modes, immutable quote snapshots and payment prerequisites.
- [Geography and serviceability topology](geography-serviceability-topology.md) — canonical administrative identity, operational service zones, route availability and hub activation.
- [Identity and eligibility topology](identity-eligibility-onboarding-topology.md) — actor onboarding, KYC, partner membership/contracts and integration-client prerequisites.
- [Async events and exception topology](async-events-notifications-exceptions-topology.md) — outbox, outbound webhooks, operational cases and worker startup.

These documents are source-derived domain views, not a completed end-to-end implementation proof. Their findings still require focused adversarial tests and production-state verification where noted. The unified prerequisite graph remains conditional because payment/assignment order differs across local-driver, hub-assisted, end-to-end partner, admin operational-trip, ride and integration flows.

## Required next graph layers

| Layer | Required evidence | Expected output |
|---|---|---|
| Persistence ownership | Repository query/write usage, service call graph and transaction boundaries | Model-to-owner and cross-owner access matrix (candidate scanner added; human adjudication pending) |
| Workflow orchestration | Services, state machines, outbox events, job handlers and idempotency | Workflow DAGs and transition graphs |
| Business workflow implementation reconciliation | Status enums, service transition guards, transactions, idempotency, events and tests for each lifecycle | Evidence matrix connecting documented transitions to implementation and tests (not yet implemented) |
| Operational prerequisites | Explicit readiness checks, feature gates and activation services | Conditional prerequisite DAGs |

## Architecture invariants

- Controllers remain thin; domain decisions belong in services; persistence operations belong in repositories; transaction boundaries must be explicit and consistent with existing repository conventions.
- A module must not silently take ownership of another module's aggregate by writing directly around its owning service.
- Customer bookings, delivery legs, assignments, custody events, payments, ledger entries and partner settlements are distinct concepts and must not be collapsed into one status or record.
- Geography reference data does not imply operational service coverage.
- Service activation, route eligibility, availability and pricing are separate conditions; parcel corridor tariff requirements must not become universal prerequisites for unrelated services.
- Payment initialization, refunds, payouts and partner remittances remain independently gated. A topology report must never imply authorization to activate them.
- Global ADMIN / PLATFORM_OWNER identities remain separate from partner memberships.

## Documentation policy

This document is the architecture entry point, not a replacement for detailed policy, audit, migration or evidence records. Detailed documents remain authoritative for their own contracts. The documentation index should link current operational references and classify superseded implementation notes; it must not delete source evidence merely to reduce file count.

## Prisma model ownership candidates

The next analyzer, `npm run architecture:ownership`, scans Prisma delegate usage and classifies repository, route, controller, service, worker and other access. It distinguishes read from write paths and reports candidate repository modules. Its output is a candidate ownership map only; it does not declare the owning module or enforce writes. See [Prisma model ownership audit](model-ownership-audit.md).

## Workflow and state-machine topology

Run `npm run architecture:workflows` to generate policy-derived state-machine graphs and service-zone activation prerequisite DAGs. State machines may contain legitimate cycles; prerequisite graphs must be acyclic. The current report is documentation-derived and awaits transition-by-transition reconciliation against services, persistence and tests. See [Workflow and state-machine topology](workflow-state-machine-topology.md).

## Initial workflow findings

See [Workflow topology — initial findings](workflow-topology-findings-2026-12-01.md) for the first measured lifecycle graphs, the expected parcel matching retry cycle and the remaining workflow families.

## HTTP route topology

Run `npm run architecture:http` to join Express router mounts with literal endpoint registrations and file-level route dependencies. The report is a static inventory, not proof of authorization or runtime reachability. See [HTTP route topology](http-route-topology.md).

## Initial measured findings

See [Application topology — initial findings](application-topology-findings-2026-12-01.md) for the first CI-generated counts, the 14-group mutual-coupling component, the Prisma custody-event self-relation and the embedded-worker startup review finding.

## Verification boundary

The analyzers and graph primitive are static source tooling. The first CI run on this branch reported 418 JavaScript files, 787 local dependency edges, 48 architecture groups, 234 cross-group dependencies and zero unresolved relative imports. The file-level import graph was acyclic; the aggregated architecture-group graph contained one strongly connected component of 14 groups, indicating mutual cross-group coupling that needs deeper ownership review. The runtime inventory found 45 Express router mounts and four worker factories, of which three have explicit startup calls. The Prisma inventory found 104 models and 275 explicit foreign-key relation fields (243 unique model dependencies), with one legitimate self-relation. These are source-derived counts, not production runtime measurements.

The analyzers are not connected to production data and perform no database writes, service-zone changes, migration or operational activation. CI publishes JSON reports as artifacts; use the reports as an audit baseline, not as a business-readiness certificate.


## Whole-product contract topology

The cross-repository API compatibility analyzer is documented in [cross-repository contract topology](cross-repository-contract-topology.md). It compares the Customer and operational frontend API call inventories against OpenAPI and the mounted Express route graph. It is report-only until findings have been reviewed and explicit enforcement rules are approved.


## Enforced architecture invariants

The Application Topology workflow now fails if model-ownership analysis detects direct Prisma write delegates in route or controller modules. The current mainline baseline is zero for both layers. Exceptions are not implicit: a future exception must be documented, narrowly scoped, time-bounded and reviewed before the gate is changed.
