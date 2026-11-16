import { z } from "zod";
export const issueCodeSchema = z.object({ action: z.enum(["PICKUP", "DELIVERY"]) }).strict();
export const verifyCodeSchema = z.object({ action: z.enum(["PICKUP", "DELIVERY"]), code: z.string().regex(/^[0-9]{6}$/) }).strict();

export const failedDeliveryAttemptSchema = z.object({
 reason: z.enum(["RECIPIENT_UNAVAILABLE", "RECIPIENT_REFUSED", "ADDRESS_NOT_FOUND", "ACCESS_RESTRICTED", "OTHER"]),
 note: z.string().trim().min(5).max(1000).optional(),
 evidence: z.array(z.object({
  uri: z.string().url().max(2048),
  type: z.enum(["IMAGE", "VIDEO", "DOCUMENT"]).default("IMAGE"),
  capturedAt: z.string().datetime().optional(),
  note: z.string().trim().max(300).optional(),
 }).strict()).max(5).default([]),
}).strict().refine(value => value.reason !== "OTHER" || Boolean(value.note), {
 message: "A note is required when the failed-attempt reason is OTHER.",
 path: ["note"],
});
