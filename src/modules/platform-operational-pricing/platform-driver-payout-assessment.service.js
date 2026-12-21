import { packageCategoryLookupValues, resolveStoredPackageCategory } from "../../shared/domain/package-categories.js";
import { assertLgaParcelServiceable } from "../geographic-corridors/geographic-endpoint.repository.js";

function inputError(message) {
  const error = new TypeError(message);
  error.code = "INVALID_DRIVER_PAYOUT_ASSESSMENT";
  return error;
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function serviceZoneForLeg(leg) {
  if (leg.type === "LOCAL_PICKUP") return leg.originServiceZoneId;
  if (leg.type === "FINAL_MILE") return leg.destinationServiceZoneId;
  return null;
}

function activeAt(rule, now) {
  return rule?.status === "ACTIVE"
    && rule.effectiveFrom <= now
    && (rule.effectiveUntil == null || rule.effectiveUntil > now);
}

function canonicalEndpointForLeg(booking, legType) {
  const fields = [booking?.pickupStateId, booking?.pickupLgaId, booking?.destinationStateId, booking?.destinationLgaId];
  const count = fields.filter(value => typeof value === "string" && value.trim()).length;
  if (count === 0) return { mode: "LEGACY" };
  if (count !== fields.length) return { mode: "INVALID" };
  return legType === "LOCAL_PICKUP"
    ? { mode: "CANONICAL", stateId: booking.pickupStateId, lgaId: booking.pickupLgaId }
    : { mode: "CANONICAL", stateId: booking.destinationStateId, lgaId: booking.destinationLgaId };
}

/**
 * Resolves internal driver compensation for one local execution leg.
 * This deliberately does not inspect or accept customer tariff amounts.
 *
 * LOCAL_PICKUP is scoped to its origin service zone; FINAL_MILE is scoped
 * to its destination service zone. Hub-transfer and interstate legs are
 * partner-execution legs and are not eligible for this rule family.
 */
export async function assessPlatformDriverPayout({ tx, leg, booking = leg?.parcelBooking, packages, currency, now }) {
  if (!tx?.platformDriverPayoutRule || !leg || !Array.isArray(packages)
    || packages.length === 0 || typeof currency !== "string"
    || !/^[A-Z]{3}$/.test(currency) || !(now instanceof Date)
    || Number.isNaN(now.getTime())) {
    throw inputError("A transaction, delivery leg, non-empty package list, ISO currency and valid assessment time are required.");
  }

  const serviceZoneId = serviceZoneForLeg(leg);
  if (!serviceZoneId) {
    return {
      status: "NOT_APPLICABLE",
      reason: "This delivery-leg type is not eligible for platform local-driver payout rules.",
      deliveryLegId: leg.id,
      legType: leg.type,
      totalDriverPayoutMinor: null,
      currency,
      packages: [],
    };
  }

  const canonicalEndpoint = canonicalEndpointForLeg(booking, leg.type);
  if (canonicalEndpoint.mode === "INVALID") {
    return {
      status: "INVALID_CANONICAL_ENDPOINT_IDENTITY",
      reason: "The booking has an incomplete canonical State/LGA endpoint identity; legacy ServiceZone payout fallback is prohibited.",
      deliveryLegId: leg.id, legType: leg.type, serviceZoneId,
      geographicEndpointId: null, stateId: null, lgaId: null,
      totalDriverPayoutMinor: null, currency, packages: [],
    };
  }
  let geographicEndpointId = null;
  let payoutLocator;
  if (canonicalEndpoint.mode === "CANONICAL") {
    const lga = await tx.lGA.findFirst({
      where: { id: canonicalEndpoint.lgaId, stateId: canonicalEndpoint.stateId },
      select: { id: true, stateId: true },
    });
    if (!lga) {
      return {
        status: "NO_PAYOUT_RULE",
        reason: "The booking's canonical local LGA identity is invalid; no legacy ServiceZone payout fallback is permitted.",
        deliveryLegId: leg.id, legType: leg.type, serviceZoneId,
        geographicEndpointId: null, stateId: canonicalEndpoint.stateId, lgaId: canonicalEndpoint.lgaId,
        totalDriverPayoutMinor: null, currency, packages: [],
      };
    }
    const endpoint = await tx.geographicEndpoint.findUnique({
      where: { canonicalKey: `LGA:${canonicalEndpoint.lgaId}` },
      select: { id: true, scope: true, stateId: true, lgaId: true },
    });
    if (!endpoint || endpoint.scope !== "LGA"
      || endpoint.stateId !== canonicalEndpoint.stateId
      || endpoint.lgaId !== canonicalEndpoint.lgaId) {
      return {
        status: "NO_PAYOUT_RULE",
        reason: "No canonical LGA endpoint and payout rule are configured for this local execution area.",
        deliveryLegId: leg.id, legType: leg.type, serviceZoneId,
        geographicEndpointId: endpoint?.id ?? null, stateId: canonicalEndpoint.stateId, lgaId: canonicalEndpoint.lgaId,
        totalDriverPayoutMinor: null, currency, packages: [],
      };
    }
    try {
      await assertLgaParcelServiceable(tx, {
        stateId: canonicalEndpoint.stateId,
        lgaId: canonicalEndpoint.lgaId,
        serviceType: "PARCEL_DELIVERY",
        at: now,
        errorCode: "LGA_SERVICE_UNAVAILABLE",
      });
    } catch (error) {
      if (error?.code !== "LGA_SERVICE_UNAVAILABLE") throw error;
      return {
        status: "LGA_SERVICE_UNAVAILABLE",
        reason: error.message,
        deliveryLegId: leg.id, legType: leg.type, serviceZoneId,
        geographicEndpointId: endpoint.id, stateId: canonicalEndpoint.stateId, lgaId: canonicalEndpoint.lgaId,
        totalDriverPayoutMinor: null, currency, packages: [],
      };
    }
    geographicEndpointId = endpoint.id;
    payoutLocator = { geographicEndpointId, serviceZoneId: null };
  } else {
    payoutLocator = { serviceZoneId, geographicEndpointId: null };
  }

  const packageCategories = packages.map(pkg => resolveStoredPackageCategory(pkg?.packageCategory));
  if (packageCategories.some(category => !category)) {
    throw inputError("Every package must use a supported package category.");
  }

  if (packages.some(pkg => !positiveInteger(pkg.weightGrams))) {
    return {
      status: "REQUIRES_MEASUREMENT",
      reason: "Every package requires a positive measured weight in whole grams before driver compensation can be resolved.",
      deliveryLegId: leg.id,
      legType: leg.type,
      serviceZoneId,
      geographicEndpointId,
      stateId: canonicalEndpoint.stateId ?? null,
      lgaId: canonicalEndpoint.lgaId ?? null,
      totalDriverPayoutMinor: null,
      currency,
      packages: [],
    };
  }

  const rules = await tx.platformDriverPayoutRule.findMany({
    where: {
      ...payoutLocator,
      legType: leg.type,
      parcelCategory: { in: packageCategoryLookupValues(packageCategories) },
      currency,
      status: "ACTIVE",
      effectiveFrom: { lte: now },
      AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
    },
    orderBy: [{ parcelCategory: "asc" }, { version: "desc" }, { id: "asc" }],
  });

  let total = 0n;
  const assessments = [];
  for (let index = 0; index < packages.length; index += 1) {
    const pkg = packages[index];
    const category = packageCategories[index];
    const matches = rules.filter(rule =>
      resolveStoredPackageCategory(rule.parcelCategory) === category
      && Number.isSafeInteger(rule.minWeightGrams)
      && rule.minWeightGrams >= 0
      && (rule.maxWeightGrams == null
        || (Number.isSafeInteger(rule.maxWeightGrams) && rule.maxWeightGrams > rule.minWeightGrams))
      && pkg.weightGrams >= rule.minWeightGrams
      && (rule.maxWeightGrams == null || pkg.weightGrams <= rule.maxWeightGrams)
      && typeof rule.driverPayoutMinor === "bigint"
      && rule.driverPayoutMinor > 0n
      && activeAt(rule, now));

    if (matches.length !== 1) {
      const ambiguous = matches.length > 1;
      return {
        status: ambiguous ? "AMBIGUOUS_RULE" : "NO_PAYOUT_RULE",
        reason: ambiguous
          ? `More than one active driver payout rule matches package ${pkg.id ?? index + 1}.`
          : `No active driver payout rule matches package ${pkg.id ?? index + 1}.`,
        deliveryLegId: leg.id,
        legType: leg.type,
        serviceZoneId,
        geographicEndpointId,
        stateId: canonicalEndpoint.stateId ?? null,
        lgaId: canonicalEndpoint.lgaId ?? null,
        totalDriverPayoutMinor: null,
        currency,
        packages: [],
      };
    }

    const rule = matches[0];
    total += rule.driverPayoutMinor;
    assessments.push({
      packageId: pkg.id ?? null,
      packageSequence: pkg.packageSequence ?? index + 1,
      packageCategory: category,
      weightGrams: pkg.weightGrams,
      rule: {
        id: rule.id,
        version: rule.version,
        serviceZoneId: rule.serviceZoneId ?? null,
        geographicEndpointId: rule.geographicEndpointId ?? null,
        stateId: canonicalEndpoint.stateId ?? null,
        lgaId: canonicalEndpoint.lgaId ?? null,
        legType: rule.legType,
        parcelCategory: rule.parcelCategory,
        minWeightGrams: rule.minWeightGrams,
        maxWeightGrams: rule.maxWeightGrams ?? null,
        currency: rule.currency,
        driverPayoutMinor: rule.driverPayoutMinor.toString(),
        effectiveFrom: rule.effectiveFrom.toISOString(),
        effectiveUntil: rule.effectiveUntil?.toISOString() ?? null,
      },
    });
  }

  return {
    status: "RESOLVED",
    reason: null,
    deliveryLegId: leg.id,
    legType: leg.type,
    serviceZoneId,
    geographicEndpointId,
    stateId: canonicalEndpoint.stateId ?? null,
    lgaId: canonicalEndpoint.lgaId ?? null,
    totalDriverPayoutMinor: total.toString(),
    currency,
    packages: assessments,
    assessedAt: now.toISOString(),
  };
}
