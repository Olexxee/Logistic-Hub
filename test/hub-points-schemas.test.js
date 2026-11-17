import test from "node:test";
import assert from "node:assert/strict";
import { listHubPointsQuerySchema } from "../src/modules/hub-points/hub-points.schemas.js";
import { hubPublicServiceAdminSchema } from "../src/modules/hub-points/hub-points.admin.validators.js";

test("hub point filters default to Nigeria and bound pagination", () => {
  assert.deepEqual(listHubPointsQuerySchema.parse({}), { countryCode: "NG", limit: 20 });
  assert.equal(listHubPointsQuerySchema.safeParse({ stateCode: "LA" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ limit: "100" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ lgaName: "Ikeja", limit: "10" }).success, true);
});

test("public parcel service configuration requires explicit customer actions", () => {
  const valid = { isDiscoverable: true, acceptsDropOff: true, supportsCollection: false };
  assert.equal(hubPublicServiceAdminSchema.safeParse(valid).success, true);
  assert.equal(hubPublicServiceAdminSchema.safeParse({ ...valid, acceptsDropOff: false }).success, false);
  assert.equal(hubPublicServiceAdminSchema.safeParse({ ...valid, unavailableFrom: "2026-11-18T10:00:00.000Z", unavailableUntil: "2026-11-18T09:00:00.000Z" }).success, false);
  assert.equal(hubPublicServiceAdminSchema.safeParse({ isDiscoverable: false, acceptsDropOff: false, supportsCollection: false }).success, true);
});
