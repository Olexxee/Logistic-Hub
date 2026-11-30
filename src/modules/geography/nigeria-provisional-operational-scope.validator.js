import { z } from "zod";
export const nigeriaProvisionalOperationalScopeSchema = z.object({
  stateCode: z.literal("NG-OS"),
  crosswalkSha256: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.string().trim().min(10).max(2000),
}).strict();
