import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { createPartnerPricingAdminController } from "./partner-pricing.admin.controller.js";
import { createOperationalTripPricingRouter } from "./operational-trip-pricing.routes.js";
import { createManualOperationalSettlementRouter } from "./manual-operational-settlements.admin.routes.js";
import { createHubServiceTariffsAdminRouter } from "./hub-service-tariffs.admin.routes.js";
import { createPricingRuleAdminRouter } from "./pricing-rule-admin.routes.js";
import { createParcelCommercialReadinessRouter } from "./parcel-commercial-readiness.routes.js";

export function createPartnerPricingAdminRouter({
  prismaClient = prisma,
  authMiddleware = requireAuth,
  adminMiddleware = requireRole("ADMIN"),
} = {}) {
  const router = Router();
  const controller = createPartnerPricingAdminController({ prismaClient });
  router.use("/pricing-rules", createPricingRuleAdminRouter({ prismaClient, authMiddleware, adminMiddleware }));
  router.use("/commercial-readiness", createParcelCommercialReadinessRouter({ prismaClient, authMiddleware, adminMiddleware }));
  router.use(authMiddleware, adminMiddleware);
  router.use("/", createOperationalTripPricingRouter({ prismaClient }));
  router.use("/", createManualOperationalSettlementRouter({ prismaClient }));
  router.use("/", createHubServiceTariffsAdminRouter({ prismaClient, authMiddleware, adminMiddleware }));
  router.get("/transport-partners", controller.listPartners);
  router.get("/transport-partners/:partnerId", controller.getPartner);
  router.patch("/transport-partners/:partnerId", controller.updatePartner);
  router.post("/transport-partners", controller.createPartner);
  router.patch("/transport-partners/:partnerId/status", controller.setPartnerStatus);
  router.get("/transport-partners/:partnerId/beneficiary-identities", controller.listBeneficiaryIdentityRevisions);
  router.post("/transport-partners/:partnerId/beneficiary-identities", controller.createBeneficiaryIdentityRevision);
  router.get("/transport-partners/:partnerId/agreements", controller.listAgreements);
  router.post("/transport-partners/:partnerId/agreements", controller.createAgreement);
  router.get("/partner-agreements/:agreementId", controller.getAgreement);
  router.get("/partner-agreements/:agreementId/rate-cards", controller.listRateCards);
  router.post("/partner-agreements/:agreementId/activate", controller.activateAgreement);
  router.patch("/partner-agreements/:agreementId/status", controller.setAgreementStatus);
  router.post("/partner-agreements/:agreementId/rate-cards", controller.createRateCard);
  router.get("/partner-rate-cards/:rateCardId", controller.getRateCard);
  router.post("/partner-rate-cards/:rateCardId/rates", controller.createRate);
  router.post("/partner-rate-cards/:rateCardId/publish", controller.publishRateCard);
  return router;
}
