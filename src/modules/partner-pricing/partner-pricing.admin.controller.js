import { createPartnerPricingAdminService } from "./partner-pricing.admin.service.js";
import {
  partnerIdSchema, partnerInputSchema, partnerListQuerySchema, partnerProfileUpdateSchema,
  partnerStatusInputSchema, beneficiaryIdentityRevisionInputSchema, agreementInputSchema, agreementStatusInputSchema, agreementActivationInputSchema,
  agreementListQuerySchema, rateCardListQuerySchema, rateCardPublishInputSchema, rateCardInputSchema, partnerRateInputSchema,
} from "./partner-pricing.admin.validators.js";

function invalid(res, issues) {
  return res.status(400).json({ success: false, error: {
    code: "VALIDATION_ERROR", message: "One or more fields are invalid.",
    details: issues.map(issue => ({ path: issue.path.join("."), message: issue.message })),
  } });
}
function failure(res, code, message, status = 409) {
  return res.status(status).json({ success: false, error: { code, message } });
}
function parsedId(req, res, key) {
  const parsed = partnerIdSchema.safeParse(req.params[key]);
  if (!parsed.success) { invalid(res, parsed.error.issues); return null; }
  return parsed.data;
}

export function createPartnerPricingAdminController({ prismaClient }) {
  const service = createPartnerPricingAdminService({ prismaClient });
  return {
    listPartners: async (req, res, next) => {
      const parsed = partnerListQuerySchema.safeParse(req.query);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try { return res.status(200).json({ success: true, data: await service.listPartners(parsed.data) }); }
      catch (error) { return next(error); }
    },
    getPartner: async (req, res, next) => {
      const id = parsedId(req, res, "partnerId"); if (!id) return;
      try {
        const result = await service.getPartner({ partnerId: id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Transport partner not found.", 404);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    updatePartner: async (req, res, next) => {
      const id = parsedId(req, res, "partnerId"); if (!id) return;
      const parsed = partnerProfileUpdateSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.updatePartner({ partnerId: id, input: parsed.data, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Transport partner not found.", 404);
        if (result.blocker === "PARTNER_CLOSED") return failure(res, "PARTNER_CLOSED", "Closed transport partners cannot be modified.");
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    createPartner: async (req, res, next) => {
      const parsed = partnerInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try { return res.status(201).json({ success: true, data: await service.createPartner({ input: parsed.data, actorUserId: req.user.id }) }); }
      catch (error) { return next(error); }
    },
    listBeneficiaryIdentityRevisions: async (req, res, next) => {
      const id = parsedId(req, res, "partnerId"); if (!id) return;
      try {
        const result = await service.listBeneficiaryIdentityRevisions({ partnerId: id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Transport partner not found.", 404);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    createBeneficiaryIdentityRevision: async (req, res, next) => {
      const id = parsedId(req, res, "partnerId"); if (!id) return;
      const parsed = beneficiaryIdentityRevisionInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.createBeneficiaryIdentityRevision({ partnerId: id, input: parsed.data, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Transport partner not found.", 404);
        if (result.blocker === "PARTNER_NOT_ELIGIBLE") return failure(res, "PARTNER_NOT_ELIGIBLE", "Only active, verified partners can receive a verified beneficiary identity revision.");
        if (result.blocker === "REGISTRATION_DETAILS_REQUIRED") return failure(res, "REGISTRATION_DETAILS_REQUIRED", "Registered entities require a registration type and reference.");
        return res.status(201).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    setPartnerStatus: async (req, res, next) => {
      const id = parsedId(req, res, "partnerId"); if (!id) return;
      const parsed = partnerStatusInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.setPartnerStatus({ partnerId: id, input: parsed.data, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Transport partner not found.", 404);
        const blockers = {
          PARTNER_NOT_VERIFIED: ["PARTNER_NOT_VERIFIED", "A partner must be verified before activation."],
          PARTNER_OWNER_REQUIRED: ["PARTNER_OWNER_REQUIRED", "An active partner must have at least one active, verified OWNER membership."],
          PARTNER_CLOSED: ["PARTNER_CLOSED", "Closed transport partners cannot be reopened or modified."],
          PARTNER_INVALID_STATUS_TRANSITION: ["PARTNER_INVALID_STATUS_TRANSITION", "Partners cannot move back to PENDING after onboarding has started. Use SUSPENDED for operational stops."],
          PARTNER_MUST_BE_SUSPENDED: ["PARTNER_MUST_BE_SUSPENDED", "Suspend the partner before changing its verification away from VERIFIED."],
          PARTNER_HAS_ACTIVE_ASSIGNMENTS: ["PARTNER_HAS_ACTIVE_ASSIGNMENTS", "Complete or resolve all active assignments before suspending or closing this partner."],
          PARTNER_HAS_ACTIVE_MEMBERS: ["PARTNER_HAS_ACTIVE_MEMBERS", "Deactivate all partner memberships before closing this partner."],
          PARTNER_HAS_OPEN_AGREEMENTS: ["PARTNER_HAS_OPEN_AGREEMENTS", "Suspend or terminate all agreements before closing this partner."],
          PARTNER_HAS_UNSETTLED_PAYABLES: ["PARTNER_HAS_UNSETTLED_PAYABLES", "Settle or void all outstanding partner payables before closing this partner."],
        };
        if (result.blocker) return failure(res, ...blockers[result.blocker]);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    listAgreements: async (req, res, next) => {
      const partnerId = parsedId(req, res, "partnerId"); if (!partnerId) return;
      const parsed = agreementListQuerySchema.safeParse(req.query);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.listAgreements({ partnerId, ...parsed.data });
        if (result.notFound) return failure(res, "NOT_FOUND", "Transport partner not found.", 404);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    getAgreement: async (req, res, next) => {
      const id = parsedId(req, res, "agreementId"); if (!id) return;
      try {
        const result = await service.getAgreement({ agreementId: id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner agreement not found.", 404);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    listRateCards: async (req, res, next) => {
      const agreementId = parsedId(req, res, "agreementId"); if (!agreementId) return;
      const parsed = rateCardListQuerySchema.safeParse(req.query);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.listRateCards({ agreementId, ...parsed.data });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner agreement not found.", 404);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    getRateCard: async (req, res, next) => {
      const id = parsedId(req, res, "rateCardId"); if (!id) return;
      try {
        const result = await service.getRateCard({ rateCardId: id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner rate card not found.", 404);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    createAgreement: async (req, res, next) => {
      const id = parsedId(req, res, "partnerId"); if (!id) return;
      const parsed = agreementInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.createAgreement({ partnerId: id, input: parsed.data, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Transport partner not found.", 404);
        if (result.blocker === "PARTNER_CLOSED") return failure(res, "PARTNER_CLOSED", "Closed transport partners cannot receive new agreements.");
        return res.status(201).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    activateAgreement: async (req, res, next) => {
      const id = parsedId(req, res, "agreementId"); if (!id) return;
      const parsed = agreementActivationInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.activateAgreement({ agreementId: id, actorUserId: req.user.id, reason: parsed.data.reason });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner agreement not found.", 404);
        const errors = {
          NOT_DRAFT: ["AGREEMENT_NOT_DRAFT", "Only draft agreements can be activated."],
          AGREEMENT_CREATOR_CANNOT_APPROVE: ["AGREEMENT_CREATOR_CANNOT_APPROVE", "The administrator who created this agreement cannot activate it. A different administrator must review and approve it."],
          PARTNER_NOT_ELIGIBLE: ["PARTNER_NOT_ELIGIBLE", "The partner must be active and verified."],
          VERIFIED_BENEFICIARY_REQUIRED: ["VERIFIED_BENEFICIARY_REQUIRED", "A separately verified legal beneficiary identity must exist before the agreement can be activated."],
          OUTSIDE_EFFECTIVE_DATES: ["AGREEMENT_OUTSIDE_EFFECTIVE_DATES", "The agreement is not currently within its effective dates."],
          ACTIVE_AGREEMENT_EXISTS: ["ACTIVE_AGREEMENT_EXISTS", "This partner already has an active agreement. Suspend or terminate it before activating another."],
        };
        if (result.blocker) return failure(res, ...errors[result.blocker]);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    setAgreementStatus: async (req, res, next) => {
      const id = parsedId(req, res, "agreementId"); if (!id) return;
      const parsed = agreementStatusInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.setAgreementStatus({ agreementId: id, status: parsed.data.status, actorUserId: req.user.id, reason: parsed.data.reason });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner agreement not found.", 404);
        if (result.blocker === "AGREEMENT_TERMINAL") return failure(res, "AGREEMENT_TERMINAL", "Expired or terminated agreements cannot be changed.");
        if (result.blocker === "USE_ACTIVATION_ENDPOINT") return failure(res, "USE_ACTIVATION_ENDPOINT", "Use the agreement activation endpoint to enforce partner and effective-date checks.");
        if (result.blocker === "AGREEMENT_HAS_ACTIVE_ASSIGNMENTS") return failure(res, "AGREEMENT_HAS_ACTIVE_ASSIGNMENTS", "Complete or resolve all active assignments before suspending or terminating this agreement.");
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    createRateCard: async (req, res, next) => {
      const id = parsedId(req, res, "agreementId"); if (!id) return;
      const parsed = rateCardInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.createRateCard({ agreementId: id, input: parsed.data, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner agreement not found.", 404);
        if (result.blocker) return failure(res, "AGREEMENT_NOT_EDITABLE", "Rate cards can only be drafted under draft or active agreements.");
        return res.status(201).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    createRate: async (req, res, next) => {
      const id = parsedId(req, res, "rateCardId"); if (!id) return;
      const parsed = partnerRateInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.createRate({ rateCardId: id, input: parsed.data, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner rate card not found.", 404);
        if (result.blocker === "RATE_CARD_NOT_DRAFT") return failure(res, "RATE_CARD_NOT_DRAFT", "Rates can only be added to draft rate cards.");
        if (result.blocker === "SERVICE_ZONE_INACTIVE") return failure(res, "SERVICE_ZONE_INACTIVE", "Both route zones must exist and be active.");
        return res.status(201).json({ success: true, data: { rate: { ...result.rate, transportChargeMinor: result.rate.transportChargeMinor.toString() } } });
      } catch (error) { return next(error); }
    },
    publishRateCard: async (req, res, next) => {
      const id = parsedId(req, res, "rateCardId"); if (!id) return;
      const parsed = rateCardPublishInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.publishRateCard({ rateCardId: id, actorUserId: req.user.id, reason: parsed.data.reason });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner rate card not found.", 404);
        const errors = {
          NOT_DRAFT: ["RATE_CARD_NOT_DRAFT", "Only draft rate cards can be published."],
          PARTNER_AGREEMENT_INELIGIBLE: ["PARTNER_AGREEMENT_INELIGIBLE", "The partner must be active and verified, and the agreement must be active and in date."],
          OUTSIDE_EFFECTIVE_DATES: ["RATE_CARD_OUTSIDE_EFFECTIVE_DATES", "The rate card is not currently within its effective dates."],
          NO_ACTIVE_RATES: ["RATE_CARD_HAS_NO_ACTIVE_RATES", "Add at least one active rate before publishing this rate card."],
        };
        if (result.blocker) return failure(res, ...errors[result.blocker]);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
  };
}
