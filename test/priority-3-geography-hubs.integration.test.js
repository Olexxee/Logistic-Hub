import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createHubPointsService } from "../src/modules/hub-points/hub-points.service.js";
import { createHubPointsAdminService } from "../src/modules/hub-points/hub-points.admin.service.js";
import { createServiceZonesService } from "../src/modules/geography/service-zones.service.js";
import { createServiceZonesAdminService } from "../src/modules/geography/service-zones.admin.service.js";

const enabled = process.env.RUN_POSTGRES_INTEGRITY_TESTS === "true";
const prisma = new PrismaClient();

test.after(async () => prisma.$disconnect());

test("public geography and hub discovery expose only currently eligible operational locations", { skip: !enabled }, async () => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const countryCode = `Q${String.fromCharCode(65 + (parseInt(suffix.slice(0, 2), 16) % 26))}`;
  let country;
  let state;
  let zone;
  let availability;
  let pricingRule;
  let hub;
  let auditActor;
  let hubManager;
  let hubManagerMembership;

  try {
    country = await prisma.country.create({
      data: { code: countryCode, name: `Hub Test Country ${suffix}`, isActive: true },
    });
    state = await prisma.state.create({
      data: { countryId: country.id, code: `S${suffix}`, name: `Hub Test State ${suffix}`, isActive: true },
    });
auditActor = await prisma.user.create({ data: { fullName: "Hub Integration Admin " + suffix, email: "hub-admin-" + suffix.toLowerCase() + "@example.test", role: "ADMIN", status: "ACTIVE", emailVerifiedAt: new Date() } });
    const zoneAdmin = createServiceZonesAdminService({ prismaClient: prisma });
    zone = await zoneAdmin.create({
      stateId: state.id, code: `Z${suffix}`, name: `Hub Test Zone ${suffix}`,
      boundaryGeoJson: { type: "Polygon", coordinates: [[[3.2, 6.4], [3.5, 6.4], [3.5, 6.7], [3.2, 6.7], [3.2, 6.4]]] },
    }, auditActor.id);
    availability = await zoneAdmin.setAvailability(zone.id, { serviceType: "PARCEL_DELIVERY", isEnabled: true }, auditActor.id);
    pricingRule = await prisma.pricingRule.create({
      data: {
        serviceZoneId: zone.id, serviceType: "PARCEL_DELIVERY", currency: "NGN",
        fixedConnectionFeeMinor: 100n, minimumDriverFareMinor: 0n, baseFareMinor: 0n,
        perKmMinor: 0n, perMinuteMinor: 0n, isActive: true,
        effectiveFrom: new Date(Date.now() - 60_000),
      },
    });
    // This test covers public discovery, not activation readiness. Seed an
    // already-active fixture directly; service-zone activation gating is
    // tested separately and requires a verified canonical-boundary attestation.
    zone = await prisma.serviceZone.update({ where: { id: zone.id }, data: { isActive: true } });
    const hubAdmin = createHubPointsAdminService({ prismaClient: prisma });
    hub = await hubAdmin.create({
      serviceZoneId: zone.id,
      name: `Admin Created Hub ${suffix}`,
      address: "Test operational address",
      latitude: 6.5244,
      longitude: 3.3792,
      operatorName: "Integration Test Operator",
      operatorPhone: "+2348000000000",
      operatorVerificationStatus: "VERIFIED", operatorVerifiedAt: new Date(),
      openingHours: Object.fromEntries(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map((day) => [day, [{ opensAt: "08:00", closesAt: "18:00" }]])),
      acceptedParcelTypes: ["DOCUMENTS", "SMALL_PARCEL"],
      capacityConfig: { maxParcels: 80 },
    }, auditActor.id);
    assert.equal(hub.status, "PENDING");
    hubManager = await prisma.user.create({
      data: { fullName: "Hub Manager " + suffix, email: "hub-manager-" + suffix.toLowerCase() + "@example.test", role: "HUB_OPERATOR", status: "ACTIVE", emailVerifiedAt: new Date() },
    });
    hubManagerMembership = await prisma.hubPointOperator.create({
      data: { hubPointId: hub.id, userId: hubManager.id, role: "MANAGER", isActive: true },
    });
    hub = await hubAdmin.setStatus(hub.id, "ACTIVE", auditActor.id);
    assert.equal(hub.status, "ACTIVE");

    const publicHubs = createHubPointsService({ prismaClient: prisma });
    const hiddenBeforeOptIn = await publicHubs.listDiscoverable({ countryCode, limit: 50 });
    assert.equal(hiddenBeforeOptIn.data.some(item => item.id === hub.id), false);
    const operationalDirectory = await publicHubs.listActive({ countryCode, limit: 50 });
    assert.equal(operationalDirectory.data.some(item => item.id === hub.id), true);

    await hubAdmin.updatePublicService(hub.id, {
      isDiscoverable: true,
      acceptsDropOff: true,
      supportsCollection: false,
    }, auditActor.id);

    const zones = await createServiceZonesService({ prismaClient: prisma }).listActive({
      countryCode,
      serviceType: "PARCEL_DELIVERY",
    });
    assert.ok(zones.some((item) => item.id === zone.id));

    const hubs = await createHubPointsService({ prismaClient: prisma }).listDiscoverable({
      countryCode,
      limit: 50,
    });
    assert.ok(hubs.data.some((item) => item.id === hub.id));

    // Exercise the PostgreSQL Haversine query against the disposable integration database.
    const nearbyHubs = await publicHubs.listDiscoverable({
      countryCode,
      latitude: 6.5244,
      longitude: 3.3792,
      radiusMeters: 1000,
      limit: 10,
    });
    const nearbyHub = nearbyHubs.data.find((item) => item.id === hub.id);
    assert.ok(nearbyHub);
    assert.equal(nearbyHub.distanceMeters, 0);

    // Coverage cannot be withdrawn while a hub is ACTIVE. Suspend it first,
    // then disable the service and verify that reactivation is rejected.
    await hubAdmin.setStatus(hub.id, "SUSPENDED", auditActor.id);
    await zoneAdmin.setAvailability(zone.id, { serviceType: "PARCEL_DELIVERY", isEnabled: false }, auditActor.id);
    await assert.rejects(
      () => hubAdmin.setStatus(hub.id, "ACTIVE", auditActor.id),
      (error) => error.code === "HUB_ZONE_UNAVAILABLE",
    );

    const unavailableZones = await createServiceZonesService({ prismaClient: prisma }).listActive({
      countryCode,
      serviceType: "PARCEL_DELIVERY",
    });
    assert.equal(unavailableZones.some((item) => item.id === zone.id), false);

    const unavailableHubs = await createHubPointsService({ prismaClient: prisma }).listDiscoverable({
      countryCode,
      limit: 50,
    });
    assert.equal(unavailableHubs.data.some((item) => item.id === hub.id), false);
  } finally {
    if (hub || zone || availability) await prisma.operationalAuditEvent.deleteMany({ where: { entityId: { in: [hub?.id, zone?.id, availability?.id].filter(Boolean) } } });
    if (hubManagerMembership) await prisma.hubPointOperator.deleteMany({ where: { id: hubManagerMembership.id } });
    if (hub) await prisma.hubPoint.deleteMany({ where: { id: hub.id } });
    if (hubManager) await prisma.user.delete({ where: { id: hubManager.id } });
    if (auditActor) await prisma.user.delete({ where: { id: auditActor.id } });
    if (availability) await prisma.serviceAvailability.deleteMany({ where: { id: availability.id } });
    if (pricingRule) await prisma.pricingRule.deleteMany({ where: { id: pricingRule.id } });
    if (zone) await prisma.serviceZone.deleteMany({ where: { id: zone.id } });
    if (state) await prisma.state.deleteMany({ where: { id: state.id } });
    if (country) await prisma.country.deleteMany({ where: { id: country.id } });
  }
});
