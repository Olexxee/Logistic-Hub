import { listServiceZonesQuerySchema } from "./service-zones.schemas.js";
import { activeServiceAvailabilityWhere } from "./service-availability.js";

export function createServiceZonesService({ prismaClient, clock = () => new Date() }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    async listActive(query) {
      const filters = listServiceZonesQuerySchema.parse(query);
      const now = clock();
      const activeAvailability = activeServiceAvailabilityWhere(now);

      const where = {
        isActive: true,
        state: {
          isActive: true,
          country: { isActive: true, code: filters.countryCode },
          ...(filters.stateCode ? { code: filters.stateCode } : {}),
          ...(filters.lgaCode ? { lgas: { some: { code: filters.lgaCode } } } : {}),
        },
        availability: {
          some: {
            ...activeAvailability,
            ...(filters.serviceType ? { serviceType: filters.serviceType } : {}),
          },
        },
      };

      const zones = await prismaClient.serviceZone.findMany({
        where,
        orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
        select: {
          id: true,
          code: true,
          name: true,
          lgaId: true,
          coverageScope: true,
          lga: { select: { code: true, name: true } },
          state: { select: { id: true, code: true, name: true, lgas: { orderBy: { name: "asc" }, select: { id: true, code: true, name: true } }, country: { select: { code: true, name: true } } } },
          availability: {
            where: activeAvailability,
            orderBy: { serviceType: "asc" },
            select: { serviceType: true, isEnabled: true, startsAt: true, endsAt: true },
          },
        },
      });

      if (zones.length === 0) return [];

      const zonesByState = new Map();
      for (const zone of zones) {
        const group = zonesByState.get(zone.state.id) ?? [];
        group.push(zone);
        zonesByState.set(zone.state.id, group);
      }
      const eligibleZones = [...zonesByState.values()].flatMap(group => {
        if (group.length === 1) return group.map(zone => ({ ...zone, _stateWideOperational: true }));
        const stateWide = group.filter(zone => !zone.lga?.id && !zone.lgaId && zone.coverageScope !== "SELECTED_LGAS");
        if (stateWide.length === 1) return stateWide;
        if (stateWide.length > 1) return group.map(zone => ({ ...zone, _legacyPolygonScoped: true }));
        // Transitional compatibility: retain existing LGA-specific zones until
        // their IDs and dependent records have been reconciled into a State zone.
        return group;
      });

      const serviceTypes = [...new Set(
        eligibleZones.flatMap((zone) => zone.availability.map((item) => item.serviceType))
      )];
      // Parcel delivery is priced per directed service-zone corridor through
      // PlatformRouteAvailability + PlatformRouteRate, not legacy PricingRule.
      const legacyPricedServiceTypes = serviceTypes.filter((serviceType) => serviceType !== "PARCEL_DELIVERY");
      const zoneIds = eligibleZones.map((zone) => zone.id);
      const pricingRules = legacyPricedServiceTypes.length === 0
        ? []
        : await prismaClient.pricingRule.findMany({
            where: {
              isActive: true,
              serviceType: { in: legacyPricedServiceTypes },
              effectiveFrom: { lte: now },
              AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] }],
              OR: [{ serviceZoneId: { in: zoneIds } }, { serviceZoneId: null }],
            },
            select: { serviceZoneId: true, serviceType: true },
          });

      const pricedServices = new Set(
        pricingRules.map((rule) => `${rule.serviceZoneId ?? "*"}:${rule.serviceType}`)
      );

      return eligibleZones
        .map((zone) => ({
          id: zone.id,
          code: zone.code,
          name: zone.name,
          country: zone.state.country,
          state: { code: zone.state.code, name: zone.state.name },
          lga: zone.lga ?? null,
          lgas: zone.state.lgas,
          legacyLgaScoped: Boolean(zone.lgaId || zone.coverageScope === "SELECTED_LGAS"),
          stateWideOperational: Boolean(zone._stateWideOperational || (!zone.lgaId && zone.coverageScope !== "SELECTED_LGAS")),
          legacyPolygonScoped: Boolean(zone._legacyPolygonScoped),
          services: zone.availability
            .filter((item) =>
              (!filters.serviceType || item.serviceType === filters.serviceType) &&
              (item.serviceType === "PARCEL_DELIVERY" ||
                pricedServices.has(`${zone.id}:${item.serviceType}`) ||
                pricedServices.has(`*:${item.serviceType}`))
            )
            .map((item) => ({
              serviceType: item.serviceType,
              available: true,
              startsAt: item.startsAt?.toISOString() ?? null,
              endsAt: item.endsAt?.toISOString() ?? null,
            })),
        }))
        .filter((zone) => zone.services.length > 0);
    },
  };
}
