import test from "node:test";
import assert from "node:assert/strict";
import { nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE } from "../seed/nigeria-geography.js";
import { buildNigeriaGeographyVerificationReport } from "../src/modules/geography/nigeria-geography-verification.js";

function completeExisting() {
  const country = { id: "country-1", code: "NG", name: "Nigeria", isActive: true };
  const states = nigeriaGeography.map((item, index) => ({ id: "state-" + index, countryId: country.id, code: item.code, name: item.name, isActive: true }));
  const lgas = states.flatMap((state, index) => nigeriaGeography[index].lgas.map((item, childIndex) => ({ id: "lga-" + index + "-" + childIndex, stateId: state.id, code: item.code, name: item.name })));
  return { countries: [country], states, lgas };
}

test("complete seeded geography verifies without proposing writes", () => {
  const report = buildNigeriaGeographyVerificationReport(completeExisting(), nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE);
  assert.equal(report.outcome, "MATCHED");
  assert.equal(report.counts.matchedStates, 37);
  assert.equal(report.counts.matchedLgas, 774);
  assert.equal(report.counts.fctAreaCouncilsInReference, 6);
  assert.equal(report.scope.databaseMutationPerformed, false);
  assert.equal(report.scope.geometryVerified, false);
});

test("missing state and LGA are reported without changing records", () => {
  const existing = completeExisting();
  existing.states = existing.states.filter(row => row.name !== "Abia");
  existing.lgas = existing.lgas.filter((row, index) => index !== 17);
  const report = buildNigeriaGeographyVerificationReport(existing, nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE);
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.ok(report.issues.some(issue => issue.code === "MISSING_STATE" && issue.state === "Abia"));
  assert.ok(report.issues.some(issue => issue.code === "MISSING_LGA"));
  assert.ok(report.issues.some(issue => issue.code === "LGA_WITH_UNMATCHED_PARENT"));
});

test("unexpected administrative records and mismatched codes are flagged", () => {
  const existing = completeExisting();
  existing.states[0].code = "NG-ZZ";
  existing.lgas.push({ id: "extra", stateId: "state-0", code: "NG999999", name: "Unofficial District" });
  const report = buildNigeriaGeographyVerificationReport(existing, nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE);
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.ok(report.issues.some(issue => issue.code === "STATE_IDENTITY_MISMATCH"));
  assert.ok(report.issues.some(issue => issue.code === "UNEXPECTED_LGA"));
});

test("null optional LGA codes are warnings, not silent mutations", () => {
  const existing = completeExisting();
  existing.lgas[0].code = null;
  const report = buildNigeriaGeographyVerificationReport(existing, nigeriaGeography, NIGERIA_GEOGRAPHY_SOURCE);
  assert.equal(report.outcome, "MATCHED");
  assert.ok(report.warnings.some(issue => issue.code === "LGA_CODE_NOT_SET"));
});
