import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db/prisma.js";
import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { createHubAdditionalOperationChargesController } from "./hub-additional-operation-charges.controller.js";
import { createHubAdditionalOperationChargesService } from "./hub-additional-operation-charges.service.js";

const id = z.string().trim().min(1).max(128);

export function createHubAdditionalOperationChargesRouter({
  prismaClient = prisma,
  authMiddleware = requireAuth,
  roleMiddleware = requireRole,
} = {}) {
  const router = Router();
  const service = createHubAdditionalOperationChargesService({ prismaClient });
  const controller = createHubAdditionalOperationChargesController(service);
  router.post("/hub-operations/additional-operations/:operationId/assess-charge",
    authMiddleware,
    roleMiddleware("ADMIN"),
    (req, res, next) => {
      if (!id.safeParse(req.params.operationId).success) {
        return res.status(400).json({
          success: false,
          error: { code: "VALIDATION_ERROR", message: "A valid operation identifier is required." },
        });
      }
      return next();
    },
    asyncWrapper(controller.assess));
  return router;
}

export const hubAdditionalOperationChargesRouter = createHubAdditionalOperationChargesRouter();
