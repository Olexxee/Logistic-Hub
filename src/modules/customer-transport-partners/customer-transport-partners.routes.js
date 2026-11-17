import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { createCustomerTransportPartnersController } from "./customer-transport-partners.controller.js";

export function createCustomerTransportPartnersRouter({
  prismaClient = prisma, authMiddleware = requireAuth, roleMiddleware = requireRole,
  clock = () => new Date(),
} = {}) {
  const router = Router();
  const controller = createCustomerTransportPartnersController({ prismaClient, clock });
  router.get("/customer/transport-partners", authMiddleware, roleMiddleware("CUSTOMER"), asyncWrapper(controller.directory));
  router.post("/customer/transport-partners/compare-prices", authMiddleware, roleMiddleware("CUSTOMER"), asyncWrapper(controller.compare));
  router.put("/partner-public-listing/:partnerId/request", authMiddleware, roleMiddleware("PARTNER_OPERATOR"), asyncWrapper(controller.requestListing));
  router.delete("/partner-public-listing/:partnerId/request", authMiddleware, roleMiddleware("PARTNER_OPERATOR"), asyncWrapper(controller.withdrawListing));
  router.get("/admin/partner-public-listings", authMiddleware, roleMiddleware("ADMIN"), asyncWrapper(controller.reviewQueue));
  router.patch("/admin/partner-public-listings/:partnerId", authMiddleware, roleMiddleware("ADMIN"), asyncWrapper(controller.reviewListing));
  return router;
}

export const customerTransportPartnersRouter = createCustomerTransportPartnersRouter();
