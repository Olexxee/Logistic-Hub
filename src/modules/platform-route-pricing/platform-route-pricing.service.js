import { writeOperationalAuditEvent } from "../../shared/audit/operational-audit.js";
import { ConflictError, NotFoundError } from "../../shared/http/app-error.js";
import { isCanonicalPlatformRouteWeightBand } from "./platform-route-weight-bands.js";
import { validateServiceZoneBoundary, serviceZoneBoundariesOverlapValidated } from "../geography/geojson-boundary.js";
import { isServiceAvailabilityEffective, activeServiceAvailabilityWhere } from "../geography/service-availability.js";
import { isPermittedNestedServiceZoneOverlap } from "../geography/service-zone-resolution.js";

const effective = isServiceAvailabilityEffective;
const view = value => ({
  ...value,
  customerTransportChargeMinor: value.customerTransportChargeMinor.toString(),
  platformChargeMinor: value.platformChargeMinor.toString(),
  driverPayoutMinor: value.driverPayoutMinor.toString(),
});

function locatorWhere(input) {
  return input.geographicCorridorId
    ? { geographicCorridorId_serviceType: { geographicCorridorId: input.geographicCorridorId, serviceType: input.serviceType } }
    : {
      originServiceZoneId_destinationServiceZoneId_serviceType: {
        originServiceZoneId: input.originServiceZoneId,
        destinationServiceZoneId: input.destinationServiceZoneId,
        serviceType: input.serviceType,
      },
    };
}

function locatorData(input) {
  return input.geographicCorridorId
    ? {
      geographicCorridorId: input.geographicCorridorId,
      originServiceZoneId: null,
      destinationServiceZoneId: null,
      serviceType: input.serviceType,
    }
    : {
      geographicCorridorId: null,
      originServiceZoneId: input.originServiceZoneId,
      destinationServiceZoneId: input.destinationServiceZoneId,
      serviceType: input.serviceType,
    };
}

async function assertCanonicalCorridor(tx, corridorId, serviceType) {
  const corridor = await tx.geographicCorridor.findUnique({
    where: { id: corridorId },
    select: { id: true, serviceType: true },
  });
  if (!corridor) throw new NotFoundError("Geographic corridor not found.", "GEOGRAPHIC_CORRIDOR_NOT_FOUND");
  if (corridor.serviceType !== serviceType) {
    throw new ConflictError("The geographic corridor service type does not match this tariff.", "GEOGRAPHIC_CORRIDOR_SERVICE_TYPE_MISMATCH");
  }
  return corridor;
}

async function assertLegacyZones(tx, input, { requireBoundary = false } = {}) {
  const zones = await tx.serviceZone.findMany({
    where: { id: { in: [input.originServiceZoneId, input.destinationServiceZoneId] } },
    select: { id: true, boundaryGeoJson: true },
  });
  if (zones.length !== 2) throw new NotFoundError("One or both service zones were not found.", "SERVICE_ZONE_NOT_FOUND");
  if (requireBoundary && zones.some(zone => !validateServiceZoneBoundary(zone.boundaryGeoJson).valid)) {
    throw new ConflictError("Draft tariffs require valid saved boundaries for both endpoint zones.", "SERVICE_ZONE_BOUNDARY_INVALID");
  }
  return zones;
}

