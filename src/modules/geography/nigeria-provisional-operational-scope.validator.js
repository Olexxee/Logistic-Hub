import { z } from "zod";
export const nigeriaProvisionalOperationalScopeSchema = z.object({
  stateCode: z.literal("NG-OS"),
  mode: z.enum(["PROVISIONAL", "REVIEWED"]).default("PROVISIONAL"),
  crosswalkSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  reason: z.string().trim().min(10).max(2000),
}).strict().superRefine((value, context) => {
  if (value.mode === "PROVISIONAL" && !value.crosswalkSha256) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["crosswalkSha256"], message: "The pinned crosswalk digest is required in provisional mode." });
  }
  if (value.mode === "REVIEWED" && value.crosswalkSha256) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["crosswalkSha256"], message: "Reviewed mode derives its crosswalk digest from the pinned source artifact; do not supply a digest." });
  }
});

export const nigeriaProvisionalOperationalScopeDisableSchema = z.object({
  stateCode: z.literal("NG-OS"),
  reason: z.string().trim().min(10).max(2000),
}).strict();
