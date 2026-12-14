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
export function resolveServiceZoneForAdministrativeLocation(zones, administrativeLocation, coordinates = null) {
  if (!administrativeLocation?.stateId) return { status: "not-found" };
  const stateZones = zones.filter(zone =>
    (zone.state?.id ?? zone.stateId) === administrativeLocation.stateId
  );
  if (stateZones.length === 0) return { status: "not-found" };
  if (stateZones.length === 1) {
    return { status: "resolved", zone: stateZones[0], resolution: "STATE_WIDE" };
  }

  // New records are State-wide. Prefer a single State-wide record when present.
  // Until legacy LGA records are reconciled, retain their prior LGA-based lookup
  // so existing bookings and quotes do not become unavailable during rollout.
  const stateWideZones = stateZones.filter(zone =>
    zone.coverageScope !== "SELECTED_LGAS" &&
    !(zone.lga?.id ?? zone.lgaId) &&
    (zone.lgaAssociations ?? []).length === 0
  );
  if (stateWideZones.length === 1) {
    return { status: "resolved", zone: stateWideZones[0], resolution: "STATE_WIDE" };
  }
  if (stateWideZones.length > 1) {
    // Transitional fallback for already-active legacy zones that split one State
    // by custom polygons. New State-wide zones never depend on polygon geometry.
    if (coordinates) {
      const prepared = prepareServiceZoneBoundaries(stateWideZones);
      if (prepared.status !== "ready") return prepared;
      const legacyResolution = resolveServiceZoneForPoint(prepared, coordinates, administrativeLocation);
      if (legacyResolution.status === "resolved") {
        return { ...legacyResolution, resolution: "LEGACY_POLYGON_COMPATIBILITY" };
      }
      if (legacyResolution.status === "ambiguous") return legacyResolution;
    }
    return { status: "ambiguous", zoneIds: stateWideZones.map(zone => zone.id) };
  }

  const legacyLgaZones = stateZones.filter(zone => {
    const selected = zone.coverageScope === "SELECTED_LGAS"
      ? (zone.lgaAssociations ?? []).some(item =>
          item.stateId === administrativeLocation.stateId && item.lgaId === administrativeLocation.lgaId)
      : (zone.lga?.id ?? zone.lgaId) === administrativeLocation.lgaId;
    return selected;
  });
  if (legacyLgaZones.length === 1) {
    return { status: "resolved", zone: legacyLgaZones[0], resolution: "LEGACY_LGA_COMPATIBILITY" };
  }
  if (legacyLgaZones.length > 1) {
    return { status: "ambiguous", zoneIds: legacyLgaZones.map(zone => zone.id) };
  }
  return { status: "not-found" };
}
