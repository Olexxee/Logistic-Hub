import { createHash, randomBytes } from "node:crypto";
import { createRideBookingsRepository } from "./ride-bookings.repository.js";
import { assessRideBookingLocations } from "./ride-booking-location-assessment.js";
import { createGeographicIntelligenceService } from "../geography/geographic-intelligence.service.js";
import { ConflictError, ForbiddenError } from "../../shared/http/app-error.js";

function requestHash(input) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}
function publicReference() {
  return `LH-RID-${randomBytes(6).toString("hex").toUpperCase()}`;
}
function assertFreshBookingAssessment(previous, current, previousRule, currentRule) {
  const evidence = assessment => ({
    pickupZoneId: assessment.pickupZone.id,
    destinationZoneId: assessment.destinationZone.id,
    pickupStateId: assessment.pickupAdministrativeLocation.stateId,
    pickupLgaId: assessment.pickupAdministrativeLocation.lgaId,
    destinationStateId: assessment.destinationAdministrativeLocation.stateId,
    destinationLgaId: assessment.destinationAdministrativeLocation.lgaId,
    datasetId: assessment.snapshot.dataset.id,
    sourceVersion: assessment.snapshot.dataset.sourceVersion,
    verificationReportSha256: assessment.snapshot.dataset.verificationReportSha256,
    pickupStateFeatureId: assessment.pickupAdministrativeLocation.stateFeatureId,
    pickupLgaFeatureId: assessment.pickupAdministrativeLocation.lgaFeatureId,
    destinationStateFeatureId: assessment.destinationAdministrativeLocation.stateFeatureId,
    destinationLgaFeatureId: assessment.destinationAdministrativeLocation.lgaFeatureId,
    canonicalSnapshotKey: assessment.expectedCanonicalSnapshotKey,
  });
  const pricing = rule => rule ? {
    id: rule.id, version: rule.version, currency: rule.currency,
    fixedConnectionFeeMinor: rule.fixedConnectionFeeMinor.toString(),
    minimumDriverFareMinor: rule.minimumDriverFareMinor.toString(),
  } : null;
  if (JSON.stringify({ ...evidence(previous), pricing: pricing(previousRule) }) !==
      JSON.stringify({ ...evidence(current), pricing: pricing(currentRule) })) {
    throw new ConflictError(
      "Ride serviceability or pricing changed while the booking was being created. Refresh the quote and try again.",
      "BOOKING_ASSESSMENT_STALE",
    );
  }
}
function serializeRide(ride) {
  return {
    id: ride.id,
    publicReference: ride.publicReference,
    status: ride.status,
    paymentStatus: ride.paymentStatus,
    currency: ride.currency,
    pickupServiceZoneId: ride.pickupServiceZoneId,
    destinationServiceZoneId: ride.destinationServiceZoneId,
    pickupAddress: ride.pickupAddress,
    pickupLatitude: String(ride.pickupLatitude),
    pickupLongitude: String(ride.pickupLongitude),
    destinationAddress: ride.destinationAddress,
    destinationLatitude: String(ride.destinationLatitude),
    destinationLongitude: String(ride.destinationLongitude),
    vehicleType: ride.vehicleType,
    driverFareMinor: ride.driverFareMinor == null ? null : ride.driverFareMinor.toString(),
    connectionFeeMinor: ride.connectionFeeMinor.toString(),
    customerPayableMinor: ride.customerPayableMinor == null ? null : ride.customerPayableMinor.toString(),
    pricingSnapshot: ride.pricingSnapshot,
    paidAt: ride.paidAt,
    createdAt: ride.createdAt,
    updatedAt: ride.updatedAt,
  };
}

