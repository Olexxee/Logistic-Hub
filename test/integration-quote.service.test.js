import test from "node:test";
import assert from "node:assert/strict";
import { createIntegrationQuoteService } from "../src/modules/integrations/integration-quote.service.js";

function mockPrisma({ billingModel = "PLATFORM_COLLECTED", hubs = [], sameState = false, platformAvailability = null, platformRates = [], operationalAvailability = false, operationalTariffs = [], parcelServiceabilityEnabled = true, administrativeDatasetAvailable = true, administrativeVerificationStatus = "VERIFIED", pickupZoneStateId = "state_a", pickupZoneLgaId = null, pickupZoneBoundary = null, selectedLgaIds = ["lga_a", "lga_b"] } = {}) {
  const state = { idempotency: [], sessions: [], packages: [], options: [], externalRefs: [] };
  const agreement = {
    id: "billing_1", reference: "marketplace-default", version: 1, status: "ACTIVE",
    currency: "NGN", billingModel, effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveUntil: null,
  };
  const availability = { enabled: operationalAvailability };
  const parcelServiceability = { enabled: parcelServiceabilityEnabled };
  const canonicalSnapshotKey = "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06";
  const administrativeDataset = {
    id: "admin_dataset_1",
    sourceKey: "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    sourceVersion: "2026.06",
    verificationStatus: administrativeVerificationStatus,
    verifiedAt: new Date("2026-11-01T00:00:00Z"),
    verificationReportSha256: "a".repeat(64),
      verificationCanonicalSnapshotDigest: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
  };
  const polygon = (west, south, east, north) => ({
    type: "Polygon",
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  });
  const administrativeFeatures = [
    { id: "state_feature_a", datasetId: administrativeDataset.id, level: "STATE", sourceCode: "STATE_A", parentSourceCode: null,
      geometry: polygon(2.9, 5.9, sameState ? 4.3 : 3.7, sameState ? 8.1 : 7.1) },
    { id: "lga_feature_a", datasetId: administrativeDataset.id, level: "LGA", sourceCode: "LGA_A", parentSourceCode: "STATE_A",
      geometry: polygon(3.0, 6.0, 3.6, 7.0) },
    ...(!sameState ? [{ id: "state_feature_b", datasetId: administrativeDataset.id, level: "STATE", sourceCode: "STATE_B", parentSourceCode: null,
      geometry: polygon(3.6, 6.9, 4.3, 8.1) }] : []),
    { id: "lga_feature_b", datasetId: administrativeDataset.id, level: "LGA", sourceCode: "LGA_B", parentSourceCode: sameState ? "STATE_A" : "STATE_B",
      geometry: polygon(3.7, 7.0, 4.2, 8.0) },
  ];
  const administrativeStateMappings = [
    { id: "state_mapping_a", datasetId: administrativeDataset.id, featureId: "state_feature_a", stateId: "state_a",
      reviewStatus: "APPROVED", canonicalSnapshotKey },
    ...(!sameState ? [{ id: "state_mapping_b", datasetId: administrativeDataset.id, featureId: "state_feature_b", stateId: "state_b",
      reviewStatus: "APPROVED", canonicalSnapshotKey }] : []),
  ];
  const administrativeLgaMappings = [
    { id: "lga_mapping_a", datasetId: administrativeDataset.id, featureId: "lga_feature_a", stateId: "state_a", lgaId: "lga_a",
      reviewStatus: "APPROVED", canonicalSnapshotKey },
    { id: "lga_mapping_b", datasetId: administrativeDataset.id, featureId: "lga_feature_b", stateId: sameState ? "state_a" : "state_b", lgaId: "lga_b",
      reviewStatus: "APPROVED", canonicalSnapshotKey },
  ];
  const canonicalCorridor = {
    id: "corridor_lga_a_to_b", serviceType: "PARCEL_DELIVERY", isEnabled: true,
    startsAt: null, endsAt: null, allowsLgaFallback: false, policyVersion: 1,
    originEndpoint: { id: "endpoint_lga_a", scope: "LGA", stateId: "state_a", lgaId: "lga_a" },
    destinationEndpoint: { id: "endpoint_lga_b", scope: "LGA", stateId: sameState ? "state_a" : "state_b", lgaId: "lga_b" },
  };
  const rateCard = {
    id: "card_1", version: 3, agreementId: "partner_agreement_1", status: "ACTIVE", currency: "NGN",
    agreement: { id: "partner_agreement_1", partner: { id: "partner_1", displayName: "Contracted carrier" } },
  };
  const rates = [
    { id: "rate_box", rateCardId: "card_1", version: 1, parcelCategory: "electronics", minWeightGrams: 0, maxWeightGrams: 10000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, transportChargeMinor: 2500n, estimatedTransitMinutes: 180, rateCard },
    { id: "rate_carton", rateCardId: "card_1", version: 1, parcelCategory: "documents", minWeightGrams: 0, maxWeightGrams: 20000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, transportChargeMinor: 4000n, estimatedTransitMinutes: 240, rateCard },
  ];
  const alternateRateCard = {
    id: "card_2", version: 2, agreementId: "partner_agreement_2", status: "ACTIVE", currency: "NGN",
    agreement: { id: "partner_agreement_2", partner: { id: "partner_2", displayName: "Alternate carrier" } },
  };
  rates.push(
    { id: "rate_box_alt", rateCardId: "card_2", version: 1, parcelCategory: "electronics", minWeightGrams: 0, maxWeightGrams: 10000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, transportChargeMinor: 3000n, estimatedTransitMinutes: 150, rateCard: alternateRateCard },
    { id: "rate_carton_alt", rateCardId: "card_2", version: 1, parcelCategory: "documents", minWeightGrams: 0, maxWeightGrams: 20000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, transportChargeMinor: 4500n, estimatedTransitMinutes: 200, rateCard: alternateRateCard },
  );
  const serviceZones = [
    { id: "zone_a", code: "A", name: "Zone A", stateId: pickupZoneStateId, state: { id: pickupZoneStateId, code: "NG-A", name: "State A" },
      lga: null, isActive: true,
      lgaAssociations: selectedLgaIds.includes(pickupZoneLgaId ?? "lga_a") ? [{ stateId: pickupZoneStateId, lgaId: pickupZoneLgaId ?? "lga_a", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }] : [],
      boundaryGeoJson: pickupZoneBoundary ?? polygon(3.0, 6.0, 3.6, 7.0) },
    { id: "zone_b", code: "B", name: "Zone B", stateId: sameState ? "state_a" : "state_b",
      state: { id: sameState ? "state_a" : "state_b", code: sameState ? "NG-A" : "NG-B", name: sameState ? "State A" : "State B" }, lga: null, isActive: true,
      lgaAssociations: selectedLgaIds.includes("lga_b") ? [{ stateId: sameState ? "state_a" : "state_b", lgaId: "lga_b", serviceAvailabilities: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true }] }] : [],
      boundaryGeoJson: polygon(3.7, 7.0, 4.2, 8.0) },
  ];
  const tx = {
    integrationIdempotencyRecord: {
      findUnique: async ({ where }) => state.idempotency.find(r => r.clientId === where.clientId_operation_idempotencyKey.clientId
        && r.operation === where.clientId_operation_idempotencyKey.operation
        && r.idempotencyKey === where.clientId_operation_idempotencyKey.idempotencyKey) ?? null,
      create: async ({ data }) => { state.idempotency.push(data); return data; },
    },
    integrationBillingAgreement: { findFirst: async () => agreement },
    state: {
      findMany: async () => [],
      findUnique: async ({ where }) => ({ id: where.id, isActive: true, country: { isActive: true } }),
    },
    lGA: { findFirst: async ({ where }) => {
      const endpoint = where.id === "lga_a" ? canonicalCorridor.originEndpoint
        : where.id === "lga_b" ? canonicalCorridor.destinationEndpoint : null;
      return endpoint?.stateId === where.stateId ? { id: endpoint.lgaId, stateId: endpoint.stateId } : null;
    } },
    serviceZoneLga: { findMany: async ({ where }) => serviceZones.flatMap(zone =>
      zone.lgaAssociations.filter(item => item.lgaId === where.lgaId && item.stateId === where.stateId)
        .map(item => ({ serviceZoneId: zone.id, lgaId: item.lgaId, stateId: item.stateId }))) },
    geographicEndpoint: { findUnique: async ({ where }) => {
      if (where.canonicalKey === "LGA:lga_a") return canonicalCorridor.originEndpoint;
      if (where.canonicalKey === "LGA:lga_b") return canonicalCorridor.destinationEndpoint;
      return null;
    } },
    geographicCorridor: { findUnique: async () => canonicalCorridor },
    administrativeBoundaryDataset: { findFirst: async ({ where }) => administrativeDatasetAvailable
      && administrativeDataset.sourceKey === where.sourceKey
      && administrativeDataset.verificationStatus === where.verificationStatus
      && administrativeDataset.verifiedAt
      && administrativeDataset.verificationReportSha256
      ? administrativeDataset : null },
    administrativeBoundaryFeature: { findMany: async () => administrativeFeatures },
    administrativeBoundaryStateMapping: { findMany: async () => administrativeStateMappings },
    administrativeBoundaryLgaMapping: { findMany: async () => administrativeLgaMappings },
    serviceZone: { findMany: async ({ where }) => {
      const rows = parcelServiceability.enabled ? serviceZones : serviceZones.map(zone => ({ ...zone, lgaAssociations: [] }));
      return rows.filter(z => !where.id?.in || where.id.in.includes(z.id));
    } },
    hubPoint: { findMany: async () => hubs },
    platformRouteAvailability: { findFirst: async () => platformAvailability },
    platformRouteRate: { findMany: async () => platformRates },
    platformOperationalTariffAvailability: {
      findFirst: async ({ where }) => availability.enabled ? {
        scope: where.scope, legType: where.legType, serviceZoneId: where.serviceZoneId,
        originHubPointId: where.originHubPointId, destinationHubPointId: where.destinationHubPointId,
        isEnabled: true, startsAt: null, endsAt: null,
      } : null,
    },
    platformOperationalTariff: {
      findMany: async ({ where }) => operationalTariffs.filter(tariff =>
        tariff.scope === where.scope
        && tariff.legType === where.legType
        && tariff.serviceZoneId === where.serviceZoneId
        && (tariff.geographicEndpointId ?? null) === (where.geographicEndpointId ?? null)
        && tariff.originHubPointId === where.originHubPointId
        && tariff.destinationHubPointId === where.destinationHubPointId
        && tariff.currency === where.currency
        && where.parcelCategory.in.includes(tariff.parcelCategory)
        && tariff.status === "ACTIVE"),
    },
    pricingRule: { findMany: async () => [{ id: "pricing_1", version: 4, serviceZoneId: "zone_a", currency: "NGN", fixedConnectionFeeMinor: 500n }] },
    partnerRate: { findMany: async () => rates },
    integrationQuoteSession: {
      create: async ({ data }) => {
        const session = { id: `quote_${state.sessions.length + 1}`, createdAt: new Date(), updatedAt: new Date(), billingAgreement: agreement, ...data };
        session.packages = data.packages.create.map((p, i) => ({ id: `pkg_${i + 1}`, createdAt: new Date(), ...p }));
        state.sessions.push(session);
        state.packages.push(...session.packages);
        return session;
      },
      findFirst: async ({ where }) => state.sessions.find(s => s.id === where.id && s.clientId === where.clientId) ?? null,
      updateMany: async ({ where, data }) => {
        const s = state.sessions.find(s => s.id === where.id
          && (where.clientId === undefined || s.clientId === where.clientId)
          && s.status === where.status
          && (!where.expiresAt?.lte || s.expiresAt <= where.expiresAt.lte));
        if (!s) return { count: 0 };
        Object.assign(s, data);
        return { count: 1 };
      },
      findUnique: async ({ where }) => state.sessions.find(s => s.clientId === where.clientId_externalReference.clientId
        && s.externalReference === where.clientId_externalReference.externalReference) ?? null,
    },
    integrationQuoteOption: {
      create: async ({ data }) => {
        const option = { id: `option_${state.options.length + 1}`, status: "AVAILABLE", createdAt: new Date(), updatedAt: new Date(), ...data };
        state.options.push(option);
        return option;
      },
      findFirst: async ({ where }) => state.options.find(o => o.id === where.id && o.quoteSessionId === where.quoteSessionId
        && o.status === where.status && o.expiresAt > where.expiresAt.gt) ?? null,
      update: async ({ where, data }) => {
        const o = state.options.find(o => o.id === where.id);
        Object.assign(o, data);
        return o;
      },
      updateMany: async ({ where, data }) => {
        const items = state.options.filter(o => o.quoteSessionId === where.quoteSessionId
          && (!where.id?.not || o.id !== where.id.not)
          && o.status === where.status
          && (!where.expiresAt?.lte || o.expiresAt <= where.expiresAt.lte));
        items.forEach(o => Object.assign(o, data));
        return { count: items.length };
      },
    },
    integrationExternalReference: { create: async ({ data }) => { state.externalRefs.push(data); return data; } },
  };
  const prismaClient = { ...tx, $transaction: work => work(tx) };
  return { prismaClient, state, agreement, hubs, operationalTariffs, availability, parcelServiceability, rates, serviceZones, canonicalCorridor };
}

