import { createHubPointsAdminRepository } from "./hub-points.admin.repository.js";
import { openingHoursAdminSchema, capacityConfigAdminSchema } from "./hub-points.admin.validators.js";
import { writeOperationalAuditEvent } from "../../shared/audit/operational-audit.js";
import { validateServiceZoneBoundary, classifyPointInValidatedServiceZoneBoundary } from "../geography/geojson-boundary.js";

const PARCEL_SERVICE = "PARCEL_DELIVERY";
async function serializableTransaction(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await prismaClient.$transaction(callback, { isolationLevel: "Serializable" }); }
    catch (error) { if (error?.code !== "P2034" || attempt >= 2) throw error; }
  }
}
function conflict(code, message) { const error = new Error(message); error.statusCode = 409; error.code = code; return error; }
function hasOperationalDetails(hub) {
  return Boolean(hub.operatorName?.trim() && hub.operatorPhone?.trim() &&
    hub.operatorVerificationStatus === "VERIFIED" &&
    Array.isArray(hub.acceptedParcelTypes) && hub.acceptedParcelTypes.length > 0 &&
    openingHoursAdminSchema.safeParse(hub.openingHours).success &&
    Object.values(hub.openingHours ?? {}).some(day => Array.isArray(day) && day.length > 0) &&
    capacityConfigAdminSchema.safeParse(hub.capacityConfig).success);
}

