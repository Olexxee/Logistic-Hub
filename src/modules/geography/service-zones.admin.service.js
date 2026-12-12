import { createServiceZonesAdminRepository } from "./service-zones.admin.repository.js";
import { writeOperationalAuditEvent } from "../../shared/audit/operational-audit.js";
import {
  validateServiceZoneBoundary,
  serviceZoneBoundariesOverlapValidated,
  serviceZoneBoundaryContainsValidated,
  serviceZoneBoundaryContainedByUnionValidated,
} from "./geojson-boundary.js";
import { prepareNigeriaAdministrativeBoundaries } from "./nigeria-administrative-coordinate-resolution.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";
import { isServiceAvailabilityEffective } from "./service-availability.js";
import { isPermittedNestedServiceZoneOverlap } from "./service-zone-resolution.js";

const SERVICE_TYPES = ["PARCEL_DELIVERY", "PASSENGER_RIDE", "HUB_POINT", "BUSINESS_LOGISTICS"];

function conflict(code, message) { const error = new Error(message); error.statusCode = 409; error.code = code; return error; }
function snapshot(value) { return value ? { id: value.id, stateId: value.stateId, lgaId: value.lgaId, coverageScope: value.coverageScope ?? (value.lgaId ? "SELECTED_LGAS" : "STATE_WIDE"), lgaIds: (value.lgaAssociations ?? []).map(item => item.lgaId).sort(), code: value.code, name: value.name, isActive: value.isActive, boundaryGeoJson: value.boundaryGeoJson ?? null } : null; }
function normalizeCoverageScope(input, current = null) {
  const changesScope = Object.hasOwn(input, "coverageScope") || Object.hasOwn(input, "lgaIds") || Object.hasOwn(input, "lgaId");
  if (!changesScope && current) return { changesScope: false };
  const lgaIds = Object.hasOwn(input, "lgaIds") ? [...new Set(input.lgaIds)] :
    Object.hasOwn(input, "lgaId") ? (input.lgaId ? [input.lgaId] : []) :
    input.coverageScope === "STATE_WIDE" ? [] :
    (current?.lgaAssociations ?? []).map(item => item.lgaId);
  const coverageScope = input.coverageScope ?? (changesScope
    ? (lgaIds.length ? "SELECTED_LGAS" : "STATE_WIDE")
    : current?.coverageScope ?? (current?.lgaId ? "SELECTED_LGAS" : "STATE_WIDE"));
  if (coverageScope === "SELECTED_LGAS" && !lgaIds.length) throw conflict("SERVICE_ZONE_LGA_ASSOCIATION_REQUIRED", "Select at least one LGA for a selected-LGA service zone.");
  if (coverageScope === "STATE_WIDE" && lgaIds.length) throw conflict("STATE_WIDE_ZONE_CANNOT_SELECT_LGAS", "A State-wide service zone cannot also have selected LGA associations.");
  return { changesScope: true, coverageScope, lgaIds, lgaId: lgaIds.length === 1 ? lgaIds[0] : null };
}
async function assertLgasBelongToState(tx, lgaIds, stateId) {
  if (!lgaIds.length) return;
  const rows = typeof tx.lGA.findMany === "function"
    ? await tx.lGA.findMany({ where: { id: { in: lgaIds }, stateId }, select: { id: true, stateId: true } })
    : await Promise.all(lgaIds.map(id => tx.lGA.findUnique({ where: { id } })));
  if (rows.length !== lgaIds.length || rows.some(row => !row || row.stateId !== stateId)) {
    throw conflict("LGA_STATE_MISMATCH", "Every selected LGA must belong to the service zone's parent State.");
  }
}
async function serializableTransaction(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prismaClient.$transaction(callback, {
        isolationLevel: "Serializable",
        // Boundary validation and overlap checks can be materially slower against
        // remote/pooler-backed PostgreSQL than ordinary metadata updates.
        // Keep the transaction bounded, but do not let Prisma's 5s default expire
        // a valid admin boundary save under normal network latency.
        maxWait: 5_000,
        timeout: 15_000,
      });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}
