import { createHash } from "node:crypto";
import { createHubAdditionalOperationsRepository } from "./hub-additional-operations.repository.js";

function fail(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}
const conflict = (code, message) => fail(409, code, message);
const forbidden = () => fail(403, "HUB_OPERATION_FORBIDDEN", "An active hub membership or the booking sender is required.");

async function serializableTransaction(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prismaClient.$transaction(callback, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalize(value[key])]));
  }
  return value;
}

function payloadHash(value) {
  return createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex");
}

function isActiveMembership(membership) {
  return Boolean(membership?.isActive
    && membership.user?.status === "ACTIVE"
    && membership.user?.emailVerifiedAt);
}

function appendEvidence(current, key, evidence) {
  const existing = current && typeof current === "object" && !Array.isArray(current) ? current : {};
  return { ...existing, [key]: evidence };
}

export function createHubAdditionalOperationsService({ prismaClient, clock = () => new Date() }) {
  const repo = createHubAdditionalOperationsRepository({ prismaClient });

  async function requireHubMembership(tx, hubPointId, userId) {
    const hub = await repo.findHub(hubPointId, tx);
    if (!hub || hub.status !== "ACTIVE") throw conflict("HUB_NOT_ACTIVE", "Additional operations require an active hub.");
    const membership = await repo.findMembership(hubPointId, userId, tx);
    if (!isActiveMembership(membership)) throw forbidden();
    return { hub, membership };
  }

  async function requireOperation(tx, operationId) {
    const operation = await repo.findOperation(operationId, tx);
    if (!operation) throw fail(404, "ADDITIONAL_OPERATION_NOT_FOUND", "Additional operation not found.");
    return operation;
  }

  return {
    async create({ parcelBookingId, deliveryLegId, hubPointId, operationType, reason, packageIds, evidence, idempotencyKey, actorUserId }) {
      const normalizedPackageIds = [...packageIds].sort();
      const request = { parcelBookingId, deliveryLegId, hubPointId, operationType, reason, packageIds: normalizedPackageIds, evidence: evidence ?? [] };
      const hash = payloadHash(request);
      return serializableTransaction(prismaClient, async tx => {
        const replay = await repo.findByIdempotencyKey(idempotencyKey, tx);
        if (replay) {
          if (replay.idempotencyPayloadHash !== hash) {
            throw conflict("IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different additional-operation request.");
          }
          return { operation: replay, replay: true };
        }

        const { membership } = await requireHubMembership(tx, hubPointId, actorUserId);
        const leg = await repo.findBookingLeg(deliveryLegId, tx);
        if (!leg || leg.parcelBookingId !== parcelBookingId) {
          throw fail(404, "DELIVERY_LEG_NOT_FOUND", "The delivery leg does not belong to the supplied booking.");
        }
        const booking = leg.parcelBooking;
        if (!booking?.senderId || booking.integrationClientId) {
          throw conflict("CUSTOMER_AUTHORIZATION_UNAVAILABLE", "This shipment has no directly authenticated sender. Additional operations for integration-owned shipments remain disabled until an explicit customer-consent flow is available.");
        }
        if (["COMPLETED", "FAILED", "CANCELLED"].includes(leg.status)) {
          throw conflict("DELIVERY_LEG_TERMINAL", "Additional operations cannot be requested for a terminal delivery leg.");
        }
        if (![leg.originHubPointId, leg.destinationHubPointId].includes(hubPointId)) {
          throw conflict("HUB_NOT_ON_DELIVERY_LEG", "The selected hub is not an origin or destination hub for this delivery leg.");
        }
        const intake = await repo.findHubIntake({ parcelBookingId, deliveryLegId, hubPointId }, tx);
        if (!intake) {
          throw conflict("HUB_CUSTODY_NOT_CONFIRMED", "The hub must have an active received-intake record for this delivery leg.");
        }
        const packages = await repo.findPackages(parcelBookingId, normalizedPackageIds, tx);
        if (packages.length !== normalizedPackageIds.length) {
          throw conflict("PACKAGE_BOOKING_MISMATCH", "Every selected package must belong to the specified booking.");
        }
        for (const item of packages) {
          if (item.assessmentStatus !== "MEASURED" || !Number.isInteger(item.weightGrams) || item.weightGrams <= 0) {
            throw conflict("PACKAGE_MEASUREMENT_REQUIRED", "Every selected package must have a measured, positive weight before an additional operation can be requested.");
          }
          const dimensions = [item.lengthMm, item.widthMm, item.heightMm];
          if (dimensions.some(value => value !== null) && dimensions.some(value => !Number.isInteger(value) || value <= 0)) {
            throw conflict("PACKAGE_DIMENSIONS_INCOMPLETE", "Package dimensions must be either all absent or all present and positive.");
          }
          if (!item.packageCategory?.trim()) {
            throw conflict("PACKAGE_CATEGORY_REQUIRED", "Every selected package must have a package category.");
          }
        }
        const conflicts = await repo.findConflictingOperations({ operationType, packageIds: normalizedPackageIds }, tx);
        if (conflicts.length) {
          throw conflict("PACKAGE_OPERATION_ALREADY_ACTIVE", "At least one selected package already has an active operation of this type.");
        }

        const operation = await repo.createOperation({
          idempotencyKey,
          idempotencyPayloadHash: hash,
          parcelBookingId,
          deliveryLegId,
          hubPointId,
          operationType,
          status: "REQUESTED",
          reason,
          evidence: { request: evidence ?? [] },
          requestedByUserId: actorUserId,
          packageSnapshots: packages.map(item => ({
            packageId: item.id,
            parcelBookingId,
            packageCategorySnapshot: item.packageCategory,
            weightGramsSnapshot: item.weightGrams,
            lengthMmSnapshot: item.lengthMm,
            widthMmSnapshot: item.widthMm,
            heightMmSnapshot: item.heightMm,
          })),
        }, tx);
        await repo.createAudit({
          actorUserId, entityType: "HUB_ADDITIONAL_OPERATION", entityId: operation.id,
          action: "HUB_ADDITIONAL_OPERATION_REQUESTED", reason,
          before: null,
          after: {
            status: operation.status, operationType, parcelBookingId, deliveryLegId, hubPointId,
            packageIds: normalizedPackageIds, membershipRole: membership.role,
          },
        }, tx);
        return { operation, replay: false };
      });
    },

    async authorize({ operationId, actorUserId, reason }) {
      return serializableTransaction(prismaClient, async tx => {
        const current = await requireOperation(tx, operationId);
        const { membership } = await requireHubMembership(tx, current.hubPointId, actorUserId);
        if (membership.role !== "MANAGER") throw forbidden();
        if (current.requestedByUserId === actorUserId) {
          throw conflict("SEPARATION_OF_DUTIES_REQUIRED", "The requester cannot authorize their own additional operation.");
        }
        if (current.status !== "REQUESTED") throw conflict("INVALID_OPERATION_STATE", "Only a requested operation can receive operational authorization.");
        const updated = await repo.updateOperation(operationId, {
          status: "AUTHORIZED", authorizedByUserId: actorUserId, authorizedAt: clock(),
        }, tx);
        await repo.createAudit({
          actorUserId, entityType: "HUB_ADDITIONAL_OPERATION", entityId: operationId,
          action: "HUB_ADDITIONAL_OPERATION_AUTHORIZED", reason,
          before: { status: current.status },
          after: { status: updated.status, authorizedAt: updated.authorizedAt?.toISOString() ?? null },
        }, tx);
        return { operation: updated };
      });
    },

    async authorizeByCustomer({ operationId, actorUserId, accepted }) {
      return serializableTransaction(prismaClient, async tx => {
        const current = await requireOperation(tx, operationId);
        if (accepted !== true) throw conflict("CUSTOMER_CONFIRMATION_REQUIRED", "The sender must explicitly accept the additional operation.");
        if (current.parcelBooking.senderId !== actorUserId) throw forbidden();
        if (current.status === "CANCELLED" || current.status === "COMPLETED") {
          throw conflict("INVALID_OPERATION_STATE", "This additional operation is no longer awaiting customer authorization.");
        }
        if (current.customerAuthorizedAt) return { operation: current, replay: true };
        const updated = await repo.updateOperation(operationId, {
          customerAuthorizedByUserId: actorUserId,
          customerAuthorizedAt: clock(),
        }, tx);
        await repo.createAudit({
          actorUserId, entityType: "HUB_ADDITIONAL_OPERATION", entityId: operationId,
          action: "HUB_ADDITIONAL_OPERATION_CUSTOMER_AUTHORIZED",
          before: { customerAuthorizedAt: null },
          after: { customerAuthorizedAt: updated.customerAuthorizedAt?.toISOString() ?? null },
        }, tx);
        return { operation: updated, replay: false };
      });
    },

    async complete({ operationId, actorUserId, evidence }) {
      return serializableTransaction(prismaClient, async tx => {
        const current = await requireOperation(tx, operationId);
        await requireHubMembership(tx, current.hubPointId, actorUserId);
        if (current.status !== "AUTHORIZED" || !current.authorizedAt || !current.customerAuthorizedAt) {
          throw conflict("OPERATION_AUTHORIZATIONS_REQUIRED", "Operational manager approval and explicit sender authorization are both required before completion.");
        }
        if (["COMPLETED", "FAILED", "CANCELLED"].includes(current.deliveryLeg?.status)) {
          throw conflict("DELIVERY_LEG_TERMINAL", "The delivery leg became terminal before this operation could be completed.");
        }
        const intake = await repo.findHubIntake({
          parcelBookingId: current.parcelBookingId,
          deliveryLegId: current.deliveryLegId,
          hubPointId: current.hubPointId,
        }, tx);
        if (!intake) throw conflict("HUB_CUSTODY_NOT_CONFIRMED", "The hub must retain active custody until the additional operation is completed.");
        if (!evidence?.length) throw conflict("COMPLETION_EVIDENCE_REQUIRED", "Completion evidence is required.");
        const updated = await repo.updateOperation(operationId, {
          status: "COMPLETED",
          completedByUserId: actorUserId,
          completedAt: clock(),
          evidence: appendEvidence(current.evidence, "completion", evidence),
        }, tx);
        await repo.createAudit({
          actorUserId, entityType: "HUB_ADDITIONAL_OPERATION", entityId: operationId,
          action: "HUB_ADDITIONAL_OPERATION_COMPLETED",
          before: { status: current.status },
          after: { status: updated.status, completedAt: updated.completedAt?.toISOString() ?? null },
        }, tx);
        return { operation: updated };
      });
    },

    async cancel({ operationId, actorUserId, reason }) {
      return serializableTransaction(prismaClient, async tx => {
        const current = await requireOperation(tx, operationId);
        let authorizedActor = current.parcelBooking.senderId === actorUserId;
        if (!authorizedActor) {
          const { membership } = await requireHubMembership(tx, current.hubPointId, actorUserId);
          authorizedActor = membership.role === "MANAGER";
        }
        if (!authorizedActor) throw forbidden();
        if (["COMPLETED", "CANCELLED"].includes(current.status)) {
          throw conflict("INVALID_OPERATION_STATE", "Completed or cancelled operations cannot be cancelled again.");
        }
        const updated = await repo.updateOperation(operationId, {
          status: "CANCELLED", cancelledAt: clock(),
        }, tx);
        await repo.createAudit({
          actorUserId, entityType: "HUB_ADDITIONAL_OPERATION", entityId: operationId,
          action: "HUB_ADDITIONAL_OPERATION_CANCELLED", reason,
          before: { status: current.status },
          after: { status: updated.status, cancelledAt: updated.cancelledAt?.toISOString() ?? null },
        }, tx);
        return { operation: updated };
      });
    },

    async list({ hubPointId, status, cursor, limit, actorUserId }) {
      return serializableTransaction(prismaClient, async tx => {
        await requireHubMembership(tx, hubPointId, actorUserId);
        const rows = await repo.listOperations({ hubPointId, status, cursor, limit }, tx);
        const hasMore = rows.length > limit;
        const items = hasMore ? rows.slice(0, limit) : rows;
        return { items, nextCursor: hasMore ? items.at(-1).id : null };
      });
    },
  };
}
