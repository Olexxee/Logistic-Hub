import { createHash, randomBytes } from "node:crypto";
import { createParcelBookingsRepository } from "./parcel-bookings.repository.js";
import { ConflictError, ForbiddenError } from "../../shared/http/app-error.js";
import { assessParcelBookingLocations } from "./parcel-booking-location-assessment.js";
import { createBookingEndpointIdentity } from "../geography/booking-endpoint-identity.js";
import { validateParcelHandoffHubEligibility } from "./parcel-handoff-eligibility.js";

function requestHash(input) { return createHash("sha256").update(JSON.stringify(input)).digest("hex"); }
function publicReference() { return `LH-PCL-${randomBytes(6).toString("hex").toUpperCase()}`; }

async function resolveRecipientIdentity({ tx, senderId, input, recipientHandoffMode }) {
  if (input.recipientIsSender !== true) {
    return {
      recipientIsSender: false,
      recipientEmail: input.recipientEmail?.trim().toLowerCase() ?? null,
    };
  }

  const sender = await tx.user.findUnique({
    where: { id: senderId },
    select: { email: true, emailVerifiedAt: true, status: true },
  });
  const verifiedEmail = sender?.status === "ACTIVE"
    && sender.emailVerifiedAt
    && typeof sender.email === "string"
    && sender.email.trim()
    ? sender.email.trim().toLowerCase()
    : null;

  if (recipientHandoffMode === "HUB_COLLECTION" && !verifiedEmail) {
    throw new ForbiddenError(
      "Verify your account email before choosing recipient hub collection for a self-addressed shipment.",
      "SELF_RECIPIENT_EMAIL_VERIFICATION_REQUIRED",
    );
  }

  return { recipientIsSender: true, recipientEmail: verifiedEmail };
}
function serializeDeliveryLeg(leg) {
  const assignment = leg.assignments?.[0] ?? null;
  return {
    id: leg.id,
    sequence: leg.sequence,
    type: leg.type,
    status: leg.status,
    origin: leg.originServiceZone,
    destination: leg.destinationServiceZone,
    originHub: leg.originHubPoint,
    destinationHub: leg.destinationHubPoint,
    plannedAt: leg.plannedAt,
    assignedAt: leg.assignedAt,
    pickedUpAt: leg.pickedUpAt,
    startedAt: leg.startedAt,
    completedAt: leg.completedAt,
    failureReason: leg.failureReason,
    assignment: assignment ? {
      id: assignment.id,
      status: assignment.status,
      acceptedAt: assignment.acceptedAt,
      pickupAt: assignment.pickupAt,
      startedAt: assignment.startedAt,
      completedAt: assignment.completedAt,
    } : null,
    createdAt: leg.createdAt,
    updatedAt: leg.updatedAt,
  };
}