function availabilityIsEffective(value, now) {
  return isServiceAvailabilityEffective(value, now);
}
function isRouteRateEffective(rate, now) {
  return rate.status === "ACTIVE" &&
    rate.publishedAt != null &&
    new Date(rate.effectiveFrom) <= now &&
    (rate.effectiveUntil == null || new Date(rate.effectiveUntil) >= now);
}
function routeAvailabilityEffective(value, now) {
  return Boolean(value?.isEnabled) &&
    (value.startsAt == null || new Date(value.startsAt) <= now) &&
    (value.endsAt == null || new Date(value.endsAt) >= now);
}
function routePairKey(route) {
  return `${route.originServiceZoneId}:${route.destinationServiceZoneId}`;
}
function assessZoneCorridorPricing(zoneId, rates, availabilities, now) {
  const zoneRates = rates.filter(rate => rate.originServiceZoneId === zoneId || rate.destinationServiceZoneId === zoneId);
  const zoneAvailability = availabilities.filter(route => route.originServiceZoneId === zoneId || route.destinationServiceZoneId === zoneId);
  const effectiveRates = zoneRates.filter(rate => isRouteRateEffective(rate, now));
  const effectiveAvailability = zoneAvailability.filter(route => routeAvailabilityEffective(route, now));
  const pricedPairs = new Set(effectiveRates.map(routePairKey));
  const availablePairs = new Set(effectiveAvailability.map(routePairKey));
  const allPairs = new Set([...zoneRates, ...zoneAvailability].map(routePairKey));
  return {
    totalRateRecords: zoneRates.length,
    draftRateRecords: zoneRates.filter(rate => rate.status === "DRAFT").length,
    retiredRateRecords: zoneRates.filter(rate => rate.status === "RETIRED").length,
    publishedEffectiveRateRecords: effectiveRates.length,
    configuredCorridorCount: allPairs.size,
    corridorsWithEffectivePricing: pricedPairs.size,
    corridorsWithEffectiveAvailability: availablePairs.size,
    availableCorridorsWithoutEffectivePricing: [...availablePairs].filter(key => !pricedPairs.has(key)).length,
    effectiveAvailabilityRecords: effectiveAvailability.length,
    assessedAt: now,
  };
}

async function loadCanonicalAdministrativeBoundaries(repository) {
  const snapshot = await repository.findVerifiedNigeriaAdministrativeBoundarySnapshot();
  if (!snapshot) return { status: "unavailable", reason: "ADMIN_BOUNDARY_VERIFICATION_REQUIRED" };
  return prepareNigeriaAdministrativeBoundaries({
    ...snapshot,
    expectedCanonicalSnapshotKey: `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`,
  });
}

function canonicalAdministrativeContainment(zone, prepared) {
  if (prepared?.status !== "ready") {
    return { valid: false, status: "UNAVAILABLE", reason: prepared?.reason ?? "ADMIN_BOUNDARY_RESOLUTION_UNAVAILABLE" };
  }
  const zoneBoundary = validateServiceZoneBoundary(zone.boundaryGeoJson);
  if (!zoneBoundary.valid) {
    return { valid: false, status: "ZONE_BOUNDARY_INVALID", reason: "SERVICE_ZONE_BOUNDARY_INVALID" };
  }
  const selectedLgas = zone.coverageScope === "SELECTED_LGAS" ? (zone.lgaAssociations ?? []).map(item => item.lga ?? item) : [];
  if (zone.coverageScope === "SELECTED_LGAS") {
    if (selectedLgas.length === 0 && !zone.lgaId) {
      return { valid: false, status: "MAPPING_MISMATCH", reason: "SERVICE_ZONE_LGA_ASSOCIATION_REQUIRED" };
    }
    const selectedLgaIds = [...new Set(selectedLgas.map(item => item.id ?? item.lgaId ?? item.lga?.id))].filter(Boolean);
    const canonicalFeatures = selectedLgaIds.map(lgaId =>
      prepared.lgas.find(item => item.lgaId === lgaId && item.stateId === zone.stateId));
    if (canonicalFeatures.length !== selectedLgaIds.length || canonicalFeatures.some(item => !item)) {
      return { valid: false, status: "MAPPING_MISMATCH", reason: "CANONICAL_LGA_MAPPING_MISMATCH", administrativeLevel: "LGA" };
    }
    const invalidFeature = canonicalFeatures.find(item => !validateServiceZoneBoundary(item.geometry).valid);
    if (invalidFeature) {
      return { valid: false, status: "CANONICAL_BOUNDARY_INVALID", reason: "CANONICAL_LGA_BOUNDARY_INVALID", administrativeLevel: "LGA" };
    }
    const contained = serviceZoneBoundaryContainedByUnionValidated(
      canonicalFeatures.map(item => item.geometry),
      zone.boundaryGeoJson,
    );
    return {
      valid: contained,
      status: contained ? "VALID" : "OUTSIDE_CANONICAL_LGA",
      reason: contained ? null : "SERVICE_ZONE_LGA_BOUNDARY_OUTSIDE_CANONICAL",
      administrativeLevel: "LGA",
      selectedLgaIds,
      operationalMode: prepared.operationalMode ?? "VERIFIED",
    };
  }

  const isLgaSpecific = Boolean(zone.lgaId);
  const canonicalFeature = isLgaSpecific
    ? prepared.lgas.find(item => item.lgaId === zone.lgaId && item.stateId === zone.stateId)
    : prepared.states.find(item => item.stateId === zone.stateId);
  const level = isLgaSpecific ? "LGA" : "STATE";
  if (!canonicalFeature || canonicalFeature.stateId !== zone.stateId) {
    return { valid: false, status: "MAPPING_MISMATCH", reason: `CANONICAL_${level}_MAPPING_MISMATCH` };
  }
  const canonicalBoundary = validateServiceZoneBoundary(canonicalFeature.geometry);
  if (!canonicalBoundary.valid) {
    return { valid: false, status: "CANONICAL_BOUNDARY_INVALID", reason: `CANONICAL_${level}_BOUNDARY_INVALID` };
  }
  const contained = serviceZoneBoundaryContainsValidated(canonicalFeature.geometry, zone.boundaryGeoJson);
  return {
    valid: contained,
    status: contained ? "VALID" : `OUTSIDE_CANONICAL_${level}`,
    reason: contained ? null : (isLgaSpecific
      ? "SERVICE_ZONE_LGA_BOUNDARY_OUTSIDE_CANONICAL"
      : "SERVICE_ZONE_STATE_BOUNDARY_OUTSIDE_CANONICAL"),
    administrativeLevel: level,
    operationalMode: prepared.operationalMode ?? "VERIFIED",
  };
}