const client = { id: "client_1", code: "market_iq", scopes: ["quotes:write", "quotes:read"] };
const baseInput = {
  billingAgreementReference: "marketplace-default", externalReference: "order-1001",
  pickupServiceZoneId: "zone_a", destinationServiceZoneId: "zone_b",
  pickupAddress: "Warehouse address", pickup: { latitude: 6.5, longitude: 3.3 },
  destinationAddress: "Recipient address", destination: { latitude: 7.4, longitude: 3.9 },
  recipientName: "Recipient", recipientPhone: "08012345678",
  packages: [
    { externalPackageRef: "carton-1", packageCategory: "electronics", weightGrams: 1000 },
    { externalPackageRef: "carton-2", packageCategory: "documents", weightGrams: 2000 },
  ],
  expiresInMinutes: 60,
};

test("quote session prices every package against one contracted rate card", async () => {
  const { prismaClient, state } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({ client, idempotencyKey: "quote-create-001", input: baseInput });
  assert.equal(result.statusCode, 201);
  assert.equal(result.body.quoteSession.status, "QUOTED");
  assert.equal(result.body.options.length, 2);
  assert.equal(result.body.options[0].logisticsCostMinor, "6500");
  assert.equal(result.body.options[0].platformChargeMinor, "500");
  assert.equal(result.body.options[0].customerChargeMinor, "7000");
  assert.equal(result.body.options[0].routeMode, "END_TO_END");
  assert.equal(result.body.options[0].route.legs.length, 1);
  assert.equal(result.body.options[0].route.legs[0].type, "INTERSTATE_TRANSPORT");
  assert.equal(state.packages.length, 2);
  assert.deepEqual(state.packages.map(pkg => pkg.packageSequence), [1, 2]);
  assert.deepEqual(result.body.packages.map(pkg => pkg.packageSequence), [1, 2]);
  assert.equal(state.options[0].packageRateSnapshot.length, 2);
});


