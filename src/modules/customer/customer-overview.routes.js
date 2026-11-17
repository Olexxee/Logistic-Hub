import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { createCustomerOverviewController } from "./customer-overview.controller.js";
import { createCustomerOverviewService } from "./customer-overview.service.js";

export function createCustomerOverviewRouter({
  prismaClient = prisma,
  authMiddleware = requireAuth,
  roleMiddleware = requireRole,
} = {}) {
  const router = Router();
  const service = createCustomerOverviewService({ prismaClient });
  const controller = createCustomerOverviewController({ service });

  router.get("/overview", authMiddleware, roleMiddleware("CUSTOMER"), asyncWrapper(controller.get));

  return router;
}

export const customerOverviewRouter = createCustomerOverviewRouter();