async function assertServiceActivationReady({ repository, zone, serviceType, now, availabilityOverride }) {
  const boundary = validateServiceZoneBoundary(zone.boundaryGeoJson);
  if (!boundary.valid) {
    throw conflict(zone.boundaryGeoJson == null ? "BOUNDARY_MISSING" : "BOUNDARY_INVALID",
      zone.boundaryGeoJson == null ? "A valid service-zone boundary must be saved before activation." : "The service-zone boundary is invalid: " + boundary.issues.join(" "));
  }
  const availability = availabilityOverride ?? zone.availability.find(item => item.serviceType === serviceType);
  if (!availabilityIsEffective(availability, now)) {
    throw conflict("SERVICE_AVAILABILITY_INACTIVE", "Enable " + serviceType + " with an effective availability window before activation.");
  }
  // Parcel corridor tariffs are configured independently from geographic zone activation.
  // Other service types retain their existing zone/global PricingRule prerequisite.
  const pricingRules = serviceType === "PARCEL_DELIVERY"
    ? []
    : await repository.findEffectivePricingRules({ serviceZoneId: zone.id, serviceType, now });
  if (serviceType !== "PARCEL_DELIVERY" && pricingRules.length === 0) {
    throw conflict("PRICING_UNAVAILABLE", "No effective pricing is configured for " + serviceType + " in this service zone.");
  }
  const activeZones = await repository.listActiveZonesForService({ excludeZoneId: zone.id, serviceType });
  const canonicalBoundaries = serviceType === "PARCEL_DELIVERY"
    ? await loadCanonicalAdministrativeBoundaries(repository)
    : null;
  if (serviceType === "PARCEL_DELIVERY") {
    const canonical = canonicalAdministrativeContainment(zone, canonicalBoundaries);
    if (!canonical.valid) {
      throw conflict(canonical.reason, canonical.status === "UNAVAILABLE"
        ? "A verified administrative dataset or an explicitly enabled provisional State scope is required before activating a parcel service zone."
        : `The entire parcel service-zone boundary must lie inside its mapped canonical ${canonical.administrativeLevel ?? (zone.lgaId ? "LGA" : "State")} boundary.`);
    }
  }
  const overlappingZones = activeZones.filter(candidate => {
    if (!candidate.state?.isActive || !candidate.state?.country?.isActive) return false;
    const candidateAvailability = candidate.availability[0];
    if (!availabilityIsEffective(candidateAvailability, now) || !candidate.boundaryGeoJson) return false;
    const candidateBoundary = validateServiceZoneBoundary(candidate.boundaryGeoJson);
    return candidateBoundary.valid && serviceZoneBoundariesOverlapValidated(zone.boundaryGeoJson, candidate.boundaryGeoJson);
  });
  const overlappingZone = overlappingZones.find(candidate =>
    !isPermittedNestedServiceZoneOverlap(zone, candidate, serviceType)
  );
  if (overlappingZone) {
    throw conflict("ACTIVE_ZONE_BOUNDARY_OVERLAP", "This boundary overlaps active service zone " + overlappingZone.code + " for " + serviceType + ". Resolve the overlap before activation.");
  }
  // Only permitted nested overlaps need legacy-zone canonical validation.
  // Same-level/cross-State conflicts retain the established overlap error precedence.
  if (serviceType === "PARCEL_DELIVERY") {
    const invalidCanonicalZone = overlappingZones.find(candidate =>
      isPermittedNestedServiceZoneOverlap(zone, candidate, serviceType) &&
      !canonicalAdministrativeContainment(candidate, canonicalBoundaries).valid
    );
    if (invalidCanonicalZone) {
      const code = invalidCanonicalZone.lgaId
        ? "ACTIVE_ZONE_CANONICAL_LGA_INVALID"
        : "ACTIVE_ZONE_CANONICAL_STATE_INVALID";
      throw conflict(code,
        "An overlapping active parcel zone is not contained by its verified canonical administrative boundary. Correct or deactivate " + invalidCanonicalZone.code + " before activation.");
    }
  }
  return {
    serviceType,
    boundaryStatus: "VALID",
    availabilityEffective: true,
    pricingConfigured: serviceType === "PARCEL_DELIVERY" ? null : pricingRules.length > 0,
    pricingConfiguredAtZoneLevel: serviceType === "PARCEL_DELIVERY" ? null : pricingRules.some(rule => rule.serviceZoneId === zone.id),
    corridorTariffRequiredForActivation: false,
    overlappingZoneIds: [],
    ...(serviceType === "PARCEL_DELIVERY" ? {
      canonicalGeographyMode: canonicalBoundaries.operationalMode ?? "VERIFIED",
      ...(canonicalBoundaries.operationalMode === "PROVISIONAL_SCOPED" ? {
        provisionalOperationalScope: canonicalBoundaries.provisionalScopes?.find(scope => scope.stateId === zone.stateId) ?? null,
      } : {}),
      ...(canonicalBoundaries.operationalMode === "REVIEWED_SCOPED" ? {
        scopedOperationalGeography: canonicalBoundaries.operationalScopes?.find(scope => scope.stateId === zone.stateId) ?? null,
      } : {}),
      ...(zone.coverageScope === "SELECTED_LGAS" || zone.lgaId ? {
        canonicalLgaContainment: "VALID",
        canonicalLgaIds: zone.coverageScope === "SELECTED_LGAS"
          ? (zone.lgaAssociations ?? []).map(item => item.lgaId ?? item.lga?.id ?? item.id).filter(Boolean).sort()
          : [zone.lgaId],
        overlapPolicy: "LGA_SPECIFIC_OVERRIDES_STATE_WIDE",
      } : {}),
    } : {}),
  };
}

