import test from "node:test";
import assert from "node:assert/strict";
import { activeServiceAvailabilityWhere, isServiceAvailabilityEffective } from "./service-availability.js";

const now = new Date("2026-11-29T12:00:00.000Z");

test("service availability uses a half-open [startsAt, endsAt) window", () => {
  assert.equal(isServiceAvailabilityEffective({ isEnabled: true, startsAt: now, endsAt: new Date(now.getTime() + 1) }, now), true);
  assert.equal(isServiceAvailabilityEffective({ isEnabled: true, startsAt: new Date(now.getTime() - 1), endsAt: now }, now), false);
  assert.equal(isServiceAvailabilityEffective({ isEnabled: true, startsAt: new Date(now.getTime() + 1), endsAt: null }, now), false);
  assert.equal(isServiceAvailabilityEffective({ isEnabled: false, startsAt: null, endsAt: null }, now), false);
});

test("Prisma service availability filter excludes records at their exact end time", () => {
  assert.deepEqual(activeServiceAvailabilityWhere(now, "PARCEL_DELIVERY"), {
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    AND: [
      { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
      { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
    ],
  });
});