test("hub-assisted routes require fixed local pickup and final-mile pricing before quote options are offered", async () => {
  const hubs = [
    { id: "origin_hub", name: "Origin Hub", status: "ACTIVE", serviceZoneId: "zone_a", latitude: 6.51, longitude: 3.31,
      acceptedParcelTypes: ["electronics", "documents"], capacityConfig: { maxParcels: 10 } },
    { id: "destination_hub", name: "Destination Hub", status: "ACTIVE", serviceZoneId: "zone_b", latitude: 7.41, longitude: 3.91,
      acceptedParcelTypes: ["electronics", "documents"], capacityConfig: { maxParcels: 10 } },
  ];
  const { prismaClient, state } = mockPrisma({ hubs });
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({ client, idempotencyKey: "quote-hub-pricing-001", input: baseInput });

  assert.equal(result.body.quoteSession.status, "NO_COVERAGE");
  assert.equal(result.body.quoteSession.assessment.routeMode, "HUB_ASSISTED");
  assert.equal(result.body.quoteSession.assessment.source, "PLATFORM_OPERATIONAL_TARIFF");
  assert.equal(result.body.quoteSession.assessment.routeSnapshot.originHub.id, "origin_hub");
  assert.equal(result.body.quoteSession.assessment.routeSnapshot.legs[0].destinationHubPointId, "origin_hub");
  assert.match(result.body.quoteSession.assessment.reason, /No enabled, effective availability/i);
  assert.equal(result.body.options.length, 0);
  assert.equal(state.options.length, 0);
});

