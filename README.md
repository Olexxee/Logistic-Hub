# Logistic Hub — Backend

Logistic Hub is a Nigeria-focused logistics platform for parcel delivery, inter-state shipments and passenger rides. This repository owns the authoritative backend API, domain rules, persistence, authorization and operational services.

## Repositories

| Repository | Responsibility |
|---|---|
| [Logistic-Hub](https://github.com/Olexxee/Logistic-Hub) | Backend API and operational domain |
| [logistic-frontend](https://github.com/Olexxee/logistic-frontend) | Admin, Driver Hub, Support, Partner and Hub workspaces |
| [logistichub](https://github.com/Olexxee/logistichub) | Customer experience and customer-facing SEO |

Keep customer-facing and operational frontends separate. Backend authorization and ownership checks remain authoritative.

## Technology

- Node.js 22.x (ES modules), Express 5, PostgreSQL and Prisma 6.
- API prefix: /api/v1.
- Layering: repository/database → service → controller → validator → route.
- Services own business rules; transaction boundaries and persistence operations remain explicit.
- Money uses integer minor-unit strings. Never use floating-point currency.
- Use idempotency keys for retryable state-changing operations.
- The API and embedded workers run in one Render Web Service process; do not assume a separate worker service.

## Product invariants

- A booking is not a delivery leg. A multi-leg booking can have different drivers, partners, vehicles and custody parties.
- Parcel and passenger-ride workflows are distinct; rides are a first-class service, not a parcel pricing variant.
- Assignment is not custody. Pickup, hub intake/release and recipient confirmation are separate auditable transitions.
- Administrative identity, reference boundaries, operational zones, availability, route eligibility, provider capacity and pricing are distinct concepts.
- A price does not prove serviceability or capacity. Fail closed when required conditions are unresolved.
- Global ADMIN / PLATFORM_OWNER identities must not hold partner memberships.
- Payment initialization, refunds, driver payouts and partner remittances are independently gated.

## Start and verify

- Install dependencies: npm install
- Generate Prisma client: npm run db:generate
- Validate schema: npm run db:validate
- Validate API contracts: npm run api:validate
- Run tests: npm test
- Start server: npm start

## Architecture and documentation

- [Documentation index](docs/README.md) — canonical navigation and documentation governance.
- [Application-wide architecture topology](docs/engineering/application-topology.md) — backend module inventory, dependency graphs and topology tooling.
- [Cross-repository system topology](docs/engineering/system-topology.md) — backend, both frontends, deployment dependencies, route reconciliation and prerequisite-first topological orders.
- [Operational status](docs/operational-status.md) — dated repository status and explicit verification limits.
- [Technical foundation](docs/technical-foundation.md) — engineering conventions.
- [Foundation decisions](docs/foundation-decisions.md) — durable product and architecture decisions.
- [API contracts](docs/api-contracts.md) and [OpenAPI specification](docs/openapi.yaml).
- [Database integrity](docs/database-integrity.md).
- [Frontend contract readiness](docs/frontend-contract-readiness.md).

Detailed audits, source provenance, migration evidence, acceptance records and module-specific policies remain in docs/ and are indexed in docs/README.md. Do not delete dated evidence merely to shorten the landing page.
