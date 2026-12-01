# HTTP route topology

**Status:** Static Express mount and route-registration inventory.

## Run

\`\`\`sh
npm run architecture:http
npm run architecture:http:summary
\`\`\`

The analyzer identifies Express Router instances by their Router() declarations (not by assuming the variable is named `router`), joins router imports and mount prefixes from src/app.js with literal route registrations, and recursively expands statically imported nested router factories and instances passed to router.use(). It carries forward middleware registered before each nested mount, preserving Express registration order and path-prefix scope. Each endpoint record includes HTTP method, local route path, mounted API path, source file, module, source line and mount order.

It also inventories route-file imports by layer: controllers, services, repositories, validators and middleware. Endpoint-level security signals are reported separately by [Route security topology](route-security-topology.md). These are file-level dependencies and are not attributed to individual endpoint handlers.

## Interpretation

- A route registration is not proof that a request is reachable in the current production deployment.
- A mounted router can still be guarded by authentication, role, feature or runtime configuration checks.
- The mount graph recursively expands statically imported router factories or instances passed to router.use(). Route files still outside the graph may be dynamically mounted, intentionally disabled or legacy; review before treating them as unreachable or deleting them.
- Literal route paths are discovered. Computed paths, unusual factories, nested routers and dynamic route construction may be incomplete.
- Direct Prisma calls in routes are captured by the model-ownership analyzer, even when the route imports a database client rather than a repository.
- The route-to-service import graph is a separate report. Do not assume every imported service is called by every endpoint in that file.

## Security review required

For each endpoint family, reconcile:
1. HTTP method and path.
2. Authentication requirement and actor identity.
3. Role/permission and resource ownership checks.
4. Request validator and schema.
5. Controller and service entrypoint.
6. Idempotency and transaction behavior for mutations.
7. Response contract and error mapping.
8. Rate limit, audit event and sensitive-data exposure.

The generated route inventory is a navigation and audit aid, not an authorization certificate.