test("local direct routes use one active platform tariff per package and keep driver payout private", async () => {
  const platformRates = [
    { id: "platform_rate_box", version: 2, parcelCategory: "electronics", minWeightGrams: 1, maxWeightGrams: 1000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, customerTransportChargeMinor: 2500n,
      platformChargeMinor: 300n, driverPayoutMinor: 1800n, estimatedTransitMinutes: 60 },
    { id: "platform_rate_carton", version: 1, parcelCategory: "documents", minWeightGrams: 1001, maxWeightGrams: 3000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, customerTransportChargeMinor: 4000n,
      platformChargeMinor: 400n, driverPayoutMinor: 2800n, estimatedTransitMinutes: 90 },
  ];
  const { prismaClient, state } = mockPrisma({
    sameState: true, platformAvailability: { id: "availability_1", isEnabled: true }, platformRates,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({
    client, idempotencyKey: "quote-local-pricing-001",
    input: { ...baseInput, externalReference: "order-local-1" },
  });
  assert.equal(result.body.quoteSession.status, "QUOTED");
  assert.equal(result.body.options.length, 1);
  assert.equal(result.body.options[0].logisticsCostMinor, "6500");
  assert.equal(result.body.options[0].platformChargeMinor, "700");
  assert.equal(result.body.options[0].customerChargeMinor, "7200");
  assert.equal(result.body.options[0].routeMode, "LOCAL_DIRECT");
  assert.equal(Object.hasOwn(result.body.options[0], "driverPayoutMinor"), false);
  assert.equal(state.options[0].driverPayoutMinor, 4600n);
  assert.equal(state.options[0].packageRateSnapshot.length, 2);
});

test("canonical local-direct integration quotes persist and expose the directed LGA corridor snapshot", async () => {
  const platformRates = [
    { id: "canonical_platform_box", geographicCorridorId: "corridor_lga_a_to_b", version: 2,
      parcelCategory: "electronics", minWeightGrams: 1, maxWeightGrams: 1000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, customerTransportChargeMinor: 2500n,
      platformChargeMinor: 300n, driverPayoutMinor: 1800n, estimatedTransitMinutes: 60 },
    { id: "canonical_platform_docs", geographicCorridorId: "corridor_lga_a_to_b", version: 1,
      parcelCategory: "documents", minWeightGrams: 1001, maxWeightGrams: 3000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, customerTransportChargeMinor: 4000n,
      platformChargeMinor: 400n, driverPayoutMinor: 2800n, estimatedTransitMinutes: 90 },
  ];
  const { prismaClient, state } = mockPrisma({
    sameState: true, platformAvailability: { id: "canonical_availability", isEnabled: true }, platformRates,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({
    client, idempotencyKey: "quote-canonical-local-001",
    input: {
      ...baseInput, externalReference: "order-canonical-local-1",
      pickupStateId: "state_a", pickupLgaId: "lga_a",
      destinationStateId: "state_a", destinationLgaId: "lga_b",
    },
  });
  assert.equal(result.body.quoteSession.status, "QUOTED");
  assert.equal(result.body.options.length, 1);
  assert.equal(result.body.options[0].routeMode, "LOCAL_DIRECT");
  assert.equal(result.body.options[0].route.geographicRequest.pickupLgaId, "lga_a");
  assert.equal(result.body.options[0].route.geographicResolution.corridor.id, "corridor_lga_a_to_b");
  assert.equal(result.body.options[0].route.geographicResolution.matchMode, "EXACT_LGA");
  assert.equal(state.sessions[0].pickupStateId, "state_a");
  assert.equal(state.sessions[0].pickupLgaId, "lga_a");
  assert.equal(state.sessions[0].destinationLgaId, "lga_b");
});

test("canonical integration quote acceptance revalidates the saved corridor policy version", async () => {
  const platformRates = [
    { id: "canonical_platform_box", geographicCorridorId: "corridor_lga_a_to_b", version: 2,
      parcelCategory: "electronics", minWeightGrams: 1, maxWeightGrams: 1000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, customerTransportChargeMinor: 2500n,
      platformChargeMinor: 300n, driverPayoutMinor: 1800n, estimatedTransitMinutes: 60 },
    { id: "canonical_platform_docs", geographicCorridorId: "corridor_lga_a_to_b", version: 1,
      parcelCategory: "documents", minWeightGrams: 1001, maxWeightGrams: 3000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, customerTransportChargeMinor: 4000n,
      platformChargeMinor: 400n, driverPayoutMinor: 2800n, estimatedTransitMinutes: 90 },
  ];
  const { prismaClient, state, canonicalCorridor } = mockPrisma({
    sameState: true,
    administrativeDatasetAvailable: false,
    platformAvailability: { id: "canonical_availability", isEnabled: true },
    platformRates,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const created = await service.createQuote({
    client, idempotencyKey: "quote-canonical-local-002",
    input: {
      ...baseInput, externalReference: "order-canonical-local-2",
      pickupStateId: "state_a", pickupLgaId: "lga_a",
      destinationStateId: "state_a", destinationLgaId: "lga_b",
    },
  });
  assert.equal(created.body.quoteSession.status, "QUOTED");
  canonicalCorridor.policyVersion = 2;
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: created.body.quoteSession.id,
      optionId: created.body.options[0].id, idempotencyKey: "quote-canonical-accept-002",
    }),
    error => error.code === "INTEGRATION_QUOTE_ROUTE_CHANGED",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});

test("local direct route without explicit corridor approval remains unavailable", async () => {
  const { prismaClient, state } = mockPrisma({ sameState: true });
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({
    client, idempotencyKey: "quote-local-pricing-002",
    input: { ...baseInput, externalReference: "order-local-2" },
  });
  assert.equal(result.body.quoteSession.status, "REQUIRES_OPERATIONAL_PRICING");
  assert.equal(result.body.options.length, 0);
  assert.equal(state.options.length, 0);
});

test("disabled canonical corridor persists as NO_COVERAGE while preserving the detailed resolver status", async () => {
  const { prismaClient, state, canonicalCorridor } = mockPrisma({
    sameState: true, platformAvailability: { id: "canonical_availability", isEnabled: true },
    platformRates: [
      { id: "canonical_platform_box", geographicCorridorId: "corridor_lga_a_to_b", version: 1,
        parcelCategory: "electronics", minWeightGrams: 1, maxWeightGrams: 1000,
        maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, customerTransportChargeMinor: 2500n,
        platformChargeMinor: 300n, driverPayoutMinor: 1800n, estimatedTransitMinutes: 60 },
    ],
  });
  canonicalCorridor.isEnabled = false;
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({
    client, idempotencyKey: "quote-canonical-disabled-001",
    input: {
      ...baseInput, externalReference: "order-canonical-disabled-1",
      pickupStateId: "state_a", pickupLgaId: "lga_a",
      destinationStateId: "state_a", destinationLgaId: "lga_b",
    },
  });
  assert.equal(result.body.quoteSession.status, "NO_COVERAGE");
  assert.equal(result.body.quoteSession.assessment.status, "CORRIDOR_DISABLED");
  assert.equal(state.sessions[0].status, "NO_COVERAGE");
  assert.equal(result.body.options.length, 0);
});

test("canonical integration quote rejects an LGA supplied under the wrong State", async () => {
  const platformRates = [
    { id: "canonical_platform_box", geographicCorridorId: "corridor_lga_a_to_b", version: 2,
      parcelCategory: "electronics", minWeightGrams: 1, maxWeightGrams: 1000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, customerTransportChargeMinor: 2500n,
      platformChargeMinor: 300n, driverPayoutMinor: 1800n, estimatedTransitMinutes: 60 },
    { id: "canonical_platform_docs", geographicCorridorId: "corridor_lga_a_to_b", version: 1,
      parcelCategory: "documents", minWeightGrams: 1001, maxWeightGrams: 3000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null, customerTransportChargeMinor: 4000n,
      platformChargeMinor: 400n, driverPayoutMinor: 2800n, estimatedTransitMinutes: 90 },
  ];
  const { prismaClient } = mockPrisma({
    sameState: true, platformAvailability: { id: "canonical_availability", isEnabled: true }, platformRates,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  await assert.rejects(
    service.createQuote({
      client, idempotencyKey: "quote-canonical-wrong-state-001",
      input: {
        ...baseInput, externalReference: "order-canonical-wrong-state-1",
        pickupStateId: "state_b", pickupLgaId: "lga_a",
        destinationStateId: "state_a", destinationLgaId: "lga_b",
      },
    }),
    error => error.code === "VALIDATION_ERROR" && /pickupLgaId must identify an LGA belonging to an active Nigerian pickupStateId/.test(error.message),
  );
});

test("canonical end-to-end integration quotes use the canonical partner corridor and preserve rate-card pricing", async () => {
  const { prismaClient, state, rates } = mockPrisma();
  rates.splice(0, rates.length, ...rates.map(rate => ({
    ...rate, geographicCorridorId: "corridor_lga_a_to_b",
    originServiceZoneId: null, destinationServiceZoneId: null,
  })));
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({
    client, idempotencyKey: "quote-canonical-partner-001",
    input: {
      ...baseInput, externalReference: "order-canonical-partner-1",
      pickupStateId: "state_a", pickupLgaId: "lga_a",
      destinationStateId: "state_b", destinationLgaId: "lga_b",
    },
  });
  assert.equal(result.body.quoteSession.status, "QUOTED");
  assert.equal(result.body.options[0].routeMode, "END_TO_END");
  assert.equal(result.body.options[0].route.geographicResolution.corridor.id, "corridor_lga_a_to_b");
  assert.equal(result.body.options[0].route.geographicResolution.matchMode, "EXACT_LGA");
  assert.equal(state.sessions[0].destinationStateId, "state_b");
});

test("canonical partner quote acceptance detects rate-card version changes", async () => {
  const { prismaClient, state, rates } = mockPrisma();
  rates.splice(0, rates.length, ...rates.map(rate => ({
    ...rate, geographicCorridorId: "corridor_lga_a_to_b",
    originServiceZoneId: null, destinationServiceZoneId: null,
  })));
  const service = createIntegrationQuoteService({ prismaClient });
  const created = await service.createQuote({
    client, idempotencyKey: "quote-canonical-partner-version-001",
    input: {
      ...baseInput, externalReference: "order-canonical-partner-version-1",
      pickupStateId: "state_a", pickupLgaId: "lga_a",
      destinationStateId: "state_b", destinationLgaId: "lga_b",
    },
  });
  assert.equal(created.body.quoteSession.status, "QUOTED");
  assert.equal(state.options[0].packageRateSnapshot[0].rateCardVersion, 3);
  assert.equal(state.options[0].packageRateSnapshot[0].pricingRuleVersion, 4);
  assert.equal(state.options[0].packageRateSnapshot[0].rateVersion, 1);
  rates[0].rateCard.version = 4;
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: created.body.quoteSession.id,
      optionId: created.body.options[0].id, idempotencyKey: "quote-canonical-partner-version-accept-001",
    }),
    error => error.code === "PARTNER_RATE_CHANGED",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});

test("canonical hub-assisted integration quotes use LGA local tariffs and the exact hub pair", async () => {
  const hubs = [
    { id: "origin_hub", name: "Origin Hub", serviceZoneId: "zone_a", latitude: 6.51, longitude: 3.31,
      acceptedParcelTypes: ["electronics", "documents"], capacityConfig: { maxParcels: 10 } },
    { id: "destination_hub", name: "Destination Hub", serviceZoneId: "zone_b", latitude: 7.41, longitude: 3.91,
      acceptedParcelTypes: ["electronics", "documents"], capacityConfig: { maxParcels: 10 } },
  ];
  const operationalTariffs = [
    ...[
      ["LOCAL_LGA", "LOCAL_PICKUP", "endpoint_lga_a", "electronics", 1000n],
      ["LOCAL_LGA", "LOCAL_PICKUP", "endpoint_lga_a", "documents", 1200n],
      ["HUB_PAIR", "INTERSTATE_TRANSPORT", null, "electronics", 2000n],
      ["HUB_PAIR", "INTERSTATE_TRANSPORT", null, "documents", 2500n],
      ["LOCAL_LGA", "FINAL_MILE", "endpoint_lga_b", "electronics", 3000n],
      ["LOCAL_LGA", "FINAL_MILE", "endpoint_lga_b", "documents", 3500n],
    ].map(([scope, legType, geographicEndpointId, parcelCategory, customerChargeMinor], index) => ({
      id: `canonical-operational-${index + 1}`, scope, serviceType: "PARCEL_DELIVERY", legType,
      operationType: null, serviceZoneId: null, geographicEndpointId,
      originHubPointId: scope === "HUB_PAIR" ? "origin_hub" : null,
      destinationHubPointId: scope === "HUB_PAIR" ? "destination_hub" : null,
      hubPointId: null, parcelCategory,
      minWeightGrams: parcelCategory === "electronics" ? 1 : 1001,
      maxWeightGrams: parcelCategory === "electronics" ? 1000 : 3000,
      maxLengthMm: null, maxWidthMm: null, maxHeightMm: null,
      currency: "NGN", customerChargeMinor, platformChargeMinor: 100n,
      version: 1, status: "ACTIVE", effectiveFrom: new Date("2026-01-01T00:00:00.000Z"), effectiveUntil: null,
    })),
  ];
  const { prismaClient, state, canonicalCorridor } = mockPrisma({ hubs, operationalAvailability: true, operationalTariffs });
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({
    client, idempotencyKey: "quote-canonical-hub-001",
    input: {
      ...baseInput, externalReference: "order-canonical-hub-1",
      pickupStateId: "state_a", pickupLgaId: "lga_a",
      destinationStateId: "state_b", destinationLgaId: "lga_b",
    },
  });
  assert.equal(result.body.quoteSession.status, "QUOTED");
  assert.equal(result.body.options.length, 1);
  assert.equal(result.body.options[0].routeMode, "HUB_ASSISTED");
  assert.equal(result.body.options[0].route.geographicResolution.corridor.id, "corridor_lga_a_to_b");
  assert.deepEqual(result.body.options[0].route.legs.map(leg => leg.geographicEndpointId), [
    "endpoint_lga_a", undefined, "endpoint_lga_b",
  ]);
  assert.equal(state.options.length, 1);
  canonicalCorridor.policyVersion = 2;
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: result.body.quoteSession.id,
      optionId: result.body.options[0].id, idempotencyKey: "quote-canonical-hub-accept-001",
    }),
    error => error.code === "INTEGRATION_QUOTE_ROUTE_CHANGED",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});

test("missing declared weight creates a measurement-required session without price options", async () => {
  const { prismaClient, state } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  const input = { ...baseInput, externalReference: "order-1002", packages: [{ packageCategory: "electronics" }] };
  const result = await service.createQuote({ client, idempotencyKey: "quote-create-002", input });
  assert.equal(result.body.quoteSession.status, "REQUIRES_MEASUREMENT");
  assert.equal(result.body.options.length, 0);
  assert.equal(state.options.length, 0);
  assert.equal(state.packages[0].assessmentStatus, "REQUIRES_MEASUREMENT");
});

test("same idempotency key and payload replays the original quote response", async () => {
  const { prismaClient, state } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  const first = await service.createQuote({ client, idempotencyKey: "quote-create-003", input: baseInput });
  const second = await service.createQuote({ client, idempotencyKey: "quote-create-003", input: baseInput });
  assert.equal(second.replay, true);
  assert.deepEqual(JSON.parse(JSON.stringify(second.body)), JSON.parse(JSON.stringify(first.body)));
  assert.equal(state.sessions.length, 1);
});

test("same idempotency key with a different payload is rejected", async () => {
  const { prismaClient } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  await service.createQuote({ client, idempotencyKey: "quote-create-004", input: baseInput });
  await assert.rejects(
    service.createQuote({ client, idempotencyKey: "quote-create-004", input: { ...baseInput, recipientName: "Changed" } }),
    error => error.code === "IDEMPOTENCY_CONFLICT",
  );
});

test("acceptance selects one option and rejects the remaining alternatives", async () => {
  const { prismaClient, state } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({ client, idempotencyKey: "quote-create-005", input: baseInput });
  const option = state.options[0];
  const accepted = await service.acceptOption({
    client, quoteSessionId: quote.body.quoteSession.id, optionId: option.id, idempotencyKey: "quote-accept-005",
  });
  assert.equal(accepted.body.status, "SELECTED");
  assert.equal(state.sessions[0].status, "SELECTED");
  assert.equal(state.options[0].status, "SELECTED");
  assert.equal(state.options[1].status, "REJECTED");
});

test("quote creation refuses billing models whose financial workflows are not implemented", async () => {
  const { prismaClient } = mockPrisma({ billingModel: "PREPAID_ACCOUNT" });
  const service = createIntegrationQuoteService({ prismaClient });
  await assert.rejects(
    service.createQuote({ client, idempotencyKey: "quote-create-006", input: baseInput }),
    error => error.code === "INTEGRATION_BILLING_MODEL_UNSUPPORTED",
  );
});

const hubAssistedHubs = [
  { id: "hub_origin", name: "Origin hub", serviceZoneId: "zone_a", latitude: 6.51, longitude: 3.31,
    acceptedParcelTypes: ["electronics", "documents"], capacityConfig: { maxParcels: 20 } },
  { id: "hub_destination", name: "Destination hub", serviceZoneId: "zone_b", latitude: 7.39, longitude: 3.89,
    acceptedParcelTypes: ["electronics", "documents"], capacityConfig: { maxParcels: 20 } },
];

function hubOperationalTariffs() {
  const rows = [];
  const scopes = [
    { scope: "LOCAL_ZONE", legType: "LOCAL_PICKUP", serviceZoneId: "zone_a", originHubPointId: null, destinationHubPointId: null },
    { scope: "HUB_PAIR", legType: "INTERSTATE_TRANSPORT", serviceZoneId: null, originHubPointId: "hub_origin", destinationHubPointId: "hub_destination" },
    { scope: "LOCAL_ZONE", legType: "FINAL_MILE", serviceZoneId: "zone_b", originHubPointId: null, destinationHubPointId: null },
  ];
  for (const [index, locator] of scopes.entries()) {
    rows.push(
      { id: `tariff_${index}_box`, version: 1, ...locator, parcelCategory: "electronics",
        minWeightGrams: 1, maxWeightGrams: 1000, maxLengthMm: null, maxWidthMm: null, maxHeightMm: null,
        currency: "NGN", customerChargeMinor: 1000n, platformChargeMinor: 100n,
        effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveUntil: null, status: "ACTIVE" },
      { id: `tariff_${index}_carton`, version: 1, ...locator, parcelCategory: "documents",
        minWeightGrams: 1001, maxWeightGrams: 3000, maxLengthMm: null, maxWidthMm: null, maxHeightMm: null,
        currency: "NGN", customerChargeMinor: 2000n, platformChargeMinor: 200n,
        effectiveFrom: new Date("2026-01-01T00:00:00Z"), effectiveUntil: null, status: "ACTIVE" },
    );
  }
  return rows;
}

test("hub-assisted integration quotes use shared per-leg operational tariffs", async () => {
  const operationalTariffs = hubOperationalTariffs();
  const { prismaClient, state } = mockPrisma({
    hubs: hubAssistedHubs, operationalAvailability: true, operationalTariffs,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({
    client, idempotencyKey: "quote-hub-assisted-001",
    input: { ...baseInput, externalReference: "order-hub-assisted-1" },
  });
  assert.equal(result.body.quoteSession.status, "QUOTED");
  assert.equal(result.body.options.length, 1);
  assert.equal(result.body.options[0].routeMode, "HUB_ASSISTED");
  assert.equal(result.body.options[0].logisticsCostMinor, "9000");
  assert.equal(result.body.options[0].platformChargeMinor, "900");
  assert.equal(result.body.options[0].customerChargeMinor, "9900");
  assert.equal(result.body.quoteSession.assessment.source, "PLATFORM_OPERATIONAL_TARIFF");
  assert.equal(state.options[0].partnerRateCardId, null);
  assert.equal(state.options[0].partnerAgreementId, null);
  assert.equal(state.options[0].driverPayoutMinor, null);
  assert.equal(state.options[0].packageRateSnapshot.length, 3);
  for (const key of [
    "driverPayoutMinor", "partnerExecutionCostMinor", "executionCostMinor",
    "executionSnapshot", "selectedDriverProfileId", "selectedPartnerId",
  ]) {
    assert.equal(Object.hasOwn(result.body.options[0], key), false, `customer quote DTO must not expose ${key}`);
  }
  assert.equal(JSON.stringify(result.body).includes("executionCostMinor"), false);
});

test("hub-assisted integration quote acceptance revalidates route and tariffs", async () => {
  const operationalTariffs = hubOperationalTariffs();
  const { prismaClient, state } = mockPrisma({
    hubs: hubAssistedHubs, operationalAvailability: true, operationalTariffs,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-hub-assisted-002",
    input: { ...baseInput, externalReference: "order-hub-assisted-2" },
  });
  const accepted = await service.acceptOption({
    client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
    idempotencyKey: "quote-hub-assisted-accept-002",
  });
  assert.equal(accepted.body.status, "SELECTED");
  assert.equal(state.sessions[0].status, "SELECTED");
});

test("hub-assisted integration quote rejects acceptance after tariff amount changes", async () => {
  const operationalTariffs = hubOperationalTariffs();
  const { prismaClient, state } = mockPrisma({
    hubs: hubAssistedHubs, operationalAvailability: true, operationalTariffs,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-hub-assisted-003",
    input: { ...baseInput, externalReference: "order-hub-assisted-3" },
  });
  operationalTariffs[0].customerChargeMinor = 1500n;
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
      idempotencyKey: "quote-hub-assisted-accept-003",
    }),
    error => error.code === "OPERATIONAL_TARIFF_CHANGED",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});


test("hub-assisted integration quote rejects acceptance when the resolved hub route changes", async () => {
  const operationalTariffs = hubOperationalTariffs();
  const { prismaClient, state, hubs } = mockPrisma({
    hubs: hubAssistedHubs.map(hub => ({ ...hub })), operationalAvailability: true, operationalTariffs,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-hub-assisted-route-change",
    input: { ...baseInput, externalReference: "order-hub-route-change" },
  });
  hubs[0].latitude += 0.01;
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
      idempotencyKey: "quote-hub-assisted-route-change-accept",
    }),
    error => error.code === "INTEGRATION_QUOTE_ROUTE_CHANGED",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});

