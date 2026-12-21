import test from "node:test";
import assert from "node:assert/strict";
import { createDriversAdminRepository } from "./drivers.admin.repository.js";

test("admin driver directory includes exact LGA coverage and canonical state identity", async () => {
  const lgaCoverage = [{
    id: "coverage-1",
    lgaId: "lga-ife",
    serviceType: "PARCEL_DELIVERY",
    isEnabled: true,
    lga: { id: "lga-ife", name: "Ife Central", code: "NG-OS-IF", stateId: "state-osun", state: { id: "state-osun", name: "Osun", code: "NG-OS" } },
  }];
  const repository = createDriversAdminRepository({
    prismaClient: {
      driverProfile: {
        findMany: async args => {
          assert.ok(args.select.lgaCoverage);
          assert.deepEqual(args.select.lgaCoverage.orderBy, [{ serviceType: "asc" }, { lga: { name: "asc" } }]);
          return [{ id: "driver-1", lgaCoverage }];
        },
        count: async () => 1,
      },
    },
  });
  const result = await repository.listDrivers({ page: 1, limit: 25 });
  assert.deepEqual(result.items[0].lgaCoverage, lgaCoverage);
  assert.equal(result.total, 1);
});