export function createHubPointsAdminService({ prismaClient, clock = () => new Date() }) {
  const repository = createHubPointsAdminRepository({ prismaClient });
  return {
    list() { return repository.list(); },
    async getPublicService(hubPointId) {
      const hub = await prismaClient.hubPoint.findUnique({
        where: { id: hubPointId },
        select: { id: true, publicServices: { where: { serviceType: PARCEL_SERVICE } } },
      });
      if (!hub) return null;
      return hub.publicServices[0] ?? {
        hubPointId,
        serviceType: PARCEL_SERVICE,
        isDiscoverable: false,
        acceptsDropOff: false,
        supportsCollection: false,
        customerInstructions: null,
        publicNotice: null,
        unavailableFrom: null,
        unavailableUntil: null,
        unavailableNotice: null,
      };
    },
    async updatePublicService(hubPointId, input, actorUserId) {
      const { reason, ...settings } = input;
      return serializableTransaction(prismaClient, async tx => {
        const hub = await tx.hubPoint.findUnique({
          where: { id: hubPointId },
          select: { id: true, publicServices: { where: { serviceType: PARCEL_SERVICE } } },
        });
        if (!hub) return null;
        const before = hub.publicServices[0] ?? null;
        const data = {
          serviceType: PARCEL_SERVICE,
          isDiscoverable: settings.isDiscoverable,
          acceptsDropOff: settings.acceptsDropOff,
          supportsCollection: settings.supportsCollection,
          customerInstructions: settings.customerInstructions ?? null,
          publicNotice: settings.publicNotice ?? null,
          unavailableFrom: settings.unavailableFrom ? new Date(settings.unavailableFrom) : null,
          unavailableUntil: settings.unavailableUntil ? new Date(settings.unavailableUntil) : null,
          unavailableNotice: settings.unavailableNotice ?? null,
        };
        const updated = await tx.hubPublicService.upsert({
          where: { hubPointId_serviceType: { hubPointId, serviceType: PARCEL_SERVICE } },
          create: { hubPointId, ...data },
          update: data,
        });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "HUB_POINT", entityId: hubPointId,
          action: "HUB_PUBLIC_SERVICE_UPDATED", reason,
          before: before ? {
            isDiscoverable: before.isDiscoverable, acceptsDropOff: before.acceptsDropOff,
            supportsCollection: before.supportsCollection, customerInstructions: before.customerInstructions,
            publicNotice: before.publicNotice, unavailableFrom: before.unavailableFrom,
            unavailableUntil: before.unavailableUntil, unavailableNotice: before.unavailableNotice,
          } : { configured: false },
          after: {
            isDiscoverable: updated.isDiscoverable, acceptsDropOff: updated.acceptsDropOff,
            supportsCollection: updated.supportsCollection, customerInstructions: updated.customerInstructions,
            publicNotice: updated.publicNotice, unavailableFrom: updated.unavailableFrom,
            unavailableUntil: updated.unavailableUntil, unavailableNotice: updated.unavailableNotice,
          },
        });
        return updated;
      });
    },
    async create(input, actorUserId) {
      const { reason, ...hubInput } = input;
      return serializableTransaction(prismaClient, async tx => {
        const zone = await tx.serviceZone.findUnique({
          where: { id: hubInput.serviceZoneId }, include: { state: { include: { country: true } } },
        });
        if (!zone) return null;
        if (!zone.isActive || !zone.state.isActive || !zone.state.country.isActive) {
          throw conflict("SERVICE_ZONE_INACTIVE", "A hub can only be registered in an active service zone.");
        }
        const boundary = validateServiceZoneBoundary(zone.boundaryGeoJson);
        if (!boundary.valid) {
          throw conflict("HUB_SERVICE_ZONE_BOUNDARY_INVALID", "A hub can only be registered in a service zone with a valid configured boundary.");
        }
        const location = classifyPointInValidatedServiceZoneBoundary(
          zone.boundaryGeoJson, [hubInput.longitude, hubInput.latitude],
        );
        if (location !== "inside" && location !== "boundary") {
          throw conflict("HUB_OUTSIDE_SERVICE_ZONE_BOUNDARY", "The hub coordinates must fall inside the selected service-zone boundary.");
        }
        if (hubInput.partnerId) {
          const partner = await tx.transportPartner.findUnique({ where: { id: hubInput.partnerId } });
          if (!partner || partner.status !== "ACTIVE" || partner.verificationStatus !== "VERIFIED") {
            throw conflict("PARTNER_NOT_OPERATIONAL", "A partner-owned hub requires an active, verified transport partner.");
          }
        }
        const { latitude, longitude, ...data } = hubInput;
        const created = await tx.hubPoint.create({
          data: {
            ...data,
            partnerId: hubInput.partnerId ?? null,
            latitude,
            longitude,
            status: "PENDING",
          },
        });
        await writeOperationalAuditEvent(tx, { actorUserId, entityType: "HUB_POINT", entityId: created.id, action: "HUB_POINT_CREATED", reason, after: { partnerId: created.partnerId, serviceZoneId: created.serviceZoneId, name: created.name, status: created.status } });
        return created;
      });
    },
    async update(id, input, actorUserId) {
      const { reason, ...data } = input;
      return serializableTransaction(prismaClient, async tx => {
        const current = await tx.hubPoint.findUnique({
          where: { id },
          include: {
            serviceZone: { include: { state: { include: { country: true } }, availability: true } },
            partner: { select: { id: true, status: true, verificationStatus: true } },
          },
        });
        if (!current) return null;
        if (current.status === "CLOSED") throw conflict("HUB_CLOSED", "Closed hubs cannot be edited.");
        if (current.status === "ACTIVE" && data.serviceZoneId) {
          throw conflict("ACTIVE_HUB_ZONE_IMMUTABLE", "Suspend a hub before changing its service zone.");
        }
        let targetZone = current.serviceZone;
        if (data.serviceZoneId) {
          targetZone = await tx.serviceZone.findUnique({
            where: { id: data.serviceZoneId }, include: { state: { include: { country: true } } },
          });
          if (!targetZone || !targetZone.isActive || !targetZone.state?.isActive || !targetZone.state.country?.isActive) {
            throw conflict("SERVICE_ZONE_INACTIVE", "The selected service zone and its parent geography must be active.");
          }
        }
        const next = { ...current, ...data };
        const coordinatesChanged = data.latitude !== undefined || data.longitude !== undefined;
        const serviceZoneChanged = Boolean(data.serviceZoneId && data.serviceZoneId !== current.serviceZoneId);
        if (coordinatesChanged || serviceZoneChanged) {
          const boundary = validateServiceZoneBoundary(targetZone?.boundaryGeoJson);
          if (!boundary.valid) {
            throw conflict("HUB_SERVICE_ZONE_BOUNDARY_INVALID", "Hub coordinates must be associated with a service zone that has a valid configured boundary.");
          }
          const location = classifyPointInValidatedServiceZoneBoundary(
            targetZone.boundaryGeoJson, [next.longitude, next.latitude],
          );
          if (location !== "inside" && location !== "boundary") {
            throw conflict("HUB_OUTSIDE_SERVICE_ZONE_BOUNDARY", "Hub coordinates must fall inside the selected service-zone boundary.");
          }
        }
        if (current.status === "ACTIVE" && !hasOperationalDetails(next)) {
          throw conflict("HUB_OPERATIONAL_DETAILS_REQUIRED", "An active hub must retain operator contact details, valid opening hours, accepted parcel types, and a valid capacity configuration.");
        }
        const updated = await tx.hubPoint.update({ where: { id }, data });
        await writeOperationalAuditEvent(tx, { actorUserId, entityType: "HUB_POINT", entityId: id, action: "HUB_POINT_UPDATED", reason, before: { serviceZoneId: current.serviceZoneId, name: current.name, address: current.address, latitude: current.latitude, longitude: current.longitude, operatorName: current.operatorName, operatorPhone: current.operatorPhone, openingHours: current.openingHours, acceptedParcelTypes: current.acceptedParcelTypes, capacityConfig: current.capacityConfig }, after: { serviceZoneId: updated.serviceZoneId, name: updated.name, address: updated.address, latitude: updated.latitude, longitude: updated.longitude, operatorName: updated.operatorName, operatorPhone: updated.operatorPhone, openingHours: updated.openingHours, acceptedParcelTypes: updated.acceptedParcelTypes, capacityConfig: updated.capacityConfig } });
        return updated;
      });
    },
    async reviewOperator({ id, verificationStatus, notes, reason, actorUserId }) {
      return serializableTransaction(prismaClient, async tx => {
        const current = await tx.hubPoint.findUnique({ where: { id } });
        if (!current) return null;
        if (current.status === "CLOSED") throw conflict("HUB_CLOSED", "Closed hubs cannot be reviewed.");
        if (current.status === "ACTIVE" && verificationStatus !== "VERIFIED") {
          throw conflict("ACTIVE_HUB_OPERATOR_VERIFICATION_REQUIRED", "Suspend the hub before changing its operator verification away from VERIFIED.");
        }
        const updated = await tx.hubPoint.update({
          where: { id },
          data: { operatorVerificationStatus: verificationStatus, operatorVerifiedAt: verificationStatus === "VERIFIED" ? clock() : null, operatorVerificationNotes: notes ?? null },
        });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "HUB_POINT", entityId: id, action: "HUB_OPERATOR_VERIFICATION_REVIEWED",
          reason,
          before: { operatorVerificationStatus: current.operatorVerificationStatus, operatorVerifiedAt: current.operatorVerifiedAt },
          after: { operatorVerificationStatus: updated.operatorVerificationStatus, operatorVerifiedAt: updated.operatorVerifiedAt },
        });
        return updated;
      });
    },
    async setStatus(id, status, actorUserId, reason) {
      return serializableTransaction(prismaClient, async tx => {
        const current = await tx.hubPoint.findUnique({
          where: { id },
          include: { serviceZone: { include: { state: { include: { country: true } }, availability: true } } },
        });
        if (!current) return null;
        const allowedTransitions = {
          PENDING: ["PENDING", "ACTIVE", "SUSPENDED", "CLOSED"],
          ACTIVE: ["ACTIVE", "SUSPENDED", "CLOSED"],
          SUSPENDED: ["SUSPENDED", "ACTIVE", "CLOSED"],
          CLOSED: ["CLOSED"],
        };
        if (!allowedTransitions[current.status]?.includes(status)) {
          throw conflict("HUB_INVALID_STATUS_TRANSITION", "Hub status cannot move backwards in its lifecycle. Suspend an active hub to stop operations.");
        }
        if (status === "CLOSED" && current.status !== "CLOSED") {
          const [openLegs, openIntakes, pendingHandovers, openCases] = await Promise.all([
            tx.deliveryLeg.count({
              where: {
                status: { notIn: ["COMPLETED", "FAILED", "CANCELLED"] },
                OR: [{ originHubPointId: id }, { destinationHubPointId: id }],
              },
            }),
            tx.hubIntakeRecord.count({ where: { hubPointId: id, status: { in: ["RECEIVED", "EXCEPTION"] } } }),
            tx.custodyHandover.count({ where: { hubPointId: id, status: "PENDING_CONFIRMATION" } }),
            tx.operationalCase.count({ where: { hubPointId: id, status: { in: ["OPEN", "TRIAGED", "IN_PROGRESS"] } } }),
          ]);
          if (openLegs || openIntakes || pendingHandovers || openCases) {
            throw conflict("HUB_HAS_OPEN_OPERATIONS", "Resolve or reassign all active delivery legs, hub intakes, pending handovers and open operational cases before closing this hub.");
          }
        }
        if (status === "ACTIVE") {
          const boundary = validateServiceZoneBoundary(current.serviceZone?.boundaryGeoJson);
          if (!boundary.valid) {
            throw conflict("HUB_SERVICE_ZONE_BOUNDARY_INVALID", "A hub can only be activated when its current service-zone boundary is valid.");
          }
          const hubLocation = classifyPointInValidatedServiceZoneBoundary(
            current.serviceZone.boundaryGeoJson, [Number(current.longitude), Number(current.latitude)],
          );
          if (hubLocation !== "inside" && hubLocation !== "boundary") {
            throw conflict("HUB_OUTSIDE_SERVICE_ZONE_BOUNDARY", "The hub coordinates must fall inside the current service-zone boundary before activation.");
          }
          if (current.partnerId && (
            current.partner?.status !== "ACTIVE" ||
            current.partner?.verificationStatus !== "VERIFIED"
          )) {
            throw conflict("HUB_PARTNER_NOT_OPERATIONAL", "A partner-owned hub can only be activated when its owning transport partner is active and verified.");
          }
          const activeManagers = await tx.hubPointOperator.count({
            where: { hubPointId: id, isActive: true, role: "MANAGER", user: { status: "ACTIVE", emailVerifiedAt: { not: null } } },
          });
          if (!activeManagers) {
            throw conflict("HUB_MANAGER_REQUIRED", "An active hub must have at least one active, verified manager membership.");
          }
          const now = clock();
          const availability = current.serviceZone.availability.find(item =>
            item.serviceType === PARCEL_SERVICE && item.isEnabled &&
            (!item.startsAt || item.startsAt <= now) && (!item.endsAt || item.endsAt >= now));
          if (!current.serviceZone.isActive || !current.serviceZone.state.isActive ||
            !current.serviceZone.state.country.isActive || !availability) {
            throw conflict("HUB_ZONE_UNAVAILABLE", "The hub's service zone and parcel-delivery availability must be active before the hub can be activated.");
          }
          if (!hasOperationalDetails(current)) {
            throw conflict("HUB_OPERATIONAL_DETAILS_REQUIRED", "Before activation, provide verified operator details, valid opening hours for all weekdays, accepted parcel types, and a valid capacity configuration.");
          }
        }
        const updated = await tx.hubPoint.update({ where: { id }, data: { status } });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "HUB_POINT", entityId: id, action: "HUB_STATUS_UPDATED", reason,
          before: { status: current.status }, after: { status: updated.status },
        });
        return updated;
      });
    },
  };
}
