import { z } from "zod";

const id = z.string().trim().min(1).max(128);
const nonBlank = z.string().trim().min(1).max(1000);
const evidenceItem = z.object({
  title: nonBlank,
  publisher: nonBlank,
  url: z.string().url().refine(value => value.startsWith("https://"), "Evidence URL must use HTTPS."),
  evidenceType: nonBlank,
  supports: z.array(z.enum(["IDENTITY", "PARENT_STATE", "LEGAL_EFFECT", "SPATIAL_CONTEXT"])).min(1),
  relevanceRationale: nonBlank,
}).strict();

const spatialAssessment = z.object({
  status: z.enum(["NOT_ASSESSED", "CONSISTENT", "MATERIAL_DIVERGENCE", "POSSIBLE_LABEL_INVERSION", "NOT_COMPARABLE"]),
  overlapRatio: z.number().min(0).max(1).optional(),
  findingReference: nonBlank.optional(),
  rationale: nonBlank.optional(),
}).strict();

const nameVariant = z.object({
  value: nonBlank,
  languageTag: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/),
  script: z.string().regex(/^[A-Z][a-z]{3}$/).optional(),
  publisher: nonBlank,
  sourceUrl: z.string().url().refine(value => value.startsWith("https://"), "Name-variant source URL must use HTTPS."),
}).strict();

export const nigeriaBoundaryMappingReviewSchema = z.object({
  datasetId: id,
  featureId: id,
  corroboratingDatasetId: id.optional(),
  corroboratingFeatureId: id.optional(),
  stateId: id.optional(),
  lgaId: id.optional(),
  reviewStatus: z.enum(["APPROVED", "REJECTED"]),
  classification: z.enum([
    "EXACT_NAME_AND_HIERARCHY",
    "NAME_VARIANT",
    "STATUTORY_CHANGE",
    "SPATIAL_CONFLICT",
    "UNRESOLVED_IDENTITY",
  ]),
  spatialAssessment,
  nameVariants: z.array(nameVariant).default([]),
  evidence: z.array(evidenceItem).default([]),
  statutoryChange: z.object({
    instrumentTitle: nonBlank,
    sourceUrl: z.string().url().refine(value => value.startsWith("https://")),
    effectiveDate: nonBlank,
    rationale: nonBlank,
  }).strict().optional(),
  spatialConflictDisposition: z.enum([
    "AUTHORITATIVE_EVIDENCE_RESOLVES_IDENTITY",
    "DOCUMENTED_SOURCE_VINTAGE_DIFFERENCE",
  ]).nullable().optional(),
  rationale: z.string().trim().min(10).max(2000),
}).strict().superRefine((value, ctx) => {
  if (Boolean(value.corroboratingDatasetId) !== Boolean(value.corroboratingFeatureId)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["corroboratingFeatureId"], message: "Corroborating dataset and feature must be supplied together." });
  }
  if (value.reviewStatus === "APPROVED" && value.classification === "UNRESOLVED_IDENTITY") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["classification"], message: "An unresolved identity cannot be approved." });
  }
  if (value.stateId && value.lgaId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["stateId"], message: "Supply a State target or an LGA target, not both." });
  }
});
