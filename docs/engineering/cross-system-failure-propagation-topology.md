# Cross-system failure propagation topology

**Status:** Static dependency/failure-impact model derived from runtime composition, external integration inventory, durable worker/event topology and deployment topology. It is not an observed incident history or resilience test.

## Run

```sh
npm run architecture:failure-propagation
npm run architecture:failure-propagation:summary
npm run test:cross-system-failure-propagation-topology
```

The analyzer models shared process failure domains, primary database dependencies, frontend deployment isolation, provider-specific capability impacts, worker startup state and retry/dead-letter evidence.

## Current high-value findings

- The backend API and its embedded workers share the Render process failure domain. A process crash or service outage affects both.
- Neon PostgreSQL is a broad dependency for database-backed API operations and durable workers.
- Resend failures are scoped to transactional email delivery and use the outbox retry/dead-letter path.
- Partner webhook delivery failures are isolated to the webhook delivery pipeline, with retry/dead-letter evidence.
- Google Maps and media-storage failures are scoped to their provider-backed features; no fallback behavior is inferred without explicit evidence.
- Paystack is marked feature-gated because the backend environment contract blocks `PAYMENTS_ENABLED=true`.
- The driver eligibility alert worker has a factory and start/stop functions, but the existing runtime event inventory reports no startup or shutdown invocation in the server entrypoint. This remains a review item; the graph does not enable it.

## Interpretation

Propagation edges express dependencies and shared runtime placement. They do not claim that every request fails identically, nor do they promise recovery. Retry evidence is attached only where explicit source topology reports it. Provider settings, uptime, incident history, SLOs, backups, failover and chaos-test coverage are not inspected.

The graph is read-only. It does not change worker wiring, retries, provider configuration, production resources or data.
