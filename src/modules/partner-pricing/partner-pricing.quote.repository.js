export function createPartnerQuoteRepository({ prismaClient }) {
  return {
    transaction(callback) {
      return prismaClient.$transaction(callback);
    },

    findBookingForQuote(bookingId, tx) {
      return tx.parcelBooking.findUnique({
        where: { id: bookingId },
        include: { parcelPackages: { orderBy: { packageSequence: "asc" } } },
      });
    },

    lockDraftBooking(bookingId, now, tx) {
      return tx.parcelBooking.updateMany({
        where: { id: bookingId, status: "DRAFT" },
        data: { updatedAt: now },
      });
    },

    findEligiblePartnerRate({ partnerRateId, where }, tx) {
      return tx.partnerRate.findFirst({
        where: { id: partnerRateId, ...where },
        include: { rateCard: { include: { agreement: true } } },
      });
    },

    findPartnerAgreement(partnerAgreementId, tx) {
      return tx.partnerAgreement.findUnique({
        where: { id: partnerAgreementId },
        include: { partner: true },
      });
    },

    findLatestQuoteVersion(bookingId, tx) {
      return tx.shipmentQuote.findFirst({
        where: { parcelBookingId: bookingId },
        orderBy: { version: "desc" },
        select: { version: true },
      });
    },

    supersedeOfferedQuotes(bookingId, tx) {
      return tx.shipmentQuote.updateMany({
        where: { parcelBookingId: bookingId, status: "OFFERED" },
        data: { status: "SUPERSEDED" },
      });
    },

    createShipmentQuote(data, tx) {
      return tx.shipmentQuote.create({ data });
    },
  };
}
