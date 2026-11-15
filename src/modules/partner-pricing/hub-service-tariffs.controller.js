import { createHubServiceTariffsService } from "./hub-service-tariffs.service.js";
import {
  hubServiceIdSchema, hubServiceRateCardInputSchema, hubServiceRateInputSchema,
  hubServiceRateCardListQuerySchema, hubServicePublishSchema, hubServiceRetireSchema,
} from "./hub-service-tariffs.validators.js";

function invalid(res, issues) {
  return res.status(400).json({ success: false, error: {
    code: "VALIDATION_ERROR", message: "One or more fields are invalid.",
    details: issues.map(issue => ({ path: issue.path.join("."), message: issue.message })),
  } });
}
function failure(res, code, message, status = 409) {
  return res.status(status).json({ success: false, error: { code, message } });
}
function parseId(req, res, key) {
  const parsed = hubServiceIdSchema.safeParse(req.params[key]);
  if (!parsed.success) { invalid(res, parsed.error.issues); return null; }
  return parsed.data;
}

export function createHubServiceTariffsController({ prismaClient }) {
  const service = createHubServiceTariffsService({ prismaClient });
  return {
    listCards: async (req, res, next) => {
      const agreementId = parseId(req, res, "agreementId"); if (!agreementId) return;
      const parsed = hubServiceRateCardListQuerySchema.safeParse(req.query);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.listCards({ agreementId, ...parsed.data });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner agreement not found.", 404);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    getCard: async (req, res, next) => {
      const rateCardId = parseId(req, res, "rateCardId"); if (!rateCardId) return;
      try {
        const result = await service.getCard({ rateCardId });
        if (result.notFound) return failure(res, "NOT_FOUND", "Hub-service rate card not found.", 404);
        const rateCard = {
          ...result.rateCard,
          rates: result.rateCard.rates.map(rate => ({ ...rate, unitAmountMinor: rate.unitAmountMinor.toString() })),
        };
        return res.status(200).json({ success: true, data: { rateCard } });
      } catch (error) { return next(error); }
    },
    createCard: async (req, res, next) => {
      const agreementId = parseId(req, res, "agreementId"); if (!agreementId) return;
      const parsed = hubServiceRateCardInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.createCard({ agreementId, input: parsed.data, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Partner agreement not found.", 404);
        if (result.blocker === "AGREEMENT_NOT_EDITABLE") return failure(res, "AGREEMENT_NOT_EDITABLE", "A hub-service rate card can only be drafted under a draft or active agreement.");
        if (result.blocker === "CARD_OUTSIDE_AGREEMENT_WINDOW") return failure(res, "CARD_OUTSIDE_AGREEMENT_WINDOW", "The card effective window must be contained within the agreement effective window.");
        return res.status(201).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    createRate: async (req, res, next) => {
      const rateCardId = parseId(req, res, "rateCardId"); if (!rateCardId) return;
      const parsed = hubServiceRateInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.createRate({ rateCardId, input: parsed.data, actorUserId: req.user.id });
        if (result.notFound) return failure(res, "NOT_FOUND", "Hub-service rate card not found.", 404);
        const blockers = {
          RATE_CARD_NOT_DRAFT: ["RATE_CARD_NOT_DRAFT", "Rates can only be added to draft cards."],
          SERVICE_UNIT_MISMATCH: ["SERVICE_UNIT_MISMATCH", "The service unit does not match the selected service category."],
          PACKAGE_SELECTOR_NOT_ALLOWED: ["PACKAGE_SELECTOR_NOT_ALLOWED", "Package selectors are not valid for driver-assignment tariffs."],
          HUB_NOT_FOUND: ["HUB_NOT_FOUND", "The selected hub does not exist."],
          HUB_PARTNER_MISMATCH: ["HUB_PARTNER_MISMATCH", "A hub-specific tariff must belong to the agreement's partner."],
          RATE_SELECTOR_OVERLAP: ["RATE_SELECTOR_OVERLAP", "This rate overlaps an existing selector at the same hub scope. Make the selectors mutually exclusive."],
        };
        if (result.blocker) return failure(res, ...blockers[result.blocker]);
        return res.status(201).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    publishCard: async (req, res, next) => {
      const rateCardId = parseId(req, res, "rateCardId"); if (!rateCardId) return;
      const parsed = hubServicePublishSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.publishCard({ rateCardId, actorUserId: req.user.id, reason: parsed.data.reason });
        if (result.notFound) return failure(res, "NOT_FOUND", "Hub-service rate card not found.", 404);
        const blockers = {
          NOT_DRAFT: ["RATE_CARD_NOT_DRAFT", "Only draft hub-service rate cards can be published."],
          PARTNER_AGREEMENT_INELIGIBLE: ["PARTNER_AGREEMENT_INELIGIBLE", "The partner must be active and verified, and the agreement must be active."],
          AGREEMENT_OUTSIDE_EFFECTIVE_DATES: ["AGREEMENT_OUTSIDE_EFFECTIVE_DATES", "The agreement is not currently effective."],
          CARD_OUTSIDE_AGREEMENT_WINDOW: ["CARD_OUTSIDE_AGREEMENT_WINDOW", "The card effective window must be contained within the agreement."],
          CURRENCY_MISMATCH: ["CURRENCY_MISMATCH", "The card currency must match the agreement currency."],
          CARD_OUTSIDE_EFFECTIVE_DATES: ["CARD_OUTSIDE_EFFECTIVE_DATES", "The card is not currently within its effective dates."],
          NO_RATES: ["RATE_CARD_HAS_NO_RATES", "Add at least one rate before publishing."],
          INVALID_RATE_SHAPE: ["INVALID_RATE_SHAPE", "One or more rates have an invalid service unit or package selector."],
          AMBIGUOUS_RATE_SELECTORS: ["AMBIGUOUS_RATE_SELECTORS", "The card contains overlapping rate selectors at the same scope."],
          HUB_NOT_ELIGIBLE: ["HUB_NOT_ELIGIBLE", "Every hub-specific rate must reference an active hub owned by the agreement partner."],
          ACTIVE_CARD_WINDOW_OVERLAP: ["ACTIVE_CARD_WINDOW_OVERLAP", "Another active card overlaps this effective window."],
        };
        if (result.blocker) return failure(res, ...blockers[result.blocker]);
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    retireCard: async (req, res, next) => {
      const rateCardId = parseId(req, res, "rateCardId"); if (!rateCardId) return;
      const parsed = hubServiceRetireSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.retireCard({ rateCardId, actorUserId: req.user.id, reason: parsed.data.reason });
        if (result.notFound) return failure(res, "NOT_FOUND", "Hub-service rate card not found.", 404);
        if (result.blocker) return failure(res, "RATE_CARD_NOT_ACTIVE", "Only active hub-service rate cards can be retired.");
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
  };
}