function serializeBooking(booking) {
  return {
    id: booking.id,
    publicReference: booking.publicReference,
    status: booking.status,
    paymentStatus: booking.paymentStatus,
    currency: booking.currency,
    pickupServiceZoneId: booking.pickupServiceZoneId,
    destinationServiceZoneId: booking.destinationServiceZoneId,
    senderHandoffMode: booking.senderHandoffMode ?? "ADDRESS_PICKUP",
    senderHubPointId: booking.senderHubPointId ?? null,
    recipientHandoffMode: booking.recipientHandoffMode ?? "DOORSTEP_DELIVERY",
    recipientHubPointId: booking.recipientHubPointId ?? null,
    recipientIsSender: booking.recipientIsSender ?? false,
    recipientEmail: booking.recipientEmail ?? null,
    pickupStateId: booking.pickupStateId ?? null,
    pickupLgaId: booking.pickupLgaId ?? null,
    destinationStateId: booking.destinationStateId ?? null,
    destinationLgaId: booking.destinationLgaId ?? null,
    pickupAddress: booking.pickupAddress,
    pickupLatitude: String(booking.pickupLatitude),
    pickupLongitude: String(booking.pickupLongitude),
    pickupInstructions: booking.pickupInstructions,
    destinationAddress: booking.destinationAddress,
    destinationInstructions: booking.destinationInstructions,
    destinationLatitude: String(booking.destinationLatitude),
    destinationLongitude: String(booking.destinationLongitude),
    recipientName: booking.recipientName,
    recipientPhone: booking.recipientPhone,
    parcelCategory: booking.parcelCategory,
    parcelDescription: booking.parcelDescription,
    parcelSize: booking.parcelSize,
    packages: (booking.parcelPackages ?? []).map(pkg => ({
      id: pkg.id,
      packageSequence: pkg.packageSequence,
      externalPackageRef: pkg.externalPackageRef,
      packageCategory: pkg.packageCategory,
      description: pkg.description,
      weightGrams: pkg.weightGrams,
      lengthMm: pkg.lengthMm,
      widthMm: pkg.widthMm,
      heightMm: pkg.heightMm,
      declaredValueMinor: pkg.declaredValueMinor == null ? null : pkg.declaredValueMinor.toString(),
      assessmentStatus: pkg.assessmentStatus,
      assessmentSource: pkg.assessmentSource,
      assessedAt: pkg.assessedAt,
    })),
    declaredValueMinor: booking.declaredValueMinor == null ? null : booking.declaredValueMinor.toString(),
    handlingInstructions: booking.handlingInstructions,
    driverFareMinor: booking.driverFareMinor == null ? null : booking.driverFareMinor.toString(),
    connectionFeeMinor: booking.connectionFeeMinor.toString(),
    otherChargesMinor: booking.otherChargesMinor.toString(),
    customerPayableMinor: booking.customerPayableMinor == null ? null : booking.customerPayableMinor.toString(),
    createdAt: booking.createdAt,
    updatedAt: booking.updatedAt,
  };
}

