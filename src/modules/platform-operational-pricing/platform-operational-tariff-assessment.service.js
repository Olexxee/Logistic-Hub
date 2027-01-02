import { isCanonicalPlatformRouteWeightBand } from "../platform-route-pricing/platform-route-weight-bands.js";
import { packageCategoryLookupValues, resolveStoredPackageCategory } from "../../shared/domain/package-categories.js";
import { resolveGeographicCorridor } from "../geographic-corridors/geographic-corridor-resolver.service.js";

const positiveInteger = value => Number.isInteger(value) && value > 0;
const activeAt = (record, at) => Boolean(record?.isEnabled
  && (!record.startsAt || record.startsAt <= at)
  && (!record.endsAt || record.endsAt > at));

function inputError(message) {
  const error = new TypeError(message);
  error.code = "INVALID_OPERATIONAL_TARIFF_ASSESSMENT_INPUT";
  return error;
}

function validateInput({ tx, route, packages, currency, now, geographicRequest }) {
  if (!tx?.platformOperationalTariff?.findMany
    || !tx?.platformOperationalTariffAvailability?.findFirst) {
    throw inputError("A transaction client with operational tariff and availability queries is required.");
  }
  const supportedModes = new Set(["HUB_ASSISTED", "HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED", "HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"]);
  if (!route || !supportedModes.has(route.routeMode) || !Array.isArray(route.legs) || route.legs.length === 0) {
    throw inputError("A supported, resolved platform-operational route with operational legs is required.");
  }
  if (!Array.isArray(packages) || packages.length === 0) throw inputError("At least one package is required.");
  if (packages.some(pkg => !pkg || !resolveStoredPackageCategory(pkg.packageCategory))) {
    throw inputError("Every package must have a resolved package category.");
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) throw inputError("Currency must be a three-letter uppercase code.");
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw inputError("A valid assessment timestamp is required.");
  if (geographicRequest) {
    const fields = ["pickupStateId", "pickupLgaId", "destinationStateId", "destinationLgaId"];
    if (fields.some(field => typeof geographicRequest[field] !== "string" || !geographicRequest[field].trim())) {
      throw inputError("Canonical hub-assisted pricing requires all four explicit State/LGA endpoint identifiers.");
    }
    if (geographicRequest.pickupLgaId === geographicRequest.destinationLgaId) {
      throw inputError("Pickup and destination LGAs must differ for canonical hub-assisted pricing.");
    }
  }
  const orderedLegs = [...route.legs].sort((a, b) => a.sequence - b.sequence);
  if (route.routeMode.startsWith("HUB_DROP_OFF_")
    && (route.senderHandoffMode !== "HUB_DROP_OFF" || !route.senderHubPointId
      || orderedLegs[0]?.originHubPointId !== route.senderHubPointId)) {
    throw inputError("Sender hub-drop-off tariff assessment must begin at the exact selected sender hub.");
  }
  if (route.routeMode.startsWith("HUB_COLLECTION_")
    && (route.recipientHandoffMode !== "HUB_COLLECTION" || !route.recipientHubPointId
      || orderedLegs.at(-1)?.destinationHubPointId !== route.recipientHubPointId)) {
    throw inputError("Recipient collection tariff assessment must end at the exact selected collection hub.");
  }
  if (orderedLegs.some((leg, index) => leg.sequence !== index + 1)) {
    throw inputError("Operational route leg sequences must be contiguous and start at one.");
  }
  if (route.routeMode === "HUB_ASSISTED") {
    if (orderedLegs.length < 3 || orderedLegs[0]?.type !== "LOCAL_PICKUP" || orderedLegs.at(-1)?.type !== "FINAL_MILE"
      || orderedLegs.filter(leg => leg.type === "LOCAL_PICKUP").length !== 1
      || orderedLegs.filter(leg => leg.type === "FINAL_MILE").length !== 1
      || orderedLegs.slice(1, -1).some(leg => leg.type !== "INTERSTATE_TRANSPORT")) {
      throw inputError("A HUB_ASSISTED route requires one pickup leg, one or more interstate legs, and one final-mile leg.");
    }
    const interstateLegs = orderedLegs.slice(1, -1);
    if (orderedLegs[0].destinationHubPointId !== interstateLegs[0].originHubPointId
      || interstateLegs.at(-1).destinationHubPointId !== orderedLegs.at(-1).originHubPointId
      || interstateLegs.some((leg, index) => index > 0 && interstateLegs[index - 1].destinationHubPointId !== leg.originHubPointId)) {
      throw inputError("HUB_ASSISTED legs must connect through the same resolved hub sequence.");
    }
  } else if (route.routeMode.startsWith("HUB_COLLECTION_")) {
    const senderUsesHub = route.senderHandoffMode === "HUB_DROP_OFF";
    if (route.routeMode === "HUB_COLLECTION_DIRECT") {
      if (senderUsesHub) {
        const [leg] = orderedLegs;
        if (orderedLegs.length !== 1 || leg.type !== "HUB_TRANSFER"
          || leg.originHubPointId !== route.senderHubPointId
          || leg.destinationHubPointId !== route.recipientHubPointId) {
          throw inputError("Same-State sender hub drop-off to recipient collection requires one HUB_TRANSFER between the exact selected hubs.");
        }
      } else if (orderedLegs.length === 1) {
        const [leg] = orderedLegs;
        if (leg.type !== "LOCAL_PICKUP" || leg.originHubPointId != null
          || leg.destinationHubPointId !== route.recipientHubPointId) {
          throw inputError("Same-LGA address pickup to recipient collection requires one LOCAL_PICKUP ending at the selected recipient hub.");
        }
      } else {
        const [pickup, transfer] = orderedLegs;
        if (orderedLegs.length !== 2 || pickup.type !== "LOCAL_PICKUP"
          || pickup.originHubPointId != null || !pickup.destinationHubPointId
          || transfer.type !== "HUB_TRANSFER"
          || transfer.originHubPointId !== pickup.destinationHubPointId
          || transfer.destinationHubPointId !== route.recipientHubPointId) {
          throw inputError("Same-State cross-LGA address pickup to recipient collection requires LOCAL_PICKUP to an origin hub followed by HUB_TRANSFER to the selected recipient hub.");
        }
      }
    } else {
      const expectedTypes = senderUsesHub ? ["INTERSTATE_TRANSPORT"] : ["LOCAL_PICKUP", "INTERSTATE_TRANSPORT"];
      if (orderedLegs.length !== expectedTypes.length
        || orderedLegs.some((leg, index) => leg.type !== expectedTypes[index])
        || orderedLegs.at(-1).destinationHubPointId !== route.recipientHubPointId
        || (!senderUsesHub && orderedLegs[0].destinationHubPointId !== orderedLegs[1].originHubPointId)
        || (senderUsesHub && orderedLegs[0].originHubPointId !== route.senderHubPointId)) {
        throw inputError("HUB_COLLECTION_HUB_ASSISTED must connect pickup/hub transfer to the selected recipient collection hub without a final-mile leg.");
      }
    }
  } else if (route.routeMode === "HUB_DROP_OFF_DIRECT") {
    const [leg] = orderedLegs;
    if (orderedLegs.length !== 1 || leg.type !== "FINAL_MILE"
      || !leg.originHubPointId || leg.destinationHubPointId != null
      || leg.originServiceZoneId == null || leg.destinationServiceZoneId == null) {
      throw inputError("HUB_DROP_OFF_DIRECT requires exactly one hub-origin FINAL_MILE leg.");
    }
  } else {
    const [transfer, finalMile] = orderedLegs;
    if (orderedLegs.length !== 2 || transfer.type !== "INTERSTATE_TRANSPORT"
      || finalMile.type !== "FINAL_MILE"
      || !transfer.originHubPointId || !transfer.destinationHubPointId
      || transfer.originHubPointId === transfer.destinationHubPointId
      || finalMile.originHubPointId !== transfer.destinationHubPointId
      || finalMile.destinationHubPointId != null
      || transfer.originServiceZoneId == null || transfer.destinationServiceZoneId == null
      || finalMile.originServiceZoneId !== transfer.destinationServiceZoneId
      || finalMile.destinationServiceZoneId !== transfer.destinationServiceZoneId) {
      throw inputError("HUB_DROP_OFF_HUB_ASSISTED requires an origin-hub interstate leg followed by destination-hub final mile.");
    }
  }
  for (const leg of orderedLegs) {
    if (leg.type === "LOCAL_PICKUP" || leg.type === "FINAL_MILE") {
      const zoneId = leg.type === "LOCAL_PICKUP" ? leg.originServiceZoneId : leg.destinationServiceZoneId;
      if (!zoneId) throw inputError(`${leg.type} requires its resolved service-zone identifier.`);
    } else if (leg.type === "INTERSTATE_TRANSPORT" || leg.type === "HUB_TRANSFER") {
      if (!leg.originHubPointId || !leg.destinationHubPointId || leg.originHubPointId === leg.destinationHubPointId) {
        throw inputError(`${leg.type} requires distinct resolved origin and destination hubs.`);
      }
    }
  }
}

