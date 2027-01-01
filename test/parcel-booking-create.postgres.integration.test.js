import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { PrismaClient } from "@prisma/client";

// This test creates and removes synthetic commercial/booking fixtures; only disposable CI PostgreSQL is allowed.
const enabled = process.env.RUN_POSTGRES_INTEGRATION === "1" && process.env.GITHUB_ACTIONS === "true";

test("PostgreSQL parcel pricing and partner execution preserve canonical commercial terms", {
  skip: !enabled,
}, async () => {
  const [
    { createParcelBookingsRouter },
    { createPartnerExecutionRouter },
    { createCustodyRouter },
    { createPartnerSettlementRouter },
    { errorHandler },
  ] = await Promise.all([
    import("../src/modules/parcels/parcel-bookings.routes.js"),
    import("../src/modules/partner-execution/partner-execution.routes.js"),
    import("../src/modules/custody/custody.routes.js"),
    import("../src/modules/partner-settlement/partner-settlement.routes.js"),
    import("../src/shared/http/error-handler.js"),
  ]);
  const prisma = new PrismaClient();
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const senderEmail = `parcel.create.integration.${suffix.toLowerCase()}@example.invalid`;
  const idempotencyKey = `parcel-create-integration-${suffix}`;
  const cleanup = {
    bookingId: null,
    zoneIds: [],
    lgaIds: [],
    stateIds: [],
    endpointIds: [],
    corridorId: null,
    pricingRuleId: null,
    partnerId: null,
    agreementId: null,
    rateCardId: null,
    partnerRateId: null,
    partnerMemberId: null,
    partnerOperatorId: null,
    adminId: null,
    partnerAssignmentId: null,
    partnerPayableId: null,
    settlementBatchId: null,
    custodyHandoverId: null,
    hubPointId: null,
    hubPointOperatorId: null,
    hubOperatorUserId: null,
    countryId: null,
    senderId: null,
  };
  let server;

  try {
    await prisma.$connect();

    const country = await prisma.country.upsert({
      where: { code: "NG" },
      create: { code: "NG", name: "Nigeria", isActive: true },
      update: { isActive: true },
    });

    const [pickupState, destinationState] = await Promise.all([
      prisma.state.create({ data: { countryId: country.id, code: `OY-${suffix}`, name: `Oyo Integration ${suffix}`, isActive: true } }),
      prisma.state.create({ data: { countryId: country.id, code: `OG-${suffix}`, name: `Ogun Integration ${suffix}`, isActive: true } }),
    ]);
    cleanup.stateIds = [pickupState.id, destinationState.id];

    const [pickupLga, uncoveredLga, destinationLga] = await Promise.all([
      prisma.lGA.create({ data: { stateId: pickupState.id, code: `IBN-${suffix}`, name: `Ibadan North ${suffix}` } }),
      prisma.lGA.create({ data: { stateId: pickupState.id, code: `IBSE-${suffix}`, name: `Ibadan South East ${suffix}` } }),
      prisma.lGA.create({ data: { stateId: destinationState.id, code: `ABE-${suffix}`, name: `Abeokuta Integration ${suffix}` } }),
    ]);
    cleanup.lgaIds = [pickupLga.id, uncoveredLga.id, destinationLga.id];

    const [pickupZone, destinationZone] = await Promise.all([
      prisma.serviceZone.create({
        data: {
          stateId: pickupState.id,
          code: `PICK-${suffix}`,
          name: `Parcel Pickup ${suffix}`,
          coverageScope: "SELECTED_LGAS",
          isActive: true,
        },
      }),
      prisma.serviceZone.create({
        data: {
          stateId: destinationState.id,
          code: `DEST-${suffix}`,
          name: `Parcel Destination ${suffix}`,
          coverageScope: "SELECTED_LGAS",
          isActive: true,
        },
      }),
    ]);
    cleanup.zoneIds = [pickupZone.id, destinationZone.id];

    await prisma.serviceZoneLga.createMany({
      data: [
        { serviceZoneId: pickupZone.id, lgaId: pickupLga.id, stateId: pickupState.id },
        { serviceZoneId: destinationZone.id, lgaId: destinationLga.id, stateId: destinationState.id },
      ],
    });
    await prisma.lgaServiceAvailability.createMany({
      data: [
        { serviceZoneId: pickupZone.id, lgaId: pickupLga.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
        { serviceZoneId: destinationZone.id, lgaId: destinationLga.id, serviceType: "PARCEL_DELIVERY", isEnabled: true },
      ],
    });

    const [originEndpoint, destinationEndpoint] = await Promise.all([
      prisma.geographicEndpoint.create({
        data: { scope: "LGA", stateId: pickupState.id, lgaId: pickupLga.id, canonicalKey: `LGA:${pickupLga.id}` },
      }),
      prisma.geographicEndpoint.create({
        data: { scope: "LGA", stateId: destinationState.id, lgaId: destinationLga.id, canonicalKey: `LGA:${destinationLga.id}` },
      }),
    ]);
    cleanup.endpointIds = [originEndpoint.id, destinationEndpoint.id];

    const corridor = await prisma.geographicCorridor.create({
      data: {
        originEndpointId: originEndpoint.id,
        destinationEndpointId: destinationEndpoint.id,
        serviceType: "PARCEL_DELIVERY",
        isEnabled: true,
        allowsLgaFallback: false,
        policyVersion: 7,
      },
    });
    cleanup.corridorId = corridor.id;

    const effectiveFrom = new Date(Date.now() - 60_000);
    const partner = await prisma.transportPartner.create({
      data: {
        displayName: `Integration Partner ${suffix}`,
        status: "ACTIVE",
        verificationStatus: "VERIFIED",
        verifiedAt: effectiveFrom,
      },
    });
    cleanup.partnerId = partner.id;

    const agreement = await prisma.partnerAgreement.create({
      data: {
        partnerId: partner.id,
        reference: `PARCEL-QUOTE-AGREEMENT-${suffix}`,
        status: "ACTIVE",
        currency: "NGN",
        effectiveFrom,
        approvedAt: effectiveFrom,
      },
    });
    cleanup.agreementId = agreement.id;

    const rateCard = await prisma.partnerRateCard.create({
      data: {
        agreementId: agreement.id,
        version: 1,
        status: "ACTIVE",
        currency: "NGN",
        effectiveFrom,
        publishedAt: effectiveFrom,
      },
    });
    cleanup.rateCardId = rateCard.id;

    const partnerRate = await prisma.partnerRate.create({
      data: {
        rateCardId: rateCard.id,
        geographicCorridorId: corridor.id,
        serviceType: "PARCEL_DELIVERY",
        parcelCategory: "other",
        minWeightGrams: 1,
        maxWeightGrams: 5000,
        transportChargeMinor: 10000n,
        estimatedTransitMinutes: 120,
        isActive: true,
      },
    });
    cleanup.partnerRateId = partnerRate.id;

    const pricingRule = await prisma.pricingRule.create({
      data: {
        serviceZoneId: pickupZone.id,
        serviceType: "PARCEL_DELIVERY",
        currency: "NGN",
        fixedConnectionFeeMinor: 500n,
        version: 1,
        isActive: true,
        effectiveFrom,
      },
    });
    cleanup.pricingRuleId = pricingRule.id;

    const sender = await prisma.user.create({
      data: {
        fullName: "Parcel Create Integration Sender",
        email: senderEmail,
        role: "CUSTOMER",
        status: "ACTIVE",
        emailVerifiedAt: null,
      },
    });
    cleanup.senderId = sender.id;

    const [partnerOperator, adminUser] = await Promise.all([
      prisma.user.create({ data: {
        fullName: "Parcel Partner Integration Operator",
        email: `parcel.partner.operator.${suffix.toLowerCase()}@example.invalid`,
        role: "PARTNER_OPERATOR",
        status: "ACTIVE",
        emailVerifiedAt: effectiveFrom,
      } }),
      prisma.user.create({ data: {
        fullName: "Parcel Partner Integration Admin",
        email: `parcel.partner.admin.${suffix.toLowerCase()}@example.invalid`,
        role: "ADMIN",
        status: "ACTIVE",
        emailVerifiedAt: effectiveFrom,
      } }),
    ]);
    cleanup.partnerOperatorId = partnerOperator.id;
    cleanup.adminId = adminUser.id;
    const partnerMember = await prisma.transportPartnerMember.create({
      data: { partnerId: partner.id, userId: partnerOperator.id, role: "OPERATIONS", isActive: true },
    });
    cleanup.partnerMemberId = partnerMember.id;

    const hubOperatorUser = await prisma.user.create({ data: {
      fullName: "Parcel Hub Integration Operator",
      email: `parcel.hub.operator.${suffix.toLowerCase()}@example.invalid`,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerifiedAt: effectiveFrom,
    } });
    cleanup.hubOperatorUserId = hubOperatorUser.id;
    const hubPoint = await prisma.hubPoint.create({ data: {
      serviceZoneId: destinationZone.id,
      name: `Integration Destination Hub ${suffix}`,
      address: "2 Integration Avenue, Abeokuta",
      latitude: 7.4011,
      longitude: 3.9175,
      status: "ACTIVE",
      operatorVerificationStatus: "VERIFIED",
      operatorVerifiedAt: effectiveFrom,
      acceptedParcelTypes: [],
      capacityConfig: { maxWeightGrams: 1000000 },
    } });
    cleanup.hubPointId = hubPoint.id;
    const hubOperator = await prisma.hubPointOperator.create({ data: {
      hubPointId: hubPoint.id,
      userId: hubOperatorUser.id,
      role: "MANAGER",
      isActive: true,
      canDispatch: true,
    } });
    cleanup.hubPointOperatorId = hubOperator.id;

    const app = express();
    app.use(express.json());
    app.use("/api/v1/parcel-bookings", createParcelBookingsRouter({
      prismaClient: prisma,
      authMiddleware: (req, _res, next) => {
        req.user = { id: req.get("x-test-user-id"), role: "CUSTOMER" };
        next();
      },
    }));
    app.use("/api/v1", createPartnerExecutionRouter({
      prismaClient: prisma,
      authMiddleware: (req, _res, next) => {
        req.user = { id: req.get("x-test-user-id"), role: req.get("x-test-role") };
        next();
      },
      roleMiddleware: requiredRole => (req, res, next) => req.user?.role === requiredRole
        ? next()
        : res.status(403).json({ success: false, error: { code: "FORBIDDEN", message: "Forbidden." } }),
    }));
    app.use("/api/v1", createCustodyRouter({
      prismaClient: prisma,
      authMiddleware: (req, _res, next) => {
        req.user = { id: req.get("x-test-user-id"), role: req.get("x-test-role") ?? "CUSTOMER" };
        next();
      },
      roleMiddleware: requiredRole => (req, res, next) => req.user?.role === requiredRole
        ? next()
        : res.status(403).json({ success: false, error: { code: "FORBIDDEN", message: "Forbidden." } }),
    }));
    app.use("/api/v1", createPartnerSettlementRouter({
      prismaClient: prisma,
      authMiddleware: (req, _res, next) => {
        req.user = { id: req.get("x-test-user-id"), role: req.get("x-test-role") };
        next();
      },
      roleMiddleware: requiredRole => (req, res, next) => req.user?.role === requiredRole
        ? next()
        : res.status(403).json({ success: false, error: { code: "FORBIDDEN", message: "Forbidden." } }),
    }));
    app.use(errorHandler);

    server = app.listen(0);
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.once("listening", resolve);
    });
    const apiUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
    const baseUrl = `${apiUrl}/parcel-bookings`;
    const headers = {
      "content-type": "application/json",
      "x-test-user-id": sender.id,
    };

    const assessmentInput = {
      pickup: { latitude: 7.3775, longitude: 3.947 },
      pickupStateId: pickupState.id,
      pickupLgaId: pickupLga.id,
      destination: { latitude: 7.4011, longitude: 3.9175 },
      destinationStateId: destinationState.id,
      destinationLgaId: destinationLga.id,
    };

    const assessmentResponse = await fetch(`${baseUrl}/address-assessment`, {
      method: "POST",
      headers,
      body: JSON.stringify(assessmentInput),
    });
    const assessmentBody = await assessmentResponse.json();

    assert.equal(assessmentResponse.status, 200, JSON.stringify(assessmentBody));
    assert.equal(assessmentBody.success, true);
    assert.equal(assessmentBody.data.assessmentOnly, true);
    assert.equal(assessmentBody.data.endpointsCovered, true);
    assert.equal(assessmentBody.data.pickup.stateId, pickupState.id);
    assert.equal(assessmentBody.data.pickup.lgaId, pickupLga.id);
    assert.equal(assessmentBody.data.pickup.serviceZoneId, pickupZone.id);
    assert.equal(assessmentBody.data.destination.stateId, destinationState.id);
    assert.equal(assessmentBody.data.destination.lgaId, destinationLga.id);
    assert.equal(assessmentBody.data.destination.serviceZoneId, destinationZone.id);

    const uncoveredAssessmentResponse = await fetch(`${baseUrl}/address-assessment`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...assessmentInput,
        destinationStateId: pickupState.id,
        destinationLgaId: uncoveredLga.id,
      }),
    });
    const uncoveredAssessmentBody = await uncoveredAssessmentResponse.json();

    assert.equal(uncoveredAssessmentResponse.status, 409);
    assert.equal(uncoveredAssessmentBody.error.code, "SERVICE_ZONE_NOT_FOUND");

    const bookingInput = {
      pickupServiceZoneId: pickupZone.id,
      destinationServiceZoneId: destinationZone.id,
      pickupStateId: pickupState.id,
      pickupLgaId: pickupLga.id,
      pickupAddress: "15 Integration Road, Ibadan",
      pickup: assessmentInput.pickup,
      destinationStateId: destinationState.id,
      destinationLgaId: destinationLga.id,
      destinationAddress: "2 Integration Avenue, Ibadan",
      destination: assessmentInput.destination,
      recipientName: "Integration Recipient",
      recipientPhone: "+2348000000000",
      packages: [{
        packageCategory: "other",
        description: "PostgreSQL integration parcel",
        weightGrams: 500,
      }],
    };

    const createResponse = await fetch(baseUrl, {
      method: "POST",
      headers: { ...headers, "idempotency-key": idempotencyKey },
      body: JSON.stringify(bookingInput),
    });
    const createBody = await createResponse.json();

    assert.equal(createResponse.status, 201, JSON.stringify(createBody));
    assert.equal(createBody.success, true);
    assert.equal(createBody.data.status, "DRAFT");
    assert.equal(createBody.data.paymentStatus, "INITIALIZED");
    assert.equal(createBody.data.currency, "NGN");
    assert.equal(createBody.data.pickupServiceZoneId, pickupZone.id);
    assert.equal(createBody.data.destinationServiceZoneId, destinationZone.id);
    assert.equal(createBody.data.pickupStateId, pickupState.id);
    assert.equal(createBody.data.pickupLgaId, pickupLga.id);
    assert.equal(createBody.data.destinationStateId, destinationState.id);
    assert.equal(createBody.data.destinationLgaId, destinationLga.id);
    assert.equal(createBody.data.packages.length, 1);
    assert.equal(createBody.data.packages[0].packageCategory, "other");
    assert.equal(createBody.data.packages[0].weightGrams, 500);
    assert.equal(createBody.data.connectionFeeMinor, "500");
    cleanup.bookingId = createBody.data.id;

    const replayResponse = await fetch(baseUrl, {
      method: "POST",
      headers: { ...headers, "idempotency-key": idempotencyKey },
      body: JSON.stringify(bookingInput),
    });
    const replayBody = await replayResponse.json();

    assert.equal(replayResponse.status, 200, JSON.stringify(replayBody));
    assert.equal(replayBody.data.id, createBody.data.id);
    assert.equal(replayBody.data.publicReference, createBody.data.publicReference);

    const conflictResponse = await fetch(baseUrl, {
      method: "POST",
      headers: { ...headers, "idempotency-key": idempotencyKey },
      body: JSON.stringify({
        ...bookingInput,
        recipientName: "Different Recipient",
      }),
    });
    const conflictBody = await conflictResponse.json();

    assert.equal(conflictResponse.status, 409);
    assert.equal(conflictBody.error.code, "IDEMPOTENCY_CONFLICT");

    const persistedCount = await prisma.parcelBooking.count({
      where: { senderId: sender.id, idempotencyKey },
    });
    assert.equal(persistedCount, 1);

    const quoteResponse = await fetch(`${baseUrl}/${createBody.data.id}/quotes`, {
      method: "POST",
      headers,
      body: JSON.stringify({ expiresInMinutes: 15 }),
    });
    const quoteBody = await quoteResponse.json();

    assert.equal(quoteResponse.status, 201, JSON.stringify(quoteBody));
    assert.equal(quoteBody.success, true);
    assert.equal(quoteBody.data.assessment.status, "QUOTED");
    assert.equal(quoteBody.data.assessment.source, "PARTNER_RATE_CARD");
    assert.equal(quoteBody.data.assessment.routeMode, "END_TO_END");
    assert.equal(quoteBody.data.options.length, 1);
    assert.equal(quoteBody.data.quote.status, "OFFERED");
    assert.equal(quoteBody.data.quote.partnerDisplayName, partner.displayName);
    assert.equal(quoteBody.data.quote.transportChargeMinor, "10000");
    assert.equal(quoteBody.data.quote.totalCustomerChargeMinor, "10500");
    assert.equal(quoteBody.data.quote.platformChargeMinor, "500");
    assert.equal("driverPayoutMinor" in quoteBody.data.quote, false);

    const supersededQuoteId = quoteBody.data.quote.id;
    const updatedInput = {
      ...bookingInput,
      recipientName: "Updated Integration Recipient",
      packages: [{ ...bookingInput.packages[0], description: "Updated integration parcel", weightGrams: 750 }],
    };
    const versionResponse = await fetch(`${baseUrl}/${createBody.data.id}`, { headers });
    const versionBody = await versionResponse.json();
    const updateHeaders = { ...headers, "If-Match": `"${versionBody.data.updatedAt}"` };
    const updateResponse = await fetch(`${baseUrl}/${createBody.data.id}`, {
      method: "PUT",
      headers: updateHeaders,
      body: JSON.stringify(updatedInput),
    });
    const updateBody = await updateResponse.json();
    assert.equal(updateResponse.status, 200, JSON.stringify(updateBody));
    assert.equal(updateBody.data.status, "DRAFT");
    assert.equal(updateBody.data.recipientName, "Updated Integration Recipient");
    assert.equal(updateBody.data.packages[0].weightGrams, 750);
    assert.notEqual(updateBody.data.updatedAt, versionBody.data.updatedAt);
    const supersededQuote = await prisma.shipmentQuote.findUnique({ where: { id: supersededQuoteId } });
    assert.equal(supersededQuote.status, "SUPERSEDED");
    const updateEvent = await prisma.bookingEvent.findFirst({
      where: { parcelBookingId: createBody.data.id, eventType: "PARCEL_BOOKING_DRAFT_UPDATED" },
    });
    assert.ok(updateEvent);
    assert.equal(updateEvent.actorUserId, sender.id);

    const refreshedQuoteResponse = await fetch(`${baseUrl}/${createBody.data.id}/quotes`, {
      method: "POST",
      headers,
      body: JSON.stringify({ expiresInMinutes: 15 }),
    });
    const refreshedQuoteBody = await refreshedQuoteResponse.json();
    assert.equal(refreshedQuoteResponse.status, 201, JSON.stringify(refreshedQuoteBody));
    assert.equal(refreshedQuoteBody.data.assessment.status, "QUOTED");
    assert.equal(refreshedQuoteBody.data.quote.status, "OFFERED");
    const quoteId = refreshedQuoteBody.data.quote.id;
    const replayUpdateResponse = await fetch(`${baseUrl}/${createBody.data.id}`, {
      method: "PUT",
      headers: updateHeaders,
      body: JSON.stringify(updatedInput),
    });
    assert.equal(replayUpdateResponse.status, 200);
    const stillOfferedQuote = await prisma.shipmentQuote.findUnique({ where: { id: quoteId } });
    assert.equal(stillOfferedQuote.status, "OFFERED");
    assert.notEqual(quoteId, supersededQuoteId);

    const staleVersionResponse = await fetch(`${baseUrl}/${createBody.data.id}`, {
      method: "PUT",
      headers: updateHeaders,
      body: JSON.stringify({ ...updatedInput, recipientName: "Stale concurrent edit" }),
    });
    const staleVersionBody = await staleVersionResponse.json();
    assert.equal(staleVersionResponse.status, 409);
    assert.equal(staleVersionBody.error.code, "BOOKING_VERSION_CONFLICT");

    const listQuotesResponse = await fetch(`${baseUrl}/${createBody.data.id}/quotes`, { headers });
    const listQuotesBody = await listQuotesResponse.json();
    assert.equal(listQuotesResponse.status, 200);
    assert.equal(listQuotesBody.data.items.length, 2);
    assert.equal(listQuotesBody.data.currentOptions[0].id, quoteId);

    await prisma.geographicCorridor.update({
      where: { id: corridor.id },
      data: { policyVersion: 8 },
    });
    const staleAcceptResponse = await fetch(`${baseUrl}/${createBody.data.id}/quotes/${quoteId}/accept`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    const staleAcceptBody = await staleAcceptResponse.json();
    assert.equal(staleAcceptResponse.status, 409);
    assert.equal(staleAcceptBody.error.code, "PARTNER_RATE_CHANGED");
    const stillOffered = await prisma.shipmentQuote.findUnique({ where: { id: quoteId } });
    assert.equal(stillOffered.status, "OFFERED");

    await prisma.geographicCorridor.update({
      where: { id: corridor.id },
      data: { policyVersion: 7 },
    });

    const acceptResponse = await fetch(`${baseUrl}/${createBody.data.id}/quotes/${quoteId}/accept`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    const acceptBody = await acceptResponse.json();

    assert.equal(acceptResponse.status, 200, JSON.stringify(acceptBody));
    assert.equal(acceptBody.success, true);
    assert.equal(acceptBody.data.quote.status, "ACCEPTED");
    assert.equal(acceptBody.data.booking.status, "AWAITING_PARTNER_ASSIGNMENT");
    assert.equal(acceptBody.data.booking.customerPayableMinor, "10500");
    assert.equal(acceptBody.data.deliveryPlan.routeMode, "END_TO_END");
    assert.equal(acceptBody.data.deliveryPlan.legs.length, 1);
    assert.equal(acceptBody.data.deliveryPlan.legs[0].type, "INTERSTATE_TRANSPORT");

    const replayAfterAcceptanceResponse = await fetch(`${baseUrl}/${createBody.data.id}`, {
      method: "PUT",
      headers: updateHeaders,
      body: JSON.stringify(updatedInput),
    });
    const replayAfterAcceptanceBody = await replayAfterAcceptanceResponse.json();
    assert.equal(replayAfterAcceptanceResponse.status, 200, JSON.stringify(replayAfterAcceptanceBody));
    assert.equal(replayAfterAcceptanceBody.data.status, "AWAITING_PARTNER_ASSIGNMENT");

    const lockedDraftUpdateResponse = await fetch(`${baseUrl}/${createBody.data.id}`, {
      method: "PUT",
      headers: updateHeaders,
      body: JSON.stringify({ ...updatedInput, recipientName: "Changed after quote acceptance" }),
    });
    const lockedDraftUpdateBody = await lockedDraftUpdateResponse.json();
    assert.equal(lockedDraftUpdateResponse.status, 409);
    assert.equal(lockedDraftUpdateBody.error.code, "BOOKING_NOT_EDITABLE");

    const [persistedQuote, persistedBooking, persistedLegs, acceptedEvents] = await Promise.all([
      prisma.shipmentQuote.findUnique({ where: { id: quoteId } }),
      prisma.parcelBooking.findUnique({ where: { id: createBody.data.id } }),
      prisma.deliveryLeg.findMany({ where: { parcelBookingId: createBody.data.id } }),
      prisma.bookingEvent.findMany({
        where: { parcelBookingId: createBody.data.id, eventType: "CUSTOMER_SHIPMENT_QUOTE_ACCEPTED" },
      }),
    ]);
    assert.equal(persistedQuote.status, "ACCEPTED");
    assert.equal(persistedQuote.acceptedByUserId, sender.id);
    assert.equal(persistedQuote.partnerAgreementId, agreement.id);
    assert.equal(persistedQuote.partnerRateId, partnerRate.id);
    assert.equal(persistedQuote.inputSnapshot.partnerRateCardId, rateCard.id);
    assert.equal(persistedQuote.inputSnapshot.partnerRateCardVersion, 1);
    assert.equal(persistedQuote.inputSnapshot.geographicResolution.corridor.id, corridor.id);
    assert.equal(persistedQuote.inputSnapshot.geographicResolution.corridor.policyVersion, 7);
    assert.equal(persistedQuote.inputSnapshot.pricingRuleId, pricingRule.id);
    assert.equal(persistedQuote.inputSnapshot.pricingRuleVersion, 1);
    assert.equal(persistedBooking.status, "AWAITING_PARTNER_ASSIGNMENT");
    assert.equal(persistedBooking.customerPayableMinor, 10500n);
    assert.equal(persistedBooking.pricingSnapshot.quoteId, quoteId);
    assert.equal(persistedLegs.length, 1);
    assert.equal(persistedLegs[0].type, "INTERSTATE_TRANSPORT");
    assert.equal(acceptedEvents.length, 1);
    await prisma.deliveryLeg.update({
      where: { id: persistedLegs[0].id },
      data: { destinationHubPointId: hubPoint.id },
    });

    // Model the verified-payment transition inside the disposable database; no provider is called.
    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { paymentStatus: "SUCCEEDED" },
    });
    await prisma.deliveryLeg.update({
      where: { id: persistedLegs[0].id },
      data: { status: "READY_FOR_ASSIGNMENT" },
    });

    const partnerAssignmentKey = `partner-assignment-${suffix}`;
    const adminHeaders = {
      "content-type": "application/json",
      "x-test-user-id": adminUser.id,
      "x-test-role": "ADMIN",
    };
    const partnerHeaders = {
      "content-type": "application/json",
      "x-test-user-id": partnerOperator.id,
      "x-test-role": "PARTNER_OPERATOR",
    };
    // A paid cancellation request must freeze assignment creation, including idempotent replay.
    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "CANCELLATION_PENDING" },
    });
    const cancellationAssignmentResponse = await fetch(`${apiUrl}/admin/delivery-legs/${persistedLegs[0].id}/partner-assignment`, {
      method: "POST",
      headers: { ...adminHeaders, "idempotency-key": partnerAssignmentKey },
      body: JSON.stringify({ partnerId: partner.id }),
    });
    const cancellationAssignmentBody = await cancellationAssignmentResponse.json();
    assert.equal(cancellationAssignmentResponse.status, 409, JSON.stringify(cancellationAssignmentBody));
    assert.equal(cancellationAssignmentBody.error.code, "BOOKING_CANCELLATION_PENDING");
    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "AWAITING_PARTNER_ASSIGNMENT" },
    });

    const assignmentResponse = await fetch(`${apiUrl}/admin/delivery-legs/${persistedLegs[0].id}/partner-assignment`, {
      method: "POST",
      headers: { ...adminHeaders, "idempotency-key": partnerAssignmentKey },
      body: JSON.stringify({ partnerId: partner.id }),
    });
    const assignmentBody = await assignmentResponse.json();
    assert.equal(assignmentResponse.status, 201, JSON.stringify(assignmentBody));
    assert.equal(assignmentBody.data.assignment.status, "ASSIGNED");
    assert.equal(assignmentBody.data.assignment.agreedTransportChargeMinor, "10000");
    cleanup.partnerAssignmentId = assignmentBody.data.assignment.id;

    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "CANCELLATION_PENDING" },
    });
    const assignedCancellationAckResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/cancellation-acknowledgement`, {
      method: "POST",
      headers: partnerHeaders,
      body: JSON.stringify({ reason: "Partner confirms parcel never entered transit." }),
    });
    const assignedCancellationAckBody = await assignedCancellationAckResponse.json();
    assert.equal(assignedCancellationAckResponse.status, 200, JSON.stringify(assignedCancellationAckBody));
    assert.equal(assignedCancellationAckBody.data.assignment.status, "CANCELLED");
    assert.equal(assignedCancellationAckBody.data.assignment.metadata.cancellationAcknowledgement.actorUserId, partnerOperator.id);
    const assignedCancellationReplayResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/cancellation-acknowledgement`, {
      method: "POST",
      headers: partnerHeaders,
      body: JSON.stringify({ reason: "Replay of the original partner acknowledgement." }),
    });
    const assignedCancellationReplayBody = await assignedCancellationReplayResponse.json();
    assert.equal(assignedCancellationReplayResponse.status, 200, JSON.stringify(assignedCancellationReplayBody));
    assert.equal(assignedCancellationReplayBody.data.replay, true);
    await prisma.partnerDeliveryAssignment.update({
      where: { id: cleanup.partnerAssignmentId },
      data: { status: "ASSIGNED", cancelledAt: null, failureReason: null, metadata: {} },
    });
    await prisma.deliveryLeg.update({
      where: { id: persistedLegs[0].id },
      data: { status: "ASSIGNED" },
    });
    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "AWAITING_PARTNER_ASSIGNMENT" },
    });

    const assignmentReplayResponse = await fetch(`${apiUrl}/admin/delivery-legs/${persistedLegs[0].id}/partner-assignment`, {
      method: "POST",
      headers: { ...adminHeaders, "idempotency-key": partnerAssignmentKey },
      body: JSON.stringify({ partnerId: partner.id }),
    });
    const assignmentReplayBody = await assignmentReplayResponse.json();
    assert.equal(assignmentReplayResponse.status, 200, JSON.stringify(assignmentReplayBody));
    assert.equal(assignmentReplayBody.data.assignment.id, cleanup.partnerAssignmentId);
    assert.equal(assignmentReplayBody.data.replay, true);

    const partnerListResponse = await fetch(`${apiUrl}/partner/assignments`, { headers: partnerHeaders });
    const partnerListBody = await partnerListResponse.json();
    assert.equal(partnerListResponse.status, 200, JSON.stringify(partnerListBody));
    assert.equal(partnerListBody.data.items.length, 1);
    assert.equal(partnerListBody.data.items[0].id, cleanup.partnerAssignmentId);

    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "CANCELLATION_PENDING" },
    });
    const cancellationAcceptResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/accept`, {
      method: "POST", headers: partnerHeaders,
    });
    const cancellationAcceptBody = await cancellationAcceptResponse.json();
    assert.equal(cancellationAcceptResponse.status, 409, JSON.stringify(cancellationAcceptBody));
    assert.equal(cancellationAcceptBody.error.code, "BOOKING_CANCELLATION_PENDING");
    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "AWAITING_PARTNER_ASSIGNMENT" },
    });

    const acceptPartnerResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/accept`, {
      method: "POST", headers: partnerHeaders,
    });
    const acceptPartnerBody = await acceptPartnerResponse.json();
    assert.equal(acceptPartnerResponse.status, 200, JSON.stringify(acceptPartnerBody));
    assert.equal(acceptPartnerBody.data.assignment.status, "ACCEPTED");
    assert.equal(typeof acceptPartnerBody.data.assignment.agreedTransportChargeMinor, "string");

    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "CANCELLATION_PENDING" },
    });
    const acceptedCancellationAckResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/cancellation-acknowledgement`, {
      method: "POST",
      headers: partnerHeaders,
      body: JSON.stringify({ reason: "Partner confirms no parcel custody was taken." }),
    });
    const acceptedCancellationAckBody = await acceptedCancellationAckResponse.json();
    assert.equal(acceptedCancellationAckResponse.status, 200, JSON.stringify(acceptedCancellationAckBody));
    assert.equal(acceptedCancellationAckBody.data.assignment.status, "CANCELLED");
    await prisma.partnerDeliveryAssignment.update({
      where: { id: cleanup.partnerAssignmentId },
      data: { status: "ACCEPTED", cancelledAt: null, failureReason: null, metadata: {} },
    });
    await prisma.deliveryLeg.update({
      where: { id: persistedLegs[0].id },
      data: { status: "ASSIGNED" },
    });
    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "AWAITING_PARTNER_ASSIGNMENT" },
    });

    const acceptPartnerReplayResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/accept`, {
      method: "POST", headers: partnerHeaders,
    });
    const acceptPartnerReplayBody = await acceptPartnerReplayResponse.json();
    assert.equal(acceptPartnerReplayResponse.status, 200, JSON.stringify(acceptPartnerReplayBody));
    assert.equal(acceptPartnerReplayBody.data.replay, true);

    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "CANCELLATION_PENDING" },
    });
    const cancellationStartResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/start`, {
      method: "POST", headers: partnerHeaders,
    });
    const cancellationStartBody = await cancellationStartResponse.json();
    assert.equal(cancellationStartResponse.status, 409, JSON.stringify(cancellationStartBody));
    assert.equal(cancellationStartBody.error.code, "BOOKING_CANCELLATION_PENDING");
    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "AWAITING_PARTNER_ASSIGNMENT" },
    });

    const startPartnerResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/start`, {
      method: "POST", headers: partnerHeaders,
    });
    const startPartnerBody = await startPartnerResponse.json();
    assert.equal(startPartnerResponse.status, 200, JSON.stringify(startPartnerBody));
    assert.equal(startPartnerBody.data.assignment.status, "IN_TRANSIT");
    assert.equal(typeof startPartnerBody.data.assignment.agreedTransportChargeMinor, "string");

    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "CANCELLATION_PENDING" },
    });
    const inTransitCancellationAckResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/cancellation-acknowledgement`, {
      method: "POST",
      headers: partnerHeaders,
      body: JSON.stringify({ reason: "Attempted acknowledgement after transit start." }),
    });
    const inTransitCancellationAckBody = await inTransitCancellationAckResponse.json();
    assert.equal(inTransitCancellationAckResponse.status, 409, JSON.stringify(inTransitCancellationAckBody));
    assert.equal(inTransitCancellationAckBody.error.code, "CUSTODY_HANDOVER_REQUIRED");

    const startPartnerReplayResponse = await fetch(`${apiUrl}/partner/assignments/${cleanup.partnerAssignmentId}/start`, {
      method: "POST", headers: partnerHeaders,
    });
    const startPartnerReplayBody = await startPartnerReplayResponse.json();
    assert.equal(startPartnerReplayResponse.status, 200, JSON.stringify(startPartnerReplayBody));
    assert.equal(startPartnerReplayBody.data.replay, true);

    const [partnerAssignment, partnerLeg, prematurePayableCount] = await Promise.all([
      prisma.partnerDeliveryAssignment.findUnique({ where: { id: cleanup.partnerAssignmentId } }),
      prisma.deliveryLeg.findUnique({ where: { id: persistedLegs[0].id } }),
      prisma.partnerPayable.count({ where: { partnerDeliveryAssignmentId: cleanup.partnerAssignmentId } }),
    ]);
    assert.equal(partnerAssignment.status, "IN_TRANSIT");
    assert.equal(partnerAssignment.agreedTransportChargeMinor, 10000n);
    assert.equal(partnerLeg.status, "IN_TRANSIT");
    assert.equal(prematurePayableCount, 0, "Partner payable must not exist before custody-confirmed completion.");

    // Restore the booking state after the isolated cancellation-guard assertions.
    await prisma.parcelBooking.update({
      where: { id: createBody.data.id },
      data: { status: "AWAITING_PARTNER_ASSIGNMENT" },
    });
    const packageRecords = await prisma.parcelBookingPackage.findMany({
      where: { parcelBookingId: createBody.data.id },
      select: { id: true },
    });
    assert.equal(packageRecords.length, 1);

    const custodyCreateResponse = await fetch(`${apiUrl}/custody/handovers`, {
      method: "POST",
      headers: partnerHeaders,
      body: JSON.stringify({
        parcelBookingId: createBody.data.id,
        deliveryLegId: persistedLegs[0].id,
        fromPartyType: "TRANSPORT_PARTNER",
        fromPartyId: partner.id,
        toPartyType: "HUB",
        toPartyId: hubPoint.id,
        conditionAtRelease: "Parcel sealed and label intact.",
      }),
    });
    const custodyCreateBody = await custodyCreateResponse.json();
    assert.equal(custodyCreateResponse.status, 201, JSON.stringify(custodyCreateBody));
    cleanup.custodyHandoverId = custodyCreateBody.data.handover.id;

    const hubHeaders = {
      "content-type": "application/json",
      "x-test-user-id": hubOperatorUser.id,
      "x-test-role": "CUSTOMER",
    };
    const custodyConfirmResponse = await fetch(`${apiUrl}/custody/handovers/${cleanup.custodyHandoverId}/decision`, {
      method: "POST",
      headers: hubHeaders,
      body: JSON.stringify({
        conditionAtReceipt: "Parcel sealed and label intact.",
        weightGrams: 500,
        packageDecisions: packageRecords.map(item => ({ packageId: item.id, decision: "ACCEPTED" })),
      }),
    });
    const custodyConfirmBody = await custodyConfirmResponse.json();
    assert.equal(custodyConfirmResponse.status, 200, JSON.stringify(custodyConfirmBody));
    assert.equal(custodyConfirmBody.data.handover.status, "CONFIRMED");

    const [completedAssignment, completedLeg, completedBooking, payable] = await Promise.all([
      prisma.partnerDeliveryAssignment.findUnique({ where: { id: cleanup.partnerAssignmentId } }),
      prisma.deliveryLeg.findUnique({ where: { id: persistedLegs[0].id } }),
      prisma.parcelBooking.findUnique({ where: { id: createBody.data.id } }),
      prisma.partnerPayable.findUnique({ where: { partnerDeliveryAssignmentId: cleanup.partnerAssignmentId } }),
    ]);
    assert.equal(completedAssignment.status, "COMPLETED");
    assert.equal(completedLeg.status, "COMPLETED");
    assert.equal(completedBooking.status, "IN_TRANSIT");
    assert.ok(payable);
    cleanup.partnerPayableId = payable.id;
    assert.equal(payable.status, "PENDING_APPROVAL");
    assert.equal(payable.sourceChargeMinor, 10000n);
    assert.equal(payable.amountMinor, 10000n);
    assert.equal(payable.currency, "NGN");

    const approvePayableResponse = await fetch(`${apiUrl}/admin/partner-payables/${payable.id}/approve`, {
      method: "PATCH",
      headers: adminHeaders,
    });
    const approvePayableBody = await approvePayableResponse.json();
    assert.equal(approvePayableResponse.status, 200, JSON.stringify(approvePayableBody));
    assert.equal(approvePayableBody.data.payable.status, "APPROVED");

    const periodStart = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const periodEnd = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const settlementKey = `partner-settlement-${suffix}`;
    const createBatchResponse = await fetch(`${apiUrl}/admin/transport-partners/${partner.id}/settlement-batches`, {
      method: "POST",
      headers: { ...adminHeaders, "idempotency-key": settlementKey },
      body: JSON.stringify({ periodStart, periodEnd }),
    });
    const createBatchBody = await createBatchResponse.json();
    assert.equal(createBatchResponse.status, 201, JSON.stringify(createBatchBody));
    assert.equal(createBatchBody.data.batches.length, 1);
    assert.equal(createBatchBody.data.batches[0].totalAmountMinor, "10000");
    cleanup.settlementBatchId = createBatchBody.data.batches[0].id;

    const createBatchReplayResponse = await fetch(`${apiUrl}/admin/transport-partners/${partner.id}/settlement-batches`, {
      method: "POST",
      headers: { ...adminHeaders, "idempotency-key": settlementKey },
      body: JSON.stringify({ periodStart, periodEnd }),
    });
    const createBatchReplayBody = await createBatchReplayResponse.json();
    assert.equal(createBatchReplayResponse.status, 200, JSON.stringify(createBatchReplayBody));
    assert.equal(createBatchReplayBody.data.replay, true);
    assert.equal(createBatchReplayBody.data.batches[0].id, cleanup.settlementBatchId);

    const approveBatchResponse = await fetch(`${apiUrl}/admin/partner-settlement-batches/${cleanup.settlementBatchId}/approve`, {
      method: "PATCH",
      headers: adminHeaders,
    });
    const approveBatchBody = await approveBatchResponse.json();
    assert.equal(approveBatchResponse.status, 200, JSON.stringify(approveBatchBody));
    assert.equal(approveBatchBody.data.batch.status, "APPROVED");

    const reconcileBatchResponse = await fetch(`${apiUrl}/admin/partner-settlement-batches/${cleanup.settlementBatchId}/reconcile`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        outcome: "MATCHED",
        actualAmountMinor: "10000",
        externalReference: `SYNTHETIC-TRANSFER-${suffix}`,
        note: "Synthetic integration reconciliation only; no bank transfer or payment provider was called.",
      }),
    });
    const reconcileBatchBody = await reconcileBatchResponse.json();
    assert.equal(reconcileBatchResponse.status, 200, JSON.stringify(reconcileBatchBody));
    assert.equal(reconcileBatchBody.data.batch.status, "RECONCILED");

    const [settledPayable, settledBatch, reconciliationCount] = await Promise.all([
      prisma.partnerPayable.findUnique({ where: { id: payable.id } }),
      prisma.partnerSettlementBatch.findUnique({ where: { id: cleanup.settlementBatchId } }),
      prisma.partnerSettlementReconciliation.count({ where: { batchId: cleanup.settlementBatchId } }),
    ]);
    assert.equal(settledPayable.status, "RECONCILED");
    assert.equal(settledBatch.status, "RECONCILED");
    assert.equal(settledBatch.totalAmountMinor, 10000n);
    assert.equal(settledBatch.reconciledAmountMinor, 10000n);
    assert.equal(reconciliationCount, 1);
  } finally {
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    try {
      const persistedBooking = await prisma.parcelBooking.findUnique({ where: { idempotencyKey } });
      if (persistedBooking) cleanup.bookingId = persistedBooking.id;
      const retainedCustodyEventCount = cleanup.bookingId
        ? await prisma.hubCustodyPackageEvent.count({ where: { parcelBookingId: cleanup.bookingId } })
        : 0;

      if (retainedCustodyEventCount > 0) {
        // Custody package events are append-only audit records with RESTRICT references.
        // Preserve the complete synthetic graph; this test runs only on disposable CI PostgreSQL.
        console.info(
          "Retaining " + retainedCustodyEventCount + " append-only custody event(s) and their synthetic fixture graph in disposable CI PostgreSQL.",
        );
      } else {
        if (cleanup.bookingId) {
          if (cleanup.settlementBatchId) {
            await prisma.partnerSettlementReconciliation.deleteMany({ where: { batchId: cleanup.settlementBatchId } });
            await prisma.partnerSettlementBatchItem.deleteMany({ where: { batchId: cleanup.settlementBatchId } });
            await prisma.partnerSettlementBatch.deleteMany({ where: { id: cleanup.settlementBatchId } });
          }
          if (cleanup.partnerAssignmentId) {
            await prisma.partnerPayable.deleteMany({ where: { partnerDeliveryAssignmentId: cleanup.partnerAssignmentId } });
          }
          await prisma.operationalCase.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
          await prisma.hubIntakePackageAttribution.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
          await prisma.hubIntakeRecord.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
          await prisma.custodyHandover.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
          await prisma.bookingEvent.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
          await prisma.partnerDeliveryAssignment.deleteMany({
            where: { deliveryLeg: { is: { parcelBookingId: cleanup.bookingId } } },
          });
          await prisma.deliveryLeg.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
          await prisma.shipmentQuote.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
          await prisma.parcelBookingPackage.deleteMany({ where: { parcelBookingId: cleanup.bookingId } });
          await prisma.parcelBooking.deleteMany({ where: { id: cleanup.bookingId } });
        }
        if (cleanup.hubPointOperatorId) {
          await prisma.hubPointOperator.deleteMany({ where: { id: cleanup.hubPointOperatorId } });
        }
        if (cleanup.hubPointId) await prisma.hubPoint.deleteMany({ where: { id: cleanup.hubPointId } });
        const auditActorIds = [cleanup.adminId, cleanup.partnerOperatorId, cleanup.hubOperatorUserId].filter(Boolean);
        if (auditActorIds.length) {
          await prisma.operationalAuditEvent.deleteMany({ where: { actorUserId: { in: auditActorIds } } });
        }
        const notificationUserIds = [cleanup.senderId, cleanup.partnerOperatorId, cleanup.hubOperatorUserId].filter(Boolean);
        if (notificationUserIds.length) {
          await prisma.notification.deleteMany({ where: { userId: { in: notificationUserIds } } });
        }
        if (cleanup.partnerMemberId) await prisma.transportPartnerMember.deleteMany({ where: { id: cleanup.partnerMemberId } });
        if (cleanup.partnerRateId) await prisma.partnerRate.deleteMany({ where: { id: cleanup.partnerRateId } });
        if (cleanup.rateCardId) await prisma.partnerRateCard.deleteMany({ where: { id: cleanup.rateCardId } });
        if (cleanup.agreementId) await prisma.partnerAgreement.deleteMany({ where: { id: cleanup.agreementId } });
        if (cleanup.partnerId) await prisma.transportPartner.deleteMany({ where: { id: cleanup.partnerId } });
        if (cleanup.pricingRuleId) await prisma.pricingRule.deleteMany({ where: { id: cleanup.pricingRuleId } });
        if (cleanup.corridorId) await prisma.geographicCorridor.deleteMany({ where: { id: cleanup.corridorId } });
        if (cleanup.endpointIds.length) {
          await prisma.geographicEndpoint.deleteMany({ where: { id: { in: cleanup.endpointIds } } });
        }
        if (cleanup.zoneIds.length) {
          await prisma.serviceZone.deleteMany({ where: { id: { in: cleanup.zoneIds } } });
        }
        if (cleanup.lgaIds.length) {
          await prisma.lGA.deleteMany({ where: { id: { in: cleanup.lgaIds } } });
        }
        if (cleanup.stateIds.length) {
          await prisma.state.deleteMany({ where: { id: { in: cleanup.stateIds } } });
        }
        if (cleanup.hubOperatorUserId) await prisma.user.deleteMany({ where: { id: cleanup.hubOperatorUserId } });
        if (cleanup.partnerOperatorId) await prisma.user.deleteMany({ where: { id: cleanup.partnerOperatorId } });
        if (cleanup.adminId) await prisma.user.deleteMany({ where: { id: cleanup.adminId } });
        if (cleanup.senderId) await prisma.user.deleteMany({ where: { id: cleanup.senderId } });
      }
    } finally {
      await prisma.$disconnect();
    }
  }
});
