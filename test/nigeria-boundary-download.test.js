import test from "node:test";
import assert from "node:assert/strict";
import {
  assertSameArcGisSnapshot,
  assertSameObjectIdInventory,
  buildArcGisLayerSnapshot,
  normalizeObjectIdInventory,
  verifyDownloadedObjectIds,
} from "../scripts/download-nigeria-boundaries.js";

const metadata = {
  id: 0,
  name: "Nigeria States",
  geometryType: "esriGeometryPolygon",
  spatialReference: { wkid: 4326, latestWkid: 4326 },
  objectIdField: "OBJECTID",
  fields: [
    { name: "OBJECTID", type: "esriFieldTypeOID" },
    { name: "uniq_id", type: "esriFieldTypeString", length: 30 },
  ],
  editingInfo: { lastEditDate: 1000, dataLastEditDate: 900, schemaLastEditDate: 800 },
  capabilities: "Query",
  maxRecordCount: 2000,
};

test("builds a source snapshot with metadata and schema digest", () => {
  const snapshot = buildArcGisLayerSnapshot(metadata, "https://example.test/FeatureServer/0");
  assert.equal(snapshot.objectIdField, "OBJECTID");
  assert.match(snapshot.sha256, /^[a-f0-9]{64}$/);
});

test("rejects a layer metadata change during acquisition", () => {
  const before = buildArcGisLayerSnapshot(metadata, "https://example.test/FeatureServer/0");
  const after = buildArcGisLayerSnapshot({
    ...metadata,
    editingInfo: { ...metadata.editingInfo, lastEditDate: 2000 },
  }, "https://example.test/FeatureServer/0");
  assert.throws(() => assertSameArcGisSnapshot(before, after, "states"), /metadata changed during acquisition/);
});

test("fails closed when the layer has no last-edit timestamp", () => {
  assert.throws(() => buildArcGisLayerSnapshot({
    ...metadata,
    editingInfo: {},
  }, "https://example.test/FeatureServer/0"), /does not expose editingInfo.lastEditDate/);
});

test("normalizes ObjectIDs and rejects duplicate inventory entries", () => {
  assert.deepEqual(normalizeObjectIdInventory([10, 2, 1], "states"), ["1", "2", "10"]);
  assert.throws(() => normalizeObjectIdInventory([1, "1"], "states"), /contains duplicates/);
});

test("rejects an ObjectID inventory change during acquisition", () => {
  assert.throws(() => assertSameObjectIdInventory(["1", "2"], ["1", "3"], "states"), /inventory changed during acquisition/);
});

test("requires every downloaded feature to match the requested ObjectID inventory exactly", () => {
  const features = [
    { properties: { OBJECTID: 1 } },
    { properties: { OBJECTID: 2 } },
  ];
  verifyDownloadedObjectIds(features, "OBJECTID", ["1", "2"], "states");
  assert.throws(() => verifyDownloadedObjectIds(features.slice(0, 1), "OBJECTID", ["1", "2"], "states"), /inventory changed during acquisition/);
  assert.throws(() => verifyDownloadedObjectIds([
    ...features,
    { properties: { OBJECTID: 2 } },
  ], "OBJECTID", ["1", "2"], "states"), /duplicates/);
});