function locatorFor(leg, canonicalLgaEndpoints = null) {
  if (leg.type === "LOCAL_PICKUP" || leg.type === "FINAL_MILE") {
    if (canonicalLgaEndpoints) {
      return {
        scope: "LOCAL_LGA",
        legType: leg.type,
        serviceZoneId: null,
        geographicEndpointId: leg.type === "LOCAL_PICKUP"
          ? canonicalLgaEndpoints.origin.id
          : canonicalLgaEndpoints.destination.id,
        originHubPointId: null,
        destinationHubPointId: null,
        hubPointId: null,
        operationType: null,
      };
    }
    return {
      scope: "LOCAL_ZONE",
      legType: leg.type,
      serviceZoneId: leg.type === "LOCAL_PICKUP" ? leg.originServiceZoneId : leg.destinationServiceZoneId,
      geographicEndpointId: null,
      originHubPointId: null,
      destinationHubPointId: null,
      hubPointId: null,
      operationType: null,
    };
  }
  return {
    scope: "HUB_PAIR",
    legType: leg.type,
    serviceZoneId: null,
    geographicEndpointId: null,
    originHubPointId: leg.originHubPointId,
    destinationHubPointId: leg.destinationHubPointId,
    hubPointId: null,
    operationType: null,
  };
}

