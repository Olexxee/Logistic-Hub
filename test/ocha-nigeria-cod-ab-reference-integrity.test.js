import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const directory = resolve(process.cwd(), "data/reference/nigeria/ocha-cod-ab");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const normalize = value => String(value ?? "").normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");

test("committed OCHA COD-AB files match the repository integrity manifest", async () => {
  const manifest = JSON.parse(await readFile(resolve(directory, "manifest.json"), "utf8"));
  assert.equal(manifest.repositoryIntegrity.fileBytesVerified, true);
  assert.ok([true, false].includes(manifest.repositoryIntegrity.historicalAcquisitionManifestPresent));
  assert.ok([true, "NOT_VERIFIABLE_FROM_COMMITTED_ARTIFACTS"].includes(manifest.repositoryIntegrity.twoCompleteContentCapturesMatch));

  const [statesBytes, lgasBytes] = await Promise.all([
    readFile(resolve(directory, manifest.files.states.filename)),
    readFile(resolve(directory, manifest.files.lgas.filename)),
  ]);
  if (manifest.files.states.byteLength !== undefined) assert.equal(statesBytes.length, manifest.files.states.byteLength);
  if (manifest.files.lgas.byteLength !== undefined) assert.equal(lgasBytes.length, manifest.files.lgas.byteLength);
  assert.equal(sha256(statesBytes), manifest.files.states.sha256);
  assert.equal(sha256(lgasBytes), manifest.files.lgas.sha256);

  const [states, lgas] = [JSON.parse(statesBytes), JSON.parse(lgasBytes)];
  assert.equal(states.type, "FeatureCollection");
  assert.equal(lgas.type, "FeatureCollection");
  assert.equal(states.features.length, manifest.files.states.featureCount);
  assert.equal(lgas.features.length, manifest.files.lgas.featureCount);
  assert.equal(states.features.length, 37);
  assert.equal(lgas.features.length, 774);
  assert.ok(states.features.every(feature => feature.properties?.adm1_name && feature.properties?.adm1_pcode));
  assert.ok(lgas.features.every(feature => feature.properties?.adm2_name && feature.properties?.adm2_pcode && feature.properties?.adm1_name && feature.properties?.adm1_pcode));
  assert.ok([...states.features, ...lgas.features].every(feature => ["Polygon", "MultiPolygon"].includes(feature.geometry?.type)));

  const stateByCode = new Map(states.features.map(feature => [feature.properties.adm1_pcode, feature.properties]));
  assert.equal(stateByCode.size, 37);
  assert.equal(new Set(lgas.features.map(feature => feature.properties.adm2_pcode)).size, 774);
  for (const feature of lgas.features) {
    const parent = stateByCode.get(feature.properties.adm1_pcode);
    assert.ok(parent, "LGA parent P-code must resolve: " + feature.properties.adm2_pcode);
    assert.equal(normalize(feature.properties.adm1_name), normalize(parent.adm1_name), "LGA parent name must match its State P-code: " + feature.properties.adm2_pcode);
    assert.equal(feature.properties.adm0_pcode, parent.adm0_pcode, "LGA country P-code must match its parent State: " + feature.properties.adm2_pcode);
  }
});
