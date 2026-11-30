import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../db/prisma.js";
import { requireAuth, requireRole } from "../auth/auth.middleware.js";
import { createPartnerPricingAdminRouter } from "./partner-pricing.admin.routes.js";
import { resolveDeliveryRoute } from "../delivery-legs/delivery-route-planner.js";
import { routeSnapshotFor } from "../parcels/customer-shipment-quotes.service.js";
import { rateFitsPackage } from "../platform-route-pricing/platform-route-tariff-assessment.service.js";

const id = z.string().trim().min(1).max(128);
const minor = z.string().regex(/^(0|[1-9][0-9]{0,14})$/);
const quoteInput = z.object({
  partnerRateId: id.optional(),
  partnerAgreementId: id.optional(),
  transportChargeMinor: minor.optional(),
  collectionChargeMinor: minor.default("0"),
  hubHandlingChargeMinor: minor.default("0"),
  destinationDeliveryChargeMinor: minor.default("0"),
  platformChargeMinor: minor.default("0"),
  otherChargesMinor: minor.default("0"),
  expiresInMinutes: z.number().int().min(5).max(10080).default(1440),
  reason: z.string().trim().max(500).optional(),
}).strict().refine((v) => Boolean(v.partnerRateId) || (v.transportChargeMinor !== undefined && Boolean(v.partnerAgreementId)), {
  message: "Provide a contracted partner rate or a manual transport charge tied to an active partner agreement.",
});

export function isPositiveMinorAmount(value) {
  return /^(?:[1-9][0-9]{0,14})$/.test(String(value));
}

export function buildPartnerRateEligibilityWhere(booking, now = new Date()) {
  return {
    isActive: true,
    originServiceZoneId: booking.pickupServiceZoneId,
    destinationServiceZoneId: booking.destinationServiceZoneId,
    serviceType: "PARCEL_DELIVERY",
    parcelCategory: booking.parcelCategory,
    rateCard: {
      status: "ACTIVE",
      currency: booking.currency,
      effectiveFrom: { lte: now },
      AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
      agreement: {
        status: "ACTIVE",
        effectiveFrom: { lte: now },
        partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
      },
    },
  };
}

export function getRateCardPublishBlocker(card, now = new Date()) {
  if (card.status !== "DRAFT") return "NOT_DRAFT";
  const agreement = card.agreement;
  if (
    agreement.status !== "ACTIVE" ||
    agreement.effectiveFrom > now ||
    (agreement.effectiveUntil && agreement.effectiveUntil <= now) ||
    agreement.partner.status !== "ACTIVE" ||
    agreement.partner.verificationStatus !== "VERIFIED"
  ) return "PARTNER_AGREEMENT_INELIGIBLE";
  if (card.effectiveFrom > now || (card.effectiveUntil && card.effectiveUntil <= now)) {
    return "OUTSIDE_EFFECTIVE_DATES";
  }
  if (card.rates.length === 0) return "NO_ACTIVE_RATES";
  return null;
}

function invalid(res, issues) {
  return res.status(400).json({ success: false, error: {
    code: "VALIDATION_ERROR", message: "One or more fields are invalid.",
    details: issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  } });
}
function quoteView(q) {
  return {
    id: q.id, parcelBookingId: q.parcelBookingId, version: q.version, status: q.status,
    currency: q.currency,
    transportChargeMinor: q.transportChargeMinor.toString(),
    collectionChargeMinor: q.collectionChargeMinor.toString(),
    hubHandlingChargeMinor: q.hubHandlingChargeMinor.toString(),
    destinationDeliveryChargeMinor: q.destinationDeliveryChargeMinor.toString(),
    platformChargeMinor: q.platformChargeMinor.toString(),
    otherChargesMinor: q.otherChargesMinor.toString(),
    totalCustomerChargeMinor: q.totalCustomerChargeMinor.toString(),
    chargeBreakdown: q.chargeBreakdown, expiresAt: q.expiresAt,
    offeredAt: q.offeredAt, acceptedAt: q.acceptedAt,
  };
}