test("hub-assisted integration quote rejects acceptance when exact-scope availability is withdrawn", async () => {
  const operationalTariffs = hubOperationalTariffs();
  const { prismaClient, state, availability } = mockPrisma({
    hubs: hubAssistedHubs, operationalAvailability: true, operationalTariffs,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-hub-assisted-availability-change",
    input: { ...baseInput, externalReference: "order-hub-availability-change" },
  });
  availability.enabled = false;
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
      idempotencyKey: "quote-hub-assisted-availability-change-accept",
    }),
    error => error.code === "OPERATIONAL_TARIFF_CHANGED",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});

test("hub-assisted integration quote rejects acceptance when billing agreement version changes", async () => {
  const operationalTariffs = hubOperationalTariffs();
  const { prismaClient, state, agreement } = mockPrisma({
    hubs: hubAssistedHubs, operationalAvailability: true, operationalTariffs,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-hub-assisted-agreement-change",
    input: { ...baseInput, externalReference: "order-hub-agreement-change" },
  });
  agreement.version += 1;
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
      idempotencyKey: "quote-hub-assisted-agreement-change-accept",
    }),
    error => error.code === "INTEGRATION_BILLING_AGREEMENT_CHANGED",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});

test("hub-assisted integration quote cannot be selected after expiry", async () => {
  const operationalTariffs = hubOperationalTariffs();
  const { prismaClient, state } = mockPrisma({
    hubs: hubAssistedHubs, operationalAvailability: true, operationalTariffs,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-hub-assisted-expired",
    input: { ...baseInput, externalReference: "order-hub-expired", expiresInMinutes: 0 },
  });
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
      idempotencyKey: "quote-hub-assisted-expired-accept",
    }),
    error => error.code === "INTEGRATION_QUOTE_NOT_SELECTABLE",
  );
  assert.equal(state.sessions[0].status, "EXPIRED");
  assert.ok(state.options.length > 0);
  assert.ok(state.options.every(option => option.status === "EXPIRED"));
});

