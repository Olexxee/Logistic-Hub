import test from "node:test";
import assert from "node:assert/strict";
import { createHubPointsAdminService } from "../src/modules/hub-points/hub-points.admin.service.js";
import { createCustodyService } from "../src/modules/custody/custody.service.js";
import { createHubPointAdminSchema, updateHubPointAdminSchema, openingHoursAdminSchema, capacityConfigAdminSchema, hubPointStatusAdminSchema, hubOperatorVerificationSchema, hubPublicServiceAdminSchema } from "../src/modules/hub-points/hub-points.admin.validators.js";

const openingHours = Object.fromEntries(["MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY","SATURDAY","SUNDAY"].map(day => [day, [{ opensAt: "08:00", closesAt: "18:00" }]]));
const hubZoneBoundary = { type: "Polygon", coordinates: [[[3.3, 6.5], [3.4, 6.5], [3.4, 6.7], [3.3, 6.7], [3.3, 6.5]]] };
const readyHub = () => ({
  id: "hub-1", status: "PENDING", operatorVerificationStatus: "VERIFIED", operatorVerifiedAt: new Date(), operatorName: "Hub Operator", operatorPhone: "+2348000000000",
  openingHours, acceptedParcelTypes: ["DOCUMENTS", "SMALL_PARCEL"], capacityConfig: { maxParcels: 80 },
  latitude: 6.6, longitude: 3.35,
  serviceZone: { id: "zone-1", stateId: "state-1", isActive: true, boundaryGeoJson: hubZoneBoundary, state: { isActive: true, country: { isActive: true } }, availability: [{ serviceType: "PARCEL_DELIVERY", isEnabled: true, startsAt: null, endsAt: null }] },
});
function prismaFor(hub) {
  return {
    hubPoint: { findUnique: async () => hub, update: async ({ data }) => ({ ...hub, ...data }) },
    serviceZone: {},
    $transaction: async callback => callback({
      hubPoint: { findUnique: async () => hub, update: async ({ data }) => ({ ...hub, ...data }) },
      hubPointOperator: { count: async () => 1 },
      operationalAuditEvent: { create: async ({ data }) => ({ id: "audit-1", ...data }) },
    }),
  };
}

const hubGeography = {
  resolveCoordinatesBatch: async ({ locations }) => ({
    status: "RESOLVED",
    points: Object.fromEntries(locations.map(location => [location.key, {
      administrative: { stateId: "state-1", lgaId: "lga-1" },
    }])),
  }),
};
const createService = (prismaClient, options = {}) =>
  createHubPointsAdminService({ prismaClient, geographicIntelligence: hubGeography, ...options });

test("opening hours require all weekdays and valid, ordered time windows", () => {
  assert.equal(openingHoursAdminSchema.safeParse(openingHours).success, true);
  assert.equal(openingHoursAdminSchema.safeParse({ MONDAY: [{ opensAt: "18:00", closesAt: "08:00" }] }).success, false);
});

test("capacity configuration requires a positive parcel limit", () => {
  assert.equal(capacityConfigAdminSchema.safeParse({ maxParcels: 80 }).success, true);
  assert.equal(capacityConfigAdminSchema.safeParse({ maxParcels: 0 }).success, false);
});

test("hub activation is blocked until operational details are complete", async () => {
  const hub = readyHub();
  hub.operatorPhone = null;
  const service = createService(prismaFor(hub));
  await assert.rejects(service.setStatus("hub-1", "ACTIVE", "admin-1"), { code: "HUB_OPERATIONAL_DETAILS_REQUIRED", statusCode: 409 });
});

test("partner-owned hub activation is blocked while its partner is suspended or unverified", async () => {
  const hub = readyHub();
  hub.partnerId = "partner-1";
  hub.partner = { id: "partner-1", status: "SUSPENDED", verificationStatus: "VERIFIED" };
  let managerLookupCalled = false;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: {
      findUnique: async () => hub,
      update: async () => { throw new Error("Hub must not be activated."); },
    },
    hubPointOperator: { count: async () => { managerLookupCalled = true; return 1; } },
  });
  const service = createService(prismaClient);
  await assert.rejects(service.setStatus("hub-1", "ACTIVE", "admin-1"), {
    code: "HUB_PARTNER_NOT_OPERATIONAL",
    statusCode: 409,
  });
  assert.equal(managerLookupCalled, false);
});

