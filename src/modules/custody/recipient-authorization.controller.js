export function createRecipientAuthorizationController(service) {
  const rateLimited = new Set([
    "RECIPIENT_AUTH_RESEND_COOLDOWN",
    "RECIPIENT_AUTH_RECIPIENT_RATE_LIMIT",
    "RECIPIENT_AUTH_BOOKING_RATE_LIMIT",
    "RECIPIENT_AUTH_HUB_RATE_LIMIT",
    "RECIPIENT_AUTH_IP_RATE_LIMIT",
  ]);

  return {
    issue: async (req, res) => {
      const result = await service.issue({
        hubPointId: req.params.hubPointId,
        parcelBookingId: req.params.bookingId,
        actorUserId: req.user.id,
        requestIp: req.ip,
      });
      if (result.notFound) return res.status(404).json({ success: false, error: { code: "PARCEL_BOOKING_NOT_FOUND", message: "Parcel booking not found." } });
      if (result.blocker) {
        const status = rateLimited.has(result.blocker) ? 429 : 409;
        return res.status(status).json({
          success: false,
          error: {
            code: result.blocker,
            message: result.blocker === "RECIPIENT_ALREADY_VERIFIED"
              ? "Recipient authorization has already been verified."
              : "Recipient collection authorization cannot be issued in the current state.",
            ...(result.retryAfterSeconds ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
          },
        });
      }
      return res.status(result.replay ? 200 : 201).json({
        success: true,
        data: { challenge: result.challenge, deliveryQueued: true, replay: Boolean(result.replay) },
      });
    },
    verify: async (req, res) => {
      const result = await service.verify({
        hubPointId: req.params.hubPointId,
        challengeId: req.params.challengeId,
        actorUserId: req.user.id,
        code: req.body.code,
      });
      if (result.notFound) return res.status(404).json({ success: false, error: { code: "RECIPIENT_AUTHORIZATION_CHALLENGE_NOT_FOUND", message: "Authorization challenge not found." } });
      if (result.blocker) {
        const status = result.blocker === "RECIPIENT_AUTHORIZATION_CODE_INVALID" ? 422 : 409;
        return res.status(status).json({
          success: false,
          error: {
            code: result.blocker,
            message: result.blocker === "RECIPIENT_AUTHORIZATION_CODE_INVALID"
              ? "The collection code is invalid."
              : "Recipient authorization cannot be verified in the current state.",
            ...(result.remainingAttempts !== undefined ? { remainingAttempts: result.remainingAttempts } : {}),
          },
        });
      }
      return res.status(200).json({
        success: true,
        data: {
          challenge: result.challenge,
          recipientAuthorizationVerified: true,
          custodyReleased: false,
          replay: Boolean(result.replay),
        },
      });
    },
  };
}
