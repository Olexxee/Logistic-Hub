import { validateServiceZoneBoundary, serviceZoneBoundariesOverlapValidated } from "./geojson-boundary.js";

function availabilityIsEffective(value, now) {
  return Boolean(
    value?.isEnabled &&
    (!value.startsAt || value.startsAt <= now) &&
    (!value.endsAt || value.endsAt >= now),
  );
}

function effectivePricingWhere(serviceType, now) {
  return {
    serviceType,
    isActive: true,
    effectiveFrom: { lte: now },
    AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gte: now } }] }],
  };
}

/**
 * Activation is a parcel-delivery gate until other service types have their
 * own complete customer booking and operational readiness contracts.
 * Run inside the caller's serializable transaction so readiness and activation
 * are evaluated against the same database snapshot.
 */
export async function assessParcelZoneActivationReadiness({ tx, zone, now }) {
  const serviceType = "PARCEL_DELIVERY";
  const [availability, localPricing, globalPricing, activeZones] = await Promise.all([
    tx.serviceAvailability.findUnique({
      where: { serviceZoneId_serviceType: { serviceZoneId: zone.id, serviceType } },
      select: { isEnabled: true, startsAt: true, endsAt: true },
    }),
    tx.pricingRule.findFirst({
      where: { ...effectivePricingWhere(serviceType, now), serviceZoneId: zone.id },
      select: { id: true },
    }),
    tx.pricingRule.findFirst({
      where: { ...effectivePricingWhere(serviceType, now), serviceZoneId: null },
      select: { id: true },
    }),
    tx.serviceZone.findMany({
      where: {
        isActive: true,
        id: { not: zone.id },
        state: { isActive: true, country: { isActive: true } },
      },
      select: { id: true, boundaryGeoJson: true, availability: { where: { serviceType }, select: { isEnabled: true, startsAt: true, endsAt: true } } },
    }),
  ]);

  const boundaryResult = zone.boundaryGeoJson == null
    ? { valid: false, issues: ["A service-zone boundary has not been configured."] }
    : validateServiceZoneBoundary(zone.boundaryGeoJson);
  const availabilityEffective = availabilityIsEffective(availability, now);
  const pricingConfigured = Boolean(localPricing || globalPricing);
  const blockers = [];

  if (!zone.state?.isActive || !zone.state?.country?.isActive) blockers.push("GEOGRAPHY_INACTIVE");
  if (zone.boundaryGeoJson == null) blockers.push("BOUNDARY_MISSING");
  else if (!boundaryResult.valid) blockers.push("BOUNDARY_INVALID");
  if (!availabilityEffective) blockers.push("SERVICE_AVAILABILITY_INACTIVE");
  if (!pricingConfigured) blockers.push("PRICING_UNAVAILABLE");

  if (boundaryResult.valid) {
    for (const other of activeZones) {
      if (!availabilityIsEffective(other.availability[0], now)) continue;
      if (other.boundaryGeoJson == null || !validateServiceZoneBoundary(other.boundaryGeoJson).valid) continue;
      if (serviceZoneBoundariesOverlapValidated(zone.boundaryGeoJson, other.boundaryGeoJson)) {
        blockers.push("ACTIVE_ZONE_BOUNDARY_OVERLAP");
        break;
      }
    }
  }

  return {
    ready: blockers.length === 0,
    serviceType,
    assessedAt: now,
    boundaryStatus: zone.boundaryGeoJson == null ? "MISSING" : boundaryResult.valid ? "VALID" : "INVALID",
    availabilityEffective,
    pricingConfigured,
    blockers,
  };
}
