import { Router } from "express";
import { requireAuth } from "../auth/auth.middleware.js";
import { prisma } from "../../db/prisma.js";
import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { createNotificationsService } from "../notifications/notifications.service.js";
import { createParcelBookingsService } from "./parcel-bookings.service.js";
import { createCustomerShipmentQuotesService } from "./customer-shipment-quotes.service.js";
import { createParcelBookingsController } from "./parcel-bookings.controller.js";
import { validateAssessParcelBookingLocations, validateCreateParcelBooking, validateListParcelBookings, validateParcelBookingId, validateParcelBookingIdempotencyRecovery, validateCustomerQuoteParams, validateCreateCustomerQuote, validateUpdateParcelBooking } from "./parcel-bookings.validators.js";

export function createParcelBookingsRouter({ prismaClient = prisma, authMiddleware = requireAuth, quoteServiceOptions = {} } = {}) {
  const router = Router();
  const service = createParcelBookingsService({ prismaClient });
  const notifications = createNotificationsService({ prismaClient });
  const quoteService = createCustomerShipmentQuotesService({ prismaClient, ...quoteServiceOptions });
  const controller = createParcelBookingsController({ service, notifications, quoteService });
  router.get("/", authMiddleware, validateListParcelBookings, asyncWrapper(controller.list));
  router.get("/idempotency-recovery", authMiddleware, validateParcelBookingIdempotencyRecovery, asyncWrapper(controller.getByIdempotencyKey));
  router.post("/address-assessment", authMiddleware, validateAssessParcelBookingLocations, asyncWrapper(controller.assessLocations));
  router.post("/", authMiddleware, validateCreateParcelBooking, asyncWrapper(controller.create));
  router.post("/:bookingId/quotes", authMiddleware, validateCustomerQuoteParams, validateCreateCustomerQuote, asyncWrapper(controller.createQuote));
  router.put("/:bookingId", authMiddleware, validateParcelBookingId, validateUpdateParcelBooking, asyncWrapper(controller.updateDraft));
  router.get("/:bookingId/quotes", authMiddleware, validateCustomerQuoteParams, asyncWrapper(controller.listQuotes));
  router.post("/:bookingId/quotes/:quoteId/accept", authMiddleware, validateCustomerQuoteParams, asyncWrapper(controller.acceptQuote));
  router.post("/:bookingId/quotes/:quoteId/reject", authMiddleware, validateCustomerQuoteParams, asyncWrapper(controller.rejectQuote));
  router.get("/:bookingId", authMiddleware, validateParcelBookingId, asyncWrapper(controller.get));
  router.get("/:bookingId/tracking", authMiddleware, validateParcelBookingId, asyncWrapper(controller.getTracking));
  router.get("/:bookingId/delivery-legs", authMiddleware, validateParcelBookingId, asyncWrapper(controller.listDeliveryLegs));
  return router;
}
export const parcelBookingsRouter = createParcelBookingsRouter();
