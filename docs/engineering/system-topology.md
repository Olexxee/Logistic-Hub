# Logistic Hub — cross-repository system topology

**Status:** Static topology analyzers are merged across all three repositories. The backend CI now generates a report-only cross-repository API contract comparison using exact checked-out commit SHAs.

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
  -> same-origin /api/v1 proxy
  -> Backend Render API
  -> Prisma
  -> Neon PostgreSQL

Admin / Driver / Partner / Hub browser
  -> Operational Vercel application
  -> same-origin /api/v1 proxy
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

The operational frontend analyzer was merged through [Olexxee/logistic-frontend PR #168](https://github.com/Olexxee/logistic-frontend/pull/168) at merge commit `72979ee82c608a3a681dbc68edf43a0218cef9c3`. The Customer frontend analyzer was merged through [Olexxee/logistichub PR #11](https://github.com/Olexxee/logistichub/pull/11) at merge commit `1503c797729d53a135e106333d9aa4bd04a1b370`. Both repositories generate independent route, component-dependency and API-call inventories. The backend topology workflow checks out both public repositories at `main`, records the exact revisions, and reconciles their API calls against backend OpenAPI and mounted Express routes.

## Cross-repository contract reconciliation

The analyzer matches frontend HTTP method and normalized path templates against OpenAPI operations and the recursively expanded mounted Express route inventory. It also compares source-level authentication-disabled, CSRF and idempotency signals against documented requirements. This is a route-contract signal comparison, not proof of request/response schema parity or runtime compatibility.

The scheduled and manually dispatchable backend topology workflow checks out both private frontend repositories at their current `main` revisions only when the backend repository has a `CROSS_REPO_READ_TOKEN` Actions secret with read-only Contents access to both. It then generates their topology reports, runs the contract comparison and uploads a combined artifact. Without the secret, backend topology checks continue and the cross-repository stage is explicitly skipped. The report records the exact backend, operational frontend and Customer frontend SHAs. Findings are report-only pending human review; no endpoint is auto-fixed or declared vulnerable from a static mismatch.

## Cross-system authorization graph

The backend topology workflow also generates a static route-to-API-to-endpoint graph. It joins frontend route dependency closures and guard names to API call sites, then matches those call sites to backend endpoint security signals and OpenAPI security declarations. The graph intentionally does not infer role grants from guard names or generic middleware identifiers. Exact role/resource authorization still requires service-level membership/ownership analysis and adversarial tests. See [cross-system authorization topology](cross-system-authorization-topology.md).

## Cross-system lifecycle graph

The workflow policy graphs are now reconciled with Prisma status enums and exact state-name references in backend source and tests. The report distinguishes documented states, persisted enum members, missing enum coverage, and source/test co-occurrence for each documented transition. Co-occurrence is an evidence index, not proof that a transition is implemented or asserted. When the authorization artifact is available, backend endpoint and frontend route/API nodes are linked to likely lifecycle ownership groups. See [cross-system lifecycle topology](cross-system-lifecycle-topology.md).

## Cross-system deployment graph

The deployment analyzer maps the three source repositories, GitHub Actions workflows, Vercel configuration, the documented Render backend, Neon PostgreSQL and embedded backend workers. It emits a prerequisite-first graph and reports deployment configuration gaps without querying or changing live provider settings. The operational frontend API client defaults to relative `/api/v1`, while its committed Vercel config has no explicit API rewrite; verify the Vercel `VITE_API_BASE_URL` environment value or dashboard rewrite before treating this as a production defect. The backend has no committed `render.yaml`; the Render service remains an external configuration boundary. See [cross-system deployment topology](cross-system-deployment-topology.md).

## Cross-system failure propagation graph

The failure analyzer joins runtime composition, external provider inventory, durable worker/event pipelines and deployment dependencies. It models the Render process and Neon database as shared failure domains, separates Vercel frontend availability from backend API availability, scopes external provider failure to affected capabilities, and carries explicit retry/dead-letter evidence where available. It also flags worker factories without confirmed startup wiring. This is a static impact model, not an incident history or resilience guarantee. See [cross-system failure propagation topology](cross-system-failure-propagation-topology.md).

## Remaining system-level engineering phase

1. Produce and review the real three-repository contract, authorization, lifecycle, deployment and failure-propagation artifacts after configuring the repository-managed read-only frontend access secret.
2. Extend frontend topology inventories to capture guard role/permission props and compare them against backend policy definitions.
3. Replace lifecycle token co-occurrence with source-backed transition verification: service methods, compare-and-set writes, transaction boundaries, authorization, events, worker consumers and adversarial assertions.
4. Add request/response schema compatibility checks where the source types and OpenAPI schemas can be compared reliably.
5. Convert only reviewed invariants into CI enforcement with a versioned exception register.
6. Audit and consolidate superseded README and phase documents after the graphs have stable ownership and current evidence.

The current state is a multi-repository topology system with automated source, runtime, data, route-security and API path/method reconciliation. It is not yet a complete runtime trace or a proof of end-to-end business-flow correctness.
