import {
  classifyPointInValidatedServiceZoneBoundary,
  validateServiceZoneBoundary,
  serviceZoneBoundaryContainsValidated,
} from "./geojson-boundary.js";

/**
 * Validate active-zone boundaries once per booking request. Zones without a
 * boundary are intentionally not serviceable by coordinate resolution.
 */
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

/**
 * Resolve a WGS84 coordinate against prepared active, currently serviceable
 * zones. LGA-specific zones override state-wide zones within the same State.
 * Same-level and cross-State ambiguity remains fail-closed.
 */
export function resolveServiceZoneForPoint(prepared, coordinates) {
  if (prepared.status !== "ready") return prepared;
  const point = [coordinates.longitude, coordinates.latitude];
  const matches = [];

  for (const candidate of prepared.zones) {
    const classification = classifyPointInValidatedServiceZoneBoundary(candidate.boundaryGeoJson, point);
    if (classification === "inside" || classification === "boundary") {
      matches.push({ zone: candidate.zone, classification });
    }
  }

  if (matches.length === 0) return { status: "not-found" };
  if (matches.length === 1) {
    const selected = matches[0];
    return {
      status: "resolved",
      zone: selected.zone,
      classification: selected.classification,
      resolution: selected.zone.lga?.id ?? selected.zone.lgaId ? "LGA_SPECIFIC" : "STATE_WIDE",
      supersededZoneIds: [],
    };
  }
  const stateIds = new Set(matches.map(({ zone }) => zone.state?.id ?? zone.stateId ?? null));
  if (stateIds.size !== 1 || stateIds.has(null)) return { status: "ambiguous", zoneIds: matches.map(({ zone }) => zone.id) };
  const specific = matches.filter(({ zone }) => Boolean(zone.lga?.id ?? zone.lgaId));
  const preferred = specific.length ? specific : matches;
  if (preferred.length > 1) return { status: "ambiguous", zoneIds: preferred.map(({ zone }) => zone.id) };
  const selected = preferred[0];
  return { status: "resolved", zone: selected.zone, classification: selected.classification,
    resolution: specific.length ? "LGA_SPECIFIC" : "STATE_WIDE",
    supersededZoneIds: matches.filter(match => match !== selected).map(({ zone }) => zone.id) };
}

/**
 * The only permitted same-service overlap in the parcel flat-zone model is a
 * same-State LGA-specific zone fully contained by its state-wide fallback.
 */
export function isPermittedNestedServiceZoneOverlap(first, second, serviceType) {
  if (serviceType !== "PARCEL_DELIVERY") return false;
  const firstStateId = first.stateId ?? first.state?.id;
  const secondStateId = second.stateId ?? second.state?.id;
  if (!firstStateId || firstStateId !== secondStateId) return false;
  const firstIsLga = Boolean(first.lgaId ?? first.lga?.id);
  const secondIsLga = Boolean(second.lgaId ?? second.lga?.id);
  if (firstIsLga === secondIsLga) return false;
  const specific = firstIsLga ? first : second;
  const statewide = firstIsLga ? second : first;
  return Boolean(specific.boundaryGeoJson && statewide.boundaryGeoJson
    && serviceZoneBoundaryContainsValidated(statewide.boundaryGeoJson, specific.boundaryGeoJson));
}
