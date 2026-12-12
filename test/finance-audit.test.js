import test from "node:test";
import assert from "node:assert/strict";
import { createFinanceRepository } from "../src/modules/finance/finance.repository.js";

test("refund review mutation and audit event share one transaction", async () => {
  let audit;
  const current = { id: "refund-1", status: "PENDING_REVIEW", providerReference: null };
  const prismaClient = {
    $transaction: callback => callback({
      refundRequest: {
        findUnique: async () => ({ ...current }),
        updateMany: async ({ data }) => { Object.assign(current, data); return { count: 1 }; },
      },
      operationalAuditEvent: { create: async ({ data }) => { audit = data; return { id: "audit-1" }; } },
    }),
  };
  const repo = createFinanceRepository(prismaClient);
  const updated = await repo.reviewRefund({ id: "refund-1", reviewerId: "admin-1", decision: "REJECT", note: "Duplicate request" });
  assert.equal(updated.status, "REJECTED");
  assert.equal(audit.actorUserId, "admin-1");
  assert.equal(audit.entityType, "REFUND_REQUEST");
  assert.equal(audit.action, "REFUND_REQUEST_REJECTED");
  assert.deepEqual(audit.before, { status: "PENDING_REVIEW" });
  assert.deepEqual(audit.after, { status: "REJECTED", reviewedByUserId: "admin-1" });
});

test("payout settlement confirmation is audited in its transaction", async () => {
  let audit;
  const current = { id: "payout-1", status: "ELIGIBLE", providerReference: null };
  const prismaClient = {
    $transaction: callback => callback({
      driverPayout: {
        findUnique: async () => current,
        update: async ({ data }) => ({ ...current, ...data }),
      },
      operationalAuditEvent: { create: async ({ data }) => { audit = data; return { id: "audit-2" }; } },
    }),
  };
  const repo = createFinanceRepository(prismaClient);
  const updated = await repo.confirmPayout({ id: "payout-1", providerReference: "bank-ref-1", actorUserId: "admin-1" });
  assert.equal(updated.status, "PAID");
  assert.equal(audit.actorUserId, "admin-1");
  assert.equal(audit.action, "DRIVER_PAYOUT_SETTLEMENT_CONFIRMED");
  assert.deepEqual(audit.before, { status: "ELIGIBLE", providerReference: null });
  assert.deepEqual(audit.after, { status: "PAID", providerReference: "bank-ref-1" });
});

test("provider refund webhook transition and system audit event share one transaction", async () => {
  const audits = [];
  let current = { id: "refund-webhook-1", status: "PROCESSING", providerReference: "provider-ref-1" };
  const prismaClient = {
    $transaction: callback => callback({
      refundRequest: {
        findMany: async ({ where }) => where.status.in.includes(current.status) ? [{ ...current }] : [],
        updateMany: async ({ where, data }) => {
          if (where.id !== current.id || !where.status.in.includes(current.status)) return { count: 0 };
          current = { ...current, ...data };
          return { count: 1 };
        },
      },
      operationalAuditEvent: {
        create: async ({ data }) => { audits.push(data); return { id: "system-audit-1" }; },
      },
    }),
  };
  const repo = createFinanceRepository(prismaClient);
  const result = await repo.updateRefundFromWebhook({
    providerReference: "provider-ref-1",
    status: "PROCESSED",
    providerResponse: { event: "refund.processed", id: "provider-ref-1" },
  });
  assert.deepEqual(result, { count: 1 });
  assert.equal(current.status, "PROCESSED");
  assert.equal(audits.length, 1);
  assert.equal(audits[0].actorUserId, null);
  assert.equal(audits[0].entityId, "refund-webhook-1");
  assert.equal(audits[0].action, "REFUND_PROVIDER_WEBHOOK_STATUS_UPDATED");
  assert.deepEqual(audits[0].before, { status: "PROCESSING", providerReference: "provider-ref-1" });
  assert.deepEqual(audits[0].after, { status: "PROCESSED", providerReference: "provider-ref-1" });
  assert.equal(audits[0].metadata.actorType, "SYSTEM");
  assert.equal(audits[0].metadata.systemSource, "PAYSTACK_REFUND_WEBHOOK");

  const duplicate = await repo.updateRefundFromWebhook({
    providerReference: "provider-ref-1",
    status: "PROCESSED",
    providerResponse: { event: "refund.processed", id: "provider-ref-1" },
  });
  assert.deepEqual(duplicate, { count: 0 });
  assert.equal(audits.length, 1);

  current.status = "REJECTED";
  const staleWebhook = await repo.updateRefundFromWebhook({
    providerReference: "provider-ref-1",
    status: "PROCESSED",
    providerResponse: { event: "refund.processed", id: "provider-ref-1" },
  });
  assert.deepEqual(staleWebhook, { count: 0 });
  assert.equal(current.status, "REJECTED");
  assert.equal(audits.length, 1);
});


