import { Router } from "express";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { createCustomerAddressesController } from "./customer-addresses.controller.js";
import { createCustomerAddressesService } from "./customer-addresses.service.js";
import {
  validateCreateCustomerAddress,
  validateCustomerAddressId,
  validateUpdateCustomerAddress,
} from "./customer-addresses.validators.js";

export function createCustomerAddressesRouter({
  prismaClient = prisma,
  authMiddleware = requireAuth,
  roleMiddleware = requireRole,
} = {}) {
  const router = Router();
  const service = createCustomerAddressesService({ prismaClient });
  const controller = createCustomerAddressesController({ service });
  const customerOnly = [authMiddleware, roleMiddleware("CUSTOMER")];

  router.get("/", ...customerOnly, asyncWrapper(controller.list));
  router.post("/", ...customerOnly, validateCreateCustomerAddress, asyncWrapper(controller.create));
  router.patch("/:addressId", ...customerOnly, validateCustomerAddressId, validateUpdateCustomerAddress, asyncWrapper(controller.update));
  router.delete("/:addressId", ...customerOnly, validateCustomerAddressId, asyncWrapper(controller.remove));

  return router;
}

export const customerAddressesRouter = createCustomerAddressesRouter();
