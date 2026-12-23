import { ConflictError, NotFoundError } from "../../shared/http/app-error.js";

export async function ensureLgaGeographicEndpoint(tx, { stateId, lgaId }) {
  if (!tx?.lGA?.findFirst || !tx?.geographicEndpoint?.upsert
    || typeof stateId !== "string" || !stateId.trim()
    || typeof lgaId !== "string" || !lgaId.trim()) {
    throw new TypeError("A transaction and canonical State/LGA identifiers are required.");
  }
  const lga = await tx.lGA.findFirst({
    where: { id: lgaId, stateId },
    select: { id: true, stateId: true },
  });
  if (!lga) {
    throw new NotFoundError("The supplied LGA does not belong to the supplied State.", "CANONICAL_LGA_NOT_FOUND");
  }
  return tx.geographicEndpoint.upsert({
    where: { canonicalKey: `LGA:${lga.id}` },
    create: {
      scope: "LGA",
      stateId: lga.stateId,
      lgaId: lga.id,
      canonicalKey: `LGA:${lga.id}`,
    },
    update: {},
  });
}

export async function assertLgaParcelServiceable(tx, { stateId, lgaId, serviceType = "PARCEL_DELIVERY", at, errorCode = "CANONICAL_LGA_SERVICE_UNAVAILABLE" }) {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
    throw new TypeError("A valid serviceability assessment timestamp is required.");
  }
  const memberships = await tx.serviceZoneLga.findMany({
    where: {
      stateId,
      lgaId,
      serviceZone: {
        isActive: true,
        state: { isActive: true, country: { isActive: true } },
      },
      serviceAvailabilities: {
        some: {
          serviceType,
          isEnabled: true,
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: at } }] },
            { OR: [{ endsAt: null }, { endsAt: { gt: at } }] },
          ],
        },
      },
    },
    select: { serviceZoneId: true },
  });
  if (!memberships.length) {
    throw new ConflictError(
      "The LGA must have an active State/country and at least one effective parcel service-zone membership.",
      errorCode,
    );
  }
  return [...new Set(memberships.map(item => item.serviceZoneId))];
}
