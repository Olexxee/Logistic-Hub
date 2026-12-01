# Application layer dependency topology

**Status:** Static import-boundary inventory; candidate violations require review.  
**Scope:** JavaScript under src/, seed/ and scripts/.

## Run

\`\`\`sh
npm run architecture:layers
npm run architecture:layers:summary
\`\`\`

The analyzer classifies files into repository, route, controller, validator, middleware, service, worker, shared, seed, tooling and other layers. It reads local import/export edges and reports dependency direction as:

\`dependency -> consumer\`

The report includes layer-pair counts, cross-module service dependencies, cross-module repository dependencies and candidate boundary violations.

## Expected dependency direction

The target convention is:

\`\`\`text
route -> controller -> service -> repository/database
                 validator -> (route boundary)
service -> shared infrastructure / typed domain contracts
worker -> application service or approved repository contract
\`\`\`

The graph edge direction in the report is dependency-to-consumer, so the display order is the reverse of the conventional request flow.

## Candidate findings

The analyzer flags these import patterns for review:

- Route importing repository directly.
- Controller importing repository directly.
- Service importing route/controller presentation code.
- Repository importing service/controller/route code.
- Validator importing service/repository code.
- Route importing service directly rather than delegating through a controller.

It separately reports cross-module service/repository dependencies. These can be valid orchestration and must be reviewed against bounded-context contracts.

## Interpretation limits

- Classification is filename/path-based and may misclassify files that combine responsibilities.
- Route-to-service imports are not automatically defects; some existing modules use route files as inline controllers. They are candidates for extraction to keep routes declarative and controllers thin.
- This report does not inspect runtime calls, function-level reachability, direct database access hidden behind helpers, dependency injection or transaction semantics.
- The model ownership analyzer is the companion report for direct Prisma delegate access and read/write classification.

## Initial layer findings

See [Application layer topology — initial findings](layer-topology-findings-2026-12-01.md) for the first measured layer-pair counts, 43 route-to-service import edges and cross-module dependencies.

## Enforcement policy

Do not turn every finding into an immediate lint error. First review and classify existing patterns, approve the target layer contracts, and migrate high-risk routes without changing behavior. Then enforce the approved direction incrementally with tests or lint rules.