export function createPartnerPricingRouter({
  prismaClient = prisma,
  authMiddleware = requireAuth,
  adminMiddleware = requireRole("ADMIN"),
} = {}) {
  const router = Router();
  const admin = adminMiddleware;
  router.use("/admin", createPartnerPricingAdminRouter({ prismaClient, authMiddleware, adminMiddleware }));

  // Admins can issue a versioned quote. Manual transport charges require an explicit reason;
  // no fallback price is inferred when no contracted rate exists.
  router.post("/admin/parcel-bookings/:bookingId/quotes", authMiddleware, admin, async (req, res, next) => {
    const parsedId = id.safeParse(req.params.bookingId);
    if (!parsedId.success) return invalid(res, parsedId.error.issues);
    const parsed = quoteInput.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error.issues);
    const input = parsed.data;
    if (!input.partnerRateId && !input.reason) {
      return res.status(400).json({ success: false, error: {
        code: "MANUAL_QUOTE_REASON_REQUIRED", message: "A reason is required for a manually approved transport charge.",
      } });
    }
    try {
      const result = await prismaClient.$transaction(async (tx) => {
        const booking = await tx.parcelBooking.findUnique({
          where: { id: parsedId.data },
          include: { parcelPackages: { orderBy: { packageSequence: "asc" } } },
        });
        if (!booking) return { notFound: true };
        if (booking.status !== "DRAFT") {
          return { conflict: "A partner quote can only be issued while the booking is still a draft." };
        }
        const packages = (booking.parcelPackages ?? []).map(pkg => ({
          id: pkg.id,
          externalPackageRef: pkg.externalPackageRef,
          packageCategory: pkg.packageCategory,
          weightGrams: pkg.weightGrams,
          lengthMm: pkg.lengthMm,
          widthMm: pkg.widthMm,
          heightMm: pkg.heightMm,
        }));

        // Serialize quote version allocation against concurrent quote creation and
        // fulfilment-path transitions for this booking.
        const now = new Date();
        const bookingLock = await tx.parcelBooking.updateMany({
          where: { id: booking.id, status: "DRAFT" },
          data: { updatedAt: now },
        });
        if (bookingLock.count !== 1) {
          return { conflict: "The booking changed while the partner quote was being issued." };
        }

        let rate = null;
        let manualAgreement = null;
        if (input.partnerRateId) {
          if (input.partnerAgreementId) return { invalidRate: true };
          rate = await tx.partnerRate.findFirst({
            where: {
              id: input.partnerRateId,
              ...buildPartnerRateEligibilityWhere(booking),
            },
            include: { rateCard: { include: { agreement: true } } },
          });
          if (!rate || packages.length !== 1 || !rateFitsPackage(rate, packages[0])) return { invalidRate: true };
        } else {
          manualAgreement = await tx.partnerAgreement.findUnique({
            where: { id: input.partnerAgreementId },
            include: { partner: true },
          });
          if (!manualAgreement ||
            manualAgreement.status !== "ACTIVE" ||
            manualAgreement.partner.status !== "ACTIVE" ||
            manualAgreement.partner.verificationStatus !== "VERIFIED" ||
            manualAgreement.currency !== booking.currency ||
            manualAgreement.effectiveFrom > now ||
            (manualAgreement.effectiveUntil && manualAgreement.effectiveUntil <= now)) {
            return { invalidManualAgreement: true };
          }
        }
        const transport = BigInt(rate ? rate.transportChargeMinor.toString() : input.transportChargeMinor);
        const collection = BigInt(input.collectionChargeMinor);
        const handling = BigInt(input.hubHandlingChargeMinor);
        const destination = BigInt(input.destinationDeliveryChargeMinor);
        const platform = BigInt(input.platformChargeMinor);
        const other = BigInt(input.otherChargesMinor);
        if (!isPositiveMinorAmount(transport)) return { invalidTransport: true };
        const total = transport + collection + handling + destination + platform + other;
        const previous = await tx.shipmentQuote.findFirst({
          where: { parcelBookingId: booking.id }, orderBy: { version: "desc" }, select: { version: true },
        });
        await tx.shipmentQuote.updateMany({
          where: { parcelBookingId: booking.id, status: "OFFERED" },
          data: { status: "SUPERSEDED" },
        });
        const route = await resolveDeliveryRoute({ tx, booking: { ...booking, packages } });
        const routeSnapshot = routeSnapshotFor(booking, route);
        const partnerAgreementId = rate?.rateCard.agreementId ?? manualAgreement.id;
        const partnerId = rate?.rateCard.agreement.partnerId ?? manualAgreement.partnerId;
        const quoteSource = rate ? "ADMIN_PARTNER_RATE_QUOTE" : "ADMIN_MANUAL_PARTNER_QUOTE";
        const quote = await tx.shipmentQuote.create({ data: {
          parcelBookingId: booking.id, version: (previous?.version ?? 0) + 1,
          status: "OFFERED", partnerAgreementId,
          partnerRateId: rate?.id ?? null, currency: rate?.rateCard.currency ?? manualAgreement.currency,
          transportChargeMinor: transport, collectionChargeMinor: collection,
          hubHandlingChargeMinor: handling, destinationDeliveryChargeMinor: destination,
          platformChargeMinor: platform, otherChargesMinor: other,
          totalCustomerChargeMinor: total,
          chargeBreakdown: {
            transportChargeMinor: transport.toString(), collectionChargeMinor: collection.toString(),
            hubHandlingChargeMinor: handling.toString(), destinationDeliveryChargeMinor: destination.toString(),
            platformChargeMinor: platform.toString(), otherChargesMinor: other.toString(),
            manualQuoteReason: rate ? null : input.reason,
            partnerRateSnapshot: rate ? {
              rateId: rate.id,
              rateCardId: rate.rateCardId,
              rateCardVersion: rate.rateCard.version,
              partnerAgreementId: rate.rateCard.agreementId,
              partnerId: rate.rateCard.agreement.partnerId,
              parcelCategory: rate.parcelCategory,
              minWeightGrams: rate.minWeightGrams,
              maxWeightGrams: rate.maxWeightGrams,
              transportChargeMinor: rate.transportChargeMinor.toString(),
              estimatedTransitMinutes: rate.estimatedTransitMinutes,
            } : null,
          },
          inputSnapshot: {
            source: quoteSource,
            routeSnapshot,
            pickupServiceZoneId: booking.pickupServiceZoneId,
            destinationServiceZoneId: booking.destinationServiceZoneId,
            parcelCategory: booking.parcelCategory, parcelSize: booking.parcelSize,
            partnerRateId: rate?.id ?? null, partnerRateCardVersion: rate?.rateCard.version ?? null,
            partnerAgreementId, partnerId,
            manualQuoteReason: rate ? null : input.reason,
            partnerRateSnapshot: rate ? {
              rateId: rate.id,
              rateCardId: rate.rateCardId,
              rateCardVersion: rate.rateCard.version,
              partnerAgreementId: rate.rateCard.agreementId,
              partnerId: rate.rateCard.agreement.partnerId,
              parcelCategory: rate.parcelCategory,
              minWeightGrams: rate.minWeightGrams,
              maxWeightGrams: rate.maxWeightGrams,
              transportChargeMinor: rate.transportChargeMinor.toString(),
              estimatedTransitMinutes: rate.estimatedTransitMinutes,
            } : null,
          },
          expiresAt: new Date(now.getTime() + input.expiresInMinutes * 60_000),
        } });
        return { quote };
      });
      if (result.notFound) return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Parcel booking not found." } });
      if (result.conflict) return res.status(409).json({ success: false, error: { code: "BOOKING_NOT_QUOTABLE", message: result.conflict } });
      if (result.invalidRate) return res.status(409).json({ success: false, error: { code: "PARTNER_RATE_UNAVAILABLE", message: "The selected rate is not active for this route and service." } });
      if (result.invalidManualAgreement) return res.status(409).json({ success: false, error: { code: "PARTNER_AGREEMENT_INELIGIBLE", message: "Manual transport charges must be tied to an active, verified partner agreement in the booking currency." } });
      if (result.invalidTransport) return res.status(400).json({ success: false, error: { code: "INVALID_TRANSPORT_CHARGE", message: "Transport charge must be greater than zero." } });
      return res.status(201).json({ success: true, data: { quote: quoteView(result.quote) } });
    } catch (error) { return next(error); }
  });



  return router;
}

export const partnerPricingRouter = createPartnerPricingRouter();