export function createPlatformRoutePricingService({ prismaClient, clock = () => new Date() }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    async list(filters = {}) {
      const rows = await prismaClient.platformRouteRate.findMany({
        where: {
          ...(filters.originServiceZoneId ? { originServiceZoneId: filters.originServiceZoneId } : {}),
          ...(filters.destinationServiceZoneId ? { destinationServiceZoneId: filters.destinationServiceZoneId } : {}),
          ...(filters.geographicCorridorId ? { geographicCorridorId: filters.geographicCorridorId } : {}),
          ...(filters.status ? { status: filters.status } : {}),
        },
        include: {
          originServiceZone: { select: { id: true, code: true, name: true } },
          destinationServiceZone: { select: { id: true, code: true, name: true } },
          geographicCorridor: {
            include: {
              originEndpoint: { select: { id: true, scope: true, stateId: true, lgaId: true } },
              destinationEndpoint: { select: { id: true, scope: true, stateId: true, lgaId: true } },
            },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      });
      return rows.map(row => ({
        ...view(row),
        origin: row.originServiceZone,
        destination: row.destinationServiceZone,
        corridor: row.geographicCorridor,
      }));
    },

    async listAvailability(filters = {}) {
      const rows = await prismaClient.platformRouteAvailability.findMany({
        where: {
          ...(filters.originServiceZoneId ? { originServiceZoneId: filters.originServiceZoneId } : {}),
          ...(filters.destinationServiceZoneId ? { destinationServiceZoneId: filters.destinationServiceZoneId } : {}),
          ...(filters.geographicCorridorId ? { geographicCorridorId: filters.geographicCorridorId } : {}),
          ...(filters.serviceType ? { serviceType: filters.serviceType } : {}),
        },
        include: {
          originServiceZone: { select: { id: true, code: true, name: true } },
          destinationServiceZone: { select: { id: true, code: true, name: true } },
          geographicCorridor: {
            include: {
              originEndpoint: { select: { id: true, scope: true, stateId: true, lgaId: true } },
              destinationEndpoint: { select: { id: true, scope: true, stateId: true, lgaId: true } },
            },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      });
      return rows.map(row => ({
        ...row,
        origin: row.originServiceZone,
        destination: row.destinationServiceZone,
        corridor: row.geographicCorridor,
      }));
    },

    async setAvailability(input, actorUserId) {
      return prismaClient.$transaction(async tx => {
        const now = clock();
        if (input.geographicCorridorId) {
          await assertCanonicalCorridor(tx, input.geographicCorridorId, input.serviceType);
        } else {
          const zones = await tx.serviceZone.findMany({
            where: { id: { in: [input.originServiceZoneId, input.destinationServiceZoneId] } },
            select: {
              id: true, stateId: true, lgaId: true, isActive: true, boundaryGeoJson: true,
              state: { select: { id: true, isActive: true, country: { select: { isActive: true } } } },
              availability: { where: { serviceType: input.serviceType }, select: { isEnabled: true, startsAt: true, endsAt: true } },
            },
          });
          if (zones.length !== 2) throw new NotFoundError("One or both service zones were not found.", "SERVICE_ZONE_NOT_FOUND");
          if (input.isEnabled && zones.some(zone =>
            !zone.isActive || !zone.state.isActive || !zone.state.country.isActive
            || !validateServiceZoneBoundary(zone.boundaryGeoJson).valid
            || !effective(zone.availability[0], now)
          )) {
            throw new ConflictError("Both endpoint zones must be active, have valid saved boundaries and have effective service availability.", "ENDPOINT_ZONE_UNAVAILABLE");
          }
          if (input.isEnabled) {
            const otherZones = await tx.serviceZone.findMany({
              where: {
                id: { notIn: [input.originServiceZoneId, input.destinationServiceZoneId] },
                isActive: true,
                state: { isActive: true, country: { isActive: true } },
                availability: { some: activeServiceAvailabilityWhere(now, input.serviceType) },
              },
              select: { id: true, code: true, stateId: true, lgaId: true, boundaryGeoJson: true, state: { select: { id: true } } },
            });
            const activeZones = [...zones, ...otherZones];
            for (const endpoint of zones) {
              for (const candidate of activeZones) {
                if (candidate.id === endpoint.id || !candidate.boundaryGeoJson || !validateServiceZoneBoundary(candidate.boundaryGeoJson).valid) continue;
                if (
                  serviceZoneBoundariesOverlapValidated(endpoint.boundaryGeoJson, candidate.boundaryGeoJson)
                  && !isPermittedNestedServiceZoneOverlap(endpoint, candidate, input.serviceType)
                ) {
                  throw new ConflictError("A route endpoint overlaps another active service zone for this service. Resolve the boundary conflict before enabling the corridor.", "ACTIVE_ZONE_BOUNDARY_OVERLAP");
                }
              }
            }
          }
        }

        const locator = locatorData(input);
        const where = locatorWhere(input);
        const before = await tx.platformRouteAvailability.findUnique({ where });
        const after = await tx.platformRouteAvailability.upsert({
          where,
          create: { ...locator, isEnabled: input.isEnabled, startsAt: input.startsAt ?? null, endsAt: input.endsAt ?? null },
          update: { isEnabled: input.isEnabled, startsAt: input.startsAt ?? null, endsAt: input.endsAt ?? null },
        });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "PLATFORM_ROUTE_AVAILABILITY", entityId: after.id,
          action: "PLATFORM_ROUTE_AVAILABILITY_UPDATED", reason: input.reason, before, after,
        });
        return after;
      }, { isolationLevel: "Serializable", maxWait: 5000, timeout: 15000 });
    },

    async create(input, actorUserId) {
      const { reason, ...data } = input;
      return prismaClient.$transaction(async tx => {
        if (data.geographicCorridorId) await assertCanonicalCorridor(tx, data.geographicCorridorId, data.serviceType);
        else await assertLegacyZones(tx, data, { requireBoundary: true });

        const locator = locatorData(data);
        const last = await tx.platformRouteRate.findFirst({
          where: {
            ...locator,
            parcelCategory: data.parcelCategory,
            currency: data.currency,
          },
          orderBy: { version: "desc" },
          select: { version: true },
        });
        const rate = await tx.platformRouteRate.create({
          data: {
            ...data,
            ...locator,
            customerTransportChargeMinor: BigInt(data.customerTransportChargeMinor),
            platformChargeMinor: BigInt(data.platformChargeMinor),
            driverPayoutMinor: BigInt(data.driverPayoutMinor),
            version: (last?.version ?? 0) + 1,
            createdByUserId: actorUserId,
          },
        });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "PLATFORM_ROUTE_RATE", entityId: rate.id,
          action: "PLATFORM_ROUTE_RATE_CREATED", reason, after: view(rate),
        });
        return view(rate);
      }, { isolationLevel: "Serializable" });
    },

    async updateDraft(id, input, actorUserId) {
      const { reason, ...data } = input;
      return prismaClient.$transaction(async tx => {
        const current = await tx.platformRouteRate.findUnique({ where: { id } });
        if (!current) throw new NotFoundError("Platform route rate not found.", "PLATFORM_ROUTE_RATE_NOT_FOUND");
        if (current.status !== "DRAFT") {
          throw new ConflictError("Only draft route rates can be edited. Published and retired tariffs are immutable; create a new version instead.", "PLATFORM_ROUTE_RATE_NOT_DRAFT");
        }
        if (data.geographicCorridorId) await assertCanonicalCorridor(tx, data.geographicCorridorId, data.serviceType);
        else await assertLegacyZones(tx, data, { requireBoundary: true });

        const locator = locatorData(data);
        const currentLocatorKey = current.geographicCorridorId
          ? `CORRIDOR:${current.geographicCorridorId}`
          : `ZONE:${current.originServiceZoneId}:${current.destinationServiceZoneId}`;
        const nextLocatorKey = data.geographicCorridorId
          ? `CORRIDOR:${data.geographicCorridorId}`
          : `ZONE:${data.originServiceZoneId}:${data.destinationServiceZoneId}`;
        const identityChanged = currentLocatorKey !== nextLocatorKey
          || current.serviceType !== data.serviceType
          || current.parcelCategory !== data.parcelCategory
          || current.currency !== data.currency;
        let version = current.version;
        if (identityChanged) {
          const last = await tx.platformRouteRate.findFirst({
            where: {
              ...locator,
              parcelCategory: data.parcelCategory,
              currency: data.currency,
              id: { not: id },
            },
            orderBy: { version: "desc" },
            select: { version: true },
          });
          version = (last?.version ?? 0) + 1;
        }
        const before = view(current);
        const updated = await tx.platformRouteRate.update({
          where: { id },
          data: {
            ...data,
            ...locator,
            customerTransportChargeMinor: BigInt(data.customerTransportChargeMinor),
            platformChargeMinor: BigInt(data.platformChargeMinor),
            driverPayoutMinor: BigInt(data.driverPayoutMinor),
            version,
          },
        });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "PLATFORM_ROUTE_RATE", entityId: id,
          action: "PLATFORM_ROUTE_RATE_DRAFT_UPDATED", reason, before, after: view(updated),
        });
        return view(updated);
      }, { isolationLevel: "Serializable", maxWait: 5000, timeout: 15000 });
    },

    async publish(id, actorUserId, reason) {
      return prismaClient.$transaction(async tx => {
        const rate = await tx.platformRouteRate.findUnique({ where: { id } });
        if (!rate) throw new NotFoundError("Platform route rate not found.", "PLATFORM_ROUTE_RATE_NOT_FOUND");
        if (rate.status !== "DRAFT") throw new ConflictError("Only draft route rates can be published.", "PLATFORM_ROUTE_RATE_NOT_DRAFT");
        if (!isCanonicalPlatformRouteWeightBand(rate.minWeightGrams, rate.maxWeightGrams)) {
          throw new ConflictError("This draft does not use one of the seven supported platform weight bands and cannot be published.", "PLATFORM_ROUTE_RATE_WEIGHT_BAND_INVALID");
        }

        const now = clock();
        if (rate.effectiveFrom > now || (rate.effectiveUntil && rate.effectiveUntil <= now)) {
          throw new ConflictError("Rate is outside its effective window.", "PLATFORM_ROUTE_RATE_OUTSIDE_EFFECTIVE_DATES");
        }

        const route = rate.geographicCorridorId
          ? await tx.platformRouteAvailability.findUnique({
            where: { geographicCorridorId_serviceType: { geographicCorridorId: rate.geographicCorridorId, serviceType: rate.serviceType } },
          })
          : await tx.platformRouteAvailability.findUnique({
            where: {
              originServiceZoneId_destinationServiceZoneId_serviceType: {
                originServiceZoneId: rate.originServiceZoneId,
                destinationServiceZoneId: rate.destinationServiceZoneId,
                serviceType: rate.serviceType,
              },
            },
          });
        if (!effective(route, now)) {
          throw new ConflictError("Explicit route availability must be enabled before publishing a tariff.", "PLATFORM_ROUTE_NOT_ENABLED");
        }

        if (rate.geographicCorridorId) {
          const corridor = await tx.geographicCorridor.findUnique({ where: { id: rate.geographicCorridorId } });
          if (!corridor || corridor.serviceType !== rate.serviceType || !corridor.isEnabled
            || (corridor.startsAt && corridor.startsAt > now) || (corridor.endsAt && corridor.endsAt <= now)) {
            throw new ConflictError("The canonical geographic corridor must be enabled and effective before publishing its tariff.", "GEOGRAPHIC_CORRIDOR_NOT_ENABLED");
          }
        } else {
          const zones = await tx.serviceZone.findMany({
            where: {
              id: { in: [rate.originServiceZoneId, rate.destinationServiceZoneId] },
              isActive: true,
              state: { isActive: true, country: { isActive: true } },
              availability: { some: { serviceType: rate.serviceType, isEnabled: true, AND: [
                { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
                { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
              ] } },
            },
            select: { id: true, boundaryGeoJson: true },
          });
          if (zones.length !== 2 || zones.some(zone => !validateServiceZoneBoundary(zone.boundaryGeoJson).valid)) {
            throw new ConflictError("Both endpoint zones must remain active, have valid saved boundaries and remain serviceable.", "ENDPOINT_ZONE_UNAVAILABLE");
          }
        }

        const locatorFilter = rate.geographicCorridorId
          ? { geographicCorridorId: rate.geographicCorridorId }
          : { originServiceZoneId: rate.originServiceZoneId, destinationServiceZoneId: rate.destinationServiceZoneId };
        const overlap = await tx.platformRouteRate.findFirst({
          where: {
            id: { not: id },
            ...locatorFilter,
            serviceType: rate.serviceType,
            parcelCategory: rate.parcelCategory,
            currency: rate.currency,
            status: "ACTIVE",
            minWeightGrams: { lte: rate.maxWeightGrams ?? 2147483647 },
            OR: [{ maxWeightGrams: null }, { maxWeightGrams: { gte: rate.minWeightGrams } }],
            effectiveFrom: { lt: rate.effectiveUntil ?? new Date("9999-12-31T00:00:00.000Z") },
            AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: rate.effectiveFrom } }] }],
          },
        });
        if (overlap) {
          throw new ConflictError("An active rate overlaps this route, package category, weight band and effective period.", "PLATFORM_ROUTE_RATE_OVERLAP");
        }

        const updated = await tx.platformRouteRate.update({ where: { id }, data: { status: "ACTIVE", publishedAt: now } });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "PLATFORM_ROUTE_RATE", entityId: id,
          action: "PLATFORM_ROUTE_RATE_PUBLISHED", reason, before: view(rate), after: view(updated),
        });
        return view(updated);
      }, { isolationLevel: "Serializable" });
    },

    async retire(id, actorUserId, reason) {
      return prismaClient.$transaction(async tx => {
        const old = await tx.platformRouteRate.findUnique({ where: { id } });
        if (!old) throw new NotFoundError("Platform route rate not found.", "PLATFORM_ROUTE_RATE_NOT_FOUND");
        if (old.status !== "ACTIVE") throw new ConflictError("Only active rates can be retired.", "PLATFORM_ROUTE_RATE_NOT_ACTIVE");
        const updated = await tx.platformRouteRate.update({ where: { id }, data: { status: "RETIRED" } });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "PLATFORM_ROUTE_RATE", entityId: id,
          action: "PLATFORM_ROUTE_RATE_RETIRED", reason, before: view(old), after: view(updated),
        });
        return view(updated);
      });
    },
  };
}
