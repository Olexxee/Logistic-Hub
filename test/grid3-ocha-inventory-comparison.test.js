import test from "node:test";
import assert from "node:assert/strict";
import { compareGrid3OchaInventories, normalizeAdministrativeLabel } from "../src/modules/geography/grid3-ocha-inventory-comparison.js";

const state = (id, code, name) => ({ type: "Feature", properties: { uniq_id: id, statecode: code, statename: name }, geometry: null });
const lga = (id, code, name, statecode, statename) => ({ type: "Feature", properties: { uniq_id: id, lgacode: code, lganame: name, statecode, statename }, geometry: null });
const ochaState = (id, code, name) => ({ type: "Feature", properties: { OBJECTID: id, adm1_pcode: code, adm1_en: name }, geometry: null });
const ochaLga = (id, code, name, parentCode, parentName) => ({
  type: "Feature",
  properties: { OBJECTID: id, adm2_pcode: code, adm2_en: name, adm1_pcode: parentCode, adm1_en: parentName },
  geometry: null,
});

test("normalizes administrative labels and the FCT designation", () => {
  assert.equal(normalizeAdministrativeLabel("FCT"), "federal capital territory");
  assert.equal(normalizeAdministrativeLabel("Federal Capital Territory"), "federal capital territory");
  assert.equal(normalizeAdministrativeLabel("Obio/Akpor"), "obio akpor");
});

test("pairs exact normalized State and parent-scoped LGA names without claiming identity", () => {
  const report = compareGrid3OchaInventories({
    grid3States: [state("s1", "NG-OS", "Osun"), state("s2", "NG-FCT", "Fct")],
    grid3Lgas: [lga("l1", "NG-OS-01", "Ife Central", "NG-OS", "Osun"), lga("l2", "NG-FCT-01", "Abuja Municipal", "NG-FCT", "Fct")],
    ochaStates: [ochaState(1, "NG030", "Osun"), ochaState(2, "NG001", "Federal Capital Territory")],
    ochaLgas: [ochaLga(11, "NG030001", "Ife Central", "NG030", "Osun"), ochaLga(12, "NG001001", "Abuja Municipal", "NG001", "Federal Capital Territory")],
    grid3StateObjectIdField: "uniq_id",
    grid3LgaObjectIdField: "uniq_id",
    ochaStateObjectIdField: "OBJECTID",
    ochaLgaObjectIdField: "OBJECTID",
  });
  assert.equal(report.outcome, "NAME_HIERARCHY_COMPARISON_COMPLETE");
  assert.equal(report.counts.stateNamePairs, 2);
  assert.equal(report.counts.lgaNameParentPairs, 2);
  assert.equal(report.geometryCompared, false);
  assert.equal(report.identityVerified, false);
  assert.equal(report.mappingsGenerated, false);
  assert.equal(report.safety.databaseMutationPerformed, false);
});

test("does not pair an LGA when the normalized name differs", () => {
  const report = compareGrid3OchaInventories({
    grid3States: [state("s1", "NG-OS", "Osun")],
    grid3Lgas: [lga("l1", "NG-OS-01", "Atisbo", "NG-OS", "Osun")],
    ochaStates: [ochaState(1, "NG030", "Osun")],
    ochaLgas: [ochaLga(11, "NG030001", "Atigbo", "NG030", "Osun")],
    grid3StateObjectIdField: "uniq_id",
    grid3LgaObjectIdField: "uniq_id",
    ochaStateObjectIdField: "OBJECTID",
    ochaLgaObjectIdField: "OBJECTID",
  });
  assert.equal(report.counts.lgaNameParentPairs, 0);
  assert.equal(report.counts.unmatchedGrid3Lgas, 1);
  assert.equal(report.counts.unmatchedOchaLgas, 1);
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});

test("rejects duplicate source codes and incomplete administrative labels", () => {
  assert.throws(() => compareGrid3OchaInventories({
    grid3States: [state("s1", "NG-OS", "Osun"), state("s2", "NG-OS", "Oyo")],
    grid3Lgas: [], ochaStates: [], ochaLgas: [],
    grid3StateObjectIdField: "uniq_id",
    grid3LgaObjectIdField: "uniq_id",
    ochaStateObjectIdField: "OBJECTID",
    ochaLgaObjectIdField: "OBJECTID",
  }), /duplicate statecode/);
  assert.throws(() => compareGrid3OchaInventories({
    grid3States: [state("s1", "NG-OS", "")],
    grid3Lgas: [], ochaStates: [], ochaLgas: [],
    grid3StateObjectIdField: "uniq_id",
    grid3LgaObjectIdField: "uniq_id",
    ochaStateObjectIdField: "OBJECTID",
    ochaLgaObjectIdField: "OBJECTID",
  }), /missing statename/);
});

test("reports LGAs whose source parent code does not resolve", () => {
  const report = compareGrid3OchaInventories({
    grid3States: [state("s1", "NG-OS", "Osun")],
    grid3Lgas: [lga("l1", "NG-OS-01", "Ife Central", "UNKNOWN", "Osun")],
    ochaStates: [ochaState(1, "NG030", "Osun")],
    ochaLgas: [ochaLga(11, "NG030001", "Ife Central", "UNKNOWN", "Osun")],
    grid3StateObjectIdField: "uniq_id",
    grid3LgaObjectIdField: "uniq_id",
    ochaStateObjectIdField: "OBJECTID",
    ochaLgaObjectIdField: "OBJECTID",
  });
  assert.equal(report.counts.missingGrid3LgaParents, 1);
  assert.equal(report.counts.missingOchaLgaParents, 1);
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});


test("does not pair an LGA whose own parent label disagrees with its parent code", () => {
  const report = compareGrid3OchaInventories({
    grid3States: [state("s1", "NG-OS", "Osun")],
    grid3Lgas: [ { ...lga("l1", "NG-OS-01", "Ife Central", "NG-OS", "Osun"), properties: {
      ...lga("l1", "NG-OS-01", "Ife Central", "NG-OS", "Osun").properties, statename: "Oyo",
    } } ],
    ochaStates: [ochaState(1, "NG030", "Osun")],
    ochaLgas: [ochaLga(11, "NG030001", "Ife Central", "NG030", "Osun")],
    grid3StateObjectIdField: "uniq_id",
    grid3LgaObjectIdField: "uniq_id",
    ochaStateObjectIdField: "OBJECTID",
    ochaLgaObjectIdField: "OBJECTID",
  });
  assert.equal(report.counts.lgaNameParentPairs, 0);
  assert.equal(report.counts.grid3LgaParentLabelMismatches, 1);
  assert.equal(report.outcome, "REVIEW_REQUIRED");
});