function fitsDimensions(tariff, pkg) {
  return [["lengthMm", tariff.maxLengthMm], ["widthMm", tariff.maxWidthMm], ["heightMm", tariff.maxHeightMm]]
    .every(([field, limit]) => limit == null || (positiveInteger(pkg[field]) && pkg[field] <= limit));
}

function snapshotTariff(tariff) {
  return {
    id: tariff.id,
    version: tariff.version,
    scope: tariff.scope,
    legType: tariff.legType,
    operationType: tariff.operationType ?? null,
    serviceZoneId: tariff.serviceZoneId ?? null,
    geographicEndpointId: tariff.geographicEndpointId ?? null,
    originHubPointId: tariff.originHubPointId ?? null,
    destinationHubPointId: tariff.destinationHubPointId ?? null,
    hubPointId: tariff.hubPointId ?? null,
    parcelCategory: tariff.parcelCategory,
    minWeightGrams: tariff.minWeightGrams,
    maxWeightGrams: tariff.maxWeightGrams,
    maxLengthMm: tariff.maxLengthMm ?? null,
    maxWidthMm: tariff.maxWidthMm ?? null,
    maxHeightMm: tariff.maxHeightMm ?? null,
    currency: tariff.currency,
    customerChargeMinor: tariff.customerChargeMinor.toString(),
    platformChargeMinor: tariff.platformChargeMinor.toString(),
    effectiveFrom: tariff.effectiveFrom.toISOString(),
    effectiveUntil: tariff.effectiveUntil?.toISOString() ?? null,
  };
}

