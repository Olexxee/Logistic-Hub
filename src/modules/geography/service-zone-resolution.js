import {
  classifyPointInValidatedServiceZoneBoundary,
  validateServiceZoneBoundary,
  serviceZoneBoundaryContainsValidated,
} from "./geojson-boundary.js";

export function prepareServiceZoneBoundaries(zones) {
  const prepared = [];
  for (const zone of zones) {
    if (zone.boundaryGeoJson == null) continue;
    const validation = validateServiceZoneBoundary(zone.boundaryGeoJson);
    if (!validation.valid) return { status: "invalid-boundary", zoneId: zone.id };
    prepared.push({ zone, boundaryGeoJson: zone.boundaryGeoJson });
  }
  return { status: "ready", zones: prepared };
}

function administrativeEligibility(zone, location) {
  if (!location) return true;
  const stateId = zone.state?.id ?? zone.stateId;
  if (!stateId || stateId !== location.stateId) return false;
  if (zone.coverageScope === "SELECTED_LGAS") {
    return (zone.lgaAssociations ?? []).some(item =>
      item.stateId === location.stateId && item.lgaId === location.lgaId);
  }
  const legacyLgaId = zone.lga?.id ?? zone.lgaId;
  return legacyLgaId ? legacyLgaId === location.lgaId : true;
}

export function resolveServiceZoneForPoint(prepared, coordinates, administrativeLocation = null) {
  if (prepared.status !== "ready") return prepared;
  const point = [coordinates.longitude, coordinates.latitude];
  const matches = [];
  for (const candidate of prepared.zones) {
    if (!administrativeEligibility(candidate.zone, administrativeLocation)) continue;
    const classification = classifyPointInValidatedServiceZoneBoundary(candidate.boundaryGeoJson, point);
    if (classification === "inside" || classification === "boundary") {
      matches.push({ zone: candidate.zone, classification });
    }
  }
  if (matches.length === 0) return { status: "not-found" };
  const isSpecific = zone => zone.coverageScope === "SELECTED_LGAS"
    || Boolean(zone.lga?.id ?? zone.lgaId);
  if (matches.length === 1) {
    const selected = matches[0];
    return {
      status: "resolved", zone: selected.zone, classification: selected.classification,
      resolution: isSpecific(selected.zone) ? "LGA_SPECIFIC" : "STATE_WIDE",
      supersededZoneIds: [],
    };
  }
  const stateIds = new Set(matches.map(({ zone }) => zone.state?.id ?? zone.stateId ?? null));
  if (stateIds.size !== 1 || stateIds.has(null)) {
    return { status: "ambiguous", zoneIds: matches.map(({ zone }) => zone.id) };
  }
  const specific = matches.filter(({ zone }) => isSpecific(zone));
  const preferred = specific.length ? specific : matches;
  if (preferred.length > 1) return { status: "ambiguous", zoneIds: preferred.map(({ zone }) => zone.id) };
  const selected = preferred[0];
  return {
    status: "resolved", zone: selected.zone, classification: selected.classification,
    resolution: specific.length ? "LGA_SPECIFIC" : "STATE_WIDE",
    supersededZoneIds: matches.filter(match => match !== selected).map(({ zone }) => zone.id),
  };
}

export function isPermittedNestedServiceZoneOverlap(first, second, serviceType) {
  if (serviceType !== "PARCEL_DELIVERY") return false;
  const firstStateId = first.stateId ?? first.state?.id;
  const secondStateId = second.stateId ?? second.state?.id;
  if (!firstStateId || firstStateId !== secondStateId) return false;
  const firstIsLga = first.coverageScope === "SELECTED_LGAS" || Boolean(first.lgaId ?? first.lga?.id);
  const secondIsLga = second.coverageScope === "SELECTED_LGAS" || Boolean(second.lgaId ?? second.lga?.id);
  if (firstIsLga === secondIsLga) return false;
  const specific = firstIsLga ? first : second;
  const statewide = firstIsLga ? second : first;
  return Boolean(specific.boundaryGeoJson && statewide.boundaryGeoJson
    && serviceZoneBoundaryContainsValidated(statewide.boundaryGeoJson, specific.boundaryGeoJson));
}

/**
 * State-only service-zone resolution. Administrative GPS resolution remains a
 * separate concern; the resolved State selects the service zone while the LGA
 * remains a regional location identity only.
 */
/**
 * Resolves serviceability by the exact administrative LGA and service type.
 * A State-level region is only a container; it does not imply that every LGA
 * or every service is enabled. Legacy LGA-specific zones remain compatible,
 * but State-wide fallback is intentionally forbidden.
 */
export function resolveServiceZoneForAdministrativeLocation(zones, administrativeLocation, coordinates = null, serviceType = null) {
  if (!administrativeLocation?.stateId || !administrativeLocation?.lgaId) return { status: "not-found" };
  const stateZones = zones.filter(zone =>
    (zone.state?.id ?? zone.stateId) === administrativeLocation.stateId
  );
  if (stateZones.length === 0) return { status: "not-found" };

  const eligible = stateZones.filter(zone => {
    const membership = (zone.lgaAssociations ?? []).find(item =>
      item.stateId === administrativeLocation.stateId && item.lgaId === administrativeLocation.lgaId
    );
    if (membership) {
      if (!serviceType) return true;
      return (membership.serviceAvailabilities ?? []).some(item =>
        item.serviceType === serviceType && item.isEnabled
      );
    }

    // Transitional support for old records that represented one LGA directly
    // on ServiceZone. Such a record never expands to other LGAs.
    const legacyLgaId = zone.lga?.id ?? zone.lgaId;
    if (!legacyLgaId || legacyLgaId !== administrativeLocation.lgaId) return false;
    if (!serviceType) return true;
    return (zone.availability ?? []).some(item =>
      item.serviceType === serviceType && item.isEnabled
    );
  });

  if (eligible.length === 0) return { status: "not-found" };
  if (eligible.length > 1) return { status: "ambiguous", zoneIds: eligible.map(zone => zone.id) };
  const zone = eligible[0];
  const isLegacy = !(zone.lgaAssociations ?? []).some(item =>
    item.stateId === administrativeLocation.stateId && item.lgaId === administrativeLocation.lgaId
  );
  return {
    status: "resolved",
    zone,
    resolution: isLegacy ? "LEGACY_LGA_COMPATIBILITY" : "LGA_SERVICE",
    supersededZoneIds: [],
  };
}
