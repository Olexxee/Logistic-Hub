import {
  directoryQuerySchema, comparePricesSchema, publicProfileInputSchema, publicProfileReviewSchema,
} from "./customer-transport-partners.validators.js";
import { createCustomerTransportPartnersService } from "./customer-transport-partners.service.js";

function invalid(res, issues) {
  return res.status(400).json({ success: false, error: {
    code: "VALIDATION_ERROR", message: "One or more fields are invalid.",
    details: issues.map(issue => ({ path: issue.path.join("."), message: issue.message })),
  } });
}

export function createCustomerTransportPartnersController({ prismaClient, clock }) {
  const service = createCustomerTransportPartnersService({ prismaClient, clock });
  return {
    directory: async (req, res, next) => {
      const parsed = directoryQuerySchema.safeParse(req.query);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try { return res.status(200).json({ success: true, data: await service.listDirectory(parsed.data) }); }
      catch (error) { return next(error); }
    },
    compare: async (req, res, next) => {
      const parsed = comparePricesSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try { return res.status(200).json({ success: true, data: await service.comparePrices(parsed.data) }); }
      catch (error) { return next(error); }
    },
    requestListing: async (req, res, next) => {
      const parsed = publicProfileInputSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.requestListing({ partnerId: req.params.partnerId, userId: req.user.id, input: parsed.data });
        if (result.forbidden) return res.status(403).json({ success: false, error: { code: "PARTNER_OWNER_REQUIRED", message: "Only an active verified transport-partner owner can request public listing." } });
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    withdrawListing: async (req, res, next) => {
      try {
        const result = await service.withdrawListing({ partnerId: req.params.partnerId, userId: req.user.id });
        if (result.notFound) return res.status(404).json({ success: false, error: { code: "PUBLIC_PROFILE_NOT_FOUND", message: "No public partner profile was found." } });
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
    reviewQueue: async (_req, res, next) => {
      try { return res.status(200).json({ success: true, data: { items: await service.listReviewQueue() } }); }
      catch (error) { return next(error); }
    },
    reviewListing: async (req, res, next) => {
      const parsed = publicProfileReviewSchema.safeParse(req.body);
      if (!parsed.success) return invalid(res, parsed.error.issues);
      try {
        const result = await service.reviewListing({ partnerId: req.params.partnerId, actorUserId: req.user.id, ...parsed.data });
        if (result.notFound) return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Public partner profile not found." } });
        if (result.conflict) return res.status(409).json({ success: false, error: { code: "PUBLIC_LISTING_NOT_PENDING", message: "Only a consented pending listing can be reviewed." } });
        if (result.ineligible) return res.status(409).json({ success: false, error: { code: "PARTNER_NOT_ELIGIBLE", message: "The partner must remain active and verified before public approval." } });
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
  };
}