function result(status, reason, route, now, extra = {}) {
  return {
    status,
    reason,
    routeMode: route.routeMode,
    routeSnapshot: {
      routeMode: route.routeMode,
      ...(route.senderHandoffMode ? { senderHandoffMode: route.senderHandoffMode, senderHubPointId: route.senderHubPointId } : {}),
      ...(route.recipientHandoffMode ? { recipientHandoffMode: route.recipientHandoffMode, recipientHubPointId: route.recipientHubPointId } : {}),
      routePlanVersion: ["HUB_COLLECTION_DIRECT", "HUB_COLLECTION_HUB_ASSISTED"].includes(route.routeMode) ? 3
        : ["HUB_DROP_OFF_DIRECT", "HUB_DROP_OFF_HUB_ASSISTED"].includes(route.routeMode) ? 2 : 1,
      ...(route.geographicRequest ? { geographicRequest: route.geographicRequest } : {}),
      ...(route.geographicResolution ? { geographicResolution: route.geographicResolution } : {}),
      origin: route.origin ?? null,
      destination: route.destination ?? null,
      originHub: route.originHub ?? null,
      destinationHub: route.destinationHub ?? null,
      legs: [...route.legs].sort((a, b) => a.sequence - b.sequence).map(leg => ({
        sequence: leg.sequence,
        type: leg.type,
        originServiceZoneId: leg.originServiceZoneId ?? null,
        destinationServiceZoneId: leg.destinationServiceZoneId ?? null,
        ...(leg.geographicEndpointId ? { geographicEndpointId: leg.geographicEndpointId } : {}),
        originHubPointId: leg.originHubPointId ?? null,
        destinationHubPointId: leg.destinationHubPointId ?? null,
        origin: {
          latitude: leg.originLatitude == null ? null : Number(leg.originLatitude),
          longitude: leg.originLongitude == null ? null : Number(leg.originLongitude),
        },
        destination: {
          latitude: leg.destinationLatitude == null ? null : Number(leg.destinationLatitude),
          longitude: leg.destinationLongitude == null ? null : Number(leg.destinationLongitude),
        },
      })),
    },
    assessedAt: now.toISOString(),
    currency: extra.currency ?? null,
    packageCount: extra.packageCount ?? 0,
    legs: extra.legs ?? [],
    handling: extra.handling ?? { status: "NOT_ASSESSED", items: [] },
    totals: extra.totals ?? null,
    executionReadiness: {
      status: "NOT_ASSESSED",
      reason: "Execution eligibility and internal costs must be resolved independently from customer tariffs.",
    },
  };
}

/**
 * Assesses customer-facing tariffs against an already resolved HUB_ASSISTED route.
 * It is intentionally read-only: callers own quote persistence and lifecycle.
 */
