# External integration topology

**Status:** Static source/configuration inventory; not a live provider health check.

## Run

```sh
npm run architecture:integrations
npm run architecture:integrations:summary
```

The analyzer reads the Zod environment schema and JavaScript source under `src/`. It reports provider configuration key names, files that reference those keys, literal endpoint hosts, likely network call sites, inbound webhook routes and source-documented activation/security gates.

## Current provider inventory

| Provider / boundary | Capability | Configuration / gate |
|---|---|---|
| PostgreSQL | Primary persistence through Prisma | `DATABASE_URL`; runtime readiness uses a database query |
| Google Maps Platform | Geocoding, Places and route computation | `MAPS_PROVIDER=google` requires `GOOGLE_MAPS_API_KEY` |
| Resend | Transactional email | Production requires Resend configuration; delivery uses the encrypted outbox |
| Paystack | Payment initialization, verification and refund processing | Payments are explicitly blocked; refunds and webhook processing have separate gates |
| Cloudinary | Authenticated evidence/media storage | Cloud name, API key and secret must be configured together |
| Firebase / Google Cloud Storage | Legacy object-storage adapter | Service-account credentials and bucket must be configured together |
| Partner-configured webhooks | Outbound shipment event delivery | Database-managed endpoint URLs, encrypted signing secrets, HTTPS and public-DNS validation |

## Interpretation and safety

- Configuration keys are names only. The report never reads or emits values from `process.env`, database URLs, API credentials, private keys, webhook URLs or signing secrets.
- A source integration does not prove it is configured, enabled, funded, approved or healthy in production.
- Partner webhook destinations are dynamic database records and cannot be enumerated from source.
- Literal URL host detection may miss SDK-internal or computed destinations.
- Inbound webhook route registration does not prove that the route is enabled or that signatures are correctly enforced. Use the route/security audit for that determination.
- The report is read-only. It does not call providers, inspect live credentials, send email, initiate payments or access production records.

## Required follow-up

The next topology layer is the runtime event graph: identify the transaction that creates each event, its outbox/delivery record, worker startup, consumer, retry policy, dead-letter path and idempotency boundary. The current external-integration inventory identifies provider boundaries but does not infer that event graph.
