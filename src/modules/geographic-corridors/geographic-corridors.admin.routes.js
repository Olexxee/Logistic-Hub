import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { createGeographicCorridorsAdminController } from "./geographic-corridors.admin.controller.js";

export function createGeographicCorridorsAdminRouter({
  prismaClient = prisma,
  authMiddleware = requireAuth,
  roleMiddleware = requireRole,
} = {}) {
  const router = Router();
  const controller = createGeographicCorridorsAdminController({ prismaClient });
  router.use(authMiddleware, roleMiddleware("ADMIN", "PLATFORM_OWNER"));
  router.get("/corridors", controller.list);
  router.post("/corridors", controller.create);
  router.patch("/corridors/:corridorId/availability", controller.updateAvailability);
  return router;
}

export const geographicCorridorsAdminRouter = createGeographicCorridorsAdminRouter();
