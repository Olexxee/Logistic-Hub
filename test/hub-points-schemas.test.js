import test from "node:test";
import assert from "node:assert/strict";
import { listHubPointsQuerySchema, listOperationalHubPointsQuerySchema } from "../src/modules/hub-points/hub-points.schemas.js";
import { hubPublicServiceAdminSchema } from "../src/modules/hub-points/hub-points.admin.validators.js";

test("hub point filters default to Nigeria and bound pagination", () => {
  assert.deepEqual(listHubPointsQuerySchema.parse({}), { countryCode: "NG", includeLocationLga: false, limit: 20 });
  assert.equal(listHubPointsQuerySchema.safeParse({ stateCode: "LA" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ limit: "100" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ lgaName: "Ikeja", limit: "10" }).success, true);
});


test("nearby hub query requires paired valid coordinates and bounds the radius", () => {
  const base = { latitude: "6.5244", longitude: "3.3792" };
  assert.equal(listHubPointsQuerySchema.safeParse(base).success, true);
  assert.equal(listHubPointsQuerySchema.safeParse({ latitude: "6.5" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ longitude: "3.3" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ ...base, latitude: "91" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ ...base, longitude: "181" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ ...base, radiusMeters: "50001" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ radiusMeters: "5000" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ ...base, radiusMeters: "50000" }).success, true);
  assert.equal(listOperationalHubPointsQuerySchema.safeParse(base).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({ ...base, cursor: Buffer.from(JSON.stringify({ v: 1, distanceMeters: 10, id: "hub-1" })).toString("base64url") }).success, false);
});

test("public parcel service configuration requires explicit customer actions", () => {
  const valid = { reason: "Update public parcel service configuration", isDiscoverable: true, acceptsDropOff: true, supportsCollection: false };
  assert.equal(hubPublicServiceAdminSchema.safeParse(valid).success, true);
  assert.equal(hubPublicServiceAdminSchema.safeParse({ ...valid, acceptsDropOff: false }).success, false);
  assert.equal(hubPublicServiceAdminSchema.safeParse({ ...valid, unavailableFrom: "2026-11-18T10:00:00.000Z", unavailableUntil: "2026-11-18T09:00:00.000Z" }).success, false);
  assert.equal(hubPublicServiceAdminSchema.safeParse({ reason: "Disable public parcel service", isDiscoverable: false, acceptsDropOff: false, supportsCollection: false }).success, true);
});


test("address-specific hub eligibility requires Nigeria coordinates", () => {
  assert.equal(listHubPointsQuerySchema.safeParse({ mode: "SERVICEABLE" }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({
    mode: "SERVICEABLE", latitude: "6.5", longitude: "3.3", countryCode: "NG",
  }).success, true);
  assert.equal(listHubPointsQuerySchema.safeParse({
    mode: "SERVICEABLE", latitude: "6.5", longitude: "3.3", countryCode: "GH",
  }).success, false);
});


test("hub location LGA enrichment is opt-in and canonical address identity is limited to SERVICEABLE mode", () => {
  assert.equal(listHubPointsQuerySchema.parse({ includeLocationLga: "true" }).includeLocationLga, true);
  assert.equal(listHubPointsQuerySchema.parse({ includeLocationLga: "false" }).includeLocationLga, false);
  assert.equal(listOperationalHubPointsQuerySchema.parse({ includeLocationLga: "true" }).includeLocationLga, true);

  const serviceable = {
    mode: "SERVICEABLE",
    latitude: "6.5",
    longitude: "3.3",
    countryCode: "NG",
  };
  assert.equal(listHubPointsQuerySchema.safeParse({
    ...serviceable,
    addressStateId: "state-lagos",
    addressLgaId: "lga-ikeja",
  }).success, true);
  assert.equal(listHubPointsQuerySchema.safeParse({
    ...serviceable,
    addressStateId: "state-lagos",
  }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({
    ...serviceable,
    addressLgaId: "lga-ikeja",
  }).success, false);
  assert.equal(listHubPointsQuerySchema.safeParse({
    latitude: "6.5",
    longitude: "3.3",
    addressStateId: "state-lagos",
    addressLgaId: "lga-ikeja",
  }).success, false);
});
