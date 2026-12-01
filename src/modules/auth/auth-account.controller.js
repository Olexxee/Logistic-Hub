const invalidToken = (res, message) => res.status(400).json({
  success: false,
  error: { code: "INVALID_OR_EXPIRED_TOKEN", message },
});

export function createAuthAccountController(service) {
  return {
    register: async (req, res) => {
      const result = await service.register(req.validatedBody);
      if (result.conflict === "EMAIL_ALREADY_REGISTERED") {
        return res.status(409).json({
          success: false,
          error: { code: "EMAIL_ALREADY_REGISTERED", message: "An account with this email already exists." },
        });
      }
      if (result.log) req.log?.info?.(result.log, "Verification email queued");
      return res.status(201).json({
        success: true,
        data: { message: "Check your email to verify your account.", email: result.user.email },
      });
    },

    verifyEmail: async (req, res) => {
      const result = await service.verifyEmail(req.validatedBody);
      if (result.invalid) return invalidToken(res, "The verification link is invalid or has expired.");
      return res.status(200).json({ success: true, data: { message: "Email verified. You can now sign in." } });
    },

    resendVerification: async (req, res) => {
      const result = await service.resendVerification(req.validatedBody);
      if (result.log) req.log?.info?.(result.log, "Verification email resend queued");
      return res.status(202).json({
        success: true,
        data: { message: "If an unverified account exists for that email, a verification email will be sent." },
      });
    },

    requestPasswordReset: async (req, res) => {
      const result = await service.requestPasswordReset(req.validatedBody);
      if (result.log) req.log?.info?.(result.log, "Password reset email queued");
      return res.status(202).json({
        success: true,
        data: { message: "If an active account exists for that email, password reset instructions will be sent." },
      });
    },

    resetPassword: async (req, res) => {
      const result = await service.resetPassword(req.validatedBody);
      if (result.invalid) return invalidToken(res, "The reset link is invalid or has expired.");
      return res.status(200).json({
        success: true,
        data: { message: "Password reset successfully. Please sign in again." },
      });
    },
  };
}
