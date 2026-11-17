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
 * Parcel activation is assessed against records loaded through the transaction-
 * bound repository. Other service types remain outside this activation gate
 * until their customer and operational readiness contracts are complete.
 */
export async function assessParcelZoneActivationReadiness({ repository, zone, now }) {
  const [candidates, globalPricingRules] = await Promise.all([
    repository.findActivationCandidates({ zoneId: zone.id, now }),
    repository.listEffectiveGlobalPricingRules({ now }),
  ]);
  const persistedCandidate = candidates.find(item => item.id === zone.id);
  const candidate = {
    ...(persistedCandidate ?? {}),
    ...zone,
    availability: persistedCandidate?.availability ?? zone.availability ?? [],
    pricingRules: persistedCandidate?.pricingRules ?? [],
  };
  const serviceType = "PARCEL_DELIVERY";
  const availability = candidate.availability?.find(item => item.serviceType === serviceType) ?? null;
  const localPricing = candidate.pricingRules?.some(item => item.serviceType === serviceType) ?? false;
  const globalPricing = globalPricingRules.some(item => item.serviceType === serviceType);
  const availabilityEffective = availabilityIsEffective(availability, now);
  const pricingConfigured = localPricing || globalPricing;
  const boundaryResult = candidate.boundaryGeoJson == null
    ? { valid: false, issues: ["A service-zone boundary has not been configured."] }
    : validateServiceZoneBoundary(candidate.boundaryGeoJson);
  const blockers = [];

  if (!candidate.state?.isActive || !candidate.state?.country?.isActive) blockers.push("GEOGRAPHY_INACTIVE");
  if (candidate.boundaryGeoJson == null) blockers.push("BOUNDARY_MISSING");
  else if (!boundaryResult.valid) blockers.push("BOUNDARY_INVALID");
  if (!availabilityEffective) blockers.push("SERVICE_AVAILABILITY_INACTIVE");
  if (!pricingConfigured) blockers.push("PRICING_UNAVAILABLE");

  if (boundaryResult.valid && availabilityEffective) {
    for (const other of candidates) {
      if (other.id === candidate.id || !other.isActive) continue;
      if (!availabilityIsEffective(other.availability?.find(item => item.serviceType === serviceType), now)) continue;
      if (other.boundaryGeoJson == null || !validateServiceZoneBoundary(other.boundaryGeoJson).valid) continue;
      if (serviceZoneBoundariesOverlapValidated(candidate.boundaryGeoJson, other.boundaryGeoJson)) {
        blockers.push("ACTIVE_ZONE_BOUNDARY_OVERLAP");
        break;
      }
    }
  }

  return {
    ready: blockers.length === 0,
    serviceType,
    assessedAt: now,
    boundaryStatus: candidate.boundaryGeoJson == null ? "MISSING" : boundaryResult.valid ? "VALID" : "INVALID",
    availabilityEffective,
    pricingConfigured,
    blockers,
  };
}
