import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { createPartnerPricingAdminRouter } from "./partner-pricing.admin.routes.js";
import { createPartnerQuoteController } from "./partner-pricing.quote.controller.js";
import { createPartnerQuoteService } from "./partner-pricing.quote.service.js";
import { validateCreatePartnerQuote } from "./partner-pricing.quote.validators.js";

export {
  buildPartnerRateEligibilityWhere,
  getRateCardPublishBlocker,
  isPositiveMinorAmount,
} from "./partner-pricing.quote.helpers.js";

export function createPartnerPricingRouter({
  prismaClient = prisma,
  authMiddleware = requireAuth,
  adminMiddleware = requireRole("ADMIN"),
  quoteService = createPartnerQuoteService({ prismaClient }),
} = {}) {
  const router = Router();
  const admin = adminMiddleware;
  const quoteController = createPartnerQuoteController(quoteService);

  router.use("/admin", createPartnerPricingAdminRouter({ prismaClient, authMiddleware, adminMiddleware }));
  router.post(
    "/admin/parcel-bookings/:bookingId/quotes",
    authMiddleware,
    admin,
    validateCreatePartnerQuote,
    asyncWrapper(quoteController.issueQuote),
  );

  return router;
}

export const partnerPricingRouter = createPartnerPricingRouter();
