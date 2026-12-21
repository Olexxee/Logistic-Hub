import { isCanonicalPlatformRouteWeightBand } from "./platform-route-weight-bands.js";
import { resolveGeographicCorridor } from "../geographic-corridors/geographic-corridor-resolver.service.js";

const isPositiveInteger = value => Number.isInteger(value) && value > 0;

export function rateFitsPackage(rate, pkg) {
  if (!isPositiveInteger(pkg.weightGrams) || pkg.weightGrams < rate.minWeightGrams) return false;
  if (rate.maxWeightGrams != null && pkg.weightGrams > rate.maxWeightGrams) return false;
  for (const [dimension, limit] of [["lengthMm", rate.maxLengthMm], ["widthMm", rate.maxWidthMm], ["heightMm", rate.maxHeightMm]]) {
    if (limit != null && (!isPositiveInteger(pkg[dimension]) || pkg[dimension] > limit)) return false;
  }
  return true;
}

function validateAssessmentInput(input) {
  const { tx, packages, currency, now } = input;
  if (!tx?.platformRouteAvailability?.findFirst || !tx?.platformRouteRate?.findMany) {
    throw new TypeError("A transaction client with route availability and tariff queries is required.");
  }

  const canonicalFields = ["originStateId", "originLgaId", "destinationStateId", "destinationLgaId"];
  const canonicalCount = canonicalFields.filter(field => typeof input[field] === "string" && input[field].trim()).length;
  const hasAnyCanonical = canonicalFields.some(field => input[field] != null);
  const hasLegacy = input.originServiceZoneId != null || input.destinationServiceZoneId != null;

  if (hasAnyCanonical) {
    if (canonicalCount !== canonicalFields.length || hasLegacy) {
      throw new TypeError("Canonical pricing requires all four State/LGA IDs and cannot be mixed with legacy service-zone identifiers.");
    }
    if (input.originLgaId === input.destinationLgaId) {
      throw new TypeError("Origin and destination LGAs must differ.");
    }
  } else if (
    typeof input.originServiceZoneId !== "string" || !input.originServiceZoneId.trim()
    || typeof input.destinationServiceZoneId !== "string" || !input.destinationServiceZoneId.trim()
    || input.originServiceZoneId === input.destinationServiceZoneId
  ) {
    throw new TypeError("Two distinct, server-resolved service-zone identifiers or complete canonical endpoint identities are required.");
  }

  if (!Array.isArray(packages) || packages.length === 0 || packages.some(pkg => !pkg || typeof pkg !== "object" || Array.isArray(pkg))) {
    throw new TypeError("At least one valid package is required for tariff assessment.");
  }
  if (packages.some(pkg => typeof pkg.packageCategory !== "string" || !pkg.packageCategory.trim())) {
    throw new TypeError("Every package must have a resolved package category.");
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    throw new TypeError("Currency must be a three-letter uppercase code.");
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError("A valid assessment timestamp is required.");
  }
}

