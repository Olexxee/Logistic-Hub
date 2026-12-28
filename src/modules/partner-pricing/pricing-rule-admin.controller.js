import { createPricingRuleAdminService } from "./pricing-rule-admin.service.js";
import { pricingRuleDraftSchema, pricingRuleIdSchema, pricingRuleListQuerySchema, pricingRulePublishSchema } from "./pricing-rule-admin.validators.js";

function invalid(res, issues) {
  return res.status(400).json({ success: false, error: { code: "VALIDATION_ERROR",
    message: "One or more fields are invalid.", details: issues.map(issue => ({ path: issue.path.join("."), message: issue.message })) } });
}
function failure(res, code, message, status = 409, details) {
  return res.status(status).json({ success: false, error: { code, message, ...(details ? { details } : {}) } });
}
export function createPricingRuleAdminController({ prismaClient }) {
  const service = createPricingRuleAdminService({ prismaClient });
  return {
    list: async (req, res, next) => {
      const parsed = pricingRuleListQuerySchema.safeParse(req.query);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const { status, ...filters } = parsed.data;
        const result = await service.list({ ...filters, ...(status === "ALL" ? {} : { isActive: status === "ACTIVE" }) });
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    createDraft: async (req, res, next) => {
      const parsed = pricingRuleDraftSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.createDraft({ input: parsed.data, actorUserId: req.user.id });
        if (result.blocker === "SERVICE_ZONE_NOT_FOUND") return failure(res, result.blocker, "The selected service zone does not exist.", 404);
        return res.status(201).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    updateDraft: async (req, res, next) => {
      const id = pricingRuleIdSchema.safeParse(req.params.ruleId);
      if (!id.success) return invalid(res, id.error.issues);
      const parsed = pricingRuleDraftSchema.omit({ serviceZoneId: true, currency: true }).safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.updateDraft({ ruleId: id.data, input: parsed.data, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Pricing rule not found.", 404);
        if (result.blocker === "PUBLISHED_RULE_IMMUTABLE") return failure(res, result.blocker, "Published pricing rules are immutable.");
        if (result.blocker) return failure(res, result.blocker, "This pricing rule cannot be edited.");
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    publish: async (req, res, next) => {
      const id = pricingRuleIdSchema.safeParse(req.params.ruleId);
      if (!id.success) return invalid(res, id.error.issues);
      const parsed = pricingRulePublishSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.publish({ ruleId: id.data, reason: parsed.data.reason, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Pricing rule not found.", 404);
        if (result.blocker === "OVERLAPPING_ACTIVE_RULE") return failure(res, result.blocker, "An active rule for the same scope and currency overlaps this effective window.", 409, { conflictingRuleId: result.conflictingRuleId });
        if (result.blocker) return failure(res, result.blocker, "The pricing rule cannot be published.");
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
  };
}
