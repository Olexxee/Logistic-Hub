import test from "node:test";
import assert from "node:assert/strict";
import { createGeographicCorridorResolverRepository } from "./geographic-corridor-resolver.repository.js";

test("LGA serviceability query requires active parent zone and half-open enabled service window", async () => {
  let query;
  const repository = createGeographicCorridorResolverRepository({
    prismaClient: {
      serviceZoneLga: {
        findMany: async args => { query = args; return []; },
      },
    },
  });

  await repository.findEffectiveServiceMemberships(
    "lga-1",
    "state-1",
    "PARCEL_DELIVERY",
    new Date("2026-12-21T12:00:00.000Z"),
  );

  assert.equal(query.where.lgaId, "lga-1");
  assert.equal(query.where.stateId, "state-1");
  assert.deepEqual(query.where.serviceZone, { isActive: true, stateId: "state-1" });
  assert.deepEqual(query.where.serviceAvailabilities.some, {
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    AND: [
      { OR: [{ startsAt: null }, { startsAt: { lte: new Date("2026-12-21T12:00:00.000Z") } }] },
      { OR: [{ endsAt: null }, { endsAt: { gt: new Date("2026-12-21T12:00:00.000Z") } }] },
    ],
  });
});
