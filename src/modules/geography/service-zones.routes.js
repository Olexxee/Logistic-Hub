import { Router } from "express";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { createServiceZonesAdminController } from "./service-zones.admin.controller.js";
import { createServiceZonesDiagnosticsController } from "./service-zones.diagnostics.controller.js";
import { ZodError } from "zod";
import { prisma } from "../../db/prisma.js";
import { createServiceZonesService } from "./service-zones.service.js";
import { listServiceZonesQuerySchema } from "./service-zones.schemas.js";

export function createServiceZonesRouter({ prismaClient = prisma, authMiddleware = requireAuth, roleMiddleware = requireRole } = {}) {
  const router = Router();
  const service = createServiceZonesService({ prismaClient });
  const admin = createServiceZonesAdminController({ prismaClient });
  const diagnostics = createServiceZonesDiagnosticsController({ prismaClient });
  const requireAdmin = roleMiddleware("ADMIN");

  router.get("/admin/route-pricing-options", authMiddleware, requireAdmin, admin.routePricingOptions);
  router.get("/admin/readiness", authMiddleware, requireAdmin, admin.readiness);
  router.get("/admin/diagnostics/canonical-boundaries", authMiddleware, requireAdmin, diagnostics.canonicalBoundaries);
  router.get("/admin", authMiddleware, requireAdmin, admin.list);
  router.post("/admin", authMiddleware, requireAdmin, admin.create);
  router.patch("/admin/:serviceZoneId", authMiddleware, requireAdmin, admin.update);
  router.patch("/admin/:serviceZoneId/status", authMiddleware, requireAdmin, admin.setActive);
  router.put("/admin/:serviceZoneId/lgas", authMiddleware, requireAdmin, admin.selectLgas);
  router.put("/admin/:serviceZoneId/lgas/:lgaId/services", authMiddleware, requireAdmin, admin.setLgaServices);
  router.put("/admin/:serviceZoneId/availability", authMiddleware, requireAdmin, admin.setAvailability);
  router.put("/admin/:serviceZoneId/pricing", authMiddleware, requireAdmin, admin.setRidePricing);

  router.get("/", async (req, res, next) => {
    const parsed = listServiceZonesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "One or more query parameters are invalid.",
          details: parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })),
        },
      });
    }

    try {
      const data = await service.listActive(parsed.data);
      return res.status(200).json({ success: true, data });
    } catch (error) {
      if (error instanceof ZodError) {
        return res.status(400).json({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "One or more query parameters are invalid.",
            details: error.issues.map(({ path, message }) => ({ path: path.join("."), message })),
          },
        });
      }
      return next(error);
    }
  });

  return router;
}

export const serviceZonesRouter = createServiceZonesRouter();
