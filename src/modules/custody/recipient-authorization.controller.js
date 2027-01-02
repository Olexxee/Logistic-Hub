export function createRecipientAuthorizationController(service) {
  return Object.freeze({
    issueRecipientAuthorization: async (req, res) => {
      const result = await service.issueRecipientAuthorization({
        hubPointId: req.params.hubPointId,
        intakeRecordId: req.params.intakeRecordId,
        userId: req.user.id,
      });
      return res.status(202).json({ success: true, data: result });
    },
    resendRecipientAuthorization: async (req, res) => {
      const result = await service.resendRecipientAuthorization({
        challengeId: req.params.challengeId,
        userId: req.user.id,
      });
      return res.status(202).json({ success: true, data: result });
    },
  });
}
