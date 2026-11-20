import { listServiceZonesQuerySchema } from "./service-zones.schemas.js";
import { validateServiceZoneBoundary } from "./geojson-boundary.js";

export function createServiceZonesService({ prismaClient, clock = () => new Date() }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    async listActive(query) {
      const filters = listServiceZonesQuerySchema.parse(query);
      const now = clock();
      const activeAvailability = {
        isEnabled: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
        ],
      };

      const where = {
        isActive: true,
        state: {
          isActive: true,
          country: { isActive: true, code: filters.countryCode },
          ...(filters.stateCode ? { code: filters.stateCode } : {}),
        },
        availability: {
          some: {
            ...activeAvailability,
            ...(filters.serviceType ? { serviceType: filters.serviceType } : {}),
          },
        },
        ...(filters.lgaCode ? { lga: { is: { code: filters.lgaCode } } } : {}),
      };

      const zones = await prismaClient.serviceZone.findMany({
        where,
        orderBy: [{ state: { name: "asc" } }, { name: "asc" }],
        select: {
          id: true,
          code: true,
          name: true,
          boundaryGeoJson: true,
          state: { select: { code: true, name: true, country: { select: { code: true, name: true } } } },
          lga: { select: { code: true, name: true } },
          availability: {
            where: activeAvailability,
            orderBy: { serviceType: "asc" },
            select: { serviceType: true, isEnabled: true, startsAt: true, endsAt: true },
          },
        },
      });

      if (zones.length === 0) return [];

      const eligibleZones = zones.filter((zone) =>
        validateServiceZoneBoundary(zone.boundaryGeoJson).valid
      );
      if (eligibleZones.length === 0) return [];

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
          lga: zone.lga,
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
