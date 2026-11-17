const normalize = (value) => String(value ?? "").normalize("NFKC").trim().replace(/\\s+/g, " ").toLocaleLowerCase("en");

function duplicateGroups(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const value = key(row);
    if (!value) continue;
    const list = groups.get(value) ?? [];
    list.push(row);
    groups.set(value, list);
  }
  return [...groups.entries()].filter(([, values]) => values.length > 1);
}

function matchOne(rows, predicate) {
  const matches = rows.filter(predicate);
  return matches.length === 1 ? matches[0] : null;
}

export function buildNigeriaGeographyVerificationReport(existing, dataset, source) {
  const issues = [];
  const warnings = [];
  const countries = existing.countries ?? [];
  const states = existing.states ?? [];
  const lgas = existing.lgas ?? [];

  if (countries.length !== 1) {
    issues.push({ code: "COUNTRY_RECORD_COUNT", expected: 1, actual: countries.length, message: "Expected exactly one Nigeria country record." });
  }
  const country = matchOne(countries, row => row.code === "NG" || normalize(row.name) === "nigeria");
  if (!country && countries.length) {
    issues.push({ code: "COUNTRY_NOT_MATCHED", message: "Existing country records do not contain a unique Nigeria match." });
  }
  if (country && (country.code !== "NG" || normalize(country.name) !== "nigeria")) {
    issues.push({ code: "COUNTRY_IDENTITY_MISMATCH", recordId: country.id, message: "Nigeria country code/name differs from the reference." });
  }

  for (const [code] of duplicateGroups(countries, row => row.code)) {
    issues.push({ code: "DUPLICATE_COUNTRY_CODE", value: code });
  }
  for (const [name] of duplicateGroups(countries, row => normalize(row.name))) {
    issues.push({ code: "DUPLICATE_COUNTRY_NAME", value: name });
  }

  const stateRows = states.filter(row => !country || row.countryId === country.id);
  const matchedStateIds = new Set();
  const matchedLgaIds = new Set();
  const stateResults = [];

  for (const [code] of duplicateGroups(stateRows, row => row.code)) {
    issues.push({ code: "DUPLICATE_STATE_CODE", value: code });
  }
  for (const [name] of duplicateGroups(stateRows, row => normalize(row.name))) {
    issues.push({ code: "DUPLICATE_STATE_NAME", value: name });
  }

  for (const referenceState of dataset) {
    const matches = stateRows.filter(row => row.code === referenceState.code || normalize(row.name) === normalize(referenceState.name));
    if (matches.length > 1) {
      issues.push({ code: "AMBIGUOUS_STATE_MATCH", state: referenceState.name, recordIds: matches.map(row => row.id) });
      continue;
    }
    const actualState = matches[0] ?? null;
    if (!actualState) {
      issues.push({ code: "MISSING_STATE", state: referenceState.name, referenceCode: referenceState.code });
      stateResults.push({ state: referenceState.name, status: "MISSING", matchedLgas: 0, missingLgas: referenceState.lgas.length, unexpectedLgas: 0 });
      continue;
    }

    matchedStateIds.add(actualState.id);
    if (actualState.code !== referenceState.code || normalize(actualState.name) !== normalize(referenceState.name)) {
      issues.push({ code: "STATE_IDENTITY_MISMATCH", state: referenceState.name, recordId: actualState.id, actualCode: actualState.code, actualName: actualState.name });
    }

    const childRows = lgas.filter(row => row.stateId === actualState.id);
    const referenceLgaNames = new Set(referenceState.lgas.map(row => normalize(row.name)));
    const referenceLgaCodes = new Set(referenceState.lgas.map(row => row.code));
    const matchedChildIds = new Set();
    let matchedCount = 0;
    let missingCount = 0;

    for (const [code] of duplicateGroups(childRows, row => row.code)) {
      issues.push({ code: "DUPLICATE_LGA_CODE", state: referenceState.name, value: code });
    }
    for (const [name] of duplicateGroups(childRows, row => normalize(row.name))) {
      issues.push({ code: "DUPLICATE_LGA_NAME", state: referenceState.name, value: name });
    }

    for (const referenceLga of referenceState.lgas) {
      const lgaMatches = childRows.filter(row => row.code === referenceLga.code || normalize(row.name) === normalize(referenceLga.name));
      if (lgaMatches.length > 1) {
        issues.push({ code: "AMBIGUOUS_LGA_MATCH", state: referenceState.name, lga: referenceLga.name, recordIds: lgaMatches.map(row => row.id) });
        continue;
      }
      const actualLga = lgaMatches[0] ?? null;
      if (!actualLga) {
        missingCount += 1;
        issues.push({ code: "MISSING_LGA", state: referenceState.name, lga: referenceLga.name, referenceCode: referenceLga.code });
        continue;
      }
      matchedChildIds.add(actualLga.id);
      matchedLgaIds.add(actualLga.id);
      matchedCount += 1;
      if (normalize(actualLga.name) !== normalize(referenceLga.name)) {
        issues.push({ code: "LGA_NAME_MISMATCH", state: referenceState.name, lga: referenceLga.name, recordId: actualLga.id, actualName: actualLga.name });
      }
      if (actualLga.code && actualLga.code !== referenceLga.code) {
        issues.push({ code: "LGA_CODE_MISMATCH", state: referenceState.name, lga: referenceLga.name, recordId: actualLga.id, actualCode: actualLga.code, referenceCode: referenceLga.code });
      } else if (!actualLga.code) {
        warnings.push({ code: "LGA_CODE_NOT_SET", state: referenceState.name, lga: referenceLga.name, recordId: actualLga.id });
      }
    }

    const extras = childRows.filter(row => !matchedChildIds.has(row.id));
    for (const extra of extras) {
      issues.push({ code: "UNEXPECTED_LGA", state: referenceState.name, recordId: extra.id, name: extra.name, codeValue: extra.code ?? null });
    }
    stateResults.push({
      state: referenceState.name,
      status: missingCount === 0 && extras.length === 0 ? "MATCHED" : "REVIEW",
      matchedLgas: matchedCount,
      missingLgas: missingCount,
      unexpectedLgas: extras.length,
    });
  }

  for (const extra of stateRows.filter(row => !matchedStateIds.has(row.id))) {
    issues.push({ code: "UNEXPECTED_STATE", recordId: extra.id, name: extra.name, stateCode: extra.code });
  }
  const unexpectedLgasOutsideMatchedStates = lgas.filter(row => !matchedStateIds.has(row.stateId));
  for (const extra of unexpectedLgasOutsideMatchedStates) {
    issues.push({ code: "LGA_WITH_UNMATCHED_PARENT", recordId: extra.id, stateId: extra.stateId, name: extra.name });
  }

  const expectedLgaCount = dataset.reduce((sum, item) => sum + item.lgas.length, 0);
  const fct = dataset.find(item => item.type === "FCT");
  const actualLgaCount = lgas.length;
  if (stateRows.length !== dataset.length) {
    issues.push({ code: "STATE_TOTAL_MISMATCH", expected: dataset.length, actual: stateRows.length });
  }
  if (actualLgaCount !== expectedLgaCount) {
    issues.push({ code: "LGA_TOTAL_MISMATCH", expected: expectedLgaCount, actual: actualLgaCount, note: "The 774 total includes the six FCT Area Councils; they are not additional to 774." });
  }
  if (fct?.lgas.length !== 6) {
    issues.push({ code: "REFERENCE_FCT_COUNT_INVALID", expected: 6, actual: fct?.lgas.length ?? 0 });
  }

  return {
    reportType: "NIGERIA_ADMINISTRATIVE_GEOGRAPHY_VERIFICATION",
    generatedAt: new Date().toISOString(),
    source: { name: source.name, version: source.version, releasedAt: source.releasedAt, url: source.url, license: source.license, retrievedAt: source.retrievedAt },
    outcome: issues.length ? "REVIEW_REQUIRED" : "MATCHED",
    scope: {
      databaseMutationPerformed: false,
      geometryVerified: false,
      geometryNote: "The current seed contains names and administrative identifiers, not boundary polygons. Geometry verification requires a separately licensed polygon dataset.",
      fctNote: "The six FCT Area Councils are included within the 774 second-level units.",
    },
    counts: {
      expectedStates: dataset.length,
      actualStates: stateRows.length,
      matchedStates: matchedStateIds.size,
      expectedLgas: expectedLgaCount,
      actualLgas: actualLgaCount,
      matchedLgas: matchedLgaIds.size,
      fctAreaCouncilsInReference: fct?.lgas.length ?? 0,
      inactiveStates: stateRows.filter(row => !row.isActive).length,
    },
    states: stateResults,
    issues,
    warnings,
  };
}
