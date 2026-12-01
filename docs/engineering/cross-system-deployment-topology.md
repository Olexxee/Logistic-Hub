# Cross-system deployment topology

**Status:** Repository-configuration and documentation-derived deployment dependency graph. Live provider configuration is not queried by this analyzer.

## Run

```sh
npm run architecture:deployment
npm run architecture:deployment:summary
npm run test:cross-system-deployment-topology
```

With both frontend repositories checked out:

```sh
node scripts/audit-cross-system-deployment-topology.js --operational-root=external/logistic-frontend --customer-root=external/logistichub
```

## Current deployment boundaries

- Backend API: Render service, with no `render.yaml` manifest found in the backend repository. Runtime settings therefore remain an external dashboard/configuration boundary.
- Database: Neon PostgreSQL, referenced by system documentation, Prisma's `DATABASE_URL` datasource and the guarded production migration workflow.
- Background workers: outbox, driver-assignment expiry, driver-eligibility alert and partner-webhook delivery workers are embedded in the backend API process.
- Operational frontend and Customer frontend: separate repositories with Vercel configuration and independent CI workflows.
- Customer frontend: `vercel.json` declares an `/api/v1/*` rewrite to the Render backend URL.
- Operational frontend: API client defaults to relative `/api/v1`; the repository includes a Vercel file-system API function at `api/v1/[...path].js` that forwards to the backend using `LOGISTIC_HUB_API_ORIGIN`. The deployment analyzer must model this function as the API proxy rather than looking only for a `vercel.json` rewrite.

## Graph semantics

Edges point from deployment prerequisites/providers to their consumers. A topological order is therefore a prerequisite-first deployment dependency order, not an instruction to deploy resources. Cycles are reported and must not be hidden.

## Limitations

The analyzer does not inspect Vercel projects, environment variables, deployment history, Render services, environment groups, secrets or Neon branches. It does not expose secret values. A source config is not proof that the matching deployment is active or healthy. Manual read-only Vercel project inspection is recorded separately in the system topology document; encrypted environment-variable values were not decrypted. Manual read-only Vercel project inspection is recorded separately in the system topology document; encrypted environment-variable values were not decrypted. CI validation workflows are not misclassified as production deployment workflows.

The graph is evidence-backed and read-only. No service, deployment, database, environment variable or production setting is modified.