export async function assessPlatformOperationalTariffs({
  tx, route, packages, currency, now, handlingOperations = [], geographicRequest = null,
}) {
  validateInput({ tx, route, packages, currency, now, geographicRequest });
  let assessmentRoute = geographicRequest ? { ...route, geographicRequest } : route;
  if (packages.some(pkg => !positiveInteger(pkg.weightGrams))) {
    return result("REQUIRES_MEASUREMENT",
      "Every package requires a positive weight in whole grams before an operational tariff can be matched.",
      assessmentRoute, now, { currency, packageCount: packages.length });
  }

  if (packages.some(pkg => pkg.weightGrams > 30000)) {
    return result("REQUIRES_MANUAL_ASSESSMENT",
      "Packages above the canonical 30 kg tariff ceiling require manual freight assessment.",
      assessmentRoute, now, { currency, packageCount: packages.length });
  }

  if (!Array.isArray(handlingOperations)) throw inputError("handlingOperations must be an array.");
  const chargeableOperations = handlingOperations.filter(operation => operation?.status !== "CANCELLED");
  if (chargeableOperations.some(operation => operation?.status !== "COMPLETED"
    || !operation.authorizedByUserId || !operation.authorizedAt
    || !operation.customerAuthorizedByUserId || !operation.customerAuthorizedAt
    || !operation.completedByUserId || !operation.completedAt)) {
    return result("REQUIRES_OPERATIONAL_REVIEW",
      "Additional handling is billable only after operational authorization, customer authorization and completion by identified actors.",
      assessmentRoute, now, { currency, packageCount: packages.length, handling: { status: "NOT_COMPLETED_AND_AUTHORIZED", items: [] } });
  }
  if (chargeableOperations.length) {
    return result("REQUIRES_OPERATIONAL_REVIEW",
      "HubAdditionalOperation is attached to a delivery leg, not to the package(s) processed. Package attribution is required before a weight-banded handling tariff can be charged.",
      assessmentRoute, now, {
        currency, packageCount: packages.length,
        handling: { status: "PACKAGE_ATTRIBUTION_REQUIRED", items: [] },
      });
  }

  const orderedLegs = [...route.legs].sort((a, b) => a.sequence - b.sequence);
  let canonicalLgaEndpoints = null;
  if (geographicRequest) {
    const geographicResolution = await resolveGeographicCorridor({
      tx, serviceType: "PARCEL_DELIVERY",
      originStateId: geographicRequest.pickupStateId,
      originLgaId: geographicRequest.pickupLgaId,
      destinationStateId: geographicRequest.destinationStateId,
      destinationLgaId: geographicRequest.destinationLgaId,
      now,
    });
    assessmentRoute = { ...assessmentRoute, geographicResolution };
    if (geographicResolution.status !== "RESOLVED") {
      return result("NO_COVERAGE",
        `Canonical directed corridor or endpoint serviceability is unavailable (${geographicResolution.status}). No legacy zone/hub pricing fallback is permitted.`,
        assessmentRoute, now, { currency, packageCount: packages.length });
    }
    const originServiceZoneId = orderedLegs[0].originServiceZoneId;
    const destinationServiceZoneId = orderedLegs.at(-1).destinationServiceZoneId;
    if (!geographicResolution.endpointServiceAvailability.originServiceZoneIds.includes(originServiceZoneId)
      || !geographicResolution.endpointServiceAvailability.destinationServiceZoneIds.includes(destinationServiceZoneId)) {
      return result("NO_COVERAGE",
        "Coordinate-resolved local ServiceZones do not match the effective LGA service memberships supplied by the canonical endpoints.",
        assessmentRoute, now, { currency, packageCount: packages.length });
    }
    const [origin, destination] = await Promise.all([
      tx.geographicEndpoint.findUnique({ where: { canonicalKey: `LGA:${geographicRequest.pickupLgaId}` } }),
      tx.geographicEndpoint.findUnique({ where: { canonicalKey: `LGA:${geographicRequest.destinationLgaId}` } }),
    ]);
    if (!origin || origin.scope !== "LGA" || origin.stateId !== geographicRequest.pickupStateId || origin.lgaId !== geographicRequest.pickupLgaId
      || !destination || destination.scope !== "LGA" || destination.stateId !== geographicRequest.destinationStateId || destination.lgaId !== geographicRequest.destinationLgaId) {
      return result("NO_COVERAGE",
        "Canonical LGA endpoint identities are not configured for both local execution legs. No ServiceZone tariff fallback is permitted.",
        assessmentRoute, now, { currency, packageCount: packages.length });
    }
    canonicalLgaEndpoints = { origin, destination };
    assessmentRoute = {
      ...assessmentRoute,
      legs: orderedLegs.map(leg => ({
        ...leg,
        geographicEndpointId: leg.type === "LOCAL_PICKUP" ? origin.id
          : leg.type === "FINAL_MILE" ? destination.id : null,
      })),
    };
  }
  const assessedLegs = [];
  let customerChargeMinor = 0n;
  let platformChargeMinor = 0n;

  for (const leg of orderedLegs) {
    const locator = locatorFor(leg, canonicalLgaEndpoints);
    const exactLocator = {
      scope: locator.scope,
      serviceType: "PARCEL_DELIVERY",
      legType: locator.legType,
      operationType: null,
      serviceZoneId: locator.serviceZoneId,
      geographicEndpointId: locator.geographicEndpointId,
      originHubPointId: locator.originHubPointId,
      destinationHubPointId: locator.destinationHubPointId,
      hubPointId: null,
    };
    const availability = await tx.platformOperationalTariffAvailability.findFirst({
      where: {
        ...exactLocator,
        isEnabled: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        ],
      },
    });
    if (!activeAt(availability, now)) {
      return result("NO_COVERAGE", `No enabled, effective availability exists for route leg ${leg.sequence} (${leg.type}). No other pricing scope is substituted.`,
        assessmentRoute, now, { currency, packageCount: packages.length });
    }

    const tariffs = await tx.platformOperationalTariff.findMany({
      where: {
        ...exactLocator,
        parcelCategory: { in: packageCategoryLookupValues(packages.map(pkg => pkg.packageCategory)) },
        currency,
        status: "ACTIVE",
        effectiveFrom: { lte: now },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
      },
      orderBy: [{ parcelCategory: "asc" }, { version: "desc" }, { id: "asc" }],
    });

    const packageAssessments = [];
    for (let index = 0; index < packages.length; index += 1) {
      const pkg = packages[index];
      const category = resolveStoredPackageCategory(pkg.packageCategory);
      const matches = tariffs.filter(tariff =>
        resolveStoredPackageCategory(tariff.parcelCategory) === category
        && isCanonicalPlatformRouteWeightBand(tariff.minWeightGrams, tariff.maxWeightGrams)
        && pkg.weightGrams >= tariff.minWeightGrams
        && (tariff.maxWeightGrams == null || pkg.weightGrams <= tariff.maxWeightGrams)
        && fitsDimensions(tariff, pkg));
      if (matches.length !== 1) {
        const ambiguous = matches.length > 1;
        return result(ambiguous ? "PRICING_AMBIGUOUS" : "NO_COVERAGE",
          ambiguous
            ? `More than one active operational tariff matches package ${pkg.id ?? index + 1} on route leg ${leg.sequence}.`
            : `No active operational tariff matches package ${pkg.id ?? index + 1} on route leg ${leg.sequence} (${leg.type}).`,
          assessmentRoute, now, { currency, packageCount: packages.length });
      }
      const tariff = matches[0];
      const charge = tariff.customerChargeMinor;
      const platform = tariff.platformChargeMinor;
      customerChargeMinor += charge;
      platformChargeMinor += platform;
      packageAssessments.push({
        packageId: pkg.id ?? null,
        packageSequence: index + 1,
        packageCategory: category,
        weightGrams: pkg.weightGrams,
        dimensionsMm: {
          length: pkg.lengthMm ?? null, width: pkg.widthMm ?? null, height: pkg.heightMm ?? null,
        },
        tariff: snapshotTariff(tariff),
      });
    }
    assessedLegs.push({
      sequence: leg.sequence,
      type: leg.type,
      originServiceZoneId: leg.originServiceZoneId ?? null,
      destinationServiceZoneId: leg.destinationServiceZoneId ?? null,
      geographicEndpointId: locator.geographicEndpointId ?? null,
      originHubPointId: leg.originHubPointId ?? null,
      destinationHubPointId: leg.destinationHubPointId ?? null,
      packages: packageAssessments,
    });
  }

  return result("QUOTED", null, assessmentRoute, now, {
    currency,
    packageCount: packages.length,
    legs: assessedLegs,
    totals: {
      customerChargeMinor: customerChargeMinor.toString(),
      platformChargeMinor: platformChargeMinor.toString(),
      totalCustomerChargeMinor: (customerChargeMinor + platformChargeMinor).toString(),
    },
    handling: { status: "NO_CHARGEABLE_OPERATIONS", items: [] },
  });
}
