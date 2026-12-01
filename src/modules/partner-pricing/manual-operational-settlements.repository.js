export function createManualOperationalSettlementsRepository({ prismaClient }) {
  return {
    transaction(callback, options) {
      return prismaClient.$transaction(callback, options);
    },

    findByDeliveryLeg(deliveryLegId) {
      return prismaClient.manualOperationalSettlement.findUnique({ where: { deliveryLegId } });
    },

    findDeliveryLeg(deliveryLegId) {
      return prismaClient.deliveryLeg.findUnique({
        where: { id: deliveryLegId },
        include: { parcelBooking: { select: { id: true, paymentStatus: true } } },
      });
    },

    findSettlementForPayment(deliveryLegId, tx) {
      return tx.manualOperationalSettlement.findUnique({
        where: { deliveryLegId },
        include: {
          deliveryLeg: {
            include: { parcelBooking: { select: { id: true, paymentStatus: true } } },
          },
        },
      });
    },

    findByPaymentReference(paymentReference, tx = prismaClient) {
      return tx.manualOperationalSettlement.findUnique({ where: { paymentReference } });
    },

    upsertLedgerAccounts(currency, tx) {
      const fundsCode = "OPERATIONAL_CUSTOMER_FUNDS_" + currency;
      const clearingCode = "MANUAL_DRIVER_SETTLEMENT_CLEARING_" + currency;
      return Promise.all([
        tx.ledgerAccount.upsert({
          where: { code: fundsCode },
          create: {
            code: fundsCode,
            name: "Operational customer funds held for fulfilment",
            type: "LIABILITY",
            currency,
          },
          update: {},
        }),
        tx.ledgerAccount.upsert({
          where: { code: clearingCode },
          create: {
            code: clearingCode,
            name: "Manual driver settlement clearing",
            type: "ASSET",
            currency,
          },
          update: {},
        }),
      ]);
    },

    lockLedgerAccount(accountId, tx) {
      return tx.$queryRaw`SELECT "id" FROM "ledger_accounts" WHERE "id" = ${accountId} FOR UPDATE`;
    },

    getLedgerBalance(accountId, tx) {
      return tx.ledgerEntry.groupBy({
        by: ["side"],
        where: { accountId },
        _sum: { amountMinor: true },
      });
    },

    claimSettlement({ settlementId, paymentReference, settledAt, settledByUserId }, tx) {
      return tx.manualOperationalSettlement.updateMany({
        where: { id: settlementId, status: "PENDING" },
        data: { status: "PAID", paymentReference, settledAt, settledByUserId },
      });
    },

    findJournalEntry(journalReference, tx) {
      return tx.ledgerEntry.findFirst({ where: { journalReference }, select: { id: true } });
    },

    createLedgerEntries(entries, tx) {
      return tx.ledgerEntry.createMany({ data: entries });
    },

    createOperationalAudit(data, tx) {
      return tx.operationalAuditEvent.create({ data });
    },

    createBookingEvent(data, tx) {
      return tx.bookingEvent.create({ data });
    },

    findSettlementById(id, tx) {
      return tx.manualOperationalSettlement.findUnique({ where: { id } });
    },

    updateDeliveryLegStatus({ legId, currentStatus, status, now, reason }, tx) {
      return tx.deliveryLeg.updateMany({
        where: { id: legId, status: currentStatus },
        data: {
          status,
          ...(status === "IN_TRANSIT" ? { startedAt: now } : {}),
          ...(status === "COMPLETED" ? { completedAt: now } : {}),
          ...(status === "FAILED" ? { failureReason: reason } : {}),
        },
      });
    },
  };
}