test("hub-assisted integration acceptance replay does not select or write twice", async () => {
  const operationalTariffs = hubOperationalTariffs();
  const { prismaClient, state } = mockPrisma({
    hubs: hubAssistedHubs, operationalAvailability: true, operationalTariffs,
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-hub-assisted-replay",
    input: { ...baseInput, externalReference: "order-hub-replay" },
  });
  const args = {
    client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
    idempotencyKey: "quote-hub-assisted-replay-accept",
  };
  const first = await service.acceptOption(args);
  const second = await service.acceptOption(args);
  assert.equal(first.body.status, "SELECTED");
  assert.equal(first.replay, false);
  assert.equal(second.body.status, "SELECTED");
  assert.equal(second.replay, true);
  assert.equal(state.sessions[0].status, "SELECTED");
  assert.equal(state.options.filter(option => option.status === "SELECTED").length, 1);
  assert.equal(state.idempotency.filter(record => record.operation === `integration.quote.accept:${quote.body.quoteSession.id}`).length, 1);
});



test("parcel quote resolution rejects a service zone assigned to a different canonical State", async () => {
  const { prismaClient } = mockPrisma({ pickupZoneStateId: "state_b" });
  const service = createIntegrationQuoteService({ prismaClient });
  await assert.rejects(
    service.createQuote({ client, idempotencyKey: "quote-canonical-state-mismatch", input: baseInput }),
    error => error.code === "SERVICE_ZONE_NOT_SERVICEABLE",
  );
});

