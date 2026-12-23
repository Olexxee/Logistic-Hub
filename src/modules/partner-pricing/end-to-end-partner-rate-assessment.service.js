import { rateFitsPackage } from "../platform-route-pricing/platform-route-tariff-assessment.service.js";
import { isSupportedPackageCategory } from "../../shared/domain/package-categories.js";
import { resolveGeographicCorridor } from "../geographic-corridors/geographic-corridor-resolver.service.js";

function assessment(status, reason, options = []) {
  return { status, reason, options };
}

/**
 * Shared contracted END_TO_END partner-rate assessment.
 *
 * Callers must supply server-resolved service-zone IDs and normalized
 * package facts. When customer-confirmed canonical endpoint IDs are available,
 * callers also supply all four State/LGA IDs so partner rates are selected by
 * directed GeographicCorridor; coordinate-only compatibility callers retain
 * legacy service-zone-pair matching. This function is read-only.
 */
export async function assessEndToEndPartnerRates({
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
}) {
  if (!tx?.pricingRule?.findMany || !tx?.partnerRate?.findMany) {
    throw new TypeError("A transaction client with pricing-rule and partner-rate queries is required.");
  }
  if (typeof originServiceZoneId !== "string" || !originServiceZoneId.trim()) {
    throw new TypeError("A server-resolved origin service-zone identifier is required for platform connection-fee selection.");
  }
  const canonicalIds = [originStateId, originLgaId, destinationStateId, destinationLgaId];
  const canonicalCount = canonicalIds.filter(value => typeof value === "string" && value.trim()).length;
  const canonical = canonicalCount === 4;
  if (canonicalCount !== 0 && !canonical) {
    throw new TypeError("Canonical partner pricing requires all four persisted State/LGA endpoint identifiers.");
  }
  if (!canonical && (typeof destinationServiceZoneId !== "string" || !destinationServiceZoneId.trim()
    || originServiceZoneId === destinationServiceZoneId)) {
    throw new TypeError("Two distinct server-resolved service-zone identifiers are required for legacy partner pricing.");
  }
  if (!Array.isArray(packages) || packages.length === 0) {
    throw new TypeError("At least one package is required for contracted-rate assessment.");
  }
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    throw new TypeError("Currency must be a three-letter uppercase code.");
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError("A valid assessment timestamp is required.");
  }
  if (packages.some(pkg => !pkg || !isSupportedPackageCategory(pkg.packageCategory))) {
    throw new TypeError("Every package must use a supported parcel category.");
  }
  if (packages.some(pkg => !Number.isInteger(pkg.weightGrams) || pkg.weightGrams <= 0)) {
    return assessment(
      "REQUIRES_MEASUREMENT",
      "Every package needs a positive declared or measured weight in whole grams before a contracted rate can be matched. No estimated weight is generated.",
    );
  }

  const pricingRules = await tx.pricingRule.findMany({
    where: {
      serviceType: "PARCEL_DELIVERY",
      isActive: true,
      currency,
      effectiveFrom: { lte: now },
      AND: [
        { OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
        { OR: [{ serviceZoneId: originServiceZoneId }, { serviceZoneId: null }] },
      ],
    },
    orderBy: [{ serviceZoneId: "desc" }, { version: "desc" }],
  });
  const pricingRule = pricingRules.find(rule => rule.serviceZoneId === originServiceZoneId)
    ?? pricingRules.find(rule => rule.serviceZoneId == null);
  if (!pricingRule) {
    return assessment(
      "REQUIRES_OPERATIONAL_PRICING",
      "A platform connection charge has not been configured for this contracted route.",
    );
  }

  let geographicResolution = null;
  let rateLocator;
  if (canonical) {
    geographicResolution = await resolveGeographicCorridor({
      tx,
      serviceType: "PARCEL_DELIVERY",
      originStateId,
      originLgaId,
      destinationStateId,
      destinationLgaId,
      now,
    });
    if (geographicResolution.status !== "RESOLVED") {
      return {
        ...assessment(geographicResolution.status, "No eligible canonical directed partner corridor is available for both serviceable endpoints."),
        geographicResolution,
      };
    }
    if (!geographicResolution.endpointServiceAvailability.originServiceZoneIds.includes(originServiceZoneId)
      || !geographicResolution.endpointServiceAvailability.destinationServiceZoneIds.includes(destinationServiceZoneId)) {
      return assessment(
        "BOOKING_SERVICE_ZONE_MISMATCH",
        "The persisted booking service-zone endpoints do not match the effective service-zone memberships of its canonical LGAs.",
      );
    }
    rateLocator = { geographicCorridorId: geographicResolution.corridor.id };
  } else {
    rateLocator = { originServiceZoneId, destinationServiceZoneId };
  }

  const rates = await tx.partnerRate.findMany({
    where: {
      ...rateLocator,
      serviceType: "PARCEL_DELIVERY",
      isActive: true,
      parcelCategory: { in: [...new Set(packages.map(pkg => pkg.packageCategory.trim()))] },
      rateCard: {
        status: "ACTIVE",
        currency,
        effectiveFrom: { lte: now },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
        agreement: {
          status: "ACTIVE",
          currency,
          effectiveFrom: { lte: now },
          AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
          partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
        },
      },
    },
    include: {
      rateCard: {
        include: {
          agreement: { include: { partner: { select: { id: true, displayName: true } } } },
        },
      },
    },
    orderBy: [{ rateCardId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });

  const byCard = new Map();
  for (const rate of rates) {
    const cardRates = byCard.get(rate.rateCardId) ?? [];
    cardRates.push(rate);
    byCard.set(rate.rateCardId, cardRates);
  }

  const candidates = [];
  for (const [rateCardId, cardRates] of byCard) {
    const matched = [];
    let valid = true;
    for (let index = 0; index < packages.length; index += 1) {
      const pkg = packages[index];
      const matches = cardRates.filter(rate =>
        rate.parcelCategory === pkg.packageCategory.trim() && rateFitsPackage(rate, pkg));
      if (matches.length !== 1) {
        valid = false;
        break;
      }
      matched.push({ packageSequence: index + 1, packageId: pkg.id ?? null, pkg, rate: matches[0] });
    }
    if (!valid) continue;

    const transportChargeMinor = matched.reduce((sum, item) => sum + item.rate.transportChargeMinor, 0n);
    const platformChargeMinor = pricingRule.fixedConnectionFeeMinor;
    candidates.push({
      ...(geographicResolution ? { geographicResolution } : {}),
      rateCardId,
      agreementId: cardRates[0].rateCard.agreementId,
      partnerId: cardRates[0].rateCard.agreement.partnerId,
      partnerName: cardRates[0].rateCard.agreement.partner.displayName,
      partnerRateId: matched[0].rate.id,
      rateCardVersion: cardRates[0].rateCard.version,
      transportChargeMinor,
      platformChargeMinor,
      totalCustomerChargeMinor: transportChargeMinor + platformChargeMinor,
      estimatedTransitMinutes: matched.map(item => item.rate.estimatedTransitMinutes)
        .filter(Number.isInteger).reduce((max, value) => Math.max(max, value), 0) || null,
      packageRateSnapshot: matched.map(item => ({
        packageSequence: item.packageSequence,
        packageId: item.packageId,
        packageRef: item.pkg.externalPackageRef ?? `package-${item.packageSequence}`,
        externalPackageRef: item.pkg.externalPackageRef ?? null,
        packageCategory: item.pkg.packageCategory.trim(),
        weightGrams: item.pkg.weightGrams,
        lengthMm: item.pkg.lengthMm ?? null,
        widthMm: item.pkg.widthMm ?? null,
        heightMm: item.pkg.heightMm ?? null,
        rateId: item.rate.id,
        rateVersion: item.rate.version,
        transportChargeMinor: item.rate.transportChargeMinor.toString(),
        estimatedTransitMinutes: item.rate.estimatedTransitMinutes,
      })),
    });
  }

  candidates.sort((a, b) => a.totalCustomerChargeMinor < b.totalCustomerChargeMinor ? -1
    : a.totalCustomerChargeMinor > b.totalCustomerChargeMinor ? 1
      : a.rateCardId.localeCompare(b.rateCardId));

  if (!candidates.length) {
    return assessment(
      "NO_COVERAGE",
      "No single active verified partner rate card covers every package on this directed corridor.",
    );
  }

  return {
    status: "QUOTED",
    reason: null,
    pricingRuleId: pricingRule.id,
    pricingRuleVersion: pricingRule.version,
    ...(geographicResolution ? { geographicResolution } : {}),
    options: candidates,
  };
}
