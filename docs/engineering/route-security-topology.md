# Route security topology

**Status:** Static endpoint-level middleware and security-signal inventory; human authorization review remains required.

## Run

```sh
npm run architecture:route-security
npm run architecture:route-security:summary
```

The analyzer joins:

1. Express router imports and mount prefixes from `src/app.js`.
2. Mount-level middleware passed to `app.use(..., router)`.
3. Ordered middleware on any statically identified Express Router variable, including middleware inherited by nested routers from earlier parent registrations.
4. Literal route method registrations and their handler/middleware arguments.
5. A bounded local import trace from route files into controllers and services for webhook-signature evidence.

## Per-endpoint signals

- Authentication and integration authentication.
- Role, permission and integration-scope authorization.
- CSRF / trusted-browser checks.
- Request validation, including inline `safeParse` / `parse` handlers and validation evidence in the specifically referenced controller method.
- Rate limiting.
- Idempotency-key enforcement.
- Webhook-signature verification evidence.
- Async error-wrapper usage.

## Review candidates

Mutation endpoints may be listed for missing authentication, validation or idempotency signals. These are review candidates, not confirmed defects. Public authentication endpoints, health endpoints and signed provider webhook routes require different controls. The public-route heuristic is intentionally visible in the report and must be checked against the route's actual contract.

## Limitations

- Static identifiers and source patterns do not prove middleware behavior or correct resource ownership.
- Controller validation tracing follows a statically constructed controller instance and a literal method reference; dynamic dispatch or computed controller objects may be incomplete.
- Dynamic route paths, computed middleware factories and chained `router.route(...)` registrations may be incomplete; statically imported nested router factories passed to `router.use()` are expanded recursively, and chained registrations are counted for separate review.
- File-level controller/service imports are not proof that each endpoint invokes every imported dependency.
- A signature-related symbol in a bounded imported file is evidence to inspect, not proof that signature verification is correctly enforced on every path.
- Never automatically add authentication or idempotency middleware from a generated candidate list. Review actor model, public contract, ownership checks and existing tests first.
- This analyzer is read-only and does not change route behavior.

## Required follow-up

Reconcile each high-risk mutation route with the API contract, actor/role policy, resource ownership checks, validator, service entrypoint, transaction/idempotency behavior, audit event and adversarial tests.