test("partner-owned hub activation is allowed when its partner is active and verified", async () => {
  const hub = readyHub();
  hub.partnerId = "partner-1";
  hub.partner = { id: "partner-1", status: "ACTIVE", verificationStatus: "VERIFIED" };
  const prismaClient = prismaFor(hub);
  let auditData;
  prismaClient.$transaction = async callback => callback({
    hubPoint: {
      findUnique: async () => hub,
      update: async ({ data }) => ({ ...hub, ...data }),
    },
    hubPointOperator: { count: async () => 1 },
    operationalAuditEvent: { create: async ({ data }) => { auditData = data; return { id: "audit-1" }; } },
  });
  const service = createHubPointsAdminService({ prismaClient });
  const result = await service.setStatus("hub-1", "ACTIVE", "admin-1");
  assert.equal(result.status, "ACTIVE");
  assert.equal(auditData.action, "HUB_STATUS_UPDATED");
});

test("hub activation writes its audit event in the same transaction", async () => {
  const hub = readyHub();
  let auditData;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: { findUnique: async () => hub, update: async ({ data }) => ({ ...hub, ...data }) },
    hubPointOperator: { count: async () => 1 },
    operationalAuditEvent: { create: async ({ data }) => { auditData = data; return { id: "audit-1" }; } },
  });
  const service = createHubPointsAdminService({ prismaClient });
  const result = await service.setStatus("hub-1", "ACTIVE", "admin-1");
  assert.equal(result.status, "ACTIVE");
  assert.equal(auditData.actorUserId, "admin-1");
  assert.equal(auditData.action, "HUB_STATUS_UPDATED");
  assert.deepEqual(auditData.before, { status: "PENDING" });
  assert.deepEqual(auditData.after, { status: "ACTIVE" });
});


test("an active hub cannot lose verified operator status without first being suspended", async () => {
  const hub = readyHub();
  hub.status = "ACTIVE";
  const prismaClient = prismaFor(hub);
  let updateCalled = false;
  prismaClient.$transaction = async callback => callback({
    hubPoint: {
      findUnique: async () => hub,
      update: async ({ data }) => { updateCalled = true; return { ...hub, ...data }; },
    },
    operationalAuditEvent: { create: async ({ data }) => ({ id: "audit-1", ...data }) },
  });
  const service = createHubPointsAdminService({ prismaClient });
  await assert.rejects(service.reviewOperator({
    id: "hub-1", verificationStatus: "REJECTED", notes: "Verification withdrawn", actorUserId: "admin-1",
  }), { code: "ACTIVE_HUB_OPERATOR_VERIFICATION_REQUIRED", statusCode: 409 });
  assert.equal(updateCalled, false);
});


test("a hub with an active delivery leg cannot be permanently closed", async () => {
  const hub = readyHub();
  hub.status = "ACTIVE";
  const prismaClient = prismaFor(hub);
  let updateCalled = false;
  prismaClient.$transaction = async callback => callback({
    hubPoint: {
      findUnique: async () => hub,
      update: async ({ data }) => { updateCalled = true; return { ...hub, ...data }; },
    },
    deliveryLeg: { count: async () => 1 },
    hubIntakeRecord: { count: async () => 0 },
    custodyHandover: { count: async () => 0 },
    operationalCase: { count: async () => 0 },
    operationalAuditEvent: { create: async ({ data }) => ({ id: "audit-1", ...data }) },
  });
  const service = createHubPointsAdminService({ prismaClient });
  await assert.rejects(service.setStatus("hub-1", "CLOSED", "admin-1"), {
    code: "HUB_HAS_OPEN_OPERATIONS", statusCode: 409,
  });
  assert.equal(updateCalled, false);
});


test("hub activation requires an active manager membership", async () => {
  const hub = readyHub();
  let updated = false;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: { findUnique: async () => hub, update: async ({ data }) => { updated = true; return { ...hub, ...data }; } },
    hubPointOperator: { count: async () => 0 },
    operationalAuditEvent: { create: async () => ({ id: "audit-1" }) },
  });
  const service = createHubPointsAdminService({ prismaClient });
  await assert.rejects(service.setStatus("hub-1", "ACTIVE", "admin-1"), { code: "HUB_MANAGER_REQUIRED", statusCode: 409 });
  assert.equal(updated, false);
});


