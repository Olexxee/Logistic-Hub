import { createServiceZonesAdminRepository } from "./service-zones.admin.repository.js";
import { writeOperationalAuditEvent } from "../../shared/audit/operational-audit.js";
import { isServiceAvailabilityEffective } from "./service-availability.js";

const SERVICE_TYPES = ["PARCEL_DELIVERY", "PASSENGER_RIDE", "HUB_POINT", "BUSINESS_LOGISTICS"];

function conflict(code, message) { const error = new Error(message); error.statusCode = 409; error.code = code; return error; }
function serializeZone(value) {
  if (!value) return value;
  return {
    ...value,
    pricingRules: (value.pricingRules ?? []).map(rule => ({
      ...rule,
      fixedConnectionFeeMinor: rule.fixedConnectionFeeMinor?.toString() ?? null,
      minimumDriverFareMinor: rule.minimumDriverFareMinor?.toString() ?? null,
      baseFareMinor: rule.baseFareMinor?.toString() ?? null,
      perKmMinor: rule.perKmMinor?.toString() ?? null,
      perMinuteMinor: rule.perMinuteMinor?.toString() ?? null,
    })),
  };
}
function snapshot(value) { return value ? { id: value.id, stateId: value.stateId, lgaId: value.lgaId, coverageScope: value.coverageScope ?? (value.lgaId ? "SELECTED_LGAS" : "STATE_WIDE"), lgaIds: (value.lgaAssociations ?? []).map(item => item.lgaId).sort(), code: value.code, name: value.name, isActive: value.isActive, boundaryGeoJson: value.boundaryGeoJson ?? null } : null; }
async function serializableTransaction(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prismaClient.$transaction(callback, {
        isolationLevel: "Serializable",
        // Keep state-zone metadata and activation checks inside a bounded transaction.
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
function isWindowEffective(value, now, enabledField = "isEnabled", startsField = "startsAt", endsField = "endsAt") {
  return Boolean(value?.[enabledField])
    && (value[startsField] == null || new Date(value[startsField]) <= now)
    && (value[endsField] == null || new Date(value[endsField]) > now);
}
function isPublishedRateEffective(rate, now) {
  return rate.status === "ACTIVE" && rate.publishedAt != null
    && new Date(rate.effectiveFrom) <= now
    && (rate.effectiveUntil == null || new Date(rate.effectiveUntil) > now);
}
function assessCanonicalEndpoint(endpoint, zones, serviceType, now) {
  const blockers = [];
  const stateActive = Boolean(endpoint.state?.isActive && endpoint.state?.country?.isActive);
  if (!stateActive) blockers.push("GEOGRAPHY_INACTIVE");
  if (endpoint.scope === "STATE") {
    return {
      scope: "STATE",
      state: endpoint.state,
      lga: null,
      geographyReady: stateActive,
      serviceabilityStatus: "DEFERRED_TO_LGA_RESOLUTION",
      serviceabilityReady: null,
      blockers,
    };
  }
  const memberships = zones.flatMap(zone => (zone.lgaAssociations ?? [])
    .filter(item => item.lgaId === endpoint.lgaId && zone.stateId === endpoint.stateId)
    .map(item => ({ zone, membership: item })));
  if (memberships.length === 0) blockers.push("LGA_NOT_SELECTED_IN_SERVICE_REGION");
  if (memberships.length > 1) blockers.push("LGA_SERVICE_REGION_AMBIGUOUS");
  const activeMemberships = memberships.filter(({ zone }) => zone.isActive && zone.state?.isActive && zone.state?.country?.isActive);
  if (memberships.length > 0 && activeMemberships.length === 0) blockers.push("SERVICE_REGION_INACTIVE");
  const selected = activeMemberships.length === 1 ? activeMemberships[0] : null;
  const availability = selected?.membership.serviceAvailabilities?.find(item => item.serviceType === serviceType) ?? null;
  const serviceabilityReady = Boolean(selected && availabilityIsEffective(availability, now));
  if (selected && !serviceabilityReady) blockers.push("LGA_SERVICE_AVAILABILITY_INACTIVE");
  return {
    scope: "LGA",
    state: endpoint.state,
    lga: endpoint.lga,
    geographyReady: stateActive,
    serviceabilityStatus: serviceabilityReady ? "READY" : "BLOCKED",
    serviceabilityReady,
    serviceZoneId: selected?.zone.id ?? null,
    serviceAvailability: availability ? {
      isEnabled: availability.isEnabled,
      startsAt: availability.startsAt,
      endsAt: availability.endsAt,
      effective: serviceabilityReady,
    } : null,
    blockers,
  };
}
function assessCanonicalCorridors({ corridors, rates, availabilities, zones, serviceType, now }) {
  return corridors.map(corridor => {
    const policyEffective = isWindowEffective(corridor, now);
    const availability = availabilities.find(item => item.geographicCorridorId === corridor.id) ?? null;
    const availabilityEffective = isWindowEffective(availability, now);
    const corridorRates = rates.filter(rate => rate.geographicCorridorId === corridor.id);
    const effectiveRates = corridorRates.filter(rate => isPublishedRateEffective(rate, now));
    const origin = assessCanonicalEndpoint(corridor.originEndpoint, zones, serviceType, now);
    const destination = assessCanonicalEndpoint(corridor.destinationEndpoint, zones, serviceType, now);
    const endpointBlockers = [...new Set([...origin.blockers, ...destination.blockers])];
    const policyBlockers = policyEffective ? [] : [corridor.isEnabled ? "CORRIDOR_POLICY_OUTSIDE_EFFECTIVE_WINDOW" : "CORRIDOR_POLICY_DISABLED"];
    const availabilityBlockers = availabilityEffective ? [] : [availability ? "ROUTE_AVAILABILITY_OUTSIDE_EFFECTIVE_WINDOW" : "ROUTE_AVAILABILITY_NOT_CONFIGURED"];
    const tariffBlockers = effectiveRates.length ? [] : ["NO_EFFECTIVE_PLATFORM_TARIFF"];
    const lgaResolutionRequired = origin.serviceabilityReady === null || destination.serviceabilityReady === null;
    const routeConfigurationReady = policyBlockers.length === 0 && availabilityBlockers.length === 0 && endpointBlockers.length === 0;
    return {
      id: corridor.id,
      serviceType: corridor.serviceType,
      policyVersion: corridor.policyVersion,
      isEnabled: corridor.isEnabled,
      startsAt: corridor.startsAt,
      endsAt: corridor.endsAt,
      allowsLgaFallback: corridor.allowsLgaFallback,
      origin: { ...origin, endpointId: corridor.originEndpointId, canonicalKey: corridor.originEndpoint.canonicalKey },
      destination: { ...destination, endpointId: corridor.destinationEndpointId, canonicalKey: corridor.destinationEndpoint.canonicalKey },
      policyEffective,
      availability: availability ? {
        id: availability.id,
        isEnabled: availability.isEnabled,
        startsAt: availability.startsAt,
        endsAt: availability.endsAt,
        effective: availabilityEffective,
      } : null,
      availabilityEffective,
      tariffCoverage: {
        totalRateRecords: corridorRates.length,
        draftRateRecords: corridorRates.filter(rate => rate.status === "DRAFT").length,
        retiredRateRecords: corridorRates.filter(rate => rate.status === "RETIRED").length,
        effectiveRateRecords: effectiveRates.length,
        categoriesWithEffectiveRates: [...new Set(effectiveRates.map(rate => rate.parcelCategory))].sort(),
        effectiveWeightBands: [...new Set(effectiveRates.map(rate => `${rate.minWeightGrams}-${rate.maxWeightGrams ?? "OPEN"}`))].sort(),
        currencyCodes: [...new Set(effectiveRates.map(rate => rate.currency))].sort(),
        hasAnyEffectiveTariff: effectiveRates.length > 0,
      },
      routeConfigurationReady,
      quoteTariffReady: effectiveRates.length > 0,
      lgaResolutionRequired,
      status: !routeConfigurationReady ? "BLOCKED" : lgaResolutionRequired ? "REQUIRES_LGA_RESOLUTION" : "CONFIGURED",
      blockers: [...policyBlockers, ...availabilityBlockers, ...endpointBlockers, ...tariffBlockers],
    };
  });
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

async function assertServiceActivationReady({ repository, zone, serviceType, now, availabilityOverride }) {
  const availability = availabilityOverride ?? zone.availability.find(item => item.serviceType === serviceType);
  if (!availabilityIsEffective(availability, now)) {
    throw conflict("SERVICE_AVAILABILITY_INACTIVE", "Enable " + serviceType + " with an effective availability window before activation.");
  }
  const currentServiceAvailability = zone.availability.find(item => item.serviceType === serviceType);
  const addingServiceToActiveZone = Boolean(zone.isActive && availabilityOverride?.isEnabled && !currentServiceAvailability?.isEnabled);
  if (!zone.isActive || addingServiceToActiveZone) {
    const stateZoneRecordCount = await repository.countZonesForState({ stateId: zone.stateId });
    if (stateZoneRecordCount > 1) {
      throw conflict("STATE_ZONE_CONSOLIDATION_REQUIRED",
        "Multiple service-zone records exist for this State. Complete a read-only dependency audit and reconcile their existing references before activating this State or adding another service.");
    }
  }
  const activeZones = await repository.listActiveZonesForService({ excludeZoneId: zone.id });
  const conflictingZone = activeZones.find(candidate =>
    candidate.stateId === zone.stateId &&
    candidate.state?.isActive && candidate.state?.country?.isActive
  );
  if (conflictingZone) {
    throw conflict("STATE_SERVICE_ZONE_ALREADY_ACTIVE",
      "This State already has an active service zone (" + conflictingZone.code + "). Deactivate or reconcile that legacy zone before activating another.");
  }
  return {
    serviceType,
    boundaryStatus: "NOT_REQUIRED",
    availabilityEffective: true,
    pricingRequiredForActivation: false,
    corridorTariffRequiredForActivation: false,
    overlappingZoneIds: [],
  };
}

export function createServiceZonesAdminService({ prismaClient, clock = () => new Date() }) {
  const read = createServiceZonesAdminRepository({ prismaClient });
  async function mutate(actorUserId, callback) {
    return serializableTransaction(prismaClient, async tx => callback(tx, createServiceZonesAdminRepository({ prismaClient: tx })));
  }
  return {
    list: async () => (await read.list()).map(serializeZone),
    async listRoutePricingOptions(serviceType = "PARCEL_DELIVERY") {
      const now = clock();
      const zones = await read.listRoutePricingOptions({ serviceType });
      return zones.map(zone => {
        const availability = zone.availability[0] ?? null;
        const availabilityEffective = availabilityIsEffective(availability, now);
        const geographyActive = Boolean(zone.state?.isActive && zone.state?.country?.isActive);
        return {
          id: zone.id,
          code: zone.code,
          name: zone.name,
          isActive: zone.isActive,
          state: { id: zone.state.id, code: zone.state.code, name: zone.state.name },
          geographyActive,
          boundary: { status: "NOT_REQUIRED", issues: [] },
          canonicalAdministrativeContainment: { valid: null, status: "NOT_REQUIRED" },
          canonicalGeographyMode: "NOT_REQUIRED",
          canonicalLgaContainment: { valid: null, status: "NOT_REQUIRED" },
          parcelAvailabilityEffective: availabilityEffective,
          draftEligible: geographyActive,
          routeAvailabilityEligible: Boolean(zone.isActive && geographyActive && availabilityEffective),
        };
      });
    },
    async listReadiness(serviceType = "PARCEL_DELIVERY") {
      const now = clock();
      const zones = await read.listReadiness({ serviceType, now });
      const [globalPricingRules, parcelRouteRates, parcelRouteAvailability, canonicalCorridors, canonicalRates, canonicalAvailability] = await Promise.all([
        read.listGlobalPricingRules({ serviceTypes: SERVICE_TYPES, now }),
        serviceType === "PARCEL_DELIVERY" && zones.length
          ? read.listParcelRouteRatesForZones({ zoneIds: zones.map(zone => zone.id) })
          : Promise.resolve([]),
        serviceType === "PARCEL_DELIVERY" && zones.length
          ? read.listParcelRouteAvailabilityForZones({ zoneIds: zones.map(zone => zone.id) })
          : Promise.resolve([]),
        serviceType === "PARCEL_DELIVERY"
          ? read.listCanonicalCorridorsForReadiness({ serviceType })
          : Promise.resolve([]),
        serviceType === "PARCEL_DELIVERY"
          ? read.listCanonicalCorridorsForReadiness({ serviceType }).then(items => read.listCanonicalPlatformRouteRates({ corridorIds: items.map(item => item.id) }))
          : Promise.resolve([]),
        serviceType === "PARCEL_DELIVERY"
          ? read.listCanonicalCorridorsForReadiness({ serviceType }).then(items => read.listCanonicalPlatformRouteAvailability({ corridorIds: items.map(item => item.id) }))
          : Promise.resolve([]),
      ]);
      const assessed = zones.map(zone => {
        const boundary = { status: "NOT_REQUIRED", issues: [] };
        const availability = zone.availability.find(item => item.serviceType === serviceType) ?? null;
        const availabilityEffective = availabilityIsEffective(availability, now);
        const geographyActive = Boolean(zone.state?.isActive && zone.state?.country?.isActive);
        const serviceGlobalPricingRules = globalPricingRules.filter(rule => rule.serviceType === serviceType);
        const pricingConfigured = zone.pricingRules.some(rule => rule.serviceType === serviceType) || serviceGlobalPricingRules.length > 0;
        const enabledDriverCoverageCount = zone.coverage.filter(item => item.serviceType === serviceType).length;
        const corridorPricing = serviceType === "PARCEL_DELIVERY"
          ? assessZoneCorridorPricing(zone.id, parcelRouteRates, parcelRouteAvailability, now)
          : null;
        const blockers = [];
        if (!zone.isActive) blockers.push("ZONE_INACTIVE");
        if (!geographyActive) blockers.push("GEOGRAPHY_INACTIVE");
        if (!availabilityEffective) blockers.push("SERVICE_AVAILABILITY_INACTIVE");
        const duplicateActiveStateService = zone.isActive && zones.some(other =>
          other.id !== zone.id && other.stateId === zone.stateId && other.isActive
        );
        if (duplicateActiveStateService) blockers.push("STATE_SERVICE_ZONE_AMBIGUOUS");
        const lgaServiceReadiness = (zone.lgaAssociations ?? []).map(membership => {
          const lgaAvailability = (membership.serviceAvailabilities ?? []).find(item => item.serviceType === serviceType) ?? null;
          const effective = availabilityIsEffective(lgaAvailability, now);
          const lgaBlockers = [];
          if (!zone.isActive) lgaBlockers.push("SERVICE_REGION_INACTIVE");
          if (!geographyActive) lgaBlockers.push("GEOGRAPHY_INACTIVE");
          if (!effective) lgaBlockers.push("LGA_SERVICE_AVAILABILITY_INACTIVE");
          return {
            lgaId: membership.lgaId,
            lga: membership.lga ?? null,
            serviceType,
            serviceEnabled: Boolean(lgaAvailability?.isEnabled),
            effective,
            ready: lgaBlockers.length === 0,
            blockers: lgaBlockers,
          };
        });
        return {
          id: zone.id, code: zone.code, name: zone.name,
          state: { id: zone.state.id, code: zone.state.code, name: zone.state.name },
          coverageScope: "STATE_WIDE",
          lga: null,
          lgas: zone.state.lgas ?? [],
          isActive: zone.isActive, geographyActive, boundary,
          canonicalAdministrativeContainment: { valid: null, status: "NOT_REQUIRED" },
          canonicalLgaContainment: { valid: null, status: "NOT_REQUIRED" },
          availability: availability ? { isEnabled: availability.isEnabled, startsAt: availability.startsAt, endsAt: availability.endsAt, effective: availabilityEffective } : null,
          pricingConfigured,
          pricingRequiredForActivation: false,
          enabledDriverCoverageCount,
          bookingReady: blockers.length === 0,
          zoneActivationReady: false,
          corridorPricingRequired: serviceType === "PARCEL_DELIVERY",
          corridorPricingConfigured: corridorPricing ? corridorPricing.corridorsWithEffectivePricing > 0 : null,
          corridorPricing,
          dispatchCoverageConfigured: enabledDriverCoverageCount > 0,
          lgaServiceReadiness,
          lgaServiceSummary: {
            selectedLgas: lgaServiceReadiness.length,
            enabledLgas: lgaServiceReadiness.filter(item => item.serviceEnabled).length,
            readyLgas: lgaServiceReadiness.filter(item => item.ready).length,
            blockedLgas: lgaServiceReadiness.filter(item => !item.ready).length,
          },
          blockers,
        };
      });
      const activationReadinessByZoneId = new Map();
      for (const candidate of zones) {
        const assessment = assessed.find(item => item.id === candidate.id);
        const activationBlockers = [];
        const enabledServices = (candidate.availability ?? []).filter(item => item.isEnabled);
        if (!assessment.geographyActive) activationBlockers.push("GEOGRAPHY_INACTIVE");
        const stateZoneRecordCount = zones.filter(item => item.stateId === candidate.stateId).length;
        if (stateZoneRecordCount > 1) activationBlockers.push("STATE_ZONE_CONSOLIDATION_REQUIRED");
        const duplicateActiveStateZone = zones.some(other =>
          other.id !== candidate.id && other.stateId === candidate.stateId && other.isActive &&
          other.state?.isActive && other.state?.country?.isActive
        );
        if (duplicateActiveStateZone) activationBlockers.push("STATE_SERVICE_ZONE_ALREADY_ACTIVE");
        const serviceChecks = [];
        for (const availability of enabledServices) {
          const serviceBlockers = [];
          const effective = availabilityIsEffective(availability, now);
          if (!effective) serviceBlockers.push("SERVICE_AVAILABILITY_INACTIVE");
          const hasEffectivePricing = candidate.pricingRules.some(rule => rule.serviceType === availability.serviceType) ||
            globalPricingRules.some(rule => rule.serviceType === availability.serviceType);
          const duplicateActiveStateZone = zones.some(other =>
            other.id !== candidate.id && other.stateId === candidate.stateId && other.isActive &&
            other.state?.isActive && other.state?.country?.isActive
          );
          if (duplicateActiveStateZone) serviceBlockers.push("STATE_SERVICE_ZONE_ALREADY_ACTIVE");
          serviceChecks.push({ serviceType: availability.serviceType, ready: serviceBlockers.length === 0, pricingRequiredForActivation: false, commercialPricingConfigured: hasEffectivePricing, blockers: serviceBlockers });
        }
        const uniqueBlockers = [...new Set(activationBlockers)];
        activationReadinessByZoneId.set(candidate.id, { ready: uniqueBlockers.length === 0, blockers: uniqueBlockers, services: serviceChecks });
      }
      for (const zone of assessed) {
        zone.activationConflicts = [];
        zone.activationReadiness = activationReadinessByZoneId.get(zone.id);
        zone.zoneActivationReady = zone.activationReadiness.ready;
      }
      const canonicalCorridorReadiness = serviceType === "PARCEL_DELIVERY"
        ? assessCanonicalCorridors({
          corridors: canonicalCorridors,
          rates: canonicalRates,
          availabilities: canonicalAvailability,
          zones,
          serviceType,
          now,
        })
        : [];
      const canonicalCorridorSummary = {
        total: canonicalCorridorReadiness.length,
        policyEffective: canonicalCorridorReadiness.filter(item => item.policyEffective).length,
        availabilityEffective: canonicalCorridorReadiness.filter(item => item.availabilityEffective).length,
        routeConfigurationReady: canonicalCorridorReadiness.filter(item => item.routeConfigurationReady).length,
        quoteTariffReady: canonicalCorridorReadiness.filter(item => item.quoteTariffReady).length,
        availableWithoutEffectiveTariff: canonicalCorridorReadiness.filter(item => item.routeConfigurationReady && !item.quoteTariffReady).length,
        blocked: canonicalCorridorReadiness.filter(item => item.status === "BLOCKED").length,
        requiresLgaResolution: canonicalCorridorReadiness.filter(item => item.status === "REQUIRES_LGA_RESOLUTION").length,
      };
      return {
        serviceType, assessedAt: now,
        canonicalGeographyMode: "CANONICAL_CORRIDOR",
        canonicalCorridors: canonicalCorridorReadiness,
        summary: {
          totalZones: assessed.length,
          bookingReadyZones: assessed.filter(zone => zone.bookingReady).length,
          blockedZones: assessed.filter(zone => !zone.bookingReady).length,
          zonesWithoutDispatchCoverage: assessed.filter(zone => zone.bookingReady && !zone.dispatchCoverageConfigured).length,
          totalSelectedLgas: assessed.reduce((sum, zone) => sum + zone.lgaServiceSummary.selectedLgas, 0),
          serviceReadyLgas: assessed.reduce((sum, zone) => sum + zone.lgaServiceSummary.readyLgas, 0),
          blockedLgas: assessed.reduce((sum, zone) => sum + zone.lgaServiceSummary.blockedLgas, 0),
          activeBoundaryOverlapCount: 0,
          ...(serviceType === "PARCEL_DELIVERY" ? {
            canonicalCorridors: canonicalCorridorSummary,
            canonicalConfiguredCorridors: canonicalCorridorSummary.total,
            canonicalCorridorsWithEffectiveAvailability: canonicalCorridorSummary.availabilityEffective,
            canonicalCorridorsWithEffectivePricing: canonicalCorridorSummary.quoteTariffReady,
            canonicalAvailableCorridorsWithoutEffectivePricing: canonicalCorridorSummary.availableWithoutEffectiveTariff,
            totalConfiguredCorridors: new Set([...parcelRouteRates, ...parcelRouteAvailability].map(routePairKey)).size,
            corridorsWithEffectiveAvailability: new Set(parcelRouteAvailability.filter(rate => routeAvailabilityEffective(rate, now)).map(routePairKey)).size,
            corridorsWithEffectivePricing: new Set(parcelRouteRates.filter(rate => isRouteRateEffective(rate, now)).map(routePairKey)).size,
            availableCorridorsWithoutEffectivePricing: [...new Set(parcelRouteAvailability.filter(rate => routeAvailabilityEffective(rate, now)).map(routePairKey))]
              .filter(key => !new Set(parcelRouteRates.filter(rate => isRouteRateEffective(rate, now)).map(routePairKey)).has(key)).length,
          } : {}),
        },
        zones: assessed, overlapWarnings: [],
      };
    },
    async create(input, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const { availability: initialAvailability = [], ...zoneInput } = input;
        const state = await tx.state.findUnique({ where: { id: zoneInput.stateId }, include: { country: true } });
        if (!state) return null;
        if (!state.isActive || !state.country.isActive) throw conflict("GEOGRAPHY_INACTIVE", "A service zone can only be created under an active state and country.");
        const existingStateZone = await tx.serviceZone.findFirst({ where: { stateId: state.id }, select: { id: true, code: true } });
        if (existingStateZone) throw conflict("STATE_SERVICE_ZONE_EXISTS", "This State already has a service-zone record. Edit or reconcile the existing record instead of creating another.");
        const created = await r.create({
          ...zoneInput, lgaId: null, coverageScope: "STATE_WIDE", boundaryGeoJson: null, isActive: false,
        });
        for (const availability of initialAvailability) {
          await r.upsertAvailability(created.id, availability.serviceType, {
            isEnabled: availability.isEnabled,
            startsAt: availability.startsAt ?? null,
            endsAt: availability.endsAt ?? null,
            config: availability.config ?? null,
          });
        }
        const result = initialAvailability.length ? await r.findById(created.id) : created;
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "SERVICE_ZONE", entityId: created.id, action: "SERVICE_ZONE_CREATED",
          after: snapshot(result),
          metadata: { configuredServices: initialAvailability.map(item => ({ serviceType: item.serviceType, isEnabled: item.isEnabled })) },
        });
        return serializeZone(result);
      });
    },
    async update(id, input, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const current = await r.findById(id); if (!current) return null;
        const updated = await r.update(id, { ...input, stateId: current.stateId });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "SERVICE_ZONE", entityId: id, action: "SERVICE_ZONE_UPDATED",
          before: snapshot(current), after: snapshot(updated),

        });
        return serializeZone(updated);
      });
    },
    async setRidePricing(id, input, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const current = await r.findById(id);
        if (!current) return null;
        const previousRules = await r.listRidePricingRules(id);
        const now = clock();
        const nextVersion = Math.max(0, ...previousRules.map(rule => rule.version ?? 0)) + 1;
        await r.deactivateRidePricingRules(id);
        const created = await r.createRidePricingRule({
          serviceZoneId: id,
          serviceType: "PASSENGER_RIDE",
          currency: input.currency.toUpperCase(),
          fixedConnectionFeeMinor: BigInt(input.fixedConnectionFeeMinor),
          minimumDriverFareMinor: BigInt(input.minimumDriverFareMinor),
          baseFareMinor: 0n,
          perKmMinor: 0n,
          perMinuteMinor: 0n,
          config: null,
          version: nextVersion,
          isActive: true,
          effectiveFrom: now,
          effectiveUntil: null,
        });
        const previous = previousRules.find(rule => rule.isActive) ?? null;
        await writeOperationalAuditEvent(tx, {
          actorUserId,
          entityType: "SERVICE_ZONE_PRICING",
          entityId: created.id,
          action: "SERVICE_ZONE_RIDE_PRICING_UPDATED",
          before: previous ? {
            serviceZoneId: id, serviceType: "PASSENGER_RIDE", currency: previous.currency,
            fixedConnectionFeeMinor: previous.fixedConnectionFeeMinor.toString(),
            minimumDriverFareMinor: previous.minimumDriverFareMinor.toString(),
            version: previous.version, isActive: previous.isActive,
          } : null,
          after: {
            serviceZoneId: id, serviceType: "PASSENGER_RIDE", currency: created.currency,
            fixedConnectionFeeMinor: created.fixedConnectionFeeMinor.toString(),
            minimumDriverFareMinor: created.minimumDriverFareMinor.toString(),
            version: created.version, isActive: created.isActive,
          },
        });
        return {
          ...created,
          fixedConnectionFeeMinor: created.fixedConnectionFeeMinor.toString(),
          minimumDriverFareMinor: created.minimumDriverFareMinor.toString(),
          baseFareMinor: created.baseFareMinor.toString(),
          perKmMinor: created.perKmMinor.toString(),
          perMinuteMinor: created.perMinuteMinor.toString(),
        };
      });
    },
    async setActive(id, isActive, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const current = await r.findById(id); if (!current) return null;
        if (isActive) {
          // Region activation is a geography lifecycle operation. Service readiness,
          // pricing, driver coverage, routes and hubs are configured independently
          // after the State region is active.
          if (!current.state.isActive || !current.state.country.isActive) throw conflict("GEOGRAPHY_INACTIVE", "A service zone cannot be activated while its state or country is inactive.");
          const stateZoneRecordCount = await r.countZonesForState({ stateId: current.stateId });
          if (stateZoneRecordCount > 1) {
            throw conflict("STATE_ZONE_CONSOLIDATION_REQUIRED",
              "Multiple service-zone records exist for this State. Complete a read-only dependency audit and reconcile their existing references before activating this State.");
          }
          const activeZones = await r.listActiveZonesForService({ excludeZoneId: id });
          const conflictingZone = activeZones.find(candidate =>
            candidate.stateId === current.stateId &&
            candidate.state?.isActive && candidate.state?.country?.isActive
          );
          if (conflictingZone) {
            throw conflict("STATE_SERVICE_ZONE_ALREADY_ACTIVE",
              "This State already has an active service zone (" + conflictingZone.code + "). Deactivate or reconcile that legacy zone before activating this region.");
          }
        } else {
          const activeHubs = await tx.hubPoint.count({ where: { serviceZoneId: id, status: "ACTIVE" } });
          if (activeHubs) throw conflict("ACTIVE_HUBS_EXIST", "Suspend all active hubs before deactivating this service zone.");
        }
        const updated = await r.update(id, { isActive });
        await writeOperationalAuditEvent(tx, {
          actorUserId, entityType: "SERVICE_ZONE", entityId: id, action: "SERVICE_ZONE_STATUS_UPDATED",
          before: snapshot(current), after: snapshot(updated),
          metadata: isActive ? { regionActivation: { geographyActive: true, serviceReadinessDeferred: true } } : { deactivated: true },
        });
        return serializeZone(updated);
      });
    },
    async setAvailabilities(id, inputs, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const current = await r.findById(id);
        if (!current) return null;
        const now = clock();
        for (const input of inputs) {
          const { serviceType, ...data } = input;
          if (input.isEnabled && (!current.state.isActive || !current.state.country.isActive)) {
            throw conflict("GEOGRAPHY_INACTIVE", "Availability can only be enabled under an active state and country.");
          }
          if (!input.isEnabled && serviceType === "PARCEL_DELIVERY" && current.isActive) {
            const activeHubs = await tx.hubPoint.count({ where: { serviceZoneId: id, status: "ACTIVE" } });
            if (activeHubs) throw conflict("ACTIVE_HUBS_EXIST", "Suspend all active hubs before disabling or scheduling parcel-delivery availability outside its active window.");
          }
          const previous = current.availability.find(item => item.serviceType === serviceType) ?? null;
          const nextAvailability = {
            ...(previous ?? {}), serviceZoneId: id, serviceType,
            isEnabled: input.isEnabled,
            startsAt: input.startsAt ?? null,
            endsAt: input.endsAt ?? null,
          };
          if (current.isActive && input.isEnabled) {
            await assertServiceActivationReady({
              repository: r, zone: current, serviceType, now, availabilityOverride: nextAvailability,
            });
          }
          const updated = await r.upsertAvailability(id, serviceType, {
            isEnabled: data.isEnabled,
            startsAt: data.startsAt ?? null,
            endsAt: data.endsAt ?? null,
            config: data.config ?? null,
          });
          await writeOperationalAuditEvent(tx, {
            actorUserId, entityType: "SERVICE_AVAILABILITY", entityId: updated.id,
            action: "SERVICE_ZONE_AVAILABILITY_UPDATED",
            before: previous ? { serviceZoneId: id, serviceType, isEnabled: previous.isEnabled, startsAt: previous.startsAt, endsAt: previous.endsAt } : null,
            after: { serviceZoneId: id, serviceType, isEnabled: updated.isEnabled, startsAt: updated.startsAt, endsAt: updated.endsAt },
            metadata: { configChanged: JSON.stringify(previous?.config ?? null) !== JSON.stringify(updated.config ?? null), batchUpdated: true },
          });
          current.availability = [...current.availability.filter(item => item.serviceType !== serviceType), updated];
        }
        return serializeZone(await r.findById(id));
      });
    },
    async addSelectedLgas(id, lgaIds, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const zone = await r.findById(id);
        if (!zone) return null;
        if (!zone.isActive) throw conflict("SERVICE_ZONE_INACTIVE", "Activate the State service region before selecting LGAs.");
        if (!zone.state.isActive || !zone.state.country.isActive) {
          throw conflict("GEOGRAPHY_INACTIVE", "LGAs can only be selected under an active State and country.");
        }
        const uniqueIds = [...new Set(lgaIds)];
        const lgas = await tx.lGA.findMany({
          where: { id: { in: uniqueIds }, stateId: zone.stateId },
          select: { id: true },
        });
        if (lgas.length !== uniqueIds.length) {
          throw conflict("LGA_STATE_MISMATCH", "Every selected LGA must belong to the State of this service region.");
        }
        for (const lgaId of uniqueIds) {
          const previous = await r.findLgaMembership(id, lgaId);
          const membership = await r.upsertLgaMembership(id, lgaId, zone.stateId);
          if (!previous) {
            await writeOperationalAuditEvent(tx, {
              actorUserId, entityType: "SERVICE_ZONE_LGA", entityId: id + ":" + lgaId,
              action: "SERVICE_ZONE_LGA_SELECTED",
              after: { serviceZoneId: id, stateId: zone.stateId, lgaId },
            });
          }
        }
        return { serviceZoneId: id, stateId: zone.stateId, items: await r.listLgaMemberships(id) };
      });
    },
    async setLgaServiceAvailabilities(id, lgaId, inputs, actorUserId) {
      return mutate(actorUserId, async (tx, r) => {
        const zone = await r.findById(id);
        if (!zone) return null;
        if (!zone.isActive) throw conflict("SERVICE_ZONE_INACTIVE", "Activate the State service region before activating services in an LGA.");
        if (!zone.state.isActive || !zone.state.country.isActive) {
          throw conflict("GEOGRAPHY_INACTIVE", "Services can only be activated under an active State and country.");
        }
        const membership = await r.findLgaMembership(id, lgaId);
        if (!membership) throw conflict("LGA_NOT_SELECTED", "Select this LGA in the State service region before configuring its services.");
        const now = clock();
        for (const input of inputs) {
          const previous = membership.serviceAvailabilities.find(item => item.serviceType === input.serviceType) ?? null;
          const next = {
            isEnabled: input.isEnabled,
            startsAt: input.startsAt ?? null,
            endsAt: input.endsAt ?? null,
            config: input.config ?? null,
          };
          if (next.isEnabled && !availabilityIsEffective(next, now)) {
            throw conflict("SERVICE_AVAILABILITY_INACTIVE", "The effective availability window for " + input.serviceType + " is not active.");
          }
          const updated = await r.upsertLgaServiceAvailability(id, lgaId, input.serviceType, next);
          await writeOperationalAuditEvent(tx, {
            actorUserId, entityType: "LGA_SERVICE_AVAILABILITY", entityId: id + ":" + lgaId + ":" + input.serviceType,
            action: "LGA_SERVICE_AVAILABILITY_UPDATED",
            before: previous ? { ...previous } : null,
            after: { serviceZoneId: id, lgaId, ...updated },
            metadata: { serviceType: input.serviceType },
          });
          membership.serviceAvailabilities = [
            ...membership.serviceAvailabilities.filter(item => item.serviceType !== input.serviceType),
            updated,
          ];
        }
        return { serviceZoneId: id, stateId: zone.stateId, lgaId, lga: membership.lga, services: membership.serviceAvailabilities };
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
