import { createHash } from "node:crypto";

const sha256 = value => createHash("sha256").update(value).digest("hex");
const required = (value, label) => {
  if (value === undefined || value === null || String(value).trim() === "") {
    throw new Error(`Missing required ${label}.`);
  }
  return String(value).trim();
};

export function parseNigeriaCrosswalkCsv(input) {
  const rawSource = String(input ?? "");
  const source = rawSource.charCodeAt(0) === 0xFEFF ? rawSource.slice(1) : rawSource;
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (quoted) {
      if (char === '"' && next === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (char !== "\r") field += char;
  }
  if (quoted) throw new Error("The comparison register contains an unterminated quoted field.");
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const headers = rows.shift();
  if (!headers?.length || new Set(headers).size !== headers.length) {
    throw new Error("The comparison register header is missing or contains duplicate columns.");
  }
  return rows.filter(values => values.length === headers.length)
    .map(values => Object.fromEntries(headers.map((header, index) => [header, values[index]])));
}

const csvCell = value => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const COLUMNS = [
  "level", "source_feature_id", "source_code", "source_name",
  "source_parent_state_feature_id", "source_parent_state_code",
  "canonical_source_id", "canonical_code", "canonical_name",
  "canonical_parent_state_source_id", "canonical_parent_state_code",
  "candidate_basis", "provisional_status", "review_status",
  "operational_use_allowed", "approval_eligible",
  "spatial_review_priority", "reciprocal_different_name_lead",
  "intersection_over_union", "source_area_coverage",
  "ocha_comparison_pcode", "ocha_comparison_name",
  "exact_name_counterpart_code", "exact_name_counterpart_name",
  "exact_name_iou", "best_overlap_candidate_code",
  "best_overlap_candidate_name", "best_overlap_iou",
  "best_overlap_source_coverage",
];

export function buildNigeriaProvisionalCanonicalCrosswalk({
  candidateDraft,
  comparisonCsv,
  comparisonManifest,
  expected = { states: 37, lgas: 774 },
}) {
  if (candidateDraft?.reportType !== "NIGERIA_GRID3_CROSSWALK_CANDIDATE_DRAFT") {
    throw new Error("The pinned GRID3 canonical candidate draft is invalid.");
  }
  const hashes = candidateDraft.source?.hashes ?? {};
  const sourceVersion = `${hashes.states ?? ""}-${hashes.lgas ?? ""}`;
  if (!hashes.states || !hashes.lgas || candidateDraft.source.sourceVersion !== sourceVersion) {
    throw new Error("The candidate draft does not contain a valid pinned GRID3 source version.");
  }
  const actualRegisterHash = sha256(comparisonCsv);
  if (comparisonManifest?.integrity?.register_v2 !== actualRegisterHash) {
    throw new Error("The current adjudication register does not match its committed SHA-256 manifest.");
  }

  const candidates = candidateDraft.candidates ?? [];
  const states = candidates.filter(row => row.level === "STATE");
  const lgas = candidates.filter(row => row.level === "LGA");
  if (states.length !== expected.states || lgas.length !== expected.lgas) {
    throw new Error(`Expected ${expected.states} State and ${expected.lgas} LGA candidates; received ${states.length} and ${lgas.length}.`);
  }

  const assertUnique = (rows, key, label) => {
    const seen = new Set();
    for (const row of rows) {
      const value = required(row[key], label);
      if (seen.has(value)) throw new Error(`Duplicate ${label}: ${value}.`);
      seen.add(value);
    }
  };
  assertUnique(states, "sourceFeatureId", "State source feature ID");
  assertUnique(states, "candidateCanonicalSourceId", "canonical State target");
  assertUnique(lgas, "sourceFeatureId", "LGA source feature ID");
  assertUnique(lgas, "sourceCode", "GRID3 LGA source code");
  assertUnique(lgas, "candidateCanonicalSourceId", "canonical LGA target");

  const stateByCanonicalId = new Map(states.map(row => [row.candidateCanonicalSourceId, row]));
  const lgaCandidatesByCode = new Map(lgas.map(row => [row.sourceCode, row]));
  for (const row of lgas) {
    const parent = stateByCanonicalId.get(row.candidateCanonicalStateSourceId);
    if (!parent || parent.candidateCanonicalCode !== row.candidateCanonicalStateCode) {
      throw new Error(`LGA candidate ${row.sourceCode} has no matching canonical parent State candidate.`);
    }
  }

  const comparisonRows = parseNigeriaCrosswalkCsv(comparisonCsv)
    .filter(row => row.source === "GRID3");
  if (comparisonRows.length !== expected.lgas) {
    throw new Error(`Expected ${expected.lgas} GRID3 LGA comparison rows; received ${comparisonRows.length}.`);
  }
  assertUnique(comparisonRows, "source_feature_code", "GRID3 comparison source code");

  const comparisonByCode = new Map();
  for (const row of comparisonRows) {
    const candidate = lgaCandidatesByCode.get(row.source_feature_code);
    if (!candidate) throw new Error(`No canonical candidate exists for GRID3 source code ${row.source_feature_code}.`);
    if (candidate.sourceName !== row.source_feature_name) {
      throw new Error(`Source name mismatch for GRID3 feature code ${row.source_feature_code}.`);
    }
    comparisonByCode.set(row.source_feature_code, row);
  }
  if (comparisonByCode.size !== lgas.length) {
    throw new Error("The GRID3 comparison rows do not cover every candidate LGA exactly once.");
  }

  const stateOutput = states.map(row => ({
    level: "STATE",
    source_feature_id: row.sourceFeatureId,
    source_code: row.sourceCode,
    source_name: row.sourceName,
    source_parent_state_feature_id: "",
    source_parent_state_code: "",
    canonical_source_id: row.candidateCanonicalSourceId,
    canonical_code: row.candidateCanonicalCode,
    canonical_name: row.candidateCanonicalName,
    canonical_parent_state_source_id: "",
    canonical_parent_state_code: "",
    candidate_basis: row.candidateBasis,
    provisional_status: "PROVISIONAL_STATE_NAME_MATCH",
    review_status: "PENDING",
    operational_use_allowed: "false",
    approval_eligible: "false",
  }));

  const lgaOutput = lgas.map(row => {
    const comparison = comparisonByCode.get(row.sourceCode);
    const basis = row.candidateBasis;
    const provisionalStatus = basis === "CURATED_RESEARCH_NAME_LEAD"
      ? "PROVISIONAL_RESEARCH_LEAD"
      : basis === "STATUTORY_NAME_CORRECTION"
        ? "PROVISIONAL_STATUTORY_CHANGE_LEAD"
        : "PROVISIONAL_NAME_HIERARCHY_MATCH";
    return {
      level: "LGA",
      source_feature_id: row.sourceFeatureId,
      source_code: row.sourceCode,
      source_name: row.sourceName,
      source_parent_state_feature_id: row.sourceParentStateFeatureId ?? "",
      source_parent_state_code: row.sourceParentStateCode ?? "",
      canonical_source_id: row.candidateCanonicalSourceId,
      canonical_code: row.candidateCanonicalCode,
      canonical_name: row.candidateCanonicalName,
      canonical_parent_state_source_id: row.candidateCanonicalStateSourceId,
      canonical_parent_state_code: row.candidateCanonicalStateCode,
      candidate_basis: basis,
      provisional_status: provisionalStatus,
      review_status: "PENDING",
      operational_use_allowed: "false",
      approval_eligible: "false",
      spatial_review_priority: comparison.adjudication_priority ?? "",
      reciprocal_different_name_lead: comparison.reciprocal_different_name_lead === "true" ? "true" : "false",
      intersection_over_union: comparison.intersection_over_union ?? "",
      source_area_coverage: comparison.source_area_coverage ?? "",
      ocha_comparison_pcode: comparison.candidate_ocha_pcode ?? "",
      ocha_comparison_name: comparison.candidate_ocha_name ?? "",
      exact_name_counterpart_code: comparison.exact_name_counterpart_code ?? "",
      exact_name_counterpart_name: comparison.exact_name_counterpart_name ?? "",
      exact_name_iou: comparison.exact_name_iou ?? "",
      best_overlap_candidate_code: comparison.best_overlap_candidate_code ?? "",
      best_overlap_candidate_name: comparison.best_overlap_candidate_name ?? "",
      best_overlap_iou: comparison.best_overlap_iou ?? "",
      best_overlap_source_coverage: comparison.best_overlap_source_coverage ?? "",
    };
  });

  const rows = [...stateOutput, ...lgaOutput];
  const candidateBasisCounts = Object.fromEntries([...new Set(candidates.map(row => row.candidateBasis))]
    .map(basis => [basis, candidates.filter(row => row.candidateBasis === basis).length]));
  const reciprocalConflicts = lgaOutput.filter(row => row.reciprocal_different_name_lead === "true").length;
  const lowIouCases = lgaOutput.filter(row => row.spatial_review_priority === "P1_LOW_IOU_EXACT_NAME").length;
  return {
    rows,
    counts: {
      states: stateOutput.length,
      lgas: lgaOutput.length,
      totalMappings: rows.length,
      reciprocalDifferentNameLeads: reciprocalConflicts,
      lowIouExactNameCases: lowIouCases,
      candidateBasis: candidateBasisCounts,
    },
    source: {
      sourceKey: candidateDraft.source.sourceKey,
      sourceVersion,
      hashes,
      comparisonRegisterSha256: actualRegisterHash,
    },
    canonical: {
      name: candidateDraft.canonical?.name ?? null,
      version: candidateDraft.canonical?.version ?? null,
    },
  };
}

export function serializeNigeriaProvisionalCanonicalCrosswalk(rows) {
  return [COLUMNS.join(","), ...rows.map(row => COLUMNS.map(column => csvCell(row[column])).join(","))].join("\n") + "\n";
}