test("finance reconciliation exposes provider webhook exceptions requiring manual review", async () => {
  const exception = {
    id: "webhook-event-1",
    provider: "PAYSTACK",
    providerEventId: "evt-late-success",
    eventType: "charge.success",
    processingError: "Provider verified payment success while the booking was in COMPLETED.",
    receivedAt: new Date("2026-12-01T12:00:00.000Z"),
    processedAt: new Date("2026-12-01T12:00:01.000Z"),
  };
  const prismaClient = {
    ledgerEntry: { findMany: async () => [] },
    paymentAttempt: { findMany: async () => [] },
    driverPayout: { findMany: async () => [] },
    refundRequest: { findMany: async () => [] },
    providerWebhookEvent: {
      findMany: async ({ where, orderBy, take, select }) => {
        assert.deepEqual(where, { processingError: { not: null }, resolvedAt: null });
        assert.deepEqual(orderBy, { receivedAt: "desc" });
        assert.equal(take, 100);
        assert.equal(select.processingError, true);
        return [exception];
      },
    },
  };
  const result = await createFinanceRepository(prismaClient).reconciliation();
  assert.deepEqual(result.providerWebhookExceptions, [exception]);
});


test("provider webhook exception resolution is conditional and audited in one transaction", async () => {
  const current = {
    id: "webhook-exception-1",
    provider: "PAYSTACK",
    providerEventId: "evt-1",
    eventType: "charge.success",
    processingError: "Unexpected booking state.",
    resolvedAt: null,
    resolvedByUserId: null,
    resolutionNote: null,
  };
  const audits = [];
  const tx = {
    providerWebhookEvent: {
      findUnique: async () => ({ ...current }),
      updateMany: async ({ where, data }) => {
        if (where.id !== current.id || where.resolvedAt !== null || !current.processingError || current.resolvedAt) return { count: 0 };
        Object.assign(current, data);
        return { count: 1 };
      },
    },
    operationalAuditEvent: {
      create: async ({ data }) => { audits.push(data); return { id: "audit-webhook-resolution" }; },
    },
  };
  const repo = createFinanceRepository({ $transaction: async callback => callback(tx) });
  const resolved = await repo.resolveProviderWebhookException({
    id: current.id,
    actorUserId: "admin-1",
    resolutionNote: "Matched the provider event to the captured transaction and refund request.",
  });

  assert.ok(resolved.resolvedAt instanceof Date);
  assert.equal(resolved.resolvedByUserId, "admin-1");
  assert.match(resolved.resolutionNote, /Matched the provider event/);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, "PROVIDER_WEBHOOK_EXCEPTION_RESOLVED");
  assert.equal(audits[0].actorUserId, "admin-1");
  assert.deepEqual(audits[0].before, { processingError: "Unexpected booking state.", resolvedAt: null });
  assert.equal(audits[0].after.resolvedByUserId, "admin-1");

  const duplicate = await repo.resolveProviderWebhookException({
    id: current.id,
    actorUserId: "admin-2",
    resolutionNote: "Attempt to resolve again.",
  });
  assert.equal(duplicate, null);
  assert.equal(audits.length, 1);
});