export function createRideBookingsService({ prismaClient, repository, clock = () => new Date() }) {
  const db = repository ?? createRideBookingsRepository({ prismaClient });
  const geographicIntelligence = createGeographicIntelligenceService({ repository: db, clock });

  async function existingByKey(key, hash, passengerId) {
    const ride = await db.findByIdempotencyKey(key);
    if (!ride) return null;
    if (ride.passengerId !== passengerId || ride.idempotencyPayloadHash !== hash) {
      throw new ConflictError("The Idempotency-Key was already used with a different request.", "IDEMPOTENCY_CONFLICT");
    }
    return { ride: serializeRide(ride), replay: true };
  }

  return {
    async createDraft({ passengerId, idempotencyKey, input }) {
      const hash = requestHash(input);
      const existing = await existingByKey(idempotencyKey, hash, passengerId);
      if (existing) return existing;

      const now = clock();
      const assessment = await assessRideBookingLocations({
        db,
        input,
        now,
        geographicIntelligence,
      });
      const pickupServiceZoneId = assessment.pickupZone.id;
      const destinationServiceZoneId = assessment.destinationZone.id;
      const rules = await db.findApplicablePricingRules(pickupServiceZoneId, now);
      const rule = rules.find((item) => item.serviceZoneId === pickupServiceZoneId)
        ?? rules.find((item) => item.serviceZoneId == null);
      if (!rule) {
        throw new ConflictError("Passenger ride pricing is not configured for the resolved pickup zone.", "PRICING_UNAVAILABLE");
      }

      const data = {
        publicReference: publicReference(),
        idempotencyKey,
        idempotencyPayloadHash: hash,
        passengerId,
        pickupServiceZoneId,
        destinationServiceZoneId,
        status: "DRAFT",
        paymentStatus: "INITIALIZED",
        currency: rule.currency,
        pickupAddress: input.pickupAddress,
        pickupLatitude: input.pickup.latitude,
        pickupLongitude: input.pickup.longitude,
        destinationAddress: input.destinationAddress,
        destinationLatitude: input.destination.latitude,
        destinationLongitude: input.destination.longitude,
        vehicleType: input.vehicleType,
        driverFareMinor: null,
        connectionFeeMinor: rule.fixedConnectionFeeMinor,
        customerPayableMinor: null,
        pricingSnapshot: {
          pricingRuleId: rule.id,
          version: rule.version,
          serviceType: "PASSENGER_RIDE",
          currency: rule.currency,
          fixedConnectionFeeMinor: rule.fixedConnectionFeeMinor.toString(),
          minimumDriverFareMinor: rule.minimumDriverFareMinor.toString(),
          calculation: "The driver fare is proposed separately and must be accepted by the passenger before payment.",
        },
      };

      try {
        const ride = await db.createWithEvent(data, {
          actorUserId: passengerId,
          prepare: async (tx) => {
            const transactionDb = createRideBookingsRepository({ prismaClient: tx });
            const transactionNow = clock();
            const freshAssessment = await assessRideBookingLocations({
              db: transactionDb, input, now: transactionNow,
            });
            const freshRules = await transactionDb.findApplicablePricingRules(freshAssessment.pickupZone.id, transactionNow);
            const freshRule = freshRules.find(item => item.serviceZoneId === freshAssessment.pickupZone.id)
              ?? freshRules.find(item => item.serviceZoneId == null);
            assertFreshBookingAssessment(assessment, freshAssessment, rule, freshRule);
            if (!freshRule) {
              throw new ConflictError("Passenger ride pricing is no longer configured for the resolved pickup zone.", "PRICING_UNAVAILABLE");
            }
            return {};
          },
          metadata: {
            publicReference: data.publicReference,
            pricingRuleId: rule.id,
            locationResolution: {
              datasetId: assessment.snapshot.dataset.id,
              sourceVersion: assessment.snapshot.dataset.sourceVersion,
              canonicalSnapshotKey: assessment.expectedCanonicalSnapshotKey,
              pickup: assessment.pickupAdministrativeLocation,
              destination: assessment.destinationAdministrativeLocation,
              pickupServiceZoneId,
              destinationServiceZoneId,
            },
          },
        });
        return { ride: serializeRide(ride), replay: false };
      } catch (error) {
        if (error.code === "P2034") {
          throw new ConflictError(
            "Booking validation conflicted with a concurrent serviceability or pricing update. Retry the booking request.",
            "BOOKING_ASSESSMENT_CONFLICT",
          );
        }
        if (error.code === "P2002") {
          const retry = await existingByKey(idempotencyKey, hash, passengerId);
          if (retry) return retry;
        }
        throw error;
      }
    },

    async getVisibleRide({ rideBookingId, user }) {
      const ride = await db.findById(rideBookingId);
      if (!ride) return null;
      if (ride.passengerId !== user.id && !["ADMIN", "SUPPORT"].includes(user.role)) {
        throw new ForbiddenError("You do not have permission to view this ride booking.");
      }
      return serializeRide(ride);
    },
  };
}
