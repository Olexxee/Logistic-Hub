import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerTransportPartnersService } from "../src/modules/customer-transport-partners/customer-transport-partners.service.js";

test("platform administrator accounts cannot request partner public listings", async () => {
  let membershipQuery;
  const prismaClient = {
    $transaction: async callback => callback({
      transportPartnerMember: {
        findFirst: async args => { membershipQuery = args; return null; },
      },
    }),
  };
  const service = createCustomerTransportPartnersService({ prismaClient });
  const result = await service.requestListing({
    partnerId: "partner-1", userId: "admin-1",
    input: { displayName: "Partner", description: "Description" },
  });
  assert.equal(result.forbidden, true);
  assert.deepEqual(membershipQuery.where.user.role.not, "ADMIN");
});

test("platform administrator accounts cannot withdraw partner listing consent through partner membership", async () => {
  let membershipQuery;
  const prismaClient = {
    $transaction: async callback => callback({
      transportPartnerMember: {
        findFirst: async args => { membershipQuery = args; return null; },
      },
    }),
  };
  const service = createCustomerTransportPartnersService({ prismaClient });
  const result = await service.withdrawListing({ partnerId: "partner-1", userId: "admin-1" });
  assert.equal(result.notFound, true);
  assert.deepEqual(membershipQuery.where.user.role.not, "ADMIN");
});

test("partner price comparison forwards customer-confirmed State/LGA IDs to canonical corridor pricing", async () => {
  let capturedAssessment;
  const prismaClient = {
    $transaction: async callback => callback({}),
  };
  const service = createCustomerTransportPartnersService({
    prismaClient,
    clock: () => new Date("2026-12-23T12:00:00.000Z"),
    locationAssessor: async () => ({
      pickupZone: { id: "pickup-zone" },
      destinationZone: { id: "destination-zone" },
      pickupAdministrativeLocation: { stateId: "state-lagos", lgaId: "lga-ikeja" },
      destinationAdministrativeLocation: { stateId: "state-ogun", lgaId: "lga-abeokuta" },
    }),
    routeResolver: async () => ({ routeMode: "END_TO_END" }),
    partnerRateAssessor: async input => {
      capturedAssessment = input;
      return { status: "NO_COVERAGE", reason: "No canonical corridor rate card." };
    },
  });
  const result = await service.comparePrices({
    pickup: { latitude: 6.6, longitude: 3.3 },
    destination: { latitude: 7.1, longitude: 3.3 },
    pickupStateId: "state-lagos",
    pickupLgaId: "lga-ikeja",
    destinationStateId: "state-ogun",
    destinationLgaId: "lga-abeokuta",
    packages: [{ packageCategory: "DOCUMENT", weightGrams: 250 }],
    currency: "NGN",
  });
  assert.equal(result.status, "NO_COVERAGE");
  assert.equal(capturedAssessment.originStateId, "state-lagos");
  assert.equal(capturedAssessment.originLgaId, "lga-ikeja");
  assert.equal(capturedAssessment.destinationStateId, "state-ogun");
  assert.equal(capturedAssessment.destinationLgaId, "lga-abeokuta");
  assert.equal(capturedAssessment.originServiceZoneId, "pickup-zone");
  assert.equal(capturedAssessment.destinationServiceZoneId, "destination-zone");
});

test("legacy coordinate-only partner comparison retains service-zone-pair rate assessment", async () => {
  let capturedAssessment;
  const service = createCustomerTransportPartnersService({
    prismaClient: { $transaction: async callback => callback({}) },
    clock: () => new Date("2026-12-23T12:00:00.000Z"),
    locationAssessor: async () => ({
      pickupZone: { id: "pickup-zone" },
      destinationZone: { id: "destination-zone" },
      pickupAdministrativeLocation: { stateId: "inferred-state-a", lgaId: "inferred-lga-a" },
      destinationAdministrativeLocation: { stateId: "inferred-state-b", lgaId: "inferred-lga-b" },
    }),
    routeResolver: async () => ({ routeMode: "END_TO_END" }),
    partnerRateAssessor: async input => {
      capturedAssessment = input;
      return { status: "NO_COVERAGE", reason: "No legacy zone-pair rate card." };
    },
  });
  await service.comparePrices({
    pickup: { latitude: 6.6, longitude: 3.3 },
    destination: { latitude: 7.1, longitude: 3.3 },
    packages: [{ packageCategory: "DOCUMENT", weightGrams: 250 }],
    currency: "NGN",
  });
  assert.equal("originStateId" in capturedAssessment, false);
  assert.equal("destinationLgaId" in capturedAssessment, false);
});

test("public partner directory renders canonical GeographicCorridor coverage without legacy ServiceZone references", async () => {
  const profile = {
    displayName: "Regional Transport",
    description: "Verified regional parcel transport partner serving published corridors.",
    logoUrl: null,
    websiteUrl: null,
    partner: {
      agreements: [{
        rateCards: [{
          rates: [{
            originServiceZone: null,
            destinationServiceZone: null,
            geographicCorridor: {
              originEndpoint: { state: { name: "Lagos" }, lga: { name: "Ikeja" } },
              destinationEndpoint: { state: { name: "Ogun" }, lga: { name: "Abeokuta" } },
            },
          }],
        }],
      }],
    },
  };
  let directoryQuery;
  const prismaClient = {
    transportPartnerPublicProfile: {
      findMany: async args => { directoryQuery = args; return [profile]; },
      count: async () => 1,
    },
  };
  const service = createCustomerTransportPartnersService({ prismaClient });
  const result = await service.listDirectory({ page: 1, limit: 20 });
  assert.deepEqual(result.items[0].coverageCorridors, ["Ikeja, Lagos → Abeokuta, Ogun"]);
  const rateFilter = directoryQuery.where.partner.agreements.some.rateCards.some.rates.some;
  assert.equal(rateFilter.OR[1].geographicCorridor.is.serviceType, "PARCEL_DELIVERY");
  assert.equal(rateFilter.OR[1].geographicCorridor.is.isEnabled, true);
  assert.ok(rateFilter.OR[1].geographicCorridor.is.startsAt.lte instanceof Date);
});
