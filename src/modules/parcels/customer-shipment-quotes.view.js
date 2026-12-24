export function customerQuoteView(quote) {
  return {
    id: quote.id,
    parcelBookingId: quote.parcelBookingId,
    version: quote.version,
    assessmentGroupId: quote.assessmentGroupId ?? null,
    routeMode: quote.inputSnapshot?.routeSnapshot?.routeMode ?? null,
    ...(quote.inputSnapshot?.source === "PARTNER_RATE_CARD" && typeof quote.inputSnapshot?.partnerName === "string"
      ? { partnerDisplayName: quote.inputSnapshot.partnerName }
      : {}),
    optionTitle: ({
      LOCAL_DIRECT: "Direct delivery",
      END_TO_END: "Partner-assisted delivery",
      HUB_ASSISTED: "Hub-assisted delivery",
      HUB_DROP_OFF_DIRECT: "Sender hub drop-off",
      HUB_DROP_OFF_HUB_ASSISTED: "Hub-to-hub delivery",
    })[quote.inputSnapshot?.routeSnapshot?.routeMode] ?? "Delivery option",
    status: quote.status,
    currency: quote.currency,
    transportChargeMinor: quote.transportChargeMinor.toString(),
    collectionChargeMinor: quote.collectionChargeMinor.toString(),
    hubHandlingChargeMinor: quote.hubHandlingChargeMinor.toString(),
    destinationDeliveryChargeMinor: quote.destinationDeliveryChargeMinor.toString(),
    platformChargeMinor: quote.platformChargeMinor.toString(),
    otherChargesMinor: quote.otherChargesMinor.toString(),
    totalCustomerChargeMinor: quote.totalCustomerChargeMinor.toString(),
    chargeBreakdown: quote.chargeBreakdown,
    expiresAt: quote.expiresAt,
    offeredAt: quote.offeredAt,
    acceptedAt: quote.acceptedAt,
  };
}
