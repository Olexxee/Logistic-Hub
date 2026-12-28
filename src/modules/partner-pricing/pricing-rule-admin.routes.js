import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { createPricingRuleAdminController } from "./pricing-rule-admin.controller.js";

export function createPricingRuleAdminRouter({ prismaClient = prisma, authMiddleware = requireAuth, adminMiddleware = requireRole("ADMIN") } = {}) {
  const router = Router();
  const controller = createPricingRuleAdminController({ prismaClient });
  router.use(authMiddleware, adminMiddleware);
  router.get("/", controller.list);
  router.post("/", controller.createDraft);
  router.patch("/:ruleId", controller.updateDraft);
  router.post("/:ruleId/publish", controller.publish);
  return router;
}
