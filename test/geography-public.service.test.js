import test from "node:test";
import assert from "node:assert/strict";
import { createPublicGeographyService } from "../src/modules/geography/geography.public.service.js";
import { publicLgasQuerySchema, publicStatesQuerySchema } from "../src/modules/geography/geography.public.validators.js";

test("public state lookup is scoped to active Nigeria geography and returns minimal reference fields", async () => {
  let query;
  const expected = [{ id: "state-1", code: "NG-LA", name: "Lagos" }];
  const service = createPublicGeographyService({
    prismaClient: { state: { findMany: async input => { query = input; return expected; } }, lGA: { findMany: async () => [] } },
  });

  assert.deepEqual(await service.listStates({}), expected);
  assert.deepEqual(query, {
    where: { isActive: true, country: { code: "NG", isActive: true } },
    select: { id: true, code: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
});

test("public LGA lookup is scoped to the selected state and active country", async () => {
  let query;
  const expected = [{ id: "lga-1", stateId: "state-1", code: "NG001001", name: "Ikeja" }];
  const service = createPublicGeographyService({
    prismaClient: { state: { findMany: async () => [] }, lGA: { findMany: async input => { query = input; return expected; } } },
  });

  assert.deepEqual(await service.listLgas({ stateId: "state-1" }), expected);
  assert.deepEqual(query, {
    where: { stateId: "state-1", state: { isActive: true, country: { code: "NG", isActive: true } } },
    select: { id: true, stateId: true, code: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
});

test("public LGA lookup requires a state ID and rejects unknown query fields", () => {
  assert.equal(publicLgasQuerySchema.safeParse({}).success, false);
  assert.equal(publicLgasQuerySchema.safeParse({ stateId: "state-1", admin: "true" }).success, false);
  assert.equal(publicLgasQuerySchema.safeParse({ stateId: "state-1" }).data.countryCode, "NG");
});

test("public state lookup defaults to Nigeria and validates country code", () => {
  assert.deepEqual(publicStatesQuerySchema.parse({}), { countryCode: "NG" });
  assert.equal(publicStatesQuerySchema.safeParse({ countryCode: "nigeria" }).success, false);
});
