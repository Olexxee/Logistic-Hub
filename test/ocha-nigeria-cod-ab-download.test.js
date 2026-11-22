import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOchaLayerSnapshot,
  stableStringify,
  validateOchaFeatures,
} from "../scripts/download-ocha-nigeria-cod-ab.js";

const stateSource = {
  key: "states", layerId: 5, expectedCount: 1,
  requiredFields: ["adm1_en", "adm1_pcode", "adm0_pcode"],
  nameField: "adm1_en", codeField: "adm1_pcode", parentCodeField: "adm0_pcode",
};
const lgaSource = {
  key: "lgas", layerId: 6, expectedCount: 1,
  requiredFields: ["adm2_en", "adm2_pcode", "adm1_en", "adm1_pcode", "adm0_pcode"],
  nameField: "adm2_en", codeField: "adm2_pcode", parentCodeField: "adm1_pcode",
};
const metadata = {
  id: 5, name: "State layer", geometryType: "esriGeometryPolygon",
  objectIdField: "fid", spatialReference: { wkid: 102100 },
  fields: [
    { name: "fid", type: "esriFieldTypeOID" },
    { name: "adm1_en", type: "esriFieldTypeString" },
    { name: "adm1_pcode", type: "esriFieldTypeString" },
    { name: "adm0_pcode", type: "esriFieldTypeString" },
  ],
};
const feature = (properties, geometry = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }) => ({ type: "Feature", properties, geometry });

test("stableStringify is independent of object key insertion order", () => {
  assert.equal(stableStringify({ b: 2, a: 1 }), stableStringify({ a: 1, b: 2 }));
});

test("OCHA layer metadata requires polygon geometry and all identity fields", () => {
  assert.equal(buildOchaLayerSnapshot(metadata, stateSource).objectIdField, "fid");
  assert.throws(() => buildOchaLayerSnapshot({ ...metadata, geometryType: "esriGeometryPolyline" }, stateSource), /expected polygon/);
  assert.throws(() => buildOchaLayerSnapshot({ ...metadata, fields: metadata.fields.slice(0, 2) }, stateSource), /required field/);
});

test("State features require unique non-empty P-codes and polygon geometry", () => {
  const valid = feature({ fid: 1, adm1_en: "Osun", adm1_pcode: "NG030", adm0_pcode: "NG" });
  assert.equal(validateOchaFeatures([valid], stateSource, "fid", ["1"]).size, 1);
  assert.throws(() => validateOchaFeatures([feature({ ...valid.properties, adm1_pcode: "" })], stateSource, "fid", ["1"]), /missing or duplicate P-code/);
  assert.throws(() => validateOchaFeatures([feature(valid.properties, { type: "Point", coordinates: [0, 0] })], stateSource, "fid", ["1"]), /invalid polygon geometry/);
});

test("LGA features must reference a State P-code in the captured State inventory", () => {
  const valid = feature({ fid: 9, adm2_en: "Ife Central", adm2_pcode: "NG030001", adm1_en: "Osun", adm1_pcode: "NG030", adm0_pcode: "NG" });
  assert.equal(validateOchaFeatures([valid], lgaSource, "fid", ["9"], new Set(["NG030"])).size, 1);
  assert.throws(() => validateOchaFeatures([valid], lgaSource, "fid", ["9"], new Set(["NG031"])), /unknown ADM1 P-code/);
});

test("feature inventory must match the requested ObjectIDs exactly", () => {
  const valid = feature({ fid: 9, adm1_en: "Osun", adm1_pcode: "NG030", adm0_pcode: "NG" });
  assert.throws(() => validateOchaFeatures([valid], stateSource, "fid", ["10"]), /ObjectIDs do not match/);
  assert.throws(() => validateOchaFeatures([valid, valid], { ...stateSource, expectedCount: 2 }, "fid", ["9", "9"]), /duplicate identifiers/);
});