test("the last active manager cannot be deactivated while a hub is active", async () => {
  const hub = readyHub();
  hub.status = "ACTIVE";
  let updateCalled = false;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: { findUnique: async () => hub },
    hubPointOperator: {
      findFirst: async () => ({ id: "manager-1", role: "MANAGER", isActive: true }),
      count: async () => 0,
      update: async () => { updateCalled = true; },
    },
    operationalAuditEvent: { create: async () => ({ id: "audit-1" }) },
  });
  const service = createCustodyService({ prismaClient });
  const result = await service.setHubOperatorStatus({
    hubPointId: "hub-1", operatorId: "manager-1", isActive: false, actorUserId: "admin-1",
  });
  assert.equal(result.blocker, "LAST_ACTIVE_HUB_MANAGER");
  assert.equal(updateCalled, false);
});


test("an active hub cannot be moved backwards to PENDING", async () => {
  const hub = readyHub();
  hub.status = "ACTIVE";
  let updateCalled = false;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: { findUnique: async () => hub, update: async ({ data }) => { updateCalled = true; return { ...hub, ...data }; } },
  });
  const service = createHubPointsAdminService({ prismaClient });
  await assert.rejects(service.setStatus("hub-1", "PENDING", "admin-1"), { code: "HUB_INVALID_STATUS_TRANSITION", statusCode: 409 });
  assert.equal(updateCalled, false);
});


test("an active hub cannot demote its last manager through operator upsert", async () => {
  const hub = readyHub();
  hub.status = "ACTIVE";
  let upsertCalled = false;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: { findUnique: async () => hub },
    user: { findUnique: async () => ({ id: "manager-1", status: "ACTIVE", emailVerifiedAt: new Date(), role: "HUB_OPERATOR" }) },
    hubPointOperator: {
      findUnique: async () => ({ id: "operator-1", role: "MANAGER", isActive: true }),
      count: async () => 0,
      upsert: async () => { upsertCalled = true; },
    },
    operationalAuditEvent: { create: async () => ({ id: "audit-1" }) },
  });
  const service = createCustodyService({ prismaClient });
  const result = await service.addHubOperator({
    hubPointId: "hub-1", userId: "manager-1", role: "OPERATOR", actorUserId: "admin-1",
  });
  assert.equal(result.blocker, "LAST_ACTIVE_HUB_MANAGER");
  assert.equal(upsertCalled, false);
});


test("partner ownership can be set at hub creation but cannot be changed through generic edits", () => {
  const create = createHubPointAdminSchema.safeParse({
    partnerId: "partner-1", serviceZoneId: "zone-1", name: "Partner Hub", reason: "Registering a partner-operated hub",
    address: "12 Allen Avenue, Ikeja", latitude: 6.6, longitude: 3.35,
  });
  assert.equal(create.success, true);
  assert.equal(updateHubPointAdminSchema.safeParse({ partnerId: "partner-2" }).success, false);
});


test("admin-created hubs without a partner are explicitly platform-operated", async () => {
  const zone = { id: "zone-1", stateId: "state-1", isActive: true, boundaryGeoJson: hubZoneBoundary, state: { isActive: true, country: { isActive: true } } };
  let createdData;
  let auditData;
  const tx = {
    serviceZone: { findUnique: async () => zone },
    transportPartner: { findUnique: async () => { throw new Error("Platform-operated hubs must not require a partner lookup."); } },
    hubPoint: {
      create: async ({ data }) => { createdData = data; return { id: "hub-platform", ...data }; },
    },
    operationalAuditEvent: {
      create: async ({ data }) => { auditData = data; return { id: "audit-1", ...data }; },
    },
  };
  const prismaClient = { $transaction: async callback => callback(tx) };
  const service = createService(prismaClient, { clock: () => new Date("2026-11-01T12:00:00.000Z") });
  const result = await service.create({
    serviceZoneId: "zone-1", name: "Platform Ikeja Hub", reason: "Registering a new platform-operated hub",
    address: "12 Allen Avenue, Ikeja", latitude: 6.6, longitude: 3.35,
  }, "admin-1");

  assert.equal(result.partnerId, null);
  assert.equal(createdData.partnerId, null);
  assert.equal(createdData.status, "PENDING");
  assert.equal(Object.hasOwn(createdData, "reason"), false);
  assert.equal(auditData.reason, "Registering a new platform-operated hub");
  assert.equal(auditData.after.partnerId, null);
});