test("a State region does not cover a canonical LGA that has not been selected", async () => {
  const { prismaClient } = mockPrisma({ selectedLgaIds: ["lga_b"] });
  const service = createIntegrationQuoteService({ prismaClient });
  await assert.rejects(
    service.createQuote({ client, idempotencyKey: "quote-unselected-lga", input: baseInput }),
    error => error.code === "SERVICE_ZONE_NOT_SERVICEABLE",
  );
});

test("parcel quote resolution no longer requires a custom LGA service-zone polygon", async () => {
  const polygon = (west, south, east, north) => ({
    type: "Polygon",
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  });
  const { prismaClient } = mockPrisma({
    pickupZoneLgaId: "lga_a",
    pickupZoneBoundary: polygon(2.95, 5.95, 3.61, 7.05),
  });
  const service = createIntegrationQuoteService({ prismaClient });
  const result = await service.createQuote({ client, idempotencyKey: "quote-canonical-lga-boundary-mismatch", input: baseInput });
  assert.equal(result.body.quoteSession.status, "QUOTED");
});

test("parcel quote resolution fails closed when no verified GRID3 administrative dataset exists", async () => {
  const { prismaClient } = mockPrisma({ administrativeDatasetAvailable: false });
  const service = createIntegrationQuoteService({ prismaClient });
  await assert.rejects(
    service.createQuote({ client, idempotencyKey: "quote-admin-dataset-missing", input: baseInput }),
    error => error.code === "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
  );
});

