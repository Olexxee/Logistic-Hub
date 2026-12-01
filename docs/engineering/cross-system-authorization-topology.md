# Cross-system authorization topology

**Status:** Static route-to-API-to-backend authorization evidence graph. Human policy review remains mandatory.

## Run

```sh
npm run architecture:authorization
npm run architecture:authorization:summary
npm run test:cross-system-authorization-topology
```

The analyzer consumes the operational frontend, Customer frontend, backend route-security and cross-repository contract JSON reports. It links each frontend route to API call sites in that route's dependency closure, then links call sites to matched backend endpoint registrations.

## Graph relationships

- `frontend-route -> frontend-api-call`: the frontend topology analyzer associates the API call with the route's imported component dependency closure.
- `frontend-api-call -> backend-endpoint`: method/path contract match plus a matching mounted Express endpoint.
- Backend endpoint nodes retain static authentication/authorization signals, middleware evidence, source location and review candidates.
- Frontend route nodes retain the route guard names discovered in the JSX route tree.

## Findings and interpretation

The analyzer reports a review candidate when an OpenAPI-protected operation has no backend authentication signal, or when a frontend route that calls a protected operation has no recognized client authentication guard.

These are not vulnerability verdicts. The backend route-security analyzer observes static middleware signals; it does not prove their implementation or resource ownership. The frontend guards are navigation controls and cannot secure an API. A missing client guard may be intentional for a shared route shell or public landing path. A generic backend authorization signal does not identify the permitted roles or prove exact partner, hub, driver, customer or support resource scoping.

**Important limitation:** the current frontend route inventory captures guard component names, not their runtime role/permission props. This graph therefore does not claim that a particular role is granted access to a particular endpoint. Role-to-resource policy must be audited against backend services, membership checks and adversarial tests before it can be encoded as an authorization matrix.

The report is static and read-only. It does not alter middleware, routes, UI guards or permissions. Findings are review-only and do not fail CI.
