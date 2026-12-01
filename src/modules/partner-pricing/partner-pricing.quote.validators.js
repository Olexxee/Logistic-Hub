import { z } from "zod";

const id = z.string().trim().min(1).max(128);
const minor = z.string().regex(/^(0|[1-9][0-9]{0,14})$/);
const quoteInput = z.object({
  partnerRateId: id.optional(),
  partnerAgreementId: id.optional(),
  transportChargeMinor: minor.optional(),
  collectionChargeMinor: minor.default("0"),
  hubHandlingChargeMinor: minor.default("0"),
  destinationDeliveryChargeMinor: minor.default("0"),
  platformChargeMinor: minor.default("0"),
  otherChargesMinor: minor.default("0"),
  expiresInMinutes: z.number().int().min(5).max(10080).default(1440),
  reason: z.string().trim().max(500).optional(),
}).strict().refine((value) => Boolean(value.partnerRateId)
  || (value.transportChargeMinor !== undefined && Boolean(value.partnerAgreementId)), {
  message: "Provide a contracted partner rate or a manual transport charge tied to an active partner agreement.",
});

function invalid(res, issues) {
  return res.status(400).json({
    success: false,
    error: {
      code: "VALIDATION_ERROR",
      message: "One or more fields are invalid.",
      details: issues.map(issue => ({ path: issue.path.join("."), message: issue.message })),
    },
  });
}

export function validateCreatePartnerQuote(req, res, next) {
  const parsedId = id.safeParse(req.params.bookingId);
  if (!parsedId.success) return invalid(res, parsedId.error.issues);
  const parsedBody = quoteInput.safeParse(req.body);
  if (!parsedBody.success) return invalid(res, parsedBody.error.issues);
  if (!parsedBody.data.partnerRateId && !parsedBody.data.reason) {
    return res.status(400).json({
      success: false,
      error: {
        code: "MANUAL_QUOTE_REASON_REQUIRED",
        message: "A reason is required for a manually approved transport charge.",
      },
    });
  }
  req.validatedParams = { bookingId: parsedId.data };
  req.validatedBody = parsedBody.data;
  return next();
}
