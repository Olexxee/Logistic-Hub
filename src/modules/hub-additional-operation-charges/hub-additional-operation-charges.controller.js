export function createHubAdditionalOperationChargesController(service) {
  return {
    assess: async (req, res) => {
      const result = await service.assess({ operationId: req.params.operationId, actorUserId: req.user.id });
      return res.status(result.replay ? 200 : 201).json({ success: true, data: result });
    },
  };
}