test("parcel quote resolution fails closed when the administrative dataset is not VERIFIED", async () => {
  const { prismaClient } = mockPrisma({ administrativeVerificationStatus: "PENDING" });
  const service = createIntegrationQuoteService({ prismaClient });
  await assert.rejects(
    service.createQuote({ client, idempotencyKey: "quote-admin-dataset-pending", input: baseInput }),
    error => error.code === "ADMIN_BOUNDARY_VERIFICATION_REQUIRED",
  );
});

test("integration quote acceptance revalidates canonical State identity after quote issuance", async () => {
  const { prismaClient, state, serviceZones } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-canonical-state-revalidation",
    input: { ...baseInput, externalReference: "order-canonical-state-revalidation" },
  });
  serviceZones.find(zone => zone.id === "zone_a").state.id = "state_b";
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
      idempotencyKey: "quote-canonical-state-revalidation-accept",
    }),
    error => error.code === "SERVICE_ZONE_NOT_SERVICEABLE",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});

test("integration quote resolves service zones from coordinates and rejects mismatched client hints", async () => {
  const { prismaClient } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  await assert.rejects(
    service.createQuote({
      client, idempotencyKey: "quote-zone-hint-mismatch",
      input: { ...baseInput, pickupServiceZoneId: "zone_b" },
    }),
    error => error.code === "SERVICE_ZONE_RESOLUTION_MISMATCH",
  );
});

test("integration quote accepts omitted service-zone hints and persists server-resolved zones", async () => {
  const { prismaClient, state } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  const input = { ...baseInput, pickupServiceZoneId: undefined, destinationServiceZoneId: undefined };
  const result = await service.createQuote({ client, idempotencyKey: "quote-zone-hints-omitted", input });
  assert.equal(result.body.quoteSession.status, "QUOTED");
  assert.equal(state.sessions[0].pickupServiceZoneId, "zone_a");
  assert.equal(state.sessions[0].destinationServiceZoneId, "zone_b");
});

test("integration quote acceptance revalidates parcel serviceability for END_TO_END routes", async () => {
  const { prismaClient, state, parcelServiceability } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-end-to-end-serviceability",
    input: { ...baseInput, externalReference: "order-end-to-end-serviceability" },
  });
  parcelServiceability.enabled = false;
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
      idempotencyKey: "quote-end-to-end-serviceability-accept",
    }),
    error => error.code === "SERVICE_ZONE_NOT_SERVICEABLE",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});

test("integration quote acceptance revalidates END_TO_END partner rates", async () => {
  const { prismaClient, state, rates } = mockPrisma();
  const service = createIntegrationQuoteService({ prismaClient });
  const quote = await service.createQuote({
    client, idempotencyKey: "quote-end-to-end-rate-change",
    input: { ...baseInput, externalReference: "order-end-to-end-rate-change" },
  });
  rates[0].transportChargeMinor += 100n;
  await assert.rejects(
    service.acceptOption({
      client, quoteSessionId: quote.body.quoteSession.id, optionId: state.options[0].id,
      idempotencyKey: "quote-end-to-end-rate-change-accept",
    }),
    error => error.code === "PARTNER_RATE_CHANGED",
  );
  assert.equal(state.sessions[0].status, "QUOTED");
});
