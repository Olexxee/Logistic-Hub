function settlementResource(item) {
  return {
    id: item.id,
    deliveryLegId: item.deliveryLegId,
    payeeName: item.payeeName,
    payeePhone: item.payeePhone,
    amountMinor: item.amountMinor.toString(),
    currency: item.currency,
    status: item.status,
    reason: item.reason,
    paymentReference: item.paymentReference,
    settledAt: item.settledAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

export function createManualOperationalSettlementsController(service) {
  return {
    getByDeliveryLeg: async (req, res) => {
      const result = await service.getByDeliveryLeg({ deliveryLegId: req.validatedParams.legId });
      if (result.notFound) return res.status(404).json({
        success: false,
        error: { code: "MANUAL_SETTLEMENT_NOT_FOUND", message: "No platform-managed driver settlement exists for this leg." },
      });
      return res.status(200).json({ success: true, data: { settlement: settlementResource(result.item) } });
    },

    updatePlatformManagedStatus: async (req, res) => {
      const result = await service.updatePlatformManagedStatus({
        deliveryLegId: req.validatedParams.legId,
        status: req.validatedBody.status,
        reason: req.validatedBody.reason,
        actorUserId: req.user.id,
      });
      if (result.notFound) return res.status(404).json({
        success: false,
        error: { code: "DELIVERY_LEG_NOT_FOUND", message: "Delivery leg not found." },
      });
      if (result.blocker) {
        const messages = {
          NOT_PLATFORM_MANAGED_LEG: "This leg is not assigned to a platform-managed driver.",
          BOOKING_NOT_PAID: "The customer payment must be confirmed before manual driver execution can progress.",
          INVALID_LEG_STATUS_TRANSITION: "Platform-managed legs must move from ASSIGNED to IN_TRANSIT, then to COMPLETED or FAILED.",
          DELIVERY_LEG_STATE_CONFLICT: "The leg changed while its status was being updated.",
        };
        return res.status(409).json({ success: false, error: { code: result.blocker, message: messages[result.blocker] } });
      }
      return res.status(200).json({ success: true, data: result });
    },

    settle: async (req, res) => {
      const result = await service.settle({
        deliveryLegId: req.validatedParams.legId,
        paymentReference: req.validatedBody.paymentReference,
        reason: req.validatedBody.reason,
        actorUserId: req.user.id,
      });
      if (result.notFound) return res.status(404).json({
        success: false,
        error: { code: "MANUAL_SETTLEMENT_NOT_FOUND", message: "No platform-managed driver settlement exists for this leg." },
      });
      if (result.conflict) {
        const message = result.conflict === "OPERATIONAL_FUNDS_INSUFFICIENT"
          ? "Collected operational customer funds do not cover this manual driver payout."
          : result.conflict === "PAYMENT_REFERENCE_ALREADY_USED"
            ? "This payment reference has already been recorded for another settlement."
            : "This manual settlement cannot be completed in its current state.";
        return res.status(409).json({ success: false, error: { code: result.conflict, message } });
      }
      return res.status(200).json({
        success: true,
        data: { settlement: settlementResource(result.item), replay: result.replay },
      });
    },
  };
}