export function createServiceZonesAdminService({ prismaClient, clock = () => new Date() }) {
  const read = createServiceZonesAdminRepository({ prismaClient });
  async function mutate(actorUserId, callback) {
    return serializableTransaction(prismaClient, async tx => callback(tx, createServiceZonesAdminRepository({ prismaClient: tx })));
  }
  return {
    list: () => read.list(),
    async listRoutePricingOptions(serviceType = "PARCEL_DELIVERY") {
      const now = clock();
      const zones = await read.listRoutePricingOptions({ serviceType });
      return zones.map(zone => {
        const boundary = zone.boundaryGeoJson == null
          ? { status: "MISSING", issues: ["A service-zone boundary has not been configured."] }
          : (() => {
              const result = validateServiceZoneBoundary(zone.boundaryGeoJson);
              return { status: result.valid ? "VALID" : "INVALID", issues: result.issues };
            })();
        const availability = zone.availability[0] ?? null;
        const availabilityEffective = availabilityIsEffective(availability, now);
        const geographyActive = Boolean(zone.state?.isActive && zone.state?.country?.isActive);
        // This endpoint supplies draft tariff selectors, not activation/readiness
        // authorization. Canonical containment is assessed by the readiness and
        // activation paths, so listing draft options must not require a verified snapshot.
        const canonicalContainment = serviceType === "PARCEL_DELIVERY"
          ? { valid: null, status: "NOT_ASSESSED" }
          : { valid: true, status: "NOT_APPLICABLE" };
        return {
          id: zone.id,
          code: zone.code,
          name: zone.name,
          isActive: zone.isActive,
          state: { id: zone.state.id, code: zone.state.code, name: zone.state.name },
          geographyActive,
          boundary,
          canonicalAdministrativeContainment: canonicalContainment,
          canonicalGeographyMode: canonicalContainment.operationalMode ?? null,
          canonicalLgaContainment: zone.coverageScope === "SELECTED_LGAS" || zone.lgaId ? canonicalContainment : { valid: true, status: "NOT_APPLICABLE" },
          parcelAvailabilityEffective: availabilityEffective,
          draftEligible: boundary.status === "VALID",
          routeAvailabilityEligible: Boolean(zone.isActive && geographyActive && boundary.status === "VALID" && canonicalContainment.valid === true && availabilityEffective),
        };
      });
    },
    async listReadiness(serviceType = "PARCEL_DELIVERY") {
      const now = clock();
      const zones = await read.listReadiness({ serviceType, now });
      const parcelActivationConfigured = zones.some(zone =>
        (zone.availability ?? []).some(item => item.serviceType === "PARCEL_DELIVERY" && item.isEnabled)
      );
      const needsParcelAssessment = serviceType === "PARCEL_DELIVERY" || parcelActivationConfigured;
      const [globalPricingRules, parcelRouteRates, parcelRouteAvailability] = await Promise.all([
        read.listGlobalPricingRules({ serviceTypes: SERVICE_TYPES, now }),
        serviceType === "PARCEL_DELIVERY" && zones.length
          ? read.listParcelRouteRatesForZones({ zoneIds: zones.map(zone => zone.id) })
          : Promise.resolve([]),
        serviceType === "PARCEL_DELIVERY" && zones.length
          ? read.listParcelRouteAvailabilityForZones({ zoneIds: zones.map(zone => zone.id) })
          : Promise.resolve([]),
      ]);
      const canonicalBoundaries = needsParcelAssessment && zones.length > 0
        ? await loadCanonicalAdministrativeBoundaries(read)
        : null;
      const assessed = zones.map(zone => {
        let boundary;
        if (zone.boundaryGeoJson == null) boundary = { status: "MISSING", issues: ["A service-zone boundary has not been configured."] };
        else {
          const result = validateServiceZoneBoundary(zone.boundaryGeoJson);
          boundary = { status: result.valid ? "VALID" : "INVALID", issues: result.issues };
        }
        const availability = zone.availability.find(item => item.serviceType === serviceType) ?? null;
        const availabilityEffective = availabilityIsEffective(availability, now);
        const geographyActive = Boolean(zone.state?.isActive && zone.state?.country?.isActive);
        const servicePricingRules = zone.pricingRules.filter(rule => rule.serviceType === serviceType);
        const serviceGlobalPricingRules = globalPricingRules.filter(rule => rule.serviceType === serviceType);
        const pricingConfigured = servicePricingRules.length > 0 || serviceGlobalPricingRules.length > 0;
        const enabledDriverCoverageCount = zone.coverage.filter(item => item.serviceType === serviceType).length;
        const corridorPricing = serviceType === "PARCEL_DELIVERY"
          ? assessZoneCorridorPricing(zone.id, parcelRouteRates, parcelRouteAvailability, now)
          : null;
        const blockers = [];
        if (!zone.isActive) blockers.push("ZONE_INACTIVE");
        if (!geographyActive) blockers.push("GEOGRAPHY_INACTIVE");
        if (boundary.status === "MISSING") blockers.push("BOUNDARY_MISSING");
        if (boundary.status === "INVALID") blockers.push("BOUNDARY_INVALID");
        const canonicalContainment = serviceType === "PARCEL_DELIVERY"
          ? canonicalAdministrativeContainment(zone, canonicalBoundaries)
          : { valid: true, status: "NOT_APPLICABLE" };
        if (!canonicalContainment.valid) blockers.push(
          canonicalContainment.status === "MULTI_LGA_BOOKING_RESOLUTION_PENDING" ? "MULTI_LGA_BOOKING_RESOLUTION_PENDING" :
          canonicalContainment.status === "UNAVAILABLE"
            ? (zone.coverageScope === "SELECTED_LGAS" || zone.lgaId ? "CANONICAL_LGA_BOUNDARY_UNAVAILABLE" : "CANONICAL_STATE_BOUNDARY_UNAVAILABLE")
            : (zone.coverageScope === "SELECTED_LGAS" || zone.lgaId ? "SERVICE_ZONE_LGA_BOUNDARY_MISMATCH" : "SERVICE_ZONE_STATE_BOUNDARY_MISMATCH")
        );
        if (!availabilityEffective) blockers.push("SERVICE_AVAILABILITY_INACTIVE");
        if (serviceType !== "PARCEL_DELIVERY" && !pricingConfigured) blockers.push("PRICING_UNAVAILABLE");
        return {
          id: zone.id, code: zone.code, name: zone.name,
          state: { id: zone.state.id, code: zone.state.code, name: zone.state.name },
          coverageScope: zone.coverageScope ?? (zone.lgaId ? "SELECTED_LGAS" : "STATE_WIDE"),
          lga: zone.lga ? { id: zone.lga.id, code: zone.lga.code, name: zone.lga.name } : null,
          lgas: (zone.lgaAssociations ?? []).map(item => item.lga ?? item).filter(Boolean).map(lga => ({ id: lga.id ?? lga.lgaId, code: lga.code ?? null, name: lga.name ?? null })),
          isActive: zone.isActive, geographyActive, boundary,
          canonicalAdministrativeContainment: canonicalContainment,
          canonicalLgaContainment: zone.coverageScope === "SELECTED_LGAS" || zone.lgaId ? canonicalContainment : { valid: true, status: "NOT_APPLICABLE" },
          availability: availability ? { isEnabled: availability.isEnabled, startsAt: availability.startsAt, endsAt: availability.endsAt, effective: availabilityEffective } : null,
          pricingConfigured, enabledDriverCoverageCount,
          bookingReady: blockers.length === 0,
          zoneActivationReady: false,
          corridorPricingRequired: serviceType === "PARCEL_DELIVERY",
          corridorPricingConfigured: corridorPricing ? corridorPricing.corridorsWithEffectivePricing > 0 : null,
          corridorPricing,
          dispatchCoverageConfigured: enabledDriverCoverageCount > 0,
          blockers,
        };
      });
      const overlapWarnings = [];
      const activationConflictsByZoneId = new Map(assessed.map(zone => [zone.id, []]));
      const eligibleForGeographicComparison = zone =>
        zone.geographyActive &&
        zone.boundary.status === "VALID" &&
        zone.availability?.effective;

      // Compare active zones with valid geography even when availability is currently
      // ineffective. Only two currently serviceable zones block booking; otherwise
      // the overlap is a warning so administrators can resolve it before re-enabling.
      const hasValidGeography = zone =>
        zone.geographyActive && zone.boundary.status === "VALID";
      for (let i = 0; i < zones.length; i += 1) {
        const first = zones[i];
        if (!assessed[i].isActive || !hasValidGeography(assessed[i])) continue;
        for (let j = i + 1; j < zones.length; j += 1) {
          const second = zones[j];
          if (!assessed[j].isActive || !hasValidGeography(assessed[j])) continue;
          if (!serviceZoneBoundariesOverlapValidated(first.boundaryGeoJson, second.boundaryGeoJson)) continue;
          if (isPermittedNestedServiceZoneOverlap(first, second, serviceType)) continue;
          const affectsCurrentService = Boolean(
            eligibleForGeographicComparison(assessed[i]) &&
            eligibleForGeographicComparison(assessed[j])
          );
          overlapWarnings.push({
            zoneIds: [first.id, second.id],
            zones: [{ id: first.id, code: first.code, name: first.name }, { id: second.id, code: second.code, name: second.name }],
            severity: affectsCurrentService ? "BLOCKING" : "WARNING",
            affectsCurrentService,
            code: "ACTIVE_ZONE_BOUNDARY_OVERLAP",
            message: affectsCurrentService
              ? "These active zones currently offer this service and their boundaries overlap or touch. Shared coordinates may be rejected as ambiguous."
              : "These active zone boundaries overlap or touch, but at least one zone is not currently available for this service. Resolve the overlap before enabling the service.",
          });
        }
      }

      // An inactive candidate must be assessed against active zones before it is labelled ready.
      // This mirrors assertServiceActivationReady(), which rejects the same conflict at mutation time.
      for (let i = 0; i < zones.length; i += 1) {
        const candidate = zones[i];
        const candidateAssessment = assessed[i];
        if (candidateAssessment.isActive || !eligibleForGeographicComparison(candidateAssessment)) continue;
        for (let j = 0; j < zones.length; j += 1) {
          if (i === j || !assessed[j].isActive || !eligibleForGeographicComparison(assessed[j])) continue;
          const activeZone = zones[j];
          if (!serviceZoneBoundariesOverlapValidated(candidate.boundaryGeoJson, activeZone.boundaryGeoJson)) continue;
          if (isPermittedNestedServiceZoneOverlap(candidate, activeZone, serviceType)) continue;
          activationConflictsByZoneId.get(candidate.id).push({
            id: activeZone.id,
            code: activeZone.code,
            name: activeZone.name,
          });
        }
        if (activationConflictsByZoneId.get(candidate.id).length > 0 &&
            !candidateAssessment.blockers.includes("ACTIVE_ZONE_BOUNDARY_OVERLAP")) {
          candidateAssessment.blockers.push("ACTIVE_ZONE_BOUNDARY_OVERLAP");
        }
      }

      for (const warning of overlapWarnings) {
        // Informational overlaps must not change readiness until both zones
        // effectively offer this service.
        if (warning.severity !== "BLOCKING") continue;
        for (const zoneId of warning.zoneIds) {
          const zone = assessed.find(item => item.id === zoneId);
          if (zone && !zone.blockers.includes("ACTIVE_ZONE_BOUNDARY_OVERLAP")) {
            zone.blockers.push("ACTIVE_ZONE_BOUNDARY_OVERLAP");
            zone.bookingReady = false;
          }
        }
      }
      const activationReadinessByZoneId = new Map();
      for (let i = 0; i < zones.length; i += 1) {
        const candidate = zones[i];
        const assessment = assessed[i];
        const activationBlockers = [];
        const enabledServices = (candidate.availability ?? []).filter(item => item.isEnabled);
        if (!assessment.geographyActive) activationBlockers.push("GEOGRAPHY_INACTIVE");
        if (assessment.boundary.status === "MISSING") activationBlockers.push("BOUNDARY_MISSING");
        if (assessment.boundary.status === "INVALID") activationBlockers.push("BOUNDARY_INVALID");
        if (enabledServices.length === 0) activationBlockers.push("SERVICE_AVAILABILITY_REQUIRED");
        const serviceChecks = [];

        for (const availability of enabledServices) {
          const serviceBlockers = [];
          const effective = availabilityIsEffective(availability, now);
          if (!effective) serviceBlockers.push("SERVICE_AVAILABILITY_INACTIVE");
          if (availability.serviceType !== "PARCEL_DELIVERY") {
            const hasEffectivePricing = candidate.pricingRules.some(rule => rule.serviceType === availability.serviceType) ||
              globalPricingRules.some(rule => rule.serviceType === availability.serviceType);
            if (!hasEffectivePricing) serviceBlockers.push("PRICING_UNAVAILABLE");
          }
          if (availability.serviceType === "PARCEL_DELIVERY") {
            const canonical = canonicalAdministrativeContainment(candidate, canonicalBoundaries);
            if (!canonical.valid) {
              serviceBlockers.push(canonical.status === "MULTI_LGA_BOOKING_RESOLUTION_PENDING" ? "MULTI_LGA_BOOKING_RESOLUTION_PENDING" :
                canonical.status === "UNAVAILABLE"
                ? (candidate.coverageScope === "SELECTED_LGAS" || candidate.lgaId ? "CANONICAL_LGA_BOUNDARY_UNAVAILABLE" : "CANONICAL_STATE_BOUNDARY_UNAVAILABLE")
                : (candidate.coverageScope === "SELECTED_LGAS" || candidate.lgaId ? "SERVICE_ZONE_LGA_BOUNDARY_MISMATCH" : "SERVICE_ZONE_STATE_BOUNDARY_MISMATCH"));
            }
          }

          if (effective && assessment.geographyActive && assessment.boundary.status === "VALID") {
            for (let j = 0; j < zones.length; j += 1) {
              if (i === j) continue;
              const activeZone = zones[j];
              if (!activeZone.isActive || !activeZone.state?.isActive || !activeZone.state?.country?.isActive) continue;
              if (assessed[j].boundary.status !== "VALID") continue;
              const activeAvailability = (activeZone.availability ?? []).find(item => item.serviceType === availability.serviceType);
              if (!availabilityIsEffective(activeAvailability, now)) continue;
              if (!serviceZoneBoundariesOverlapValidated(candidate.boundaryGeoJson, activeZone.boundaryGeoJson)) continue;
              if (!isPermittedNestedServiceZoneOverlap(candidate, activeZone, availability.serviceType)) {
                serviceBlockers.push("ACTIVE_ZONE_BOUNDARY_OVERLAP");
                break;
              }
              if (availability.serviceType === "PARCEL_DELIVERY") {
                const activeCanonical = canonicalAdministrativeContainment(activeZone, canonicalBoundaries);
                if (!activeCanonical.valid) {
                  serviceBlockers.push(activeZone.coverageScope === "SELECTED_LGAS" || activeZone.lgaId
                    ? "ACTIVE_ZONE_CANONICAL_LGA_INVALID"
                    : "ACTIVE_ZONE_CANONICAL_STATE_INVALID");
                  break;
                }
              }
            }
          }
          serviceChecks.push({
            serviceType: availability.serviceType,
            ready: serviceBlockers.length === 0,
            blockers: serviceBlockers,
          });
          activationBlockers.push(...serviceBlockers);
        }

        const uniqueBlockers = [...new Set(activationBlockers)];
        activationReadinessByZoneId.set(candidate.id, {
          ready: uniqueBlockers.length === 0,
          blockers: uniqueBlockers,
          services: serviceChecks,
        });
      }

      for (const zone of assessed) {
        zone.activationConflicts = activationConflictsByZoneId.get(zone.id);
        zone.activationReadiness = activationReadinessByZoneId.get(zone.id);
        zone.zoneActivationReady = zone.activationReadiness.ready;
      }
      return {
        serviceType, assessedAt: now,
        canonicalGeographyMode: canonicalBoundaries?.operationalMode ?? null,
        summary: {
          totalZones: assessed.length,
          bookingReadyZones: assessed.filter(zone => zone.bookingReady).length,
          blockedZones: assessed.filter(zone => !zone.bookingReady).length,
          zonesWithoutDispatchCoverage: assessed.filter(zone => zone.bookingReady && !zone.dispatchCoverageConfigured).length,
          activeBoundaryOverlapCount: overlapWarnings.length,
          ...(serviceType === "PARCEL_DELIVERY" ? {
            totalConfiguredCorridors: new Set([...parcelRouteRates, ...parcelRouteAvailability].map(routePairKey)).size,
            corridorsWithEffectiveAvailability: new Set(parcelRouteAvailability.filter(route => routeAvailabilityEffective(route, now)).map(routePairKey)).size,
            corridorsWithEffectivePricing: new Set(parcelRouteRates.filter(rate => isRouteRateEffective(rate, now)).map(routePairKey)).size,
            availableCorridorsWithoutEffectivePricing: [...new Set(parcelRouteAvailability.filter(route => routeAvailabilityEffective(route, now)).map(routePairKey))]
              .filter(key => !new Set(parcelRouteRates.filter(rate => isRouteRateEffective(rate, now)).map(routePairKey)).has(key)).length,
          } : {}),
        },
        zones: assessed, overlapWarnings,
      };
    },
    async create(input, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        if (input.isActive === true) {
          throw conflict("SERVICE_ZONE_ACTIVATION_REQUIRED", "Create the service zone inactive, configure its boundary, availability and pricing, then activate it through the readiness-checked status action.");
        }
        const state = await tx.state.findUnique({ where: { id: input.stateId }, include: { country: true } });
        if (!state) return null;
        if (!state.isActive || !state.country.isActive) throw conflict("GEOGRAPHY_INACTIVE", "A service zone can only be created under an active state and country.");
        const scope = normalizeCoverageScope(input);
        await assertLgasBelongToState(tx, scope.lgaIds, state.id);
        const created = await r.create({ ...input, ...(scope.changesScope ? { coverageScope: scope.coverageScope, lgaId: scope.lgaId, lgaIds: scope.lgaIds } : {}), isActive: false });
        await writeOperationalAuditEvent(tx, { actorUserId, entityType: "SERVICE_ZONE", entityId: created.id, action: "SERVICE_ZONE_CREATED", after: snapshot(created) });
        return created;
      });
    },
    async update(id, input, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const current = await r.findById(id); if (!current) return null;
        const scope = normalizeCoverageScope(input, current);
        if (scope.changesScope) {
          const activeHubs = await tx.hubPoint.count({ where: { serviceZoneId: id, status: "ACTIVE" } });
          if (activeHubs) throw conflict("ACTIVE_HUBS_EXIST", "Suspend all active hubs before changing the service zone's administrative LGA associations.");
          if (current.isActive) throw conflict("SERVICE_ZONE_MUST_BE_INACTIVE_TO_CHANGE_LGA_SCOPE", "Deactivate the service zone before changing its administrative LGA associations.");
          await assertLgasBelongToState(tx, scope.lgaIds, current.stateId);
        }
        let boundaryReadiness = null;
        if (current.isActive && Object.hasOwn(input, "boundaryGeoJson")) {
          const nextZone = { ...current, ...input };
          const enabledServices = current.availability.filter(item => item.isEnabled);
          for (const availability of enabledServices) {
            boundaryReadiness ??= [];
            boundaryReadiness.push(await assertServiceActivationReady({
              repository: r, zone: nextZone, serviceType: availability.serviceType, now: clock(),
            }));
          }
        }
        const updated = await r.update(id, { ...input, ...(scope.changesScope ? { coverageScope: scope.coverageScope, lgaId: scope.lgaId, lgaIds: scope.lgaIds, stateId: current.stateId } : {}) });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "SERVICE_ZONE", entityId: id, action: "SERVICE_ZONE_UPDATED",
          before: snapshot(current), after: snapshot(updated),
          ...(boundaryReadiness ? { metadata: { boundaryChangeReadiness: boundaryReadiness } } : {}),
        });
        return updated;
      });
    },
    async setActive(id, isActive, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const current = await r.findById(id); if (!current) return null;
        let readinessSnapshot = null;
        if (isActive) {
          if (!current.state.isActive || !current.state.country.isActive) throw conflict("GEOGRAPHY_INACTIVE", "A service zone cannot be activated while its state or country is inactive.");
          const enabledServices = current.availability.filter(item => item.isEnabled);
          if (enabledServices.length === 0) throw conflict("SERVICE_AVAILABILITY_REQUIRED", "Enable at least one service type and configure its effective availability before activating this zone.");
          readinessSnapshot = [];
          for (const availability of enabledServices) {
            readinessSnapshot.push(await assertServiceActivationReady({
              repository: r, zone: current, serviceType: availability.serviceType, now: clock(),
            }));
          }
        } else {
          const activeHubs = await tx.hubPoint.count({ where: { serviceZoneId: id, status: "ACTIVE" } });
          if (activeHubs) throw conflict("ACTIVE_HUBS_EXIST", "Suspend all active hubs before deactivating this service zone.");
        }
        const updated = await r.update(id, { isActive });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "SERVICE_ZONE", entityId: id, action: "SERVICE_ZONE_STATUS_UPDATED",
          before: snapshot(current), after: snapshot(updated),
          metadata: isActive ? { activationReadiness: readinessSnapshot } : { deactivated: true },
        });
        return updated;
      });
    },
    async setAvailability(id, input, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const current = await r.findById(id); if (!current) return null;
        if (input.isEnabled && (!current.state.isActive || !current.state.country.isActive)) throw conflict("GEOGRAPHY_INACTIVE", "Availability can only be enabled under an active state and country.");
        const { serviceType, ...data } = input;
        const previous = current.availability.find(item => item.serviceType === serviceType) ?? null;
        const now = clock();
        const nextAvailability = {
          isEnabled: input.isEnabled,
          startsAt: Object.hasOwn(data, "startsAt") ? data.startsAt : previous?.startsAt ?? null,
          endsAt: Object.hasOwn(data, "endsAt") ? data.endsAt : previous?.endsAt ?? null,
        };
        if (serviceType === "PARCEL_DELIVERY" && !availabilityIsEffective(nextAvailability, now)) {
          const activeHubs = await tx.hubPoint.count({ where: { serviceZoneId: id, status: "ACTIVE" } });
          if (activeHubs) throw conflict("ACTIVE_HUBS_EXIST", "Suspend all active hubs before disabling or scheduling parcel-delivery availability outside its active window.");
        }
        if (current.isActive && input.isEnabled) {
          await assertServiceActivationReady({
            repository: r, zone: current, serviceType, now, availabilityOverride: nextAvailability,
          });
        }
        const updated = await r.upsertAvailability(id, serviceType, data);
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "SERVICE_AVAILABILITY", entityId: updated.id,
          action: "SERVICE_ZONE_AVAILABILITY_UPDATED",
          before: previous ? { serviceZoneId: id, serviceType, isEnabled: previous.isEnabled, startsAt: previous.startsAt, endsAt: previous.endsAt } : null,
          after: { serviceZoneId: id, serviceType, isEnabled: updated.isEnabled, startsAt: updated.startsAt, endsAt: updated.endsAt },
          metadata: { configChanged: JSON.stringify(previous?.config ?? null) !== JSON.stringify(updated.config ?? null) },
        });
        return updated;
      });
    },
  };
}
