# Cross-system lifecycle topology

**Status:** Static reconciliation of documented state machines, Prisma enums, source/test references and optional frontend/backend endpoint links. It does not prove transition correctness.

## Run

```sh
npm run architecture:lifecycle
npm run architecture:lifecycle:summary
npm run test:cross-system-lifecycle-topology
```

The analyzer compares four documented workflows—parcel booking, ride booking, driver assignment and delivery leg—with their corresponding Prisma status enums. It indexes exact state-name references in backend source and tests and reports enum members not present in the documentation, documented persisted states missing from the enum, and state names with no source/test references.

Where the cross-system authorization artifact is available, frontend route/API/backend endpoint links are carried into the lifecycle graph. Backend endpoint modules are associated with likely lifecycle ownership groups (parcels, rides, assignments and delivery legs).

## Evidence semantics

A state-name reference is not proof that the state is reachable. Two state names occurring in the same source or test file is not proof that the transition is implemented or asserted. The report labels this evidence as co-occurrence only and supplies file/line references for human review.

Prisma enum members outside the documented graph and other Prisma status/state enums are candidate lifecycles for later discovery, not automatically defects. A module ownership association may be incomplete where handlers delegate to shared services.

## Remaining verification

For each transition that is important to operations or finance, the next verification step is to trace the exact service method, compare-and-set/transaction boundary, authorization rule, emitted event, worker consumer and adversarial test assertion. This analyzer does not mutate application behavior or production data.
