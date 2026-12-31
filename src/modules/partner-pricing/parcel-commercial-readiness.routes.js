import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { createParcelCommercialReadinessController } from "./parcel-commercial-readiness.controller.js";

export function createParcelCommercialReadinessRouter({
  prismaClient = prisma,
  authMiddleware = requireAuth,
  adminMiddleware = requireRole("ADMIN"),
} = {}) {
  const router = Router();
  const controller = createParcelCommercialReadinessController({ prismaClient });
  router.use(authMiddleware, adminMiddleware);
  router.get("/parcel-bookings/:bookingId", controller.assessBooking);
  return router;
}