export function createParcelBookingsService({ prismaClient, repository, clock = () => new Date() }) {
  const db = repository ?? createParcelBookingsRepository({ prismaClient });
  async function findExistingByIdempotencyKey(key, hash, senderId) {
    const existing = await db.findByIdempotencyKey(key);
    if (!existing) return null;
    if (existing.senderId !== senderId || existing.idempotencyPayloadHash !== hash) {
      throw new ConflictError("The Idempotency-Key was already used with a different request.", "IDEMPOTENCY_CONFLICT");
    }
    return { booking: serializeBooking(existing), replay: true };
  }
  return {
    async getCustomerTracking({ bookingId, userId }) {
      const booking = await db.findCustomerTrackingByBookingId(bookingId, userId);
      if (!booking) return null;

      const snapshot = booking.pricingSnapshot && typeof booking.pricingSnapshot === "object"
        ? booking.pricingSnapshot : {};
      const routeSnapshot = snapshot.routeSnapshot && typeof snapshot.routeSnapshot === "object"
        ? snapshot.routeSnapshot : {};
      const routeMode = ["LOCAL_DIRECT", "END_TO_END", "HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(routeSnapshot.routeMode)
        ? routeSnapshot.routeMode : null;
      const reportedReadiness = snapshot.executionReadiness?.status ?? snapshot.executionReadiness;
      const executionReadiness = ["HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(routeMode)
        ? (["NOT_ASSESSED", "ELIGIBLE", "BLOCKED", "UNKNOWN"].includes(reportedReadiness)
          ? reportedReadiness : "UNKNOWN")
        : routeMode ? "NOT_REPORTED" : "UNKNOWN";
      const operationalPlanStatus = ["HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(routeMode)
        && snapshot.source === "PLATFORM_OPERATIONAL_TARIFF"
        ? "PRICED_AWAITING_EXECUTION_REVIEW"
        : ["HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(routeMode) ? "UNKNOWN" : "NOT_APPLICABLE";
      const customerHub = hub => hub && typeof hub === "object" && hub.id && hub.name
        ? { id: hub.id, name: hub.name } : null;

      const legs = booking.deliveryLegs.map(leg => {
        const driver = leg.assignments?.[0] ?? null;
        const partner = leg.partnerAssignments?.[0] ?? null;
        return {
          id: leg.id,
          sequence: leg.sequence,
          type: leg.type,
          status: leg.status,
          origin: {
            serviceZone: leg.originServiceZone,
            hub: leg.originHubPoint ? { id: leg.originHubPoint.id, name: leg.originHubPoint.name } : null,
          },
          destination: {
            serviceZone: leg.destinationServiceZone,
            hub: leg.destinationHubPoint ? { id: leg.destinationHubPoint.id, name: leg.destinationHubPoint.name } : null,
          },
          timestamps: {
            plannedAt: leg.plannedAt,
            assignedAt: leg.assignedAt,
            pickedUpAt: leg.pickedUpAt,
            startedAt: leg.startedAt,
            completedAt: leg.completedAt,
            updatedAt: leg.updatedAt,
          },
          driverAssignment: driver ? {
            status: driver.status,
            acceptedAt: driver.acceptedAt,
            pickupAt: driver.pickupAt,
            startedAt: driver.startedAt,
            completedAt: driver.completedAt,
          } : null,
          partnerAssignment: partner ? {
            status: partner.status,
            partnerDisplayName: partner.partner?.displayName ?? null,
            assignedAt: partner.assignedAt,
            acceptedAt: partner.acceptedAt,
            startedAt: partner.startedAt,
            completedAt: partner.completedAt,
          } : null,
        };
      });

      const statusMessages = {
        DRAFT: "Shipment draft created",
        MATCHING: "We are finding an available delivery provider",
        AWAITING_PARTNER_ASSIGNMENT: "Shipment is awaiting execution assignment",
        AWAITING_CUSTOMER_ACCEPTANCE: "Shipment is awaiting your acceptance",
        AWAITING_PAYMENT: "Shipment is awaiting payment",
        PAYMENT_PENDING: "Shipment payment is processing",
        DRIVER_ASSIGNED: "A driver has been assigned",
        PICKUP_VERIFICATION_PENDING: "Pickup verification is pending",
        PICKED_UP: "Shipment picked up",
        IN_TRANSIT: "Shipment in transit",
        DELIVERY_VERIFICATION_PENDING: "Delivery verification is pending",
        CANCELLATION_PENDING: "Shipment cancellation is being reviewed",
        COMPLETED: "Shipment completed",
        CANCELLED: "Shipment cancelled",
        FAILED: "Shipment could not be completed",
      };
      const events = booking.events
        .filter(event => Object.hasOwn(statusMessages, event.toStatus))
        .map(event => ({
          id: event.id,
          type: "BOOKING_STATUS",
          status: event.toStatus,
          message: statusMessages[event.toStatus],
          occurredAt: event.createdAt,
        }))
        .reverse();

      const custodyEvents = [
        ...booking.hubIntakeRecords.map(record => ({
          id: `intake:${record.id}`,
          deliveryLegId: record.deliveryLegId,
          type: "HUB_RECEIVED",
          status: "CONFIRMED",
          occurredAt: record.receivedAt,
          locationName: record.hubPoint.name,
          message: `Shipment received at ${record.hubPoint.name}`,
        })),
        ...booking.custodyHandovers.map(handover => ({
          id: `handover:${handover.id}`,
          deliveryLegId: handover.deliveryLegId,
          type: "CUSTODY_TRANSFER_CONFIRMED",
          status: "CONFIRMED",
          occurredAt: handover.confirmedAt,
          locationName: handover.hubPoint?.name ?? null,
          message: handover.hubPoint?.name
            ? `Custody transfer confirmed at ${handover.hubPoint.name}`
            : "Custody transfer confirmed",
        })),
      ].sort((left, right) => new Date(left.occurredAt) - new Date(right.occurredAt));

      return {
        booking: {
          id: booking.id,
          publicReference: booking.publicReference,
          status: booking.status,
          paymentStatus: booking.paymentStatus,
          createdAt: booking.createdAt,
          updatedAt: booking.updatedAt,
        },
        route: {
          mode: routeMode,
          executionReadiness,
          operationalPlanStatus,
          originHub: customerHub(routeSnapshot.originHub),
          destinationHub: customerHub(routeSnapshot.destinationHub),
        },
        legs,
        events,
        custodyEvents,
      };
    },
    async assessLocations({ input }) {
      const now = clock();
      const {
        pickupZone,
        destinationZone,
        pickupAdministrativeLocation,
        destinationAdministrativeLocation,
      } = await assessParcelBookingLocations({ db, input, now });
      return {
        assessmentOnly: true,
        endpointsCovered: true,
        assessedAt: now.toISOString(),
        geographyMode: pickupAdministrativeLocation.operationalMode,
        resolutionMethod: pickupAdministrativeLocation.resolutionMethod,
        crosswalkSha256: pickupAdministrativeLocation.crosswalkSha256,
        pickup: {
          stateId: pickupAdministrativeLocation.stateId,
          lgaId: pickupAdministrativeLocation.lgaId,
          serviceZoneId: pickupZone.id,
        },
        destination: {
          stateId: destinationAdministrativeLocation.stateId,
          lgaId: destinationAdministrativeLocation.lgaId,
          serviceZoneId: destinationZone.id,
        },
      };
    },
    async createDraft({ senderId, idempotencyKey, input }) {
      const hash = requestHash(input);
      const existing = await findExistingByIdempotencyKey(idempotencyKey, hash, senderId);
      if (existing) return existing;

      const packages = (input.packages ?? [{
        packageCategory: input.parcelCategory,
        description: input.parcelDescription,
        weightGrams: input.weightGrams,
        lengthMm: input.lengthMm,
        widthMm: input.widthMm,
        heightMm: input.heightMm,
        declaredValueMinor: input.declaredValueMinor,
      }]).map((pkg, index) => ({
        packageSequence: index + 1,
        externalPackageRef: pkg.externalPackageRef,
        packageCategory: pkg.packageCategory,
        description: pkg.description,
        weightGrams: pkg.weightGrams ?? null,
        lengthMm: pkg.lengthMm ?? null,
        widthMm: pkg.widthMm ?? null,
        heightMm: pkg.heightMm ?? null,
        declaredValueMinor: pkg.declaredValueMinor == null ? null : BigInt(pkg.declaredValueMinor),
        assessmentStatus: pkg.weightGrams == null ? "REQUIRES_MEASUREMENT" : "DECLARED",
        assessmentSource: "CUSTOMER_DECLARED",
      }));
      const reference = publicReference();

      try {
        const booking = await db.createWithEvent(null, {
          actorUserId: senderId,
          prepare: async (tx) => {
            // All authoritative reads and the write share one Serializable
            // transaction. No pre-transaction location/pricing result is used.
            // An explicitly injected repository is the service's transaction test adapter;
            // production uses the transaction-scoped Prisma repository.
            const transactionDb = repository ?? createParcelBookingsRepository({ prismaClient: tx });
            const transactionNow = clock();
            const {
              pickupZone,
              destinationZone,
              pickupAdministrativeLocation,
              destinationAdministrativeLocation,
              snapshot,
              expectedCanonicalSnapshotKey,
            } = await assessParcelBookingLocations({
              db: transactionDb, input, now: transactionNow,
            });
            const endpointIdentity = createBookingEndpointIdentity({
              pickup: pickupAdministrativeLocation,
              destination: destinationAdministrativeLocation,
            });
            const senderHandoffMode = input.senderHandoffMode ?? "ADDRESS_PICKUP";
            const senderHubPointId = input.senderHubPointId ?? null;
            const recipientHandoffMode = input.recipientHandoffMode ?? "DOORSTEP_DELIVERY";
            const recipientHubPointId = input.recipientHubPointId ?? null;
            const recipientIdentity = await resolveRecipientIdentity({
              tx, senderId, input, recipientHandoffMode,
            });
            if (senderHandoffMode === "HUB_DROP_OFF" || recipientHandoffMode === "HUB_COLLECTION") {
              await validateParcelHandoffHubEligibility({
                tx, senderHandoffMode, senderHubPointId, recipientHandoffMode, recipientHubPointId,
                pickupZone, destinationZone, pickupAdministrativeLocation, destinationAdministrativeLocation,
                packages, now: transactionNow,
              });
            }
            const pickupServiceZoneId = pickupZone.id;
            const destinationServiceZoneId = destinationZone.id;
            const pricingRules = await transactionDb.findApplicablePricingRules(pickupServiceZoneId, transactionNow);
            const pricingRule = pricingRules.find(rule => rule.serviceZoneId === pickupServiceZoneId)
              ?? pricingRules.find(rule => rule.serviceZoneId == null);

            // Draft creation records shipment facts. Route-aware pricing is
            // assessed separately; the legacy zone rule is optional.
            const data = {
              publicReference: reference,
              idempotencyKey,
              idempotencyPayloadHash: hash,
              senderId,
              pickupServiceZoneId,
              destinationServiceZoneId,
              senderHandoffMode,
              senderHubPointId,
              recipientHandoffMode,
              recipientHubPointId,
              ...recipientIdentity,
              ...endpointIdentity,
              status: "DRAFT",
              paymentStatus: "INITIALIZED",
              currency: pricingRule?.currency ?? "NGN",
              pickupAddress: input.pickupAddress,
              pickupLatitude: input.pickup.latitude,
              pickupLongitude: input.pickup.longitude,
              pickupInstructions: input.pickupInstructions,
              destinationAddress: input.destinationAddress,
              destinationInstructions: input.destinationInstructions,
              destinationLatitude: input.destination.latitude,
              destinationLongitude: input.destination.longitude,
              recipientName: input.recipientName,
              recipientPhone: input.recipientPhone,
              ...recipientIdentity,
              parcelCategory: input.packages ? null : input.parcelCategory,
              parcelDescription: input.packages ? null : input.parcelDescription,
              parcelSize: input.packages ? null : input.parcelSize,
              declaredValueMinor: input.declaredValueMinor == null ? undefined : BigInt(input.declaredValueMinor),
              handlingInstructions: input.handlingInstructions,
              driverFareMinor: null,
              connectionFeeMinor: pricingRule?.fixedConnectionFeeMinor ?? 0n,
              otherChargesMinor: 0n,
              customerPayableMinor: null,
              pricingRuleId: pricingRule?.id ?? null,
              pricingSnapshot: pricingRule ? {
                pricingRuleId: pricingRule.id,
                version: pricingRule.version,
                serviceType: "PARCEL_DELIVERY",
                currency: pricingRule.currency,
                fixedConnectionFeeMinor: pricingRule.fixedConnectionFeeMinor.toString(),
                minimumDriverFareMinor: pricingRule.minimumDriverFareMinor.toString(),
                calculation: "Legacy negotiated-fare pricing snapshot. New route quotes are assessed separately.",
              } : {
                status: "AWAITING_ROUTE_QUOTE",
                source: "NO_LEGACY_ZONE_RULE",
                currency: "NGN",
              },
            };
            const metadata = {
              publicReference: reference,
              pricingRuleId: pricingRule?.id ?? null,
              packageCount: packages.length,
              senderGeographyAssertions: {
                pickup: input.pickupStateId && input.pickupLgaId
                  ? { stateId: input.pickupStateId, lgaId: input.pickupLgaId } : null,
                destination: input.destinationStateId && input.destinationLgaId
                  ? { stateId: input.destinationStateId, lgaId: input.destinationLgaId } : null,
              },
              administrativeLocationResolution: {
                resolutionMethod: pickupAdministrativeLocation.resolutionMethod,
                confidence: pickupAdministrativeLocation.confidence,
                datasetId: snapshot?.dataset?.id ?? null,
                sourceVersion: snapshot?.dataset?.sourceVersion ?? null,
                canonicalSnapshotKey: expectedCanonicalSnapshotKey,
                operationalMode: pickupAdministrativeLocation.operationalMode,
                crosswalkSha256: pickupAdministrativeLocation.crosswalkSha256,
                provisionalScopeIds: pickupAdministrativeLocation.provisionalScopeIds ?? [],
                pickup: {
                  stateId: pickupAdministrativeLocation.stateId,
                  lgaId: pickupAdministrativeLocation.lgaId,
                  stateFeatureId: pickupAdministrativeLocation.stateFeatureId ?? null,
                  lgaFeatureId: pickupAdministrativeLocation.lgaFeatureId ?? null,
                },
                destination: {
                  stateId: destinationAdministrativeLocation.stateId,
                  lgaId: destinationAdministrativeLocation.lgaId,
                  stateFeatureId: destinationAdministrativeLocation.stateFeatureId ?? null,
                  lgaFeatureId: destinationAdministrativeLocation.lgaFeatureId ?? null,
                },
              },
            };
            return { data, metadata, packages };
          },
        });
        return { booking: serializeBooking(booking), replay: false };
      } catch (error) {
        if (error.code === "P2034") {
          throw new ConflictError(
            "Booking validation conflicted with a concurrent serviceability or pricing update. Retry the booking request.",
            "BOOKING_ASSESSMENT_CONFLICT",
          );
        }
        if (error.code === "P2002") {
          const replay = await findExistingByIdempotencyKey(idempotencyKey, hash, senderId);
          if (replay) return replay;
        }
        throw error;
      }
    },
    async updateDraft({ bookingId, senderId, input, expectedUpdatedAt }) {
      const payloadHash = requestHash(input);
      const packages = (input.packages ?? [{
        packageCategory: input.parcelCategory,
        description: input.parcelDescription,
        weightGrams: input.weightGrams,
        lengthMm: input.lengthMm,
        widthMm: input.widthMm,
        heightMm: input.heightMm,
        declaredValueMinor: input.declaredValueMinor,
      }]).map((pkg, index) => ({
        packageSequence: index + 1,
        externalPackageRef: pkg.externalPackageRef,
        packageCategory: pkg.packageCategory,
        description: pkg.description ?? null,
        weightGrams: pkg.weightGrams ?? null,
        lengthMm: pkg.lengthMm ?? null,
        widthMm: pkg.widthMm ?? null,
        heightMm: pkg.heightMm ?? null,
        declaredValueMinor: pkg.declaredValueMinor == null ? null : BigInt(pkg.declaredValueMinor),
        assessmentStatus: pkg.weightGrams == null ? "REQUIRES_MEASUREMENT" : "DECLARED",
        assessmentSource: "CUSTOMER_DECLARED",
      }));

      try {
        const result = await db.updateDraftWithEvent(bookingId, senderId, {
          actorUserId: senderId,
          payloadHash,
          expectedUpdatedAt,
          prepare: async (tx, current) => {
            const transactionDb = repository ?? createParcelBookingsRepository({ prismaClient: tx });
            const now = clock();
            const {
              pickupZone,
              destinationZone,
              pickupAdministrativeLocation,
              destinationAdministrativeLocation,
              snapshot,
              expectedCanonicalSnapshotKey,
            } = await assessParcelBookingLocations({ db: transactionDb, input, now });
            const endpointIdentity = createBookingEndpointIdentity({
              pickup: pickupAdministrativeLocation,
              destination: destinationAdministrativeLocation,
            });
            const senderHandoffMode = input.senderHandoffMode ?? "ADDRESS_PICKUP";
            const senderHubPointId = input.senderHubPointId ?? null;
            const recipientHandoffMode = input.recipientHandoffMode ?? "DOORSTEP_DELIVERY";
            const recipientHubPointId = input.recipientHubPointId ?? null;
            const recipientIdentity = await resolveRecipientIdentity({
              tx, senderId, input, recipientHandoffMode,
            });
            if (senderHandoffMode === "HUB_DROP_OFF" || recipientHandoffMode === "HUB_COLLECTION") {
              await validateParcelHandoffHubEligibility({
                tx, senderHandoffMode, senderHubPointId, recipientHandoffMode, recipientHubPointId,
                pickupZone, destinationZone, pickupAdministrativeLocation, destinationAdministrativeLocation,
                packages, now,
              });
            }
            const pricingRules = await transactionDb.findApplicablePricingRules(pickupZone.id, now);
            const pricingRule = pricingRules.find(rule => rule.serviceZoneId === pickupZone.id)
              ?? pricingRules.find(rule => rule.serviceZoneId == null);
            const data = {
              pickupServiceZoneId: pickupZone.id,
              destinationServiceZoneId: destinationZone.id,
              updatedAt: new Date(Math.max(now.getTime(), current.updatedAt.getTime() + 1)),
              senderHandoffMode,
              senderHubPointId,
              recipientHandoffMode,
              recipientHubPointId,
              ...recipientIdentity,
              ...endpointIdentity,
              currency: pricingRule?.currency ?? "NGN",
              pickupAddress: input.pickupAddress,
              pickupLatitude: input.pickup.latitude,
              pickupLongitude: input.pickup.longitude,
              pickupInstructions: input.pickupInstructions ?? null,
              destinationAddress: input.destinationAddress,
              destinationInstructions: input.destinationInstructions ?? null,
              destinationLatitude: input.destination.latitude,
              destinationLongitude: input.destination.longitude,
              recipientName: input.recipientName,
              recipientPhone: input.recipientPhone,
              parcelCategory: input.packages ? null : input.parcelCategory ?? null,
              parcelDescription: input.packages ? null : input.parcelDescription ?? null,
              parcelSize: input.packages ? null : input.parcelSize ?? null,
              declaredValueMinor: input.declaredValueMinor == null ? null : BigInt(input.declaredValueMinor),
              handlingInstructions: input.handlingInstructions ?? null,
              driverFareMinor: null,
              connectionFeeMinor: pricingRule?.fixedConnectionFeeMinor ?? 0n,
              otherChargesMinor: 0n,
              customerPayableMinor: null,
              pricingRuleId: pricingRule?.id ?? null,
              pricingSnapshot: pricingRule ? {
                pricingRuleId: pricingRule.id,
                version: pricingRule.version,
                serviceType: "PARCEL_DELIVERY",
                currency: pricingRule.currency,
                fixedConnectionFeeMinor: pricingRule.fixedConnectionFeeMinor.toString(),
                minimumDriverFareMinor: pricingRule.minimumDriverFareMinor.toString(),
                calculation: "Legacy negotiated-fare pricing snapshot. New route quotes are assessed separately.",
              } : {
                status: "AWAITING_ROUTE_QUOTE",
                source: "DRAFT_UPDATED",
                currency: "NGN",
              },
            };
            const metadata = {
              packageCount: packages.length,
              payloadHash,
              senderHandoffMode,
              senderHubPointId,
              recipientHandoffMode,
              recipientHubPointId,
              previousRecipientHandoffMode: current.recipientHandoffMode ?? "DOORSTEP_DELIVERY",
              previousRecipientHubPointId: current.recipientHubPointId ?? null,
              previousPickupServiceZoneId: current.pickupServiceZoneId,
              previousSenderHandoffMode: current.senderHandoffMode ?? "ADDRESS_PICKUP",
              pickupServiceZoneId: pickupZone.id,
              previousDestinationServiceZoneId: current.destinationServiceZoneId,
              destinationServiceZoneId: destinationZone.id,
              administrativeLocationResolution: {
                resolutionMethod: pickupAdministrativeLocation.resolutionMethod,
                confidence: pickupAdministrativeLocation.confidence,
                datasetId: snapshot?.dataset?.id ?? null,
                sourceVersion: snapshot?.dataset?.sourceVersion ?? null,
                canonicalSnapshotKey: expectedCanonicalSnapshotKey,
                operationalMode: pickupAdministrativeLocation.operationalMode,
                crosswalkSha256: pickupAdministrativeLocation.crosswalkSha256,
                provisionalScopeIds: pickupAdministrativeLocation.provisionalScopeIds ?? [],
                pickup: { stateId: pickupAdministrativeLocation.stateId, lgaId: pickupAdministrativeLocation.lgaId },
                destination: { stateId: destinationAdministrativeLocation.stateId, lgaId: destinationAdministrativeLocation.lgaId },
              },
            };
            return { data, metadata, packages };
          },
        });
        if (result.notFound) return result;
        if (result.conflict) return result;
        return { booking: serializeBooking(result.booking) };
      } catch (error) {
        if (error.code === "P2034") {
          throw new ConflictError(
            "The draft changed while serviceability or pricing was being revalidated. Reload the draft and try again.",
            "BOOKING_UPDATE_CONFLICT",
          );
        }
        throw error;
      }
    },
    async getByIdempotencyKey({ idempotencyKey, senderId }) {
      const booking = await db.findByIdempotencyKeyForSender(idempotencyKey, senderId);
      return booking ? serializeBooking(booking) : null;
    },
    async getVisibleBooking({ bookingId, user }) {
      const booking = await db.findById(bookingId);
      if (!booking) return null;
      if (!["ADMIN", "SUPPORT"].includes(user.role) && booking.senderId !== user.id) {
        throw new ForbiddenError("You do not have permission to view this booking.");
      }
      return serializeBooking(booking);
    },
    async listVisibleDeliveryLegs({ bookingId, user }) {
      const booking = await db.findById(bookingId);
      if (!booking) return null;
      if (!["ADMIN", "SUPPORT"].includes(user.role) && booking.senderId !== user.id) {
        throw new ForbiddenError("You do not have permission to view this booking.");
      }
      const legs = await db.findDeliveryLegsByBookingId(bookingId);
      return legs.map(leg => ({
        ...serializeDeliveryLeg(leg),
        ...(user.role === "ADMIN" && leg.metadata?.pricingSource === "ADMIN_OPERATIONAL_TRIP"
          ? {
            operationalExecutionType: leg.metadata.executionType,
            ...(leg.metadata.partnerId ? { operationalPartnerId: leg.metadata.partnerId } : {}),
            partnerAssignment: leg.partnerAssignments?.[0] ? {
              id: leg.partnerAssignments[0].id, status: leg.partnerAssignments[0].status,
              partner: leg.partnerAssignments[0].partner,
            } : null,
          }
          : {}),
      }));
    },
    async listVisibleBookings({ user, page, limit, status, paymentStatus, reference, pickupServiceZoneId, destinationServiceZoneId, createdFrom, createdTo }) {
      const includeAll = ["ADMIN", "SUPPORT"].includes(user.role);
      const hasAdminFilters = Boolean(paymentStatus || reference || pickupServiceZoneId || destinationServiceZoneId || createdFrom || createdTo);
      if (hasAdminFilters && !includeAll) {
        throw new ForbiddenError("Operational booking filters are available to admin and support users only.");
      }
      const result = await db.listVisible({
        senderId: user.id,
        includeAll,
        status,
        paymentStatus,
        reference,
        pickupServiceZoneId,
        destinationServiceZoneId,
        createdFrom: createdFrom ? new Date(createdFrom) : undefined,
        createdTo: createdTo ? new Date(createdTo) : undefined,
        skip: (page - 1) * limit,
        take: limit,
      });
      return {
        items: result.items.map(serializeBooking),
        pagination: {
          page,
          limit,
          total: result.total,
          totalPages: Math.ceil(result.total / limit),
        },
      };
    },
  };
}