test("admin-created partner hubs require an active, verified existing transport partner", async () => {
  const zone = { id: "zone-1", isActive: true, boundaryGeoJson: hubZoneBoundary, state: { isActive: true, country: { isActive: true } } };
  let hubCreateCalled = false;
  const tx = {
    serviceZone: { findUnique: async () => zone },
    transportPartner: { findUnique: async () => ({ id: "partner-1", status: "ACTIVE", verificationStatus: "PENDING" }) },
    hubPoint: { create: async () => { hubCreateCalled = true; } },
    operationalAuditEvent: { create: async () => ({ id: "audit-1" }) },
  };
  const prismaClient = { $transaction: async callback => callback(tx) };
  const service = createHubPointsAdminService({ prismaClient });
  await assert.rejects(service.create({
    partnerId: "partner-1", serviceZoneId: "zone-1", name: "Partner Ikeja Hub", reason: "Registering a new partner-operated hub",
    address: "12 Allen Avenue, Ikeja", latitude: 6.6, longitude: 3.35,
  }, "admin-1"), { code: "PARTNER_NOT_OPERATIONAL", statusCode: 409 });
  assert.equal(hubCreateCalled, false);
});


test("hub profile, lifecycle and operator-verification mutations require a reason", () => {
  assert.equal(updateHubPointAdminSchema.safeParse({ name: "Renamed hub" }).success, false);
  assert.equal(updateHubPointAdminSchema.safeParse({ name: "Renamed hub", reason: "Correcting the registered hub name" }).success, true);
  assert.equal(hubPointStatusAdminSchema.safeParse({ status: "SUSPENDED" }).success, false);
  assert.equal(hubPointStatusAdminSchema.safeParse({ status: "SUSPENDED", reason: "Temporarily pausing operations" }).success, true);
  assert.equal(hubOperatorVerificationSchema.safeParse({ verificationStatus: "REJECTED" }).success, false);
  assert.equal(hubOperatorVerificationSchema.safeParse({ verificationStatus: "REJECTED", reason: "Operator documents did not pass review" }).success, true);
});

test("hub profile update stores the required reason in the same audit transaction", async () => {
  const hub = readyHub();
  let auditData;
  let hubUpdateData;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: { findUnique: async () => hub, update: async ({ data }) => { hubUpdateData = data; return { ...hub, ...data }; } },
    operationalAuditEvent: { create: async ({ data }) => { auditData = data; return { id: "audit-1", ...data }; } },
  });
  const service = createHubPointsAdminService({ prismaClient });
  await service.update("hub-1", { name: "Updated hub name", reason: "Correcting the registered hub name" }, "admin-1");
  assert.equal(hubUpdateData.reason, undefined);
  assert.equal(auditData.reason, "Correcting the registered hub name");
  assert.equal(auditData.actorUserId, "admin-1");
});

test("hub operator verification keeps the decision reason separate from optional review notes", async () => {
  const hub = readyHub();
  let auditData;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: { findUnique: async () => hub, update: async ({ data }) => ({ ...hub, ...data }) },
    operationalAuditEvent: { create: async ({ data }) => { auditData = data; return { id: "audit-1", ...data }; } },
  });
  const service = createHubPointsAdminService({ prismaClient });
  await service.reviewOperator({
    id: "hub-1", verificationStatus: "REJECTED", reason: "Submitted operator identity did not verify",
    notes: "The phone number did not match the submitted document.", actorUserId: "admin-1",
  });
  assert.equal(auditData.reason, "Submitted operator identity did not verify");
  assert.equal(auditData.after.operatorVerificationStatus, "REJECTED");
});

test("hub lifecycle transition writes its decision reason to the audit event", async () => {
  const hub = readyHub();
  let auditData;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: { findUnique: async () => hub, update: async ({ data }) => ({ ...hub, ...data }) },
    operationalAuditEvent: { create: async ({ data }) => { auditData = data; return { id: "audit-1", ...data }; } },
  });
  const service = createHubPointsAdminService({ prismaClient });
  await service.setStatus("hub-1", "SUSPENDED", "admin-1", "Pausing this hub pending an operational review");
  assert.equal(auditData.reason, "Pausing this hub pending an operational review");
  assert.deepEqual(auditData.before, { status: "PENDING" });
  assert.deepEqual(auditData.after, { status: "SUSPENDED" });
});

