const verificationBlockers = new Map([
  ["RECIPIENT_AUTHORIZATION_CODE_INVALID", 422],
  ["RECIPIENT_AUTHORIZATION_LOCKED", 409],
  ["RECIPIENT_AUTHORIZATION_EXPIRED", 409],
  ["RECIPIENT_AUTHORIZATION_EMAIL_FAILED", 409],
  ["RECIPIENT_AUTHORIZATION_NOT_ACTIVE", 409],
  ["RECIPIENT_AUTHORIZATION_CONTACT_CHANGED", 409],
  ["RECIPIENT_AUTHORIZATION_STATE_CONFLICT", 409],
  ["RECIPIENT_COLLECTION_CUSTODY_NOT_HELD", 409],
  ["HUB_OPERATIONAL_CASE_OPEN", 409],
  ["RECIPIENT_AUTHORIZATION_NOT_VERIFIED", 409],
  ["RECIPIENT_SELF_IDENTITY_UNAVAILABLE", 409],
  ["RECIPIENT_AUTHORIZATION_RELEASE_CONFLICT", 409],
]);

export function createRecipientAuthorizationController(service) {
  return Object.freeze({
    getRecipientAuthorizationStatus: async (req, res) => {
      const result = await service.getRecipientAuthorizationStatus({
        hubPointId: req.params.hubPointId,
        intakeRecordId: req.params.intakeRecordId,
        userId: req.user.id,
      });
      return res.status(200).json({ success: true, data: result });
    },
    getRecipientAuthorizationStatus: async (req, res) => {
      const result = await service.getRecipientAuthorizationStatus({
        hubPointId: req.params.hubPointId,
        intakeRecordId: req.params.intakeRecordId,
        userId: req.user.id,
      });
      return res.status(200).json({ success: true, data: result });
    },
    issueRecipientAuthorization: async (req, res) => {
      const result = await service.issueRecipientAuthorization({
        hubPointId: req.params.hubPointId,
        intakeRecordId: req.params.intakeRecordId,
        userId: req.user.id,
        requestIp: req.ip,
      });
      return res.status(202).json({ success: true, data: result });
    },
    resendRecipientAuthorization: async (req, res) => {
      const result = await service.resendRecipientAuthorization({
        challengeId: req.params.challengeId,
        userId: req.user.id,
        requestIp: req.ip,
      });
      return res.status(202).json({ success: true, data: result });
    },
    releaseRecipientCollection: async (req, res) => {
      const result = await service.releaseRecipientCollection({
        challengeId: req.params.challengeId,
        userId: req.user.id,
        recipientPresent: req.body.recipientPresent,
        conditionAtRelease: req.body.conditionAtRelease,
        conditionAtReceipt: req.body.conditionAtReceipt,
        evidence: req.body.evidence,
      });
      if (result.blocker) {
        const status = verificationBlockers.get(result.blocker) ?? 409;
        return res.status(status).json({
          success: false,
          error: {
            code: result.blocker,
            message: "Recipient collection release could not be completed.",
          },
        });
      }
      return res.status(200).json({
        success: true,
        data: {
          handover: result.handover,
          bookingStatus: result.bookingStatus,
          custodyReleased: true,
          replay: Boolean(result.replay),
        },
      });
    },
    verifyRecipientAuthorization: async (req, res) => {
      const result = await service.verifyRecipientAuthorization({
        challengeId: req.params.challengeId,
        userId: req.user.id,
        code: req.body.code,
      });
      if (result.blocker) {
        const status = verificationBlockers.get(result.blocker) ?? 409;
        return res.status(status).json({
          success: false,
          error: {
            code: result.blocker,
            message: result.blocker === "RECIPIENT_AUTHORIZATION_CODE_INVALID"
              ? "The collection code is incorrect."
              : "Recipient collection authorization could not be completed.",
            ...(result.remainingAttempts !== undefined ? { details: { remainingAttempts: result.remainingAttempts } } : {}),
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
  });
}
