import { ConflictError, ValidationError } from "../../shared/http/app-error.js";
import { resolveStoredPackageCategory } from "../../shared/domain/package-categories.js";

const senderModes = new Set(["ADDRESS_PICKUP", "HUB_DROP_OFF"]);
const recipientModes = new Set(["DOORSTEP_DELIVERY", "HUB_COLLECTION"]);

function assertModeReference(mode, hubPointId, allowedModes, defaultMode, label) {
  if (!allowedModes.has(mode)) {
    throw new ValidationError(`The ${label} handoff mode is invalid.`);
  }
  const requiresHub = mode !== defaultMode;
  if (requiresHub !== (typeof hubPointId === "string" && hubPointId.trim().length > 0)) {
    throw new ValidationError(
      `A hub ID is required only when ${label.toLowerCase()} handoff uses a hub.`,
      [{ path: label === "Sender" ? "senderHubPointId" : "recipientHubPointId", message: "Handoff mode and hub reference must be supplied together." }],
    );
  }
}

function isTemporarilyUnavailable(publicService, now) {
  if (!publicService?.unavailableFrom) return false;
  const startsAt = new Date(publicService.unavailableFrom);
  const endsAt = publicService.unavailableUntil ? new Date(publicService.unavailableUntil) : null;
  return startsAt <= now && (endsAt === null || endsAt > now);
}

function packageCategories(packages) {
  if (!Array.isArray(packages) || packages.length === 0) {
    throw new ValidationError("At least one package is required to validate a hub handoff.");
  }
  const categories = packages.map(pkg => resolveStoredPackageCategory(pkg.packageCategory));
  if (categories.some(category => category === null)) {
    throw new ValidationError("The booking contains an unsupported parcel category.");
  }
  return [...new Set(categories)];
}

function endpointZoneMatchesLocation(zone, location) {
  if (!zone || !location || (zone.state?.id ?? zone.stateId) !== location.stateId) return false;
  const membership = (zone.lgaAssociations ?? []).some(item =>
    item.stateId === location.stateId && item.lgaId === location.lgaId);
  if (membership) return true;
  const legacyLgaId = zone.lga?.id ?? zone.lgaId;
  return Boolean(legacyLgaId && legacyLgaId === location.lgaId);
}

function assertHubEligible({ hub, role, endpointZone, endpointLocation, categories, now }) {
  if (!hub || hub.status !== "ACTIVE") {
    throw new ConflictError("The selected hub is not currently available for parcel handoff.", "PARCEL_HANDOFF_HUB_UNAVAILABLE");
  }

  const publicService = hub.publicServices?.[0] ?? null;
  const actionEnabled = role === "SENDER" ? publicService?.acceptsDropOff : publicService?.supportsCollection;
  if (!publicService?.isDiscoverable || !actionEnabled) {
    throw new ConflictError("The selected hub does not support this parcel handoff action.", "PARCEL_HANDOFF_ACTION_UNSUPPORTED");
  }
  if (isTemporarilyUnavailable(publicService, now)) {
    throw new ConflictError("The selected hub is temporarily unavailable for parcel handoff.", "PARCEL_HANDOFF_HUB_TEMPORARILY_UNAVAILABLE");
  }

  if (hub.partnerId) {
    if (hub.partner?.status !== "ACTIVE" || hub.partner?.verificationStatus !== "VERIFIED") {
      throw new ConflictError("The selected hub's transport partner is not verified for operations.", "PARCEL_HANDOFF_OPERATOR_UNVERIFIED");
    }
  } else if (hub.operatorVerificationStatus !== "VERIFIED") {
    throw new ConflictError("The selected hub operator is not verified for customer handoff.", "PARCEL_HANDOFF_OPERATOR_UNVERIFIED");
  }

  if (!hub.serviceZone?.isActive || !hub.serviceZone?.availability?.length) {
    throw new ConflictError("The selected hub's Parcel Delivery service zone is not currently active and available.", "PARCEL_HANDOFF_SERVICE_ZONE_UNAVAILABLE");
  }

  const zoneId = endpointZone?.id;
  const stateId = endpointLocation?.stateId;
  if (!zoneId || !stateId || !endpointZoneMatchesLocation(endpointZone, endpointLocation)
    || hub.serviceZoneId !== zoneId
    || hub.serviceZone?.id !== zoneId || hub.serviceZone?.stateId !== stateId) {
    throw new ConflictError("The selected hub does not serve the booking endpoint's active State/LGA service zone.", "PARCEL_HANDOFF_SERVICE_ZONE_MISMATCH");
  }

  const accepted = new Set(
    (Array.isArray(hub.acceptedParcelTypes) ? hub.acceptedParcelTypes : [])
      .map(resolveStoredPackageCategory)
      .filter(Boolean),
  );
  if (categories.some(category => !accepted.has(category))) {
    throw new ConflictError("The selected hub does not accept every parcel category in this booking.", "PARCEL_HANDOFF_PACKAGE_CATEGORY_UNSUPPORTED");
  }

  return { id: hub.id, name: hub.name };
}