test("hub registration requires a reason and audits it without persisting it on the hub", async () => {
  assert.equal(createHubPointAdminSchema.safeParse({
    serviceZoneId: "zone-1", name: "New Hub", address: "12 Allen Avenue, Ikeja",
    latitude: 6.6, longitude: 3.35,
  }).success, false);
  const zone = { id: "zone-1", isActive: true, boundaryGeoJson: hubZoneBoundary, state: { isActive: true, country: { isActive: true } } };
  let createdData;
  let auditData;
  const tx = {
    serviceZone: { findUnique: async () => zone },
    hubPoint: { create: async ({ data }) => { createdData = data; return { id: "hub-new", ...data }; } },
    operationalAuditEvent: { create: async ({ data }) => { auditData = data; return { id: "audit-new", ...data }; } },
  };
  const service = createService({ $transaction: async callback => callback(tx) });
  await service.create({
    serviceZoneId: "zone-1", name: "New Hub", address: "12 Allen Avenue, Ikeja",
    latitude: 6.6, longitude: 3.35, reason: "Registering a new platform-operated hub",
  }, "admin-1");
  assert.equal(createdData.reason, undefined);
  assert.equal(auditData.reason, "Registering a new platform-operated hub");
  assert.equal(auditData.actorUserId, "admin-1");
});

test("public-service settings require and transactionally audit a reason", async () => {
  assert.equal(hubPublicServiceAdminSchema.safeParse({
    isDiscoverable: false, acceptsDropOff: false, supportsCollection: false,
  }).success, false);
  const before = { isDiscoverable: false, acceptsDropOff: false, supportsCollection: false };
  let upsertData;
  let auditData;
  const tx = {
    hubPoint: { findUnique: async () => ({ id: "hub-1", publicServices: [before] }) },
    hubPublicService: { upsert: async ({ create }) => { upsertData = create; return { ...create }; } },
    operationalAuditEvent: { create: async ({ data }) => { auditData = data; return { id: "audit-1", ...data }; } },
  };
  const service = createHubPointsAdminService({ prismaClient: { $transaction: async callback => callback(tx) } });
  await service.updatePublicService("hub-1", {
    isDiscoverable: true, acceptsDropOff: true, supportsCollection: false,
    reason: "Enabling customer drop-off after hub readiness review",
  }, "admin-1");
  assert.equal(upsertData.reason, undefined);
  assert.equal(auditData.reason, "Enabling customer drop-off after hub readiness review");
  assert.equal(auditData.actorUserId, "admin-1");
});


test("hub registration rejects coordinates outside the selected service-zone boundary", async () => {
  const zone = { id: "zone-1", isActive: true, boundaryGeoJson: hubZoneBoundary, state: { isActive: true, country: { isActive: true } } };
  let createCalled = false;
  const tx = {
    serviceZone: { findUnique: async () => zone },
    hubPoint: { create: async () => { createCalled = true; } },
    operationalAuditEvent: { create: async () => ({ id: "audit-1" }) },
  };
  const service = createHubPointsAdminService({ prismaClient: { $transaction: async callback => callback(tx) } });
  await assert.rejects(service.create({
    serviceZoneId: "zone-1", name: "Out of zone hub", address: "12 Allen Avenue, Ikeja",
    latitude: 7.1, longitude: 3.35, reason: "Registering a new hub after location review",
  }, "admin-1"), { code: "HUB_OUTSIDE_SERVICE_ZONE_BOUNDARY", statusCode: 409 });
  assert.equal(createCalled, false);
});

test("hub registration fails closed when the selected service zone has no valid boundary", async () => {
  for (const boundaryGeoJson of [null, { type: "Polygon", coordinates: [] }]) {
    let createCalled = false;
    const tx = {
      serviceZone: { findUnique: async () => ({ id: "zone-1", isActive: true, boundaryGeoJson, state: { isActive: true, country: { isActive: true } } }) },
      hubPoint: { create: async () => { createCalled = true; } },
      operationalAuditEvent: { create: async () => ({ id: "audit-1" }) },
    };
    const service = createHubPointsAdminService({ prismaClient: { $transaction: async callback => callback(tx) } });
    await assert.rejects(service.create({
      serviceZoneId: "zone-1", name: "Unbounded hub", address: "12 Allen Avenue, Ikeja",
      latitude: 6.6, longitude: 3.35, reason: "Registering a hub in an approved area",
    }, "admin-1"), { code: "HUB_SERVICE_ZONE_BOUNDARY_INVALID", statusCode: 409 });
    assert.equal(createCalled, false);
  }
});


