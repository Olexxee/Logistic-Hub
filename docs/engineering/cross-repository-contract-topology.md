# Cross-repository API contract topology

**Status:** Static reconciliation of backend OpenAPI operations, mounted Express route registrations and API call sites from both frontend repositories. Findings are review candidates, not automatic vulnerability or compatibility verdicts.

## Run

The backend topology workflow checks out the two private frontend repositories at their current `main` commits, runs their independent TypeScript AST analyzers, and passes those reports into this comparison when the backend repository has a `CROSS_REPO_READ_TOKEN` Actions secret with read-only Contents access to both frontend repositories. Without that secret, the backend topology and unit tests still run, while the cross-repository report stage is explicitly skipped.

```sh
npm run architecture:contracts
npm run architecture:contracts:summary
npm run test:cross-repository-contract-topology
```

The generated JSON records the exact backend, operational frontend and Customer frontend commit SHAs used for the comparison. Do not paste a token into source code, workflow YAML, issue comments or this chat; configure it only as a repository Actions secret.

## What is compared

- Frontend API call site and HTTP method, including paired alternatives for conditional methods and paths.
- Normalized frontend path against backend OpenAPI path templates.
- Frontend path/method against the recursively expanded mounted Express endpoint inventory.
- OpenAPI implementation-status metadata.
- Source-level authentication-disabled, CSRF and idempotency signals against documented security/header requirements.
- Backend mounted routes without OpenAPI operations and OpenAPI operations not referenced by either frontend.

Template parameters are normalized by path-segment shape. The frontend analyzer expands string-literal union action parameters and correlates conditional method/path branches that share a source condition; unresolved runtime-generated methods remain review findings. The comparison does not infer schema equivalence from TypeScript types and OpenAPI schemas.

## Interpretation

- A path/method match is not proof of request/response schema compatibility, authorization correctness, business-rule parity, lifecycle correctness or production availability.
- A mounted Express registration is not proof that the endpoint is reachable or enabled in production.
- Unmatched frontend calls may indicate stale code, missing documentation or analyzer limitations. Review before changing behavior.
- Backend operations not referenced by either frontend may serve other clients, integrations or administrative processes.
- Authentication, CSRF and idempotency findings are static signals, not vulnerability assertions.
- Direct browser `fetch`, dynamic imports, runtime-generated paths and unsupported API wrappers may not be represented.
- The initial workflow is report-only: findings are uploaded as an artifact and do not fail CI solely because a difference exists. Convert reviewed invariants into enforcement rules only after a baseline and explicit allowlist are agreed.

## Repository ownership

- Backend API contract and implementation: `Olexxee/Logistic-Hub`.
- Platform Admin, Driver, Support, Partner and Hub workspaces: `Olexxee/logistic-frontend`.
- Customer web application: `Olexxee/logistichub`.

Admin routes found in the Customer source tree are legacy/prototype scaffolding and do not change this ownership boundary.
