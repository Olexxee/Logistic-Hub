export function createHubAdditionalOperationsController(service) {
  return {
    create: async (req, res) => {
      const result = await service.create({
        ...req.body,
        idempotencyKey: req.get("Idempotency-Key"),
        actorUserId: req.user.id,
      });
      return res.status(result.replay ? 200 : 201).json({ success: true, data: result });
    },
    authorize: async (req, res) => {
      const result = await service.authorize({
        operationId: req.params.operationId, actorUserId: req.user.id, ...req.body,
      });
      return res.status(200).json({ success: true, data: result });
    },
    authorizeByCustomer: async (req, res) => {
      const result = await service.authorizeByCustomer({ operationId: req.params.operationId, actorUserId: req.user.id, ...req.body });
      return res.status(200).json({ success: true, data: result });
    },
    complete: async (req, res) => {
      const result = await service.complete({ operationId: req.params.operationId, actorUserId: req.user.id, ...req.body });
      return res.status(200).json({ success: true, data: result });
    },
    cancel: async (req, res) => {
      const result = await service.cancel({ operationId: req.params.operationId, actorUserId: req.user.id, ...req.body });
      return res.status(200).json({ success: true, data: result });
    },
    list: async (req, res) => {
      const result = await service.list({ ...req.validatedQuery, actorUserId: req.user.id });
      return res.status(200).json({ success: true, data: result });
    },
  };
}