function effectiveWindow(now) {
  return {
    AND: [
      { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
      { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
    ],
  };
}

function failed(status, reason, packageCount, routeSnapshot, now, extra = {}) {
  return {
    status,
    options: [],
    assessment: {
      status,
      packageCount,
      reason,
      routeSnapshot,
      assessedAt: now.toISOString(),
      ...extra,
    },
  };
}

export async function assessPlatformRouteTariffs({
  tx,
  originServiceZoneId,
  destinationServiceZoneId,
  originStateId,
  originLgaId,
  destinationStateId,
  destinationLgaId,
  packages,
  currency,
  now,
  routeSnapshot,
  expiresAt,
}) {
  const input = {
    tx, originServiceZoneId, destinationServiceZoneId,
    originStateId, originLgaId, destinationStateId, destinationLgaId,
    packages, currency, now,
  };
  validateAssessmentInput(input);

  const canonical = originStateId != null;
  let geographicResolution = null;
  let assessmentRouteSnapshot = routeSnapshot;

  if (canonical) {
    geographicResolution = await resolveGeographicCorridor({
      tx, serviceType: "PARCEL_DELIVERY",
      originStateId, originLgaId, destinationStateId, destinationLgaId, now,
    });
    if (geographicResolution.status !== "RESOLVED") {
      return failed(
        geographicResolution.status,
        "The canonical directed corridor or endpoint service availability is not eligible for platform direct parcel pricing.",
        packages.length,
        routeSnapshot,
        now,
        { geographicResolution },
      );
    }
    assessmentRouteSnapshot = { ...(routeSnapshot ?? {}), geographicResolution };
  }

  if (packages.some(pkg => !isPositiveInteger(pkg.weightGrams))) {
    return failed(
      "REQUIRES_MEASUREMENT",
      "A positive package weight in whole grams is required for a defensible platform tariff match. No estimated weight is generated.",
      packages.length,
      assessmentRouteSnapshot,
      now,
    );
  }

  const locator = canonical
    ? { geographicCorridorId: geographicResolution.corridor.id, serviceType: "PARCEL_DELIVERY" }
    : { originServiceZoneId, destinationServiceZoneId, serviceType: "PARCEL_DELIVERY" };

  const availability = await tx.platformRouteAvailability.findFirst({
    where: { ...locator, isEnabled: true, ...effectiveWindow(now) },
  });
  if (!availability) {
    return failed(
      "REQUIRES_OPERATIONAL_PRICING",
      "This directed corridor has not been approved for platform parcel pricing.",
      packages.length,
      assessmentRouteSnapshot,
      now,
      canonical ? { geographicResolution } : {},
    );
  }

  const rates = await tx.platformRouteRate.findMany({
    where: {
      ...locator,
      parcelCategory: { in: [...new Set(packages.map(pkg => pkg.packageCategory.trim()))] },
      currency,
      status: "ACTIVE",
      effectiveFrom: { lte: now },
      AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
    },
    orderBy: [{ parcelCategory: "asc" }, { version: "desc" }, { id: "asc" }],
  });

  const packageMatches = [];
  for (let index = 0; index < packages.length; index += 1) {
    const pkg = packages[index];
    const matches = rates.filter(rate =>
      rate.parcelCategory === pkg.packageCategory.trim()
      && isCanonicalPlatformRouteWeightBand(rate.minWeightGrams, rate.maxWeightGrams)
      && rateFitsPackage(rate, pkg)
    );
    if (matches.length !== 1) {
      return failed(
        matches.length > 1 ? "PRICING_AMBIGUOUS" : "NO_COVERAGE",
        matches.length > 1
          ? "More than one active platform tariff matches a package. An administrator must resolve overlapping tariff bands."
          : "No active platform tariff matches every package on this directed corridor.",
        packages.length,
        assessmentRouteSnapshot,
        now,
        canonical ? { geographicResolution } : {},
      );
    }
    packageMatches.push({ pkg, rate: matches[0], index });
  }

  const logisticsCost = packageMatches.reduce((sum, item) => sum + item.rate.customerTransportChargeMinor, 0n);
  const platformCharge = packageMatches.reduce((sum, item) => sum + item.rate.platformChargeMinor, 0n);
  const driverPayout = packageMatches.reduce((sum, item) => sum + item.rate.driverPayoutMinor, 0n);
  const transit = packageMatches.map(item => item.rate.estimatedTransitMinutes).filter(Number.isInteger);

  return {
    status: "QUOTED",
    assessment: {
      status: "DECLARED",
      packageCount: packages.length,
      source: canonical ? "PLATFORM_ROUTE_RATE_CANONICAL_CORRIDOR" : "PLATFORM_ROUTE_RATE",
      operationalPlanStatus: "FULLY_PRICED",
      routeSnapshot: assessmentRouteSnapshot,
      ...(canonical ? { geographicResolution } : {}),
      assessedAt: now.toISOString(),
    },
    options: [{
      agreementId: null,
      rateCardId: null,
      currency,
      logisticsCost,
      platformCharge,
      customerCharge: logisticsCost + platformCharge,
      driverPayout,
      estimatedTransitMinutes: transit.length ? Math.max(...transit) : null,
      rateSnapshot: packageMatches.map(({ pkg, rate, index }) => ({
        packageRef: pkg.externalPackageRef ?? `package-${index + 1}`,
        externalPackageRef: pkg.externalPackageRef ?? null,
        packageCategory: pkg.packageCategory.trim(),
        weightGrams: pkg.weightGrams,
        lengthMm: pkg.lengthMm ?? null,
        widthMm: pkg.widthMm ?? null,
        heightMm: pkg.heightMm ?? null,
        rateId: rate.id,
        rateVersion: rate.version,
        ...(canonical ? {
          geographicCorridorId: geographicResolution.corridor.id,
          geographicCorridorPolicyVersion: geographicResolution.corridor.policyVersion,
          geographicMatchMode: geographicResolution.matchMode,
        } : {}),
        customerTransportChargeMinor: rate.customerTransportChargeMinor.toString(),
        platformChargeMinor: rate.platformChargeMinor.toString(),
        driverPayoutMinor: rate.driverPayoutMinor.toString(),
        minWeightGrams: rate.minWeightGrams,
        maxWeightGrams: rate.maxWeightGrams,
        maxLengthMm: rate.maxLengthMm,
        maxWidthMm: rate.maxWidthMm,
        maxHeightMm: rate.maxHeightMm,
        estimatedTransitMinutes: rate.estimatedTransitMinutes,
      })),
      optionCode: "OPTION-01",
      routeSnapshot: assessmentRouteSnapshot,
      expiresAt,
    }],
  };
}
