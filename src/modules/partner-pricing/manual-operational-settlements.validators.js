import { z } from "zod";

const id = z.string().trim().min(1).max(128);
const statusInput = z.object({
  status: z.enum(["IN_TRANSIT", "COMPLETED", "FAILED"]),
  reason: z.string().trim().min(5).max(500),
}).strict();
const settlementInput = z.object({
  paymentReference: z.string().trim().min(5).max(128),
  reason: z.string().trim().min(5).max(500),
}).strict();

function validate(schema, source, target) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req[source]);
    if (!parsed.success) {
      const error = {
        code: "VALIDATION_ERROR",
        message: source === "params"
          ? "A valid delivery-leg identifier is required."
          : "One or more fields are invalid.",
      };
      if (source === "body") {
        error.details = parsed.error.issues.map(issue => ({
          path: issue.path.join("."),
          message: issue.message,
        }));
      }
      return res.status(400).json({ success: false, error });
    }
    req[target] = parsed.data;
    return next();
  };
}

export const validateManualSettlementLegId = validate(
  z.object({ legId: id }).strict(), "params", "validatedParams",
);
export const validateManualSettlementStatus = validate(statusInput, "body", "validatedBody");
export const validateManualSettlementPayment = validate(settlementInput, "body", "validatedBody");
