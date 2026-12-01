# Application layer topology — initial findings

**Audit date:** 1 December 2026  
**Analyzed branch:** engineering/layer-topology  
**Analyzed source commit:** b767e67257bbcc3b4392868feb40d225a3dc4e4d  
**Report:** GitHub Actions Application topology artifact  
**Disposition:** Static import-boundary review; no refactor approved by this report.

## 1. Measured layer graph

| Measure | Result |
|---|---:|
| JavaScript source files scanned | 420 |
| Local import edges | 788 |
| Unresolved relative imports | 0 |
| Distinct layer dependency pairs | 46 |
| Cross-module service dependencies | 18 |
| Cross-module repository dependencies | 3 |
| Candidate layer-boundary import edges | 43 |

The only candidate layer-boundary category found by the import analyzer is direct service imports from route files.

## 2. Route-to-service imports

- 43 direct service import edges were found.
- They occur across 33 route files.
- This is consistent with the existing route-as-inline-controller pattern in parts of the backend.
- It does not mean every one of the 43 edges is defective, but it does mean the route/controller boundary is not consistently represented in the source structure.

Examples include assignments, auth, cancellations, custody, customer, delivery-legs, dispatch, drivers, execution-readiness, finance, geography, hub operations, parcels, partner execution/pricing/settlement, payments, rides and support.

Target convention remains route -> controller -> service -> repository/database. Route files should declare HTTP paths, middleware and validators, then delegate to a controller. Controllers should remain thin and services should own business decisions.

## 3. Expected layer relationships observed

The report found these dependency directions (dependency -> consumer):

| Dependency -> consumer | Edges | Interpretation |
|---|---:|---|
| Repository -> service | 36 | Expected service consumption of persistence contracts |
| Service -> controller | 28 | Expected controller consumption of application services |
| Controller -> route | 48 | Expected route registration of controllers |
| Validator -> controller | 16 | Expected request validation use |
| Validator -> route | 26 | Expected route validation use |
| Service -> route | 43 | Candidate route-as-controller pattern |

These counts are import edges, not endpoint counts or runtime call counts.

## 4. Cross-module dependencies

There are 18 cross-module service import edges and 3 cross-module repository import edges.

Cross-module service imports may represent legitimate orchestration, such as dispatch using notification capabilities or a workflow coordinating geography/pricing/fulfilment. The review must distinguish stable application-service contracts from accidental dependencies on another module's implementation details.

Cross-module repository imports deserve stricter scrutiny because they can bypass the owning module's business rules. The analyzer records the exact import sites in the CI artifact.

## 5. Important companion finding

The import graph did not identify route-to-repository imports, but the Prisma model ownership report separately found 14 direct route-layer database writes. This is not contradictory: those route files import a Prisma client/database helper rather than a repository module. Import topology alone cannot detect all persistence-boundary violations.

Use the layer graph and model-access graph together. Do not infer database ownership from import edges alone.

## 6. Remediation order

1. Extract direct Prisma operations from route files into services/repositories, starting with authentication and manual operational settlements.
2. Move route-imported business services behind controller functions while preserving validators, authorization middleware and response contracts.
3. Move cross-module orchestration from route files into the owning application service.
4. Review the 3 cross-module repository imports and replace them with owner service contracts where appropriate.
5. Review the 18 cross-module service imports and document intentional dependencies.
6. Add enforcement incrementally after the existing routes are migrated and tests prove behavior parity.

## 7. Safety

This is a read-only source import analysis. It does not execute requests, inspect production data, modify code behavior, change database ownership, alter payment/settlement flows or activate services. Layer classification is based on file naming and requires human review for mixed-responsibility files.
