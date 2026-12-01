# Prisma model ownership audit

**Status:** Candidate access inventory; no ownership decisions have been approved by this report.  
**Scope:** Prisma models referenced by JavaScript under src/ and seed/.

## Run

\`\`\`sh
npm run architecture:ownership
npm run architecture:ownership:summary
\`\`\`

The analyzer maps Prisma model names to their generated delegate names, scans JavaScript for common delegate method calls, and classifies each observed access by source module and file layer:

- Repository files: files ending in .repository.js or .repo.js.
- Route files: files ending in .routes.js or .route.js.
- Controller files: files ending in .controller.js.
- Service files: files ending in .service.js.
- Worker files: shared job workers and other files with worker in the path.
- Other files: remaining source that uses a Prisma delegate.
- Read operations: findUnique, findFirst, findMany, count, aggregate and groupBy variants.
- Write operations: create, update, upsert and delete variants.
- Raw SQL files: source files using Prisma raw-query or raw-execution APIs.
- Transaction files: source files invoking Prisma $transaction.

The CI artifact contains one ownership-candidate record per Prisma model, including repository candidate modules, all accessing modules, read modules, write modules, repository read/write modules, non-repository read/write modules, per-file methods and operation types. The summary separately counts direct reads and writes outside repository files, plus models written by multiple repository or non-repository modules.

## Interpretation rules

A repository module that references a model is only an ownership candidate. It is not proof of exclusive domain ownership or permission to mutate the aggregate.

A model accessed from multiple repository modules requires explicit review. Some shared reference or identity models may legitimately be read by multiple modules, while write ownership should normally be narrower and explicit. A model written by multiple modules outside repositories deserves particular scrutiny because it may obscure aggregate ownership and transaction coordination.

Delegate access outside a repository file is a review signal, not an automatic defect. Inspect existing transaction conventions, shared persistence helpers and service boundaries before refactoring. The analyzer deliberately does not enforce a new layering rule by itself.

A model with no detected repository candidate is not automatically unused or unowned. Access may be hidden behind raw SQL, generic repository helpers, dynamic delegates, destructuring or generated abstractions.

## Initial measured findings

See [Prisma model ownership — initial findings](model-ownership-findings-2026-12-01.md) for the first measured repository/non-repository access counts, route-layer write examples and prioritized remediation order.

## Required manual review

For each model, the architecture review must decide:

1. Owning bounded context and accountable service.
2. Authoritative write repository/module.
3. Approved read consumers and whether they use a service contract or read model.
4. Transaction boundary and idempotency requirements.
5. Event/outbox consequences of writes.
6. Whether raw SQL, triggers, cascade behavior or cross-module writes bypass the expected owner.

Do not generate code changes, database permissions, schema changes or automated ownership enforcement directly from the candidate report.

## Safety

This is static source analysis only. It does not connect to production data, run migrations, alter database permissions, or change application behavior. Computed/destructured delegates and dynamic access may be missed; findings require review against actual source code and tests.
