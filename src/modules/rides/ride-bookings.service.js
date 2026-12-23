import { createHash, randomBytes } from "node:crypto";
import { createRideBookingsRepository } from "./ride-bookings.repository.js";
import { assessRideBookingLocations } from "./ride-booking-location-assessment.js";
import { ConflictError, ForbiddenError } from "../../shared/http/app-error.js";
import { createBookingEndpointIdentity } from "../geography/booking-endpoint-identity.js";

function requestHash(input) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}
function publicReference() {
  return `LH-RID-${randomBytes(6).toString("hex").toUpperCase()}`;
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
    pickupStateId: ride.pickupStateId ?? null,
    pickupLgaId: ride.pickupLgaId ?? null,
    destinationStateId: ride.destinationStateId ?? null,
    destinationLgaId: ride.destinationLgaId ?? null,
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

export function createRideBookingsService({ prismaClient, repository, clock = () => new Date(), geographicIntelligence }) {
  const db = repository ?? createRideBookingsRepository({ prismaClient });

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

      const reference = publicReference();
      try {
        const ride = await db.createWithEvent(null, {
          actorUserId: passengerId,
          prepare: async (tx) => {
            // Resolve geography, active ride zones and pricing from the
            // transaction snapshot that will also persist this booking.
            const transactionDb = createRideBookingsRepository({ prismaClient: tx });
            const transactionNow = clock();
            const assessment = await assessRideBookingLocations({
              db: transactionDb, input, now: transactionNow, geographicIntelligence,
            });
            const endpointIdentity = createBookingEndpointIdentity({
              pickup: assessment.pickupAdministrativeLocation,
              destination: assessment.destinationAdministrativeLocation,
            });
            const pickupServiceZoneId = assessment.pickupZone.id;
            const destinationServiceZoneId = assessment.destinationZone.id;
            const rules = await transactionDb.findApplicablePricingRules(pickupServiceZoneId, transactionNow);
            const rule = rules.find(item => item.serviceZoneId === pickupServiceZoneId)
              ?? rules.find(item => item.serviceZoneId == null);
            if (!rule) {
              throw new ConflictError("Passenger ride pricing is not configured for the resolved pickup zone.", "PRICING_UNAVAILABLE");
            }

            const data = {
              publicReference: reference,
              idempotencyKey,
              idempotencyPayloadHash: hash,
              passengerId,
              pickupServiceZoneId,
              destinationServiceZoneId,
              ...endpointIdentity,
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
            const metadata = {
              publicReference: reference,
              pricingRuleId: rule.id,
              locationResolution: {
                method: assessment.pickupAdministrativeLocation.resolutionMethod,
                confidence: assessment.pickupAdministrativeLocation.confidence,
                requiresConfirmation: assessment.pickupAdministrativeLocation.requiresConfirmation,
                datasetId: assessment.snapshot?.dataset?.id
                  ?? assessment.pickupAdministrativeLocation.datasetId
                  ?? null,
                sourceVersion: assessment.snapshot?.dataset?.sourceVersion
                  ?? assessment.pickupAdministrativeLocation.sourceVersion
                  ?? null,
                canonicalSnapshotKey: assessment.expectedCanonicalSnapshotKey
                  ?? assessment.pickupAdministrativeLocation.canonicalSnapshotKey
                  ?? null,
                operationalMode: assessment.pickupAdministrativeLocation.operationalMode ?? null,
                pickup: assessment.pickupAdministrativeLocation,
                destination: assessment.destinationAdministrativeLocation,
                pickupServiceZoneId,
                destinationServiceZoneId,
              },
            };
            return { data, metadata };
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
