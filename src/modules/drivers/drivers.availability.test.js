import test from "node:test";
import assert from "node:assert/strict";
import { createDriversService } from "./drivers.service.js";
import { driverServiceAvailabilitySchema } from "./drivers.schemas.js";

test("service availability accepts only a supported service and boolean state", () => {
  assert.equal(driverServiceAvailabilitySchema.safeParse({ serviceType: "PARCEL_DELIVERY", isAvailable: true }).success, true);
  assert.equal(driverServiceAvailabilitySchema.safeParse({ serviceType: "UNKNOWN", isAvailable: true }).success, false);
  assert.equal(driverServiceAvailabilitySchema.safeParse({ serviceType: "PARCEL_DELIVERY", isAvailable: true, driverProfileId: "other" }).success, false);
});

test("driver can independently toggle service availability without zone or coverage dependencies", async () => {
  const records = new Map();
  const audit = [];
  const tx = {
    driverProfile: { findUnique: async () => ({ id: "driver-1" }) },
    driverServiceAvailability: {
      findUnique: async ({ where }) => records.get(where.driverProfileId_serviceType.serviceType) ?? null,
      upsert: async ({ where, create, update }) => {
        const key = where.driverProfileId_serviceType.serviceType;
        const value = { id: "availability-1", ...(records.get(key) ?? create), ...update };
        records.set(key, value);
        return { ...value, updatedAt: new Date("2026-12-20T00:00:00.000Z") };
      },
    },
    operationalAuditEvent: { create: async ({ data }) => { audit.push(data); return data; } },
  };
  const service = createDriversService({ prismaClient: { $transaction: async callback => callback(tx) } });
  const parcel = await service.setServiceAvailability({ userId: "driver-user", serviceType: "PARCEL_DELIVERY", isAvailable: true });
  const ride = await service.setServiceAvailability({ userId: "driver-user", serviceType: "PASSENGER_RIDE", isAvailable: false });
  assert.equal(parcel.isAvailable, true);
  assert.equal(ride.isAvailable, false);
  assert.equal(records.size, 2);
  assert.equal(audit.length, 2);
  assert.equal(audit[0].actorUserId, "driver-user");
  assert.equal(audit[0].action, "DRIVER_SERVICE_AVAILABILITY_CHANGED");
});
