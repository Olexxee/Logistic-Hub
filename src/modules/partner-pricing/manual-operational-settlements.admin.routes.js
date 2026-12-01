import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { createManualOperationalSettlementsController } from "./manual-operational-settlements.controller.js";
import { createManualOperationalSettlementsService } from "./manual-operational-settlements.service.js";
import {
  validateManualSettlementLegId,
  validateManualSettlementPayment,
  validateManualSettlementStatus,
} from "./manual-operational-settlements.validators.js";

export function createManualOperationalSettlementRouter({
  prismaClient = prisma,
  service = createManualOperationalSettlementsService({ prismaClient }),
} = {}) {
  const router = Router();
  const controller = createManualOperationalSettlementsController(service);

  router.get(
    "/delivery-legs/:legId/manual-settlement",
    validateManualSettlementLegId,
    asyncWrapper(controller.getByDeliveryLeg),
  );
  router.patch(
    "/delivery-legs/:legId/platform-managed-status",
    validateManualSettlementLegId,
    validateManualSettlementStatus,
    asyncWrapper(controller.updatePlatformManagedStatus),
  );
  router.post(
    "/delivery-legs/:legId/manual-settlement/settle",
    validateManualSettlementLegId,
    validateManualSettlementPayment,
    asyncWrapper(controller.settle),
  );

  return router;
}