test("hub profile coordinate updates cannot move a hub outside its selected service-zone boundary", async () => {
  const hub = readyHub();
  let updateCalled = false;
  const tx = {
    hubPoint: {
      findUnique: async () => hub,
      update: async () => { updateCalled = true; return hub; },
    },
    operationalAuditEvent: { create: async () => ({ id: "audit-1" }) },
  };
  const service = createHubPointsAdminService({ prismaClient: { $transaction: async callback => callback(tx) } });
  await assert.rejects(service.update("hub-1", {
    latitude: 7.1,
    reason: "Correcting the registered hub coordinates after verification",
  }, "admin-1"), { code: "HUB_OUTSIDE_SERVICE_ZONE_BOUNDARY", statusCode: 409 });
  assert.equal(updateCalled, false);
});

test("hub service-zone reassignment validates the existing coordinates against the target boundary", async () => {
  const hub = readyHub();
  const targetZone = {
    id: "zone-2", isActive: true,
    boundaryGeoJson: { type: "Polygon", coordinates: [[[3.5, 6.5], [3.6, 6.5], [3.6, 6.7], [3.5, 6.7], [3.5, 6.5]]] },
    state: { isActive: true, country: { isActive: true } },
  };
  let updateCalled = false;
  const tx = {
    hubPoint: {
      findUnique: async () => hub,
      update: async () => { updateCalled = true; return hub; },
    },
    serviceZone: { findUnique: async () => targetZone },
    operationalAuditEvent: { create: async () => ({ id: "audit-1" }) },
  };
  const service = createHubPointsAdminService({ prismaClient: { $transaction: async callback => callback(tx) } });
  await assert.rejects(service.update("hub-1", {
    serviceZoneId: "zone-2",
    reason: "Moving this hub to its corrected service-zone assignment",
  }, "admin-1"), { code: "HUB_OUTSIDE_SERVICE_ZONE_BOUNDARY", statusCode: 409 });
  assert.equal(updateCalled, false);
});


test("hub activation requires at least one configured operating time window", async () => {
  const hub = readyHub();
  hub.openingHours = Object.fromEntries(["MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY","SATURDAY","SUNDAY"].map(day => [day, []]));
  const service = createHubPointsAdminService({ prismaClient: prismaFor(hub) });
  await assert.rejects(service.setStatus(
    "hub-1", "ACTIVE", "admin-1", "Attempting activation with no published operating hours",
  ), { code: "HUB_OPERATIONAL_DETAILS_REQUIRED", statusCode: 409 });
});


test("hub activation revalidates the hub coordinates against the current service-zone boundary", async () => {
  const hub = readyHub();
  hub.serviceZone.boundaryGeoJson = {
    type: "Polygon",
    coordinates: [[[3.6, 6.5], [3.7, 6.5], [3.7, 6.7], [3.6, 6.7], [3.6, 6.5]]],
  };
  let updateCalled = false;
  let auditCalled = false;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: {
      findUnique: async () => hub,
      update: async ({ data }) => { updateCalled = true; return { ...hub, ...data }; },
    },
    hubPointOperator: { count: async () => 1 },
    operationalAuditEvent: { create: async () => { auditCalled = true; return { id: "audit-1" }; } },
  });
  const service = createHubPointsAdminService({ prismaClient });
  await assert.rejects(service.setStatus("hub-1", "ACTIVE", "admin-1"), {
    code: "HUB_OUTSIDE_SERVICE_ZONE_BOUNDARY", statusCode: 409,
  });
  assert.equal(updateCalled, false);
  assert.equal(auditCalled, false);
});

test("hub activation rejects a missing or invalid current service-zone boundary", async () => {
  const hub = readyHub();
  hub.serviceZone.boundaryGeoJson = null;
  let updateCalled = false;
  const prismaClient = prismaFor(hub);
  prismaClient.$transaction = async callback => callback({
    hubPoint: {
      findUnique: async () => hub,
      update: async ({ data }) => { updateCalled = true; return { ...hub, ...data }; },
    },
    hubPointOperator: { count: async () => 1 },
  });
  const service = createHubPointsAdminService({ prismaClient });
  await assert.rejects(service.setStatus("hub-1", "ACTIVE", "admin-1"), {
    code: "HUB_SERVICE_ZONE_BOUNDARY_INVALID", statusCode: 409,
  });
  assert.equal(updateCalled, false);
});
