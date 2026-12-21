export function isPositiveMinorAmount(value) {
  return /^(?:[1-9][0-9]{0,14})$/.test(String(value));
}

export function buildPartnerRateEligibilityWhere(booking, now = new Date(), geographicCorridorId = null) {
  return {
    isActive: true,
    ...(geographicCorridorId ? { geographicCorridorId } : {
      originServiceZoneId: booking.pickupServiceZoneId,
      destinationServiceZoneId: booking.destinationServiceZoneId,
    }),
    serviceType: "PARCEL_DELIVERY",
    parcelCategory: booking.parcelCategory,
    rateCard: {
      status: "ACTIVE",
      currency: booking.currency,
      effectiveFrom: { lte: now },
      AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
      agreement: {
        status: "ACTIVE",
        effectiveFrom: { lte: now },
        partner: { status: "ACTIVE", verificationStatus: "VERIFIED" },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }],
      },
    },
  };
}

export function getRateCardPublishBlocker(card, now = new Date()) {
  if (card.status !== "DRAFT") return "NOT_DRAFT";
  const agreement = card.agreement;
  if (
    agreement.status !== "ACTIVE" ||
    agreement.effectiveFrom > now ||
    (agreement.effectiveUntil && agreement.effectiveUntil <= now) ||
    agreement.partner.status !== "ACTIVE" ||
    agreement.partner.verificationStatus !== "VERIFIED"
  ) return "PARTNER_AGREEMENT_INELIGIBLE";
  if (card.effectiveFrom > now || (card.effectiveUntil && card.effectiveUntil <= now)) {
    return "OUTSIDE_EFFECTIVE_DATES";
  }
  if (card.rates.length === 0) return "NO_ACTIVE_RATES";
  return null;
}
