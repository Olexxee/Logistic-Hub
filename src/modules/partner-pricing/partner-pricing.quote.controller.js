function quoteView(quote) {
  return {
    id: quote.id,
    parcelBookingId: quote.parcelBookingId,
    version: quote.version,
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

export function createPartnerQuoteController(service) {
  return {
    issueQuote: async (req, res) => {
      const result = await service.issueQuote({
        bookingId: req.validatedParams.bookingId,
        input: req.validatedBody,
      });
      if (result.notFound) return res.status(404).json({
        success: false,
        error: { code: "NOT_FOUND", message: "Parcel booking not found." },
      });
      if (result.conflict) return res.status(409).json({
        success: false,
        error: { code: "BOOKING_NOT_QUOTABLE", message: result.conflict },
      });
      if (result.invalidRate) return res.status(409).json({
        success: false,
        error: { code: "PARTNER_RATE_UNAVAILABLE", message: "The selected rate is not active for this route and service." },
      });
      if (result.invalidManualAgreement) return res.status(409).json({
        success: false,
        error: { code: "PARTNER_AGREEMENT_INELIGIBLE", message: "Manual transport charges must be tied to an active, verified partner agreement in the booking currency." },
      });
      if (result.invalidTransport) return res.status(400).json({
        success: false,
        error: { code: "INVALID_TRANSPORT_CHARGE", message: "Transport charge must be greater than zero." },
      });
      return res.status(201).json({ success: true, data: { quote: quoteView(result.quote) } });
    },
  };
}
