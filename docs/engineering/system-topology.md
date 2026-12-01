# Logistic Hub — cross-repository system topology

**Status:** Source-backed repository and runtime boundary map; frontend route/API topology analyzers are implemented in open PRs and cross-repository contract parity remains a follow-up.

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

The operational frontend analyzer is proposed in [Olexxee/logistic-frontend PR #168](https://github.com/Olexxee/logistic-frontend/pull/168), and the Customer frontend analyzer is proposed in [Olexxee/logistichub PR #10](https://github.com/Olexxee/logistichub/pull/10). Both generate independent route, component-dependency and API-call inventories in their own repositories. They are not yet merged. The backend CI does not silently check out either private repository; do not assume the backend GitHub Actions token can read them.

## Next system-level engineering phase

1. Review and merge the operational frontend topology PR after owner approval.
2. Review and merge the Customer frontend topology PR after owner approval.
3. Reconcile both frontend API-call inventories against backend OpenAPI and the recursively expanded mounted endpoint inventory.
4. Identify frontend calls with no backend contract, backend endpoints with no known client, duplicate client wrappers, stale route references and inconsistent request/response types.
5. Add a versioned cross-repository compatibility report. It must state the exact commit SHA of each repository used to generate it.

Until those frontend analyzers and contract-parity checks exist, describe the current tooling accurately as a complete backend topology foundation plus a documented three-repository system map—not as a fully automated whole-product topology.
