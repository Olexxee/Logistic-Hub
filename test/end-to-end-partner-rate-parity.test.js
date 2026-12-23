import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerShipmentQuotesService } from "../src/modules/parcels/customer-shipment-quotes.service.js";
import { createIntegrationQuoteService } from "../src/modules/integrations/integration-quote.service.js";

const now = new Date("2026-11-15T12:00:00.000Z");
const client = { id: "client-1", code: "market_iq", scopes: ["quotes:write", "quotes:read"] };

const zones = [
  {
    id: "zone-a", code: "A", name: "Zone A", stateId: "state-a", state: { id: "state-a" }, lga: null, isActive: true,
    lgaAssociations: [{ stateId: "state-a", lgaId: "lga-a", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
    boundaryGeoJson: { type: "Polygon", coordinates: [[[4.1, 7.3], [4.25, 7.3], [4.25, 7.45], [4.1, 7.45], [4.1, 7.3]]] },
  },
  {
    id: "zone-b", code: "B", name: "Zone B", stateId: "state-b", state: { id: "state-b" }, lga: null, isActive: true,
    lgaAssociations: [{ stateId: "state-b", lgaId: "lga-b", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }],
    boundaryGeoJson: { type: "Polygon", coordinates: [[[4.25, 7.45], [4.4, 7.45], [4.4, 7.6], [4.25, 7.6], [4.25, 7.45]]] },
  },
];

const packageFacts = [
  { externalPackageRef: "parcel-1", packageCategory: "other", weightGrams: 500 },
  { externalPackageRef: "parcel-2", packageCategory: "other", weightGrams: 1500 },
];

function partnerRate({ id, cardId, agreementId, partnerId, partnerName, minWeightGrams, maxWeightGrams, amount }) {
  return {
    id,
    rateCardId: cardId,
    parcelCategory: "other",
    minWeightGrams,
    maxWeightGrams,
    maxLengthMm: null,
    maxWidthMm: null,
    maxHeightMm: null,
    transportChargeMinor: BigInt(amount),
    estimatedTransitMinutes: 120,
    version: 1,
    rateCard: {
      id: cardId,
      version: 2,
      agreementId,
      status: "ACTIVE",
      currency: "NGN",
      agreement: {
        id: agreementId,
        partnerId,
        status: "ACTIVE",
        currency: "NGN",
        partner: { id: partnerId, displayName: partnerName },
      },
    },
  };
}

function createRates({ complete = true } = {}) {
  const cardARates = [
    partnerRate({
      id: "card-a-rate-1", cardId: "card-a", agreementId: "agreement-a",
      partnerId: "partner-a", partnerName: "Carrier A",
      minWeightGrams: 1, maxWeightGrams: 1000, amount: 1200,
    }),
  ];
  const cardBRates = [
    partnerRate({
      id: "card-b-rate-1", cardId: "card-b", agreementId: "agreement-b",
      partnerId: "partner-b", partnerName: "Carrier B",
      minWeightGrams: 1, maxWeightGrams: 1000, amount: 1000,
    }),
  ];

  if (complete) {
    cardARates.push(partnerRate({
      id: "card-a-rate-2", cardId: "card-a", agreementId: "agreement-a",
      partnerId: "partner-a", partnerName: "Carrier A",
      minWeightGrams: 1001, maxWeightGrams: 2000, amount: 1800,
    }));
    cardBRates.push(partnerRate({
      id: "card-b-rate-2", cardId: "card-b", agreementId: "agreement-b",
      partnerId: "partner-b", partnerName: "Carrier B",
      minWeightGrams: 1001, maxWeightGrams: 2000, amount: 1400,
    }));
    return [...cardARates, ...cardBRates];
  }

  // Deliberately split package coverage across cards: neither card covers
  // both the 500g and 1500g packages on its own.
  return [
    cardARates[0],
    partnerRate({
      id: "card-b-rate-2", cardId: "card-b", agreementId: "agreement-b",
      partnerId: "partner-b", partnerName: "Carrier B",
      minWeightGrams: 1001, maxWeightGrams: 2000, amount: 1400,
    }),
  ];
}

function createSharedTx({ rates = createRates(), pricingRules = [{
  id: "pricing-rule-a", version: 3, serviceZoneId: "zone-a", fixedConnectionFeeMinor: 300n,
}] } = {}) {
  return {
    serviceZone: {
      findMany: async ({ where } = {}) => {
        if (where?.id?.in) return zones.filter(zone => where.id.in.includes(zone.id));
        return zones;
      },
    },
    state: { findMany: async () => [] },
    administrativeBoundaryDataset: { findFirst: async () => ({
      id: "verified-dataset", sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
      sourceVersion: "2026.06", verificationStatus: "VERIFIED",
      verifiedAt: new Date("2026-11-01T00:00:00.000Z"), verificationReportSha256: "a".repeat(64),
      verificationCanonicalSnapshotDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    }) },
    administrativeBoundaryFeature: { findMany: async ({ where }) => [
      { id: "state-a-feature", datasetId: where.datasetId, level: "STATE", sourceCode: "STATE-A",
        geometry: { type: "Polygon", coordinates: [[[4.0, 7.2], [4.25, 7.2], [4.25, 7.45], [4.0, 7.45], [4.0, 7.2]]] } },
      { id: "state-b-feature", datasetId: where.datasetId, level: "STATE", sourceCode: "STATE-B",
        geometry: { type: "Polygon", coordinates: [[[4.25, 7.45], [4.5, 7.45], [4.5, 7.7], [4.25, 7.7], [4.25, 7.45]]] } },
      { id: "lga-a-feature", datasetId: where.datasetId, level: "LGA", sourceCode: "LGA-A", parentSourceCode: "STATE-A",
        geometry: { type: "Polygon", coordinates: [[[4.0, 7.2], [4.25, 7.2], [4.25, 7.45], [4.0, 7.45], [4.0, 7.2]]] } },
      { id: "lga-b-feature", datasetId: where.datasetId, level: "LGA", sourceCode: "LGA-B", parentSourceCode: "STATE-B",
        geometry: { type: "Polygon", coordinates: [[[4.25, 7.45], [4.5, 7.45], [4.5, 7.7], [4.25, 7.7], [4.25, 7.45]]] } },
    ] },
    administrativeBoundaryStateMapping: { findMany: async ({ where }) => [
      { id: "state-map-a", datasetId: where.datasetId, featureId: "state-a-feature", stateId: "state-a", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
      { id: "state-map-b", datasetId: where.datasetId, featureId: "state-b-feature", stateId: "state-b", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
    ] },
    administrativeBoundaryLgaMapping: { findMany: async ({ where }) => [
      { id: "lga-map-a", datasetId: where.datasetId, featureId: "lga-a-feature", stateId: "state-a", lgaId: "lga-a", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
      { id: "lga-map-b", datasetId: where.datasetId, featureId: "lga-b-feature", stateId: "state-b", lgaId: "lga-b", reviewStatus: "APPROVED", canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" },
    ] },
    hubPoint: { findMany: async () => [] },
    pricingRule: { findMany: async () => pricingRules },
    partnerRate: { findMany: async () => rates },
  };
}

function createCustomerHarness({ rates, pricingRules } = {}) {
  const calls = { quoteCreate: [] };
  const booking = {
    id: "booking-1",
    senderId: "sender-1",
    status: "DRAFT",
    currency: "NGN",
    pickupServiceZoneId: "zone-a",
    destinationServiceZoneId: "zone-b",
    pickupLatitude: 7.4,
    pickupLongitude: 4.2,
    destinationLatitude: 7.5,
    destinationLongitude: 4.3,
    parcelPackages: packageFacts.map((pkg, index) => ({
      id: `package-${index + 1}`,
      packageSequence: index + 1,
      ...pkg,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
    })),
  };
  const tx = {
    ...createSharedTx({ rates, pricingRules }),
    parcelBooking: {
      findUnique: async () => booking,
      updateMany: async () => ({ count: 1 }),
    },
    shipmentQuote: {
      findFirst: async () => null,
      updateMany: async () => ({ count: 1 }),
      create: async ({ data }) => {
        calls.quoteCreate.push(data);
        return {
          id: "customer-quote-1",
          ...data,
          offeredAt: now,
          acceptedAt: null,
        };
      },
    },
  };
  const prismaClient = { $transaction: async work => work(tx) };
  return {
    calls,
    service: createCustomerShipmentQuotesService({ prismaClient, clock: () => now }),
  };
}

function createIntegrationHarness({ rates, pricingRules } = {}) {
  const state = { idempotency: [], sessions: [], options: [] };
  const agreement = {
    id: "billing-agreement-1",
    reference: "marketplace-default",
    version: 1,
    status: "ACTIVE",
    currency: "NGN",
    billingModel: "PLATFORM_COLLECTED",
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    effectiveUntil: null,
  };
  const tx = {
    ...createSharedTx({ rates, pricingRules }),
    integrationIdempotencyRecord: {
      findUnique: async () => null,
      create: async ({ data }) => { state.idempotency.push(data); return data; },
    },
    integrationBillingAgreement: { findFirst: async () => agreement },
    integrationQuoteSession: {
      create: async ({ data }) => {
        const session = {
          id: "integration-quote-1",
          createdAt: now,
          updatedAt: now,
          billingAgreement: agreement,
          ...data,
          packages: data.packages.create.map((pkg, index) => ({
            id: `integration-package-${index + 1}`,
            packageSequence: index + 1,
            ...pkg,
          })),
        };
        state.sessions.push(session);
        return session;
      },
    },
    integrationQuoteOption: {
      create: async ({ data }) => {
        const option = {
          id: `integration-option-${state.options.length + 1}`,
          status: "AVAILABLE",
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        state.options.push(option);
        return option;
      },
    },
    integrationExternalReference: { create: async ({ data }) => data },
  };
  const prismaClient = { ...tx, $transaction: async work => work(tx) };
  return {
    state,
    service: createIntegrationQuoteService({ prismaClient, clock: () => now }),
  };
}

function integrationInput(externalReference) {
  return {
    billingAgreementReference: "marketplace-default",
    externalReference,
    pickupServiceZoneId: "zone-a",
    destinationServiceZoneId: "zone-b",
    pickupAddress: "Origin address",
    pickup: { latitude: 7.4, longitude: 4.2 },
    destinationAddress: "Destination address",
    destination: { latitude: 7.5, longitude: 4.3 },
    recipientName: "Recipient",
    recipientPhone: "08012345678",
    packages: packageFacts,
    expiresInMinutes: 60,
  };
}

test("customer and integration END_TO_END quotes produce the same contracted price and selected rate-card snapshot", async () => {
  const customer = createCustomerHarness({ rates: createRates() });
  const integration = createIntegrationHarness({ rates: createRates() });

  const customerResult = await customer.service.createQuote({
    bookingId: "booking-1",
    userId: "sender-1",
  });
  const integrationResult = await integration.service.createQuote({
    client,
    idempotencyKey: "parity-quote-001",
    input: integrationInput("parity-order-001"),
  });

  assert.equal(customerResult.assessment.status, "QUOTED");
  assert.equal(customerResult.assessment.routeMode, "END_TO_END");
  assert.equal(integrationResult.body.quoteSession.status, "QUOTED");
  assert.equal(integrationResult.body.options[0].routeMode, "END_TO_END");

  const customerQuote = customer.calls.quoteCreate[0];
  const integrationOption = integration.state.options[0];

  assert.equal(customerQuote.currency, integrationOption.currency);
  assert.equal(customerQuote.transportChargeMinor, integrationOption.logisticsCostMinor);
  assert.equal(customerQuote.platformChargeMinor, integrationOption.platformChargeMinor);
  assert.equal(customerQuote.totalCustomerChargeMinor, integrationOption.customerChargeMinor);
  assert.equal(customerQuote.totalCustomerChargeMinor, 2700n);
  assert.equal(customerQuote.partnerAgreementId, integrationOption.partnerAgreementId);
  assert.equal(customerQuote.inputSnapshot.partnerRateCardId, integrationOption.partnerRateCardId);
  assert.equal(customerQuote.inputSnapshot.partnerRateCardId, "card-b");

  const customerSnapshot = customerQuote.inputSnapshot.partnerRateSnapshots.map(item => ({
    packageRef: item.packageRef,
    externalPackageRef: item.externalPackageRef,
    rateId: item.rateId,
    transportChargeMinor: item.transportChargeMinor,
    estimatedTransitMinutes: item.estimatedTransitMinutes,
  }));
  const integrationSnapshot = integrationOption.packageRateSnapshot.map(item => ({
    packageRef: item.packageRef,
    externalPackageRef: item.externalPackageRef,
    rateId: item.rateId,
    transportChargeMinor: item.transportChargeMinor,
    estimatedTransitMinutes: item.estimatedTransitMinutes,
  }));
  assert.deepEqual(customerSnapshot, integrationSnapshot);
  assert.deepEqual(customerSnapshot.map(item => item.rateId), ["card-b-rate-1", "card-b-rate-2"]);
  assert.equal(integrationOption.packageRateSnapshot[0].rateVersion, 1);
  assert.equal(integrationOption.packageRateSnapshot[0].rateCardVersion, 2);
  assert.equal(integrationOption.packageRateSnapshot[0].pricingRuleId, "pricing-rule-a");
  assert.equal(integrationOption.packageRateSnapshot[0].pricingRuleVersion, 3);
});

test("customer and integration END_TO_END quotes both fail closed when no single card covers every package", async () => {
  const incompleteRates = createRates({ complete: false });
  const customer = createCustomerHarness({ rates: incompleteRates });
  const integration = createIntegrationHarness({ rates: incompleteRates });

  const customerResult = await customer.service.createQuote({
    bookingId: "booking-1",
    userId: "sender-1",
  });
  const integrationResult = await integration.service.createQuote({
    client,
    idempotencyKey: "parity-quote-002",
    input: integrationInput("parity-order-002"),
  });

  assert.equal(customerResult.assessment.status, "NO_COVERAGE");
  assert.equal(customerResult.quote, null);
  assert.equal(integrationResult.body.quoteSession.status, "NO_COVERAGE");
  assert.deepEqual(integrationResult.body.options, []);
  assert.equal(integration.state.options.length, 0);
});
