function assignmentView(assignment) {
  if (!assignment) return assignment;
  return {
    ...assignment,
    agreedTransportChargeMinor: assignment.agreedTransportChargeMinor?.toString?.() ?? assignment.agreedTransportChargeMinor,
  };
}

export function createPartnerExecutionController(service) {
  return {
    listMembers: async (req, res, next) => {
      try {
        const result = await service.listMembers({ partnerId: req.params.partnerId, ...req.validatedQuery });
        if (result.notFound) return res.status(404).json({ success: false, error: { code: "PARTNER_NOT_FOUND", message: "Transport partner not found." } });
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    addMember: async (req, res, next) => {
      try {
        const result = await service.addMember({ ...req.body, partnerId: req.params.partnerId, actorUserId: req.user.id });
        if (result.notFound) return res.status(404).json({ success: false, error: { code: "PARTNER_NOT_FOUND", message: "Transport partner not found." } });
        if (result.blocker === "PARTNER_MEMBER_SELF_MANAGEMENT_PROHIBITED") return res.status(409).json({ success: false, error: { code: result.blocker, message: "Administrators cannot manage their own partner membership." } });
        if (result.blocker === "PLATFORM_ADMIN_PARTNER_MEMBERSHIP_PROHIBITED") return res.status(409).json({ success: false, error: { code: result.blocker, message: "Platform administrators cannot hold partner memberships." } });
        if (result.blocker === "USER_NOT_ACTIVE") return res.status(409).json({ success: false, error: { code: "USER_NOT_ACTIVE", message: "Only active, email-verified users can be added or reactivated in a partner." } });
        if (result.blocker === "PARTNER_CLOSED") return res.status(409).json({ success: false, error: { code: "PARTNER_CLOSED", message: "Closed transport partners cannot receive new members." } });
        if (result.blocker === "LAST_ACTIVE_OWNER") return res.status(409).json({ success: false, error: { code: "LAST_ACTIVE_OWNER", message: "A partner must retain at least one active owner." } });
        return res.status(result.unchanged ? 200 : 201).json({ success: true, data: { member: result.member, unchanged: Boolean(result.unchanged) } });
      } catch (error) { return next(error); }
    },
    setMemberStatus: async (req, res, next) => {
      try {
        const result = await service.setMemberStatus({ partnerId: req.params.partnerId, memberId: req.params.memberId, isActive: req.body.isActive, role: req.body.role, reason: req.body.reason, actorUserId: req.user.id });
        if (result.notFound) return res.status(404).json({ success: false, error: { code: "PARTNER_MEMBER_NOT_FOUND", message: "Partner member not found." } });
        if (result.blocker === "PARTNER_MEMBER_SELF_MANAGEMENT_PROHIBITED") return res.status(409).json({ success: false, error: { code: result.blocker, message: "Administrators cannot manage their own partner membership." } });
        if (result.blocker === "PLATFORM_ADMIN_PARTNER_MEMBERSHIP_PROHIBITED") return res.status(409).json({ success: false, error: { code: result.blocker, message: "Platform administrators cannot hold partner memberships." } });
        if (result.blocker === "PARTNER_CLOSED") return res.status(409).json({ success: false, error: { code: "PARTNER_CLOSED", message: "Closed partner memberships cannot be modified." } });
        if (result.blocker === "USER_NOT_ACTIVE") return res.status(409).json({ success: false, error: { code: "USER_NOT_ACTIVE", message: "Only active, email-verified users can be reactivated." } });
        if (result.blocker === "LAST_ACTIVE_OWNER") return res.status(409).json({ success: false, error: { code: "LAST_ACTIVE_OWNER", message: "A partner must retain at least one active owner." } });
        return res.status(200).json({ success: true, data: { member: result.member, unchanged: Boolean(result.unchanged) } });
      } catch (error) { return next(error); }
    },
    assignLeg: async (req, res, next) => {
      try {
        const result = await service.assignLeg({ deliveryLegId: req.params.legId, partnerId: req.body.partnerId, idempotencyKey: req.get("Idempotency-Key"), actorUserId: req.user.id });
        if (result.notFound) return res.status(404).json({ success: false, error: { code: "DELIVERY_LEG_NOT_FOUND", message: "Delivery leg not found." } });
        if (result.blocker) return res.status(409).json({ success: false, error: { code: result.blocker, message: "The delivery leg or partner agreement is not eligible for partner assignment." } });
        return res.status(result.replay ? 200 : 201).json({ success: true, data: { assignment: assignmentView(result.assignment), replay: result.replay } });
      } catch (error) { return next(error); }
    },
    listMyAssignments: async (req, res, next) => {
      try {
        const result = await service.listMyAssignments({ userId: req.user.id, page: req.validatedQuery.page, limit: req.validatedQuery.limit });
        return res.status(200).json({ success: true, data: { items: result.items.map(assignmentView), pagination: result.pagination } });
      }
      catch (error) { return next(error); }
    },
    acceptAssignment: async (req, res, next) => {
      try {
        const result = await service.acceptAssignment({ assignmentId: req.params.assignmentId, userId: req.user.id });
        if (result.notFound) return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Partner assignment not found." } });
        if (result.blocker) return res.status(409).json({ success: false, error: { code: result.blocker, message: "Partner assignment cannot be accepted in its current state." } });
        return res.status(200).json({ success: true, data: { assignment: assignmentView(result.assignment), replay: result.replay } });
      } catch (error) { return next(error); }
    },
    acknowledgeCancellation: async (req, res, next) => {
      try {
        const result = await service.acknowledgeCancellation({
          assignmentId: req.params.assignmentId,
          userId: req.user.id,
          reason: req.body.reason,
        });
        if (result.notFound) return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Partner assignment not found." } });
        if (result.blocker === "CUSTODY_HANDOVER_REQUIRED") return res.status(409).json({ success: false, error: { code: result.blocker, message: "This assignment is already in transit. Complete a custody-confirmed handover to an approved hub; cancellation acknowledgement cannot stop the parcel in transit." } });
        if (result.blocker === "BOOKING_CANCELLATION_NOT_PENDING") return res.status(409).json({ success: false, error: { code: result.blocker, message: "The associated parcel booking is not awaiting cancellation review." } });
        if (result.blocker) return res.status(409).json({ success: false, error: { code: result.blocker, message: "Partner cancellation acknowledgement cannot be completed in the current state." } });
        return res.status(200).json({ success: true, data: { assignment: assignmentView(result.assignment), replay: result.replay } });
      } catch (error) { return next(error); }
    },
    startAssignment: async (req, res, next) => {
      try {
        const result = await service.startAssignment({ assignmentId: req.params.assignmentId, userId: req.user.id });
        if (result.notFound) return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Partner assignment not found." } });
        if (result.blocker) return res.status(409).json({ success: false, error: { code: result.blocker, message: "Partner assignment cannot start in its current state." } });
        return res.status(200).json({ success: true, data: { assignment: assignmentView(result.assignment), replay: result.replay } });
      } catch (error) { return next(error); }
    },
  };
}
