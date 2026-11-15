import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db/prisma.js";
import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { createHubAdditionalOperationsController } from "./hub-additional-operations.controller.js";
import { createHubAdditionalOperationsService } from "./hub-additional-operations.service.js";

const id = z.string().trim().min(1).max(128);
const evidence = z.array(z.object({
  uri: z.string().url().max(2048),
  type: z.enum(["IMAGE", "VIDEO", "DOCUMENT"]).default("IMAGE"),
  capturedAt: z.string().datetime().optional(),
  note: z.string().trim().max(300).optional(),
}).strict()).max(10);
const requestSchema = z.object({
  parcelBookingId: id,
  deliveryLegId: id,
  hubPointId: id,
  operationType: z.enum(["SPECIAL_SORTING", "REPACKAGING"]),
  reason: z.string().trim().min(5).max(1000),
  packageIds: z.array(id).min(1).max(50).refine(items => new Set(items).size === items.length, "Package IDs must be unique."),
  evidence: evidence.default([]),
}).strict();
const authorizationSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
}).strict();
const customerAuthorizationSchema = z.object({ accepted: z.literal(true) }).strict();
const completionSchema = z.object({
  evidence: evidence.min(1),
}).strict();
const cancellationSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
}).strict();
const listSchema = z.object({
  hubPointId: id,
  status: z.enum(["REQUESTED", "AUTHORIZED", "COMPLETED", "CANCELLED"]).optional(),
  cursor: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict();

function validateBody(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "One or more fields are invalid.",
        details: parsed.error.issues.map(issue => ({ path: issue.path.join("."), message: issue.message })),
      },
    });
    req.body = parsed.data;
    return next();
  };
}
function validateParams(req, res, next) {
  if (!id.safeParse(req.params.operationId).success) return res.status(400).json({
    success: false, error: { code: "VALIDATION_ERROR", message: "A valid operation identifier is required." },
  });
  return next();
}
function validateList(req, res, next) {
  const parsed = listSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({
    success: false,
    error: {
      code: "VALIDATION_ERROR",
      message: "One or more query parameters are invalid.",
      details: parsed.error.issues.map(issue => ({ path: issue.path.join("."), message: issue.message })),
    },
  });
  req.validatedQuery = parsed.data;
  return next();
}

export function createHubAdditionalOperationsRouter({ prismaClient = prisma, authMiddleware = requireAuth } = {}) {
  const router = Router();
  const service = createHubAdditionalOperationsService({ prismaClient });
  const controller = createHubAdditionalOperationsController(service);

  router.get("/hub-operations/additional-operations", authMiddleware, validateList, asyncWrapper(controller.list));
  router.post("/hub-operations/additional-operations", authMiddleware, (req, res, next) => {
    const key = req.get("Idempotency-Key");
    if (typeof key !== "string" || key.trim().length < 8 || key.trim().length > 128) {
      return res.status(400).json({ success: false, error: { code: "IDEMPOTENCY_KEY_REQUIRED", message: "A valid Idempotency-Key header is required." } });
    }
    req.idempotencyKey = key.trim();
    return next();
  }, validateBody(requestSchema), (req, _res, next) => {
    req.body.idempotencyKey = req.idempotencyKey;
    return next();
  }, asyncWrapper(controller.create));
  router.post("/hub-operations/additional-operations/:operationId/authorize", authMiddleware, validateParams, validateBody(authorizationSchema), asyncWrapper(controller.authorize));
  router.post("/hub-operations/additional-operations/:operationId/customer-authorization", authMiddleware, validateParams, validateBody(customerAuthorizationSchema), asyncWrapper(controller.authorizeByCustomer));
  router.post("/hub-operations/additional-operations/:operationId/complete", authMiddleware, validateParams, validateBody(completionSchema), asyncWrapper(controller.complete));
  router.post("/hub-operations/additional-operations/:operationId/cancel", authMiddleware, validateParams, validateBody(cancellationSchema), asyncWrapper(controller.cancel));

  return router;
}

export const hubAdditionalOperationsRouter = createHubAdditionalOperationsRouter();
