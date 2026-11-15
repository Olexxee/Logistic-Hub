import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { createHubServiceTariffsController } from "./hub-service-tariffs.controller.js";

export function createHubServiceTariffsAdminRouter({
  prismaClient = prisma,
  authMiddleware = requireAuth,
  adminMiddleware = requireRole("ADMIN"),
} = {}) {
  const router = Router();
  const controller = createHubServiceTariffsController({ prismaClient });
  router.use(authMiddleware, adminMiddleware);
  router.get("/partner-agreements/:agreementId/hub-service-rate-cards", controller.listCards);
  router.post("/partner-agreements/:agreementId/hub-service-rate-cards", controller.createCard);
  router.get("/hub-service-rate-cards/:rateCardId", controller.getCard);
  router.post("/hub-service-rate-cards/:rateCardId/rates", controller.createRate);
  router.post("/hub-service-rate-cards/:rateCardId/publish", controller.publishCard);
  router.post("/hub-service-rate-cards/:rateCardId/retire", controller.retireCard);
  return router;
}
