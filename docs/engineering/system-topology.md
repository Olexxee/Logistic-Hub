# Logistic Hub — cross-repository system topology

**Status:** Static topology analyzers are merged across all three repositories. Backend-only topology artifacts run in CI. The automated three-repository contract, authorization and cross-system reports require read-only access to the two private frontend repositories; that credential is not yet configured.

## System components

| Component | Repository | Responsibility | Runtime boundary |
|---|---|---|---|
| Backend API and domain services | [Olexxee/Logistic-Hub](https://github.com/Olexxee/Logistic-Hub) | Identity, authorization, geography, serviceability, pricing, booking, rides, parcel fulfilment, dispatch, delivery legs, custody, partner operations, finance and integrations | Express 5 / Node.js 22, deployed as a Render service |
| Operational web application | [Olexxee/logistic-frontend](https://github.com/Olexxee/logistic-frontend) | Platform Admin, Driver Hub, Support, Partner and Hub-operator workspaces | React 19 / TypeScript / Vite, deployed on Vercel |
| Customer web application | [Olexxee/logistichub](https://github.com/Olexxee/logistichub) | Customer registration, account, addresses, parcel and future ride journeys | React 19 / TypeScript / Vite, deployed on Vercel |
| Primary database | Neon PostgreSQL | Durable application state and transactional records | Accessed by backend Prisma client; not accessed directly by browser clients |
| Background processing | Embedded backend workers | Transactional email outbox, driver-assignment expiry and partner webhook delivery | Runs in the same Node process as the API; no separately deployed worker is assumed |

## Request and data flow

```text
Customer browser
  -> Customer Vercel application
  -> Vercel API base URL / proxy configuration
  -> Backend Render API
  -> Prisma
  -> Neon PostgreSQL

Admin / Driver / Partner / Hub browser
  -> Operational Vercel application
  -> Vercel API base URL / proxy configuration
  -> Backend Render API
  -> Prisma
  -> Neon PostgreSQL

Backend transactional events
  -> PostgreSQL outbox / webhook delivery records
  -> embedded Node workers
  -> Resend or partner-configured HTTPS endpoint
```

The two frontends are separate products with separate route trees. They share the backend as the authority for identity, role/resource authorization, serviceability, pricing, booking state, dispatch, custody and financial records.

## External systems

| System | Backend use | Gate / boundary |
|---|---|---|
| Neon PostgreSQL | Primary persistence | Backend-only database access |
| Google Maps Platform | Geocoding, Places and route computation | Provider selection and API key required |
| Resend | Transactional email | Production email provider configuration; delivery through outbox |
| Paystack | Payment initialization, verification and refund integration | Payment checkout is currently blocked; do not infer activation from route existence |
| Cloudinary | Media/evidence storage | Complete credential set required |
| Firebase / Google Cloud Storage | Legacy storage adapter | Service-account and bucket configuration required |
| Partner webhook destinations | Outbound shipment event delivery | Database-managed URL, encrypted signing secret, HTTPS and public-DNS validation |

## Cross-repository contracts

The backend remains authoritative for:

- API paths and request/response schemas, with `docs/openapi.yaml` as the contract source.
- Success envelope `{ success: true, data }` and structured error envelope.
- Access-token authorization and HttpOnly refresh-cookie behavior.
- CSRF header requirements for browser session mutations.
- Idempotency-key semantics for supported mutations.
- Integer minor-unit money representation.
- State transitions, eligibility, service coverage, pricing, payment state, custody and settlement.

Frontend route guards are presentation boundaries, not security controls. A UI route, button or hidden menu does not grant or revoke backend permission.

## Topology-tool coverage

The backend CI currently generates static reports for source dependencies, runtime composition, Prisma relations, model-ownership candidates, layer dependencies, documented state machines, HTTP route inventory, external integrations, durable event pipelines and endpoint security signals.

The operational frontend analyzer was merged through [Olexxee/logistic-frontend PR #168](https://github.com/Olexxee/logistic-frontend/pull/168), then improved through [PR #169](https://github.com/Olexxee/logistic-frontend/pull/169) and [PR #170](https://github.com/Olexxee/logistic-frontend/pull/170); latest merge commit `67037acbd3a6639855b16a5035d34ca7edb41237`. The Customer frontend analyzer was merged through [Olexxee/logistichub PR #11](https://github.com/Olexxee/logistichub/pull/11) at merge commit `1503c797729d53a135e106333d9aa4bd04a1b370`. Both repositories generate independent route, component-dependency and API-call inventories. The backend topology workflow checks out both private frontend repositories at `main` only when `CROSS_REPO_READ_TOKEN` is configured, records the exact revisions, and reconciles their API calls against backend OpenAPI and mounted Express routes.

## Cross-repository contract reconciliation

The analyzer matches paired frontend HTTP method/path alternatives against OpenAPI operations and the recursively expanded mounted Express route inventory. Conditional method and path branches are correlated when they share the same source condition; string-literal union path parameters are expanded into finite alternatives; unknown dynamic methods remain unresolved rather than being guessed as GET. It also compares source-level authentication-disabled, CSRF and idempotency signals against documented requirements. This is a route-contract signal comparison, not proof of request/response schema parity or runtime compatibility.

The scheduled and manually dispatchable backend topology workflow checks out both private frontend repositories at their current `main` revisions only when the backend repository has a `CROSS_REPO_READ_TOKEN` Actions secret with read-only Contents access to both. It then generates their topology reports, runs the contract comparison and uploads a combined artifact. Without the secret, backend topology checks continue and the cross-repository stage is explicitly skipped. The current automated run is therefore backend-only. Findings are report-only pending human review; no endpoint is auto-fixed or declared vulnerable from a static mismatch.

## Latest static topology baseline

The latest independent frontend reports show:

| Inventory | Operational frontend | Customer frontend |
|---|---:|---:|
| TypeScript source files | 123 | 56 |
| Local import edges | 290 | 104 |
| React Router routes | 64 | 37 |
| Routes with detected guards | 58 | 34 |
| API client call sites | 237 | 24 |
| Unresolved relative imports | 0 | 0 |
| Import cycles | 0 | 0 |

A manual method/path reconciliation of the generated frontend artifacts against the backend mounted Express route inventory found **216 unique frontend method/path pairs and 216 mounted-route matches**. The 274 total method/path alternatives comprise 250 operational and 24 Customer alternatives; repeated call sites collapse to 216 unique pairs. The backend inventory contains 314 mounted method/path pairs, of which 98 are not referenced by either frontend. Those 98 are not automatically dead endpoints: they may serve integrations, external clients, or other operational consumers. The Customer frontend report also contains 19 legacy `/admin` route entries rendered as workspace placeholders; keep them explicitly classified as prototype scaffolding and do not treat them as production Admin ownership.

Evidence snapshots:
- Backend mounted-route inventory: `b063390f3d4d09b9b0243cd9fee23aa83a97be77` (route files were unchanged by the later contract-analyzer-only PR #394; current backend main includes merge `dbe7e3a86d1a296418474f95df261ca3f418fb4b`).
- Operational frontend topology report: PR #170 source SHA `29b377989a871c18c60c37aa7e8babacc4eeb93f`, merged to main as `67037acbd3a6639855b16a5035d34ca7edb41237`.
- Customer frontend topology report: main SHA `1503c797729d53a135e106333d9aa4bd04a1b370`.

This manual reconciliation proves only source-level method/path alignment with mounted Express registrations. It does not prove OpenAPI request/response schema parity, authorization correctness, business-rule equivalence, lifecycle correctness, or production reachability. The automated SHA-aligned combined report remains pending the repository secret.

## Manual Vercel project configuration review — 1 December 2026

Read-only inspection of the connected Vercel account confirmed these source/configuration relationships:

- Operational project `logistic-frontend`: `src/services/api-client.ts` defaults to relative `/api/v1`. The repository includes `api/v1/[...path].js`, a Vercel serverless catch-all that reads `LOGISTIC_HUB_API_ORIGIN` and forwards the request under `/api/v1`, preserving authorization, cookies, CSRF and idempotency headers. Vercel environment metadata lists `VITE_API_BASE_URL` and `LOGISTIC_HUB_API_ORIGIN` for production, preview and development; encrypted values were not decrypted.
- Customer project `logistichub`: Vercel environment metadata sets `VITE_API_BASE_URL` to `/api/v1` for production, preview and development. Its `vercel.json` rewrites `/api/v1/:path*` to `https://logistic-hub-w4ma.onrender.com/api/v1/:path*`.

This confirms that the repository contains an API proxy path for both frontends and corrects the earlier operational-deployment analyzer false positive, which inspected only `vercel.json` and missed Vercel file-system API functions. It does not prove that a production request reaches the intended Render deployment: no secret values were decrypted and no authenticated production API smoke test was performed.
## Topological sorting

Topological ordering is generated separately for each graph whose edges express prerequisites:

- Backend source imports: prerequisite-first order of 436 files across 796 dependency edges; acyclic, with no blocked nodes or strongly connected components.
- Operational frontend imports: prerequisite-first order of 123 files across 290 dependency edges; acyclic.
- Customer frontend imports: prerequisite-first order of 56 files across 104 dependency edges; acyclic.
- Deployment dependency graph: acyclic.
- Failure-propagation dependency graph: acyclic.
- Parcel service-zone activation prerequisites: `ADMIN_ACTIVATION_REQUESTED` → `ZONE_CREATED_INACTIVE` → `BOUNDARY_VALIDATED` → `SERVICE_AVAILABILITY_CONFIGURED` → `READINESS_REVALIDATED` → `ZONE_ACTIVE`.
- Non-parcel service-zone activation prerequisites: `ADMIN_ACTIVATION_REQUESTED` → `NON_PARCEL_PRICING_CONFIGURED` → `ZONE_CREATED_INACTIVE` → `BOUNDARY_VALIDATED` → `SERVICE_AVAILABILITY_CONFIGURED` → `READINESS_REVALIDATED` → `ZONE_ACTIVE`.

These orders belong to distinct graph types. Do not collapse source imports, runtime deployment prerequisites, data relationships, lifecycle transitions and failure propagation into one untyped DAG; their edges have different meanings. A topological order proves only that the analyzed dependency graph is acyclic and sortable, not that a production workflow has completed or that a state transition is valid at runtime.
## Structural review findings

The backend baseline reports 436 source files, 796 source-dependency edges and no unresolved relative imports; Prisma inventory covers 104 models and 275 foreign-key relations with no unresolved relation targets. The analyzers also surfaced review candidates that should not be auto-fixed:

- 43 route-to-service direct import candidates.
- 526 Prisma delegate access sites outside repository-layer files, including 26 route-layer delegate sites and 14 route-layer write sites.
- 45 mutation endpoints flagged for idempotency review and 2 routes flagged for validation-signal review.
- Four documented lifecycle graphs cover parcel booking, ride booking, driver assignment and delivery legs: 44 documented states and 40 transitions. Seven documented states lack test-token references and four lack source-token references. These are evidence gaps, not proof of missing implementations.
- The driver-eligibility alert worker has a factory, polling loop, shutdown function and unit tests, but its startup and shutdown functions are not invoked from `src/server.js`. It remains dormant; do not wire it into the Render process until intended activation, batch fairness, idempotency and operational load are reviewed.
- The backend has no committed `render.yaml`. Read-only Vercel inspection found the operational catch-all API function and its configured environment-variable metadata, plus the Customer app's explicit `/api/v1` rewrite. Encrypted operational environment values were not decrypted, and no authenticated production API smoke test was run.

The direct database writes in route modules and the lifecycle evidence gaps should be audited before converting any static candidate into a CI failure.
## Cross-system authorization graph

The backend topology workflow also generates a static route-to-API-to-endpoint graph. It joins frontend route dependency closures and guard names to API call sites, then matches those call sites to backend endpoint security signals and OpenAPI security declarations. The graph intentionally does not infer role grants from guard names or generic middleware identifiers. Exact role/resource authorization still requires service-level membership/ownership analysis and adversarial tests. See [cross-system authorization topology](cross-system-authorization-topology.md).

## Cross-system lifecycle graph

The workflow policy graphs are now reconciled with Prisma status enums and exact state-name references in backend source and tests. The report distinguishes documented states, persisted enum members, missing enum coverage, and source/test co-occurrence for each documented transition. Co-occurrence is an evidence index, not proof that a transition is implemented or asserted. When the authorization artifact is available, backend endpoint and frontend route/API nodes are linked to likely lifecycle ownership groups. See [cross-system lifecycle topology](cross-system-lifecycle-topology.md).

## Cross-system deployment graph

The deployment analyzer maps the three source repositories, GitHub Actions workflows, Vercel configuration and file-system API functions, the documented Render backend, Neon PostgreSQL and embedded backend workers. It emits a prerequisite-first graph and reports deployment configuration gaps without querying or changing live provider settings. The operational API client defaults to relative `/api/v1` and uses `api/v1/[...path].js` to proxy through `LOGISTIC_HUB_API_ORIGIN`; the Customer app uses a `vercel.json` rewrite. Vercel environment metadata exists for both projects, but encrypted values were not inspected and no authenticated production API smoke test was run. The backend has no committed `render.yaml`; the Render service remains an external configuration boundary. See [cross-system deployment topology](cross-system-deployment-topology.md).

## Cross-system failure propagation graph

The failure analyzer joins runtime composition, external provider inventory, durable worker/event pipelines and deployment dependencies. It models the Render process and Neon database as shared failure domains, separates Vercel frontend availability from backend API availability, scopes external provider failure to affected capabilities, and carries explicit retry/dead-letter evidence where available. It also flags worker factories without confirmed startup wiring. This is a static impact model, not an incident history or resilience guarantee. See [cross-system failure propagation topology](cross-system-failure-propagation-topology.md).

## Remaining system-level engineering phase

1. Configure `CROSS_REPO_READ_TOKEN` with read-only Contents access to `logistic-frontend` and `logistichub`, then produce and review the automated SHA-aligned three-repository contract, authorization, lifecycle, deployment and failure-propagation artifacts. The manual method/path baseline above is not a substitute for this full report.
2. Extend frontend topology inventories to capture guard role/permission props and compare them against backend policy definitions.
3. Replace lifecycle token co-occurrence with source-backed transition verification: service methods, compare-and-set writes, transaction boundaries, authorization, events, worker consumers and adversarial assertions.
4. Add request/response schema compatibility checks where the source types and OpenAPI schemas can be compared reliably.
5. Convert only reviewed invariants into CI enforcement with a versioned exception register.
6. Audit and consolidate superseded README and phase documents after the graphs have stable ownership and current evidence.

The current state is a multi-repository topology system with automated source, runtime, data, route-security and API path/method reconciliation. It is not yet a complete runtime trace or a proof of end-to-end business-flow correctness.


Topological ordering is generated separately for each graph whose edges express prerequisites:

- Backend source imports: prerequisite-first order of 436 files across 796 dependency edges; acyclic, with no blocked nodes or strongly connected components.
- Operational frontend imports: prerequisite-first order of 123 files across 290 dependency edges; acyclic.
- Customer frontend imports: prerequisite-first order of 56 files across 104 dependency edges; acyclic.
- Deployment dependency graph: acyclic.
- Failure-propagation dependency graph: acyclic.
- Parcel service-zone activation prerequisites: `ADMIN_ACTIVATION_REQUESTED` → `ZONE_CREATED_INACTIVE` → `BOUNDARY_VALIDATED` → `SERVICE_AVAILABILITY_CONFIGURED` → `READINESS_REVALIDATED` → `ZONE_ACTIVE`.
- Non-parcel service-zone activation prerequisites: `ADMIN_ACTIVATION_REQUESTED` → `NON_PARCEL_PRICING_CONFIGURED` → `ZONE_CREATED_INACTIVE` → `BOUNDARY_VALIDATED` → `SERVICE_AVAILABILITY_CONFIGURED` → `READINESS_REVALIDATED` → `ZONE_ACTIVE`.

These orders belong to distinct graph types. Do not collapse source imports, runtime deployment prerequisites, data relationships, lifecycle transitions and failure propagation into one untyped DAG; their edges have different meanings. A topological order proves only that the analyzed dependency graph is acyclic and sortable, not that a production workflow has completed or that a state transition is valid at runtime.
## Structural review findings

The backend baseline reports 436 source files, 796 source-dependency edges and no unresolved relative imports; Prisma inventory covers 104 models and 275 foreign-key relations with no unresolved relation targets. The analyzers also surfaced review candidates that should not be auto-fixed:

- 43 route-to-service direct import candidates.
- 526 Prisma delegate access sites outside repository-layer files, including 26 route-layer delegate sites and 14 route-layer write sites.
- 45 mutation endpoints flagged for idempotency review and 2 routes flagged for validation-signal review.
- Four documented lifecycle graphs cover parcel booking, ride booking, driver assignment and delivery legs: 44 documented states and 40 transitions. Seven documented states lack test-token references and four lack source-token references. These are evidence gaps, not proof of missing implementations.
- The driver-eligibility alert worker has a factory, polling loop, shutdown function and unit tests, but its startup and shutdown functions are not invoked from `src/server.js`. It remains dormant; do not wire it into the Render process until intended activation, batch fairness, idempotency and operational load are reviewed.
- The backend has no committed `render.yaml`. Read-only Vercel inspection found the operational catch-all API function and its configured environment-variable metadata, plus the Customer app's explicit `/api/v1` rewrite. Encrypted operational environment values were not decrypted, and no authenticated production API smoke test was run.

The direct database writes in route modules and the lifecycle evidence gaps should be audited before converting any static candidate into a CI failure.
## Cross-system authorization graph

The backend topology workflow also generates a static route-to-API-to-endpoint graph. It joins frontend route dependency closures and guard names to API call sites, then matches those call sites to backend endpoint security signals and OpenAPI security declarations. The graph intentionally does not infer role grants from guard names or generic middleware identifiers. Exact role/resource authorization still requires service-level membership/ownership analysis and adversarial tests. See [cross-system authorization topology](cross-system-authorization-topology.md).

## Cross-system lifecycle graph

The workflow policy graphs are now reconciled with Prisma status enums and exact state-name references in backend source and tests. The report distinguishes documented states, persisted enum members, missing enum coverage, and source/test co-occurrence for each documented transition. Co-occurrence is an evidence index, not proof that a transition is implemented or asserted. When the authorization artifact is available, backend endpoint and frontend route/API nodes are linked to likely lifecycle ownership groups. See [cross-system lifecycle topology](cross-system-lifecycle-topology.md).

## Cross-system deployment graph

The deployment analyzer maps the three source repositories, GitHub Actions workflows, Vercel configuration, the documented Render backend, Neon PostgreSQL and embedded backend workers. It emits a prerequisite-first graph and reports deployment configuration gaps without querying or changing live provider settings. The operational frontend API client defaults to relative `/api/v1`, while its committed Vercel config has no explicit API rewrite; verify the Vercel `VITE_API_BASE_URL` environment value or dashboard rewrite before treating this as a production defect. The backend has no committed `render.yaml`; the Render service remains an external configuration boundary. See [cross-system deployment topology](cross-system-deployment-topology.md).

## Cross-system failure propagation graph

The failure analyzer joins runtime composition, external provider inventory, durable worker/event pipelines and deployment dependencies. It models the Render process and Neon database as shared failure domains, separates Vercel frontend availability from backend API availability, scopes external provider failure to affected capabilities, and carries explicit retry/dead-letter evidence where available. It also flags worker factories without confirmed startup wiring. This is a static impact model, not an incident history or resilience guarantee. See [cross-system failure propagation topology](cross-system-failure-propagation-topology.md).

## Remaining system-level engineering phase

1. Configure `CROSS_REPO_READ_TOKEN` with read-only Contents access to `logistic-frontend` and `logistichub`, then produce and review the automated SHA-aligned three-repository contract, authorization, lifecycle, deployment and failure-propagation artifacts. The manual method/path baseline above is not a substitute for this full report.
2. Extend frontend topology inventories to capture guard role/permission props and compare them against backend policy definitions.
3. Replace lifecycle token co-occurrence with source-backed transition verification: service methods, compare-and-set writes, transaction boundaries, authorization, events, worker consumers and adversarial assertions.
4. Add request/response schema compatibility checks where the source types and OpenAPI schemas can be compared reliably.
5. Convert only reviewed invariants into CI enforcement with a versioned exception register.
6. Audit and consolidate superseded README and phase documents after the graphs have stable ownership and current evidence.

The current state is a multi-repository topology system with automated source, runtime, data, route-security and API path/method reconciliation. It is not yet a complete runtime trace or a proof of end-to-end business-flow correctness.
