import { validateServiceZoneBoundary, serviceZoneBoundariesOverlapValidated } from "./geojson-boundary.js";

const PRICE_REQUIRED_SERVICE_TYPES = new Set([
  "PARCEL_DELIVERY",
  "PASSENGER_RIDE",
  "BUSINESS_LOGISTICS",
]);

function isEffective(value, now) {
  return Boolean(value?.isEnabled && (!value.startsAt || value.startsAt <= now) && (!value.endsAt || value.endsAt >= now));
}

function hasEffectivePricing(zone, serviceType, globalPricingRules) {
  return zone.pricingRules.some(rule => rule.serviceType === serviceType) ||
    globalPricingRules.some(rule => rule.serviceType === serviceType);
}

/**
 * Re-evaluates activation prerequisites from transaction-scoped records.
 * Driver coverage is deliberately reported separately: configuration records
 * are not proof that a live, eligible driver is available.
 */
export function assessServiceZoneActivation({ zone, activeZones, globalPricingRules, now }) {
  const blockers = [];
  const boundary = zone.boundaryGeoJson == null
    ? { valid: false, issues: ["A service-zone boundary has not been configured."] }
    : validateServiceZoneBoundary(zone.boundaryGeoJson);
  const geographyActive = Boolean(zone.state?.isActive && zone.state?.country?.isActive);

  if (!geographyActive) blockers.push("GEOGRAPHY_INACTIVE");
  if (!boundary.valid) blockers.push(zone.boundaryGeoJson == null ? "BOUNDARY_MISSING" : "BOUNDARY_INVALID");

  const effectiveAvailability = zone.availability.filter(item => isEffective(item, now));
  if (effectiveAvailability.length === 0) blockers.push("SERVICE_AVAILABILITY_INACTIVE");

  const eligibleServiceTypes = [];
  for (const availability of effectiveAvailability) {
    if (PRICE_REQUIRED_SERVICE_TYPES.has(availability.serviceType) &&
        !hasEffectivePricing(zone, availability.serviceType, globalPricingRules)) {
      blockers.push(`PRICING_UNAVAILABLE:${availability.serviceType}`);
      continue;
    }
    eligibleServiceTypes.push(availability.serviceType);
  }

  if (boundary.valid && geographyActive && eligibleServiceTypes.length > 0) {
    const overlappingZone = activeZones.find(other => {
      if (other.id === zone.id || !other.state?.isActive || !other.state?.country?.isActive) return false;
      const otherBoundary = other.boundaryGeoJson == null ? null : validateServiceZoneBoundary(other.boundaryGeoJson);
      if (!otherBoundary?.valid) return false;
      const otherServices = new Set(other.availability.filter(item => isEffective(item, now)).map(item => item.serviceType));
      return eligibleServiceTypes.some(serviceType => otherServices.has(serviceType)) &&
        serviceZoneBoundariesOverlapValidated(zone.boundaryGeoJson, other.boundaryGeoJson);
    });
    if (overlappingZone) blockers.push("ACTIVE_ZONE_BOUNDARY_OVERLAP");
  }

  return {
    allowed: blockers.length === 0,
    blockers: [...new Set(blockers)],
    eligibleServiceTypes,
    boundary: { status: boundary.valid ? "VALID" : zone.boundaryGeoJson == null ? "MISSING" : "INVALID", issues: boundary.issues },
    geographyActive,
    assessedAt: now,
  };
}
