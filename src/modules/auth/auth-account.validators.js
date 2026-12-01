import { z } from "zod";

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
  password: z.string().min(10).max(128),
}).strict();

const emailTokenSchema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/i) }).strict();
const emailSchema = z.object({
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
}).strict();
const resetPasswordSchema = emailTokenSchema.extend({ password: z.string().min(10).max(128) }).strict();

function validate(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "One or more fields are invalid.",
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })),
        },
      });
    }
    req.validatedBody = parsed.data;
    return next();
  };
}

export const validateRegister = validate(registerSchema);
export const validateEmailToken = validate(emailTokenSchema);
export const validateEmail = validate(emailSchema);
export const validateResetPassword = validate(resetPasswordSchema);
