import { createManualOperationalSettlementsRepository } from "./manual-operational-settlements.repository.js";

async function serializableTransaction(repository, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await repository.transaction(callback, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

export function createManualOperationalSettlementsService({
  prismaClient,
  repository = createManualOperationalSettlementsRepository({ prismaClient }),
  clock = () => new Date(),
}) {
  return {
    async getByDeliveryLeg({ deliveryLegId }) {
      const item = await repository.findByDeliveryLeg(deliveryLegId);
      return item ? { item } : { notFound: true };
    },

    async updatePlatformManagedStatus({ deliveryLegId, status, reason, actorUserId }) {
      const leg = await repository.findDeliveryLeg(deliveryLegId);
      if (!leg) return { notFound: true };
      if (leg.metadata?.pricingSource !== "ADMIN_OPERATIONAL_TRIP"
        || leg.metadata?.executionType !== "PLATFORM_MANAGED_DRIVER") {
        return { blocker: "NOT_PLATFORM_MANAGED_LEG" };
      }
      if (leg.parcelBooking.paymentStatus !== "SUCCEEDED") return { blocker: "BOOKING_NOT_PAID" };
      if (leg.status === status) return { deliveryLegId: leg.id, status: leg.status, replay: true };
      const allowed = leg.status === "ASSIGNED"
        ? ["IN_TRANSIT"]
        : leg.status === "IN_TRANSIT" ? ["COMPLETED", "FAILED"] : [];
      if (!allowed.includes(status)) return { blocker: "INVALID_LEG_STATUS_TRANSITION" };

      const now = clock();
      const changed = await repository.transaction(async tx => {
        const updated = await repository.updateDeliveryLegStatus({
          legId: leg.id, currentStatus: leg.status, status, now, reason,
        }, tx);
        if (updated.count !== 1) return false;
        await repository.createBookingEvent({
          parcelBookingId: leg.parcelBookingId,
          actorUserId,
          eventType: "PLATFORM_MANAGED_DELIVERY_LEG_STATUS_UPDATED",
          fromStatus: leg.status,
          toStatus: status,
          metadata: { deliveryLegId: leg.id, sequence: leg.sequence, reason },
        }, tx);
        await repository.createOperationalAudit({
          actorUserId,
          entityType: "DELIVERY_LEG",
          entityId: leg.id,
          action: "PLATFORM_MANAGED_LEG_STATUS_UPDATED",
          reason,
          before: { status: leg.status },
          after: { status },
        }, tx);
        return true;
      });
      if (!changed) return { blocker: "DELIVERY_LEG_STATE_CONFLICT" };
      return { deliveryLegId: leg.id, status, replay: false };
    },

    async settle({ deliveryLegId, paymentReference, reason, actorUserId }) {
      try {
        return await serializableTransaction(repository, async tx => {
          const item = await repository.findSettlementForPayment(deliveryLegId, tx);
          if (!item) return { notFound: true };
          if (item.status === "PAID") {
            return item.paymentReference === paymentReference
              ? { item, replay: true }
              : { conflict: "SETTLEMENT_ALREADY_PAID" };
          }
          if (item.status !== "PENDING"
            || item.deliveryLeg.status !== "COMPLETED"
            || item.deliveryLeg.parcelBooking.paymentStatus !== "SUCCEEDED") {
            return { conflict: "SETTLEMENT_NOT_PAYABLE" };
          }
  
          const priorReference = await repository.findByPaymentReference(paymentReference, tx);
          if (priorReference && priorReference.id !== item.id) {
            return { conflict: "PAYMENT_REFERENCE_ALREADY_USED" };
          }
  
          const [funds, clearing] = await repository.upsertLedgerAccounts(item.currency, tx);
  
          // All settlements in a currency serialize on the shared funds account.
          // Serializable isolation plus bounded P2034 retries re-evaluates the
          // balance after a competing transaction commits.
          await repository.lockLedgerAccount(funds.id, tx);
          const balances = await repository.getLedgerBalance(funds.id, tx);
          const credits = balances.find(row => row.side === "CREDIT")?._sum.amountMinor ?? 0n;
          const debits = balances.find(row => row.side === "DEBIT")?._sum.amountMinor ?? 0n;
          if (credits - debits < item.amountMinor) {
            return { conflict: "OPERATIONAL_FUNDS_INSUFFICIENT" };
          }
  
          const now = clock();
          const changed = await repository.claimSettlement({
            settlementId: item.id,
            paymentReference,
            settledAt: now,
            settledByUserId: actorUserId,
          }, tx);
          if (changed.count !== 1) return { conflict: "SETTLEMENT_STATE_CONFLICT" };
  
          const journalReference = "MANUAL-OPERATIONAL-DRIVER-SETTLEMENT:" + item.id;
          const posted = await repository.findJournalEntry(journalReference, tx);
          if (!posted) {
            const common = {
              journalReference,
              currency: item.currency,
              description: "Admin-recorded manual payout to a platform-managed delivery driver",
              parcelBookingId: item.deliveryLeg.parcelBookingId,
            };
            await repository.createLedgerEntries([
              { ...common, accountId: funds.id, side: "DEBIT", amountMinor: item.amountMinor },
              { ...common, accountId: clearing.id, side: "CREDIT", amountMinor: item.amountMinor },
            ], tx);
          }
  
          await repository.createOperationalAudit({
            actorUserId,
            entityType: "MANUAL_OPERATIONAL_SETTLEMENT",
            entityId: item.id,
            action: "MANUAL_OPERATIONAL_DRIVER_SETTLED",
            reason,
            before: { status: item.status, paymentReference: item.paymentReference },
            after: {
              status: "PAID",
              paymentReference,
              amountMinor: item.amountMinor.toString(),
              currency: item.currency,
            },
          }, tx);
          await repository.createBookingEvent({
            parcelBookingId: item.deliveryLeg.parcelBookingId,
            actorUserId,
            eventType: "MANUAL_OPERATIONAL_DRIVER_SETTLED",
            metadata: {
              deliveryLegId: item.deliveryLegId,
              settlementId: item.id,
              amountMinor: item.amountMinor.toString(),
              currency: item.currency,
            },
          }, tx);
  
          const updated = await repository.findSettlementById(item.id, tx);
          return { item: updated, replay: false };
        });
      } catch (error) {
        if (error?.code === "P2002") {
          const prior = await repository.findByPaymentReference(paymentReference);
          if (prior?.deliveryLegId === deliveryLegId && prior.status === "PAID") {
            return { item: prior, replay: true };
          }
          if (prior && prior.deliveryLegId !== deliveryLegId) {
            return { conflict: "PAYMENT_REFERENCE_ALREADY_USED" };
          }
        }
        throw error;
      }
    },
  };
}