/**
 * Validate customer-selected hub handoff against the booking's transaction-scoped
 * endpoint assessment. The caller must pass its active Prisma transaction client
 * and the exact service zones/administrative identities returned by
 * assessParcelBookingLocations inside that same transaction.
 *
 * This helper deliberately does not reserve capacity or create delivery legs.
 * Booking create/update and quote assessment use it for transaction-scoped hub
 * eligibility. Route planning and quote acceptance independently pin and revalidate
 * the selected route; recipient release authorization remains a separate workflow.
 */
export async function validateParcelHandoffHubEligibility({
  tx,
  senderHandoffMode = "ADDRESS_PICKUP",
  senderHubPointId = null,
  recipientHandoffMode = "DOORSTEP_DELIVERY",
  recipientHubPointId = null,
  pickupZone,
  destinationZone,
  pickupAdministrativeLocation,
  destinationAdministrativeLocation,
  packages,
  now = new Date(),
} = {}) {
  if (!tx?.hubPoint?.findMany) throw new Error("A transaction-scoped Prisma client is required.");

  assertModeReference(senderHandoffMode, senderHubPointId, senderModes, "ADDRESS_PICKUP", "Sender");
  assertModeReference(recipientHandoffMode, recipientHubPointId, recipientModes, "DOORSTEP_DELIVERY", "Recipient");

  const categories = packageCategories(packages);
  const selections = [
    senderHandoffMode === "HUB_DROP_OFF" ? {
      id: senderHubPointId,
      role: "SENDER",
      endpointZone: pickupZone,
      endpointLocation: pickupAdministrativeLocation,
    } : null,
    recipientHandoffMode === "HUB_COLLECTION" ? {
      id: recipientHubPointId,
      role: "RECIPIENT",
      endpointZone: destinationZone,
      endpointLocation: destinationAdministrativeLocation,
    } : null,
  ].filter(Boolean);

  if (selections.length === 0) {
    return { senderHub: null, recipientHub: null };
  }

  const ids = [...new Set(selections.map(selection => selection.id))];
  const hubs = await tx.hubPoint.findMany({
    where: { id: { in: ids } },
    include: {
      publicServices: { where: { serviceType: "PARCEL_DELIVERY" }, take: 1 },
      serviceZone: {
        select: {
          id: true, stateId: true, isActive: true,
          availability: {
            where: {
              serviceType: "PARCEL_DELIVERY", isEnabled: true,
              AND: [
                { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
                { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
              ],
            },
            select: { id: true },
          },
        },
      },
      partner: { select: { status: true, verificationStatus: true } },
    },
  });
  const byId = new Map(hubs.map(hub => [hub.id, hub]));
  const result = { senderHub: null, recipientHub: null };

  for (const selection of selections) {
    const hub = byId.get(selection.id);
    const eligibleHub = assertHubEligible({
      hub,
      role: selection.role,
      endpointZone: selection.endpointZone,
      endpointLocation: selection.endpointLocation,
      categories,
      now,
    });
    if (selection.role === "SENDER") result.senderHub = eligibleHub;
    else result.recipientHub = eligibleHub;
  }

  return result;
}
