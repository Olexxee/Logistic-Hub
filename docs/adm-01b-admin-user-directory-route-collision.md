# ADM-01B — Admin user-directory route ownership

## Objective

Remove the duplicate `GET /api/v1/admin/users` route declaration so the production mount order cannot shadow the dedicated Admin user-directory module.

## Source finding

Before this change, `src/app.js` mounted `discoveryRouter` at `/api/v1` before `adminUsersRouter` at `/api/v1/admin/users`. Both routers declared `GET /admin/users` after mount-prefix composition.

The discovery handler accepted `q`, while the older Admin frontend sends `search`. Because Express selects the first matching handler, the frontend request was rejected by strict query validation before the dedicated handler could run.

The duplicate handlers also had different resource projections. The discovery handler returned phone and phone-verification fields; the dedicated Admin directory returned the smaller frontend-oriented shape, while the OpenAPI resource schema required `createdAt`.

## Changes

1. Removed `GET /admin/users` from `discovery.routes.js`. Discovery remains responsible for driver assignment discovery, partner/hub membership discovery, Admin quote discovery and payment-attempt lookup.
2. Removed the now-unused user-search method from the discovery service and repository.
3. Kept `adminUsersRouter` as the sole owner of `GET /api/v1/admin/users`, including its existing ADMIN authorization middleware.
4. Made `search` the canonical query parameter, while accepting `q` as a deprecated compatibility alias. Sending both is rejected to avoid ambiguous precedence.
5. Aligned user-directory search filters across name, email and phone.
6. Restored the complete safe directory projection required by the OpenAPI resource schema: phone, email verification timestamp, phone verification timestamp and creation timestamp. No credentials, tokens or session data are returned.
7. Updated OpenAPI to document `search` and the deprecated `q` alias.
8. Updated the Admin route test app to mount discovery before Admin users, matching the relevant production mount order. Regression coverage exercises the frontend `search` contract, the legacy `q` alias, ambiguous dual parameters, response fields, bounded pagination and non-Admin denial.

## Verification status

- Automated test changes are committed in this branch.
- Tests have **not yet been executed** in a Node 22 environment. Do not treat this change as verified until the focused Admin user/discovery tests, full test suite, OpenAPI validation and route-contract validation run successfully.
- The test mounts the two relevant routers in production order using injected dependencies. It does not import the entire production app or claim full mounted-app parity.
- The separate route-contract validator still has known limitations: middleware-wrapped mounts, duplicate declaration detection and reverse OpenAPI-to-mounted-route checks remain outstanding.

## Scope

No Prisma schema, migration, database data, runtime permission model, environment variable, production service or deployment changes are included. This slice fixes route ownership only; it does not implement the future granular Admin permission bundles.
