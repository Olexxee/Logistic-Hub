import { prepareServiceZoneBoundaries, resolveServiceZoneForPoint } from "./service-zone-resolution.js";
import { ConflictError } from "../../shared/http/app-error.js";

const activeParcelAvailability = now => ({
  serviceType: "PARCEL_DELIVERY",
  isEnabled: true,
  AND: [
    { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
    { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
  ],
});

export async function assertParcelServiceableZoneIds(tx, zoneIds, now = new Date()) {
  const requiredIds = [...new Set(zoneIds.filter(Boolean))];
  if (requiredIds.length !== zoneIds.length || requiredIds.length === 0) {
    throw new ConflictError("Both pickup and destination service zones are required.", "PARCEL_SERVICE_ZONE_INVALID");
  }
  const zones = await tx.serviceZone.findMany({
    where: {
      id: { in: requiredIds },
      isActive: true,
      state: { isActive: true, country: { isActive: true } },
      availability: { some: activeParcelAvailability(now) },
    },
    select: { id: true },
  });
  if (zones.length !== requiredIds.length) {
    throw new ConflictError(
      "Pickup and destination zones must both retain active parcel-delivery availability.",
      "PARCEL_SERVICE_UNAVAILABLE",
    );
  }
  return requiredIds;
}

export async function resolveParcelServiceZonesByCoordinates(tx, {
  pickup, destination, pickupZoneHint, destinationZoneHint, now = new Date(),
}) {
  const zones = await tx.serviceZone.findMany({
    where: {
      isActive: true,
      state: { isActive: true, country: { isActive: true } },
      availability: { some: activeParcelAvailability(now) },
    },
    select: { id: true, code: true, name: true, boundaryGeoJson: true },
  });
  const prepared = prepareServiceZoneBoundaries(zones);
  if (prepared.status !== "ready") {
    throw new ConflictError(
      "A service-zone boundary is invalid. Route resolution is temporarily unavailable.",
      "SERVICE_ZONE_BOUNDARY_INVALID",
    );
  }
  const resolve = point => resolveServiceZoneForPoint(prepared, point);
  const pickupResult = resolve(pickup);
  const destinationResult = resolve(destination);

  for (const [label, result] of [["pickup", pickupResult], ["destination", destinationResult]]) {
    if (result.status === "ambiguous") {
      throw new ConflictError(
        `The ${label} coordinates match overlapping service zones. The route cannot be priced safely.`,
        "SERVICE_ZONE_AMBIGUOUS",
      );
    }
    if (result.status !== "resolved") {
      throw new ConflictError(
        `The ${label} coordinates are outside active parcel-delivery service zones.`,
        "SERVICE_ZONE_NOT_SERVICEABLE",
      );
    }
  }

  const pickupServiceZoneId = pickupResult.zone.id;
  const destinationServiceZoneId = destinationResult.zone.id;
  if (pickupZoneHint && pickupZoneHint !== pickupServiceZoneId
    || destinationZoneHint && destinationZoneHint !== destinationServiceZoneId) {
    throw new ConflictError(
      "The supplied service-zone hints do not match the zones resolved from the coordinates.",
      "SERVICE_ZONE_RESOLUTION_MISMATCH",
    );
  }
  return { pickupServiceZoneId, destinationServiceZoneId };
}
