import { prisma } from "../../db/prisma.js";

async function flagReversedPaymentWebhook(tx, eventKey, { attempt, reference, eventType, providerEventId }) {
 const reason = "Provider webhook arrived after the payment was fully reversed. Payment and booking states were left unchanged; finance reconciliation is required.";
 await tx.providerWebhookEvent.update({
  where: eventKey,
  data: { processedAt: new Date(), processingError: reason },
 });
 await tx.operationalAuditEvent.create({
  data: {
   actorUserId: null,
   entityType: "PAYMENT_ATTEMPT",
   entityId: attempt.id,
   action: "PAYMENT_WEBHOOK_AFTER_REVERSAL_REQUIRES_RECONCILIATION",
   before: { status: attempt.status },
   after: { status: attempt.status },
   reason,
   metadata: { reference, eventType, providerEventId, reasonCode: "PAYMENT_ALREADY_REVERSED" },
  },
 });
 return { replay: false, status: "reconciliation_required", reference, reason: "PAYMENT_ALREADY_REVERSED" };
}

async function createLateCancellationRefundReview(tx, { attempt, booking, bookingType, reference }) {
 const userId = booking.senderId ?? booking.passengerId;
 if (!userId) throw Object.assign(new Error("A cancelled booking with a captured payment has no customer owner for refund review."), { statusCode: 409, code: "LATE_PAYMENT_REFUND_OWNER_MISSING" });
 const suffix = attempt.id.slice(-12).toUpperCase();
 const refundPublicReference = "RF-LATE-PAYMENT-" + suffix;
 const refundIdempotencyKey = "late-payment-cancellation-" + attempt.id;
 const supportTicketReference = "SUP-LATE-PAYMENT-" + suffix;
 let refund = await tx.refundRequest.findUnique({ where: { idempotencyKey: refundIdempotencyKey } });
 if (!refund) {
  refund = await tx.refundRequest.create({
   data: {
    publicReference: refundPublicReference,
    paymentAttemptId: attempt.id,
    ...(bookingType === "PARCEL" ? { parcelBookingId: booking.id } : { rideBookingId: booking.id }),
    amountMinor: attempt.amountMinor,
    currency: attempt.currency,
    reason: "Payment was confirmed after the booking had already been cancelled.",
    status: "PENDING_REVIEW",
    requestedByUserId: userId,
    idempotencyKey: refundIdempotencyKey,
    providerResponse: { source: "LATE_PAYMENT_AFTER_CANCELLATION", providerReference: reference },
   },
  });
 }
 let ticket = await tx.supportTicket.findUnique({ where: { publicReference: supportTicketReference } });
 if (!ticket) {
  ticket = await tx.supportTicket.create({
   data: {
    publicReference: supportTicketReference,
    customerId: userId,
    bookingType,
    bookingId: booking.id,
    ...(bookingType === "PARCEL" ? { parcelBookingId: booking.id } : { rideBookingId: booking.id }),
    category: "REFUND",
    subject: "Payment captured after cancellation: " + booking.publicReference,
    description: "Paystack confirmed payment after this booking had already been cancelled. The booking remains cancelled. Refund request " + refund.publicReference + " was created for staff review; no provider refund has been issued automatically.",
    status: "OPEN",
    priority: "HIGH",
   },
  });
 }
 await tx.operationalAuditEvent.create({
  data: {
   actorUserId: null,
   entityType: "PAYMENT_ATTEMPT",
   entityId: attempt.id,
   action: "PAYMENT_CAPTURED_AFTER_CANCELLATION_REFUND_REVIEW_CREATED",
   before: { bookingStatus: "CANCELLED", paymentStatus: booking.paymentStatus, paymentAttemptStatus: attempt.status },
   after: { bookingStatus: "CANCELLED", paymentStatus: "SUCCEEDED", paymentAttemptStatus: "SUCCEEDED", refundRequestId: refund.id, supportTicketId: ticket.id },
   metadata: { bookingType, bookingId: booking.id, reference, refundRequestReference: refund.publicReference, supportTicketReference: ticket.publicReference },
  },
 });
 return {
  userId,
  bookingId: booking.id,
  bookingType,
  publicReference: booking.publicReference,
  refundRequestReference: refund.publicReference,
  supportTicketReference: ticket.publicReference,
  settledAfterCancellation: true,
 };
}


async function flagUnexpectedPaymentBookingState(tx, eventKey, { attempt, booking, bookingType, reference, eventType, providerEventId }) {
 const reason = "Provider verified payment success while the booking was in " + booking.status + ", not an eligible payment-settlement state. Payment and booking state were left unchanged; finance reconciliation is required.";
 await tx.providerWebhookEvent.update({
  where: eventKey,
  data: { processedAt: new Date(), processingError: reason },
 });
 await tx.operationalAuditEvent.create({
  data: {
   actorUserId: null,
   entityType: "PAYMENT_ATTEMPT",
   entityId: attempt.id,
   action: "PAYMENT_SUCCESS_WITH_UNEXPECTED_BOOKING_STATE_REQUIRES_RECONCILIATION",
   before: { bookingStatus: booking.status, paymentStatus: booking.paymentStatus, paymentAttemptStatus: attempt.status },
   after: { bookingStatus: booking.status, paymentStatus: booking.paymentStatus, paymentAttemptStatus: attempt.status },
   reason,
   metadata: { bookingType, bookingId: booking.id, reference, eventType, providerEventId, reasonCode: "BOOKING_STATE_NOT_SETTLEABLE" },
  },
 });
 return { replay: false, status: "reconciliation_required", reference, bookingId: booking.id, bookingType, reason: "BOOKING_STATE_NOT_SETTLEABLE" };
}

export function createPaymentsRepository(prismaClient = prisma) {
 return {
  findBooking({bookingType,bookingId,userId}) { return bookingType === "PARCEL" ? prismaClient.parcelBooking.findFirst({where:{id:bookingId,senderId:userId},include:{assignments:{where:{status:"AWAITING_PAYMENT"},take:1,include:{driverProfile:{include:{settlementAccounts:{where:{provider:"PAYSTACK",status:"ACTIVE"},take:1}}}}}}}) : prismaClient.rideBooking.findFirst({where:{id:bookingId,passengerId:userId},include:{assignments:{where:{status:"AWAITING_PAYMENT"},take:1,include:{driverProfile:{include:{settlementAccounts:{where:{provider:"PAYSTACK",status:"ACTIVE"},take:1}}}}}}}); },
  createAttempt(data) {
   return prismaClient.$transaction(async tx => {
    const bookingWhere = data.parcelBookingId
     ? { parcelBookingId: data.parcelBookingId }
     : { rideBookingId: data.rideBookingId };
    const existing = await tx.paymentAttempt.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
    if (existing) return existing;

    const manualOperationalBooking = data.parcelBookingId && tx.parcelBooking?.findUnique
     ? await tx.parcelBooking.findUnique({
      where: { id: data.parcelBookingId },
      select: { status: true, pricingSnapshot: true },
     })
     : null;
    const manualOperationalPayment = manualOperationalBooking?.status === "AWAITING_PAYMENT"
     && manualOperationalBooking?.pricingSnapshot?.source === "ADMIN_OPERATIONAL_TRIP";

    const reservation = manualOperationalPayment ? null : await tx.driverAssignment.findFirst({
     where: {
      ...bookingWhere,
      status: "AWAITING_PAYMENT",
      OR: [{ paymentExpiresAt: null }, { paymentExpiresAt: { gt: new Date() } }],
     },
     orderBy: { createdAt: "desc" },
     select: { id: true },
    });
    if (!manualOperationalPayment && !reservation) {
     throw Object.assign(new Error("The driver reservation is no longer active."), {
      statusCode: 409, code: "ASSIGNMENT_RESERVATION_EXPIRED",
     });
    }

    if (reservation) {
     // The expiry worker locks this same row before releasing the reservation.
     // Whichever transaction wins the lock decides whether payment can start.
     await tx.$queryRaw`SELECT id FROM driver_assignments WHERE id = ${reservation.id} FOR UPDATE`;
     const currentReservation = await tx.driverAssignment.findUnique({
      where: { id: reservation.id },
      select: { status: true, paymentExpiresAt: true },
     });
     if (!currentReservation || currentReservation.status !== "AWAITING_PAYMENT"
      || (currentReservation.paymentExpiresAt && currentReservation.paymentExpiresAt <= new Date())) {
      throw Object.assign(new Error("The driver reservation expired before payment initialization."), {
       statusCode: 409, code: "ASSIGNMENT_RESERVATION_EXPIRED",
      });
     }
    }

    const unresolvedAttempt = await tx.paymentAttempt.findFirst({
     where: { ...bookingWhere, status: { in: ["INITIALIZED", "PENDING"] } },
     select: { id: true },
    });
    if (unresolvedAttempt) {
     throw Object.assign(new Error("A payment attempt is already awaiting provider reconciliation."), {
      statusCode: 409, code: "PAYMENT_ATTEMPT_PENDING",
     });
    }
    return tx.paymentAttempt.create({ data });
   });
  },
  findUserEmail(userId) { return prismaClient.user.findUnique({where:{id:userId},select:{email:true}}); },
  saveAuthorization({id,authorizationUrl,accessCode}) { return prismaClient.paymentAttempt.update({where:{id},data:{providerPayload:{authorizationUrl,accessCode}}}); },
  updateRefundFromWebhook({ providerReference, status, providerResponse }) {
   return prismaClient.$transaction(async tx => {
    const refund = await tx.refundRequest.findUnique({ where: { providerReference }, include: { paymentAttempt: true } });
    if (!refund || refund.status === status) return { count: 0 };
    const allowed = status === "PROCESSED" ? ["PROCESSING", "FAILED"] : ["PROCESSING"];
    if (!allowed.includes(refund.status)) return { count: 0 };
    const updated = await tx.refundRequest.updateMany({
     where: { id: refund.id, status: { in: allowed } },
     data: { status, providerResponse: { ...(refund.providerResponse ?? {}), ...providerResponse }, processedAt: new Date() },
    });
    if (updated.count !== 1) return { count: 0 };
    await tx.operationalAuditEvent.create({ data: {
     actorUserId: null, entityType: "REFUND_REQUEST", entityId: refund.id,
     action: status === "PROCESSED" ? "REFUND_PROVIDER_CONFIRMED" : "REFUND_PROVIDER_FAILED",
     before: { status: refund.status }, after: { status, providerReference },
     metadata: { actorType: "SYSTEM", systemSource: "PAYSTACK_REFUND_WEBHOOK", providerEvent: providerResponse?.event ?? null },
    } });
    if (status === "PROCESSED") {
     const total = await tx.refundRequest.aggregate({
      where: { paymentAttemptId: refund.paymentAttemptId, status: "PROCESSED" },
      _sum: { amountMinor: true },
     });
     const fullyRefunded = (total._sum.amountMinor ?? 0n) >= refund.paymentAttempt.amountMinor;
     if (fullyRefunded) {
      await tx.paymentAttempt.update({ where: { id: refund.paymentAttemptId }, data: { status: "REVERSED" } });
      if (refund.parcelBookingId) {
       const booking = await tx.parcelBooking.findUnique({ where: { id: refund.parcelBookingId } });
       if (booking?.paymentStatus === "SUCCEEDED") {
        await tx.parcelBooking.update({ where: { id: booking.id }, data: {
         paymentStatus: "REVERSED",
         ...(booking.status === "CANCELLATION_PENDING" ? { status: "CANCELLED", cancelledAt: new Date() } : {}),
        } });
        if (booking.status === "CANCELLATION_PENDING") await tx.bookingEvent.create({ data: {
         parcelBookingId: booking.id, eventType: "CANCELLATION_APPROVED",
         fromStatus: "CANCELLATION_PENDING", toStatus: "CANCELLED",
         metadata: { refundRequestId: refund.id, refundReference: refund.publicReference, providerReference },
        } });
       }
      }
      if (refund.rideBookingId) {
       const booking = await tx.rideBooking.findUnique({ where: { id: refund.rideBookingId } });
       if (booking?.paymentStatus === "SUCCEEDED") {
        await tx.rideBooking.update({ where: { id: booking.id }, data: {
         paymentStatus: "REVERSED",
         ...(booking.status === "CANCELLATION_PENDING" ? { status: "CANCELLED", cancelledAt: new Date() } : {}),
        } });
        if (booking.status === "CANCELLATION_PENDING") await tx.bookingEvent.create({ data: {
         rideBookingId: booking.id, eventType: "CANCELLATION_APPROVED",
         fromStatus: "CANCELLATION_PENDING", toStatus: "CANCELLED",
         metadata: { refundRequestId: refund.id, refundReference: refund.publicReference, providerReference },
        } });
       }
      }
     }
     const journalReference = "REFUND:" + providerReference;
     const posted = await tx.ledgerEntry.findFirst({ where: { journalReference }, select: { id: true } });
     const manualOperational = refund.paymentAttempt.splitConfigurationSnapshot?.pricingSource === "ADMIN_OPERATIONAL_TRIP";
     const platformRefund = refund.amountMinor < (refund.paymentAttempt.platformAllocationMinor ?? 0n)
      ? refund.amountMinor : (refund.paymentAttempt.platformAllocationMinor ?? 0n);
     if (!posted && manualOperational) {
      const fundsCode = "OPERATIONAL_CUSTOMER_FUNDS_" + refund.currency;
      const revenueCode = "PLATFORM_OPERATIONAL_REVENUE_" + refund.currency;
      const clearingCode = "PAYSTACK_CLEARING_" + refund.currency;
      const accounts = await Promise.all([
       tx.ledgerAccount.findUnique({ where: { code: fundsCode } }),
       tx.ledgerAccount.findUnique({ where: { code: revenueCode } }),
       tx.ledgerAccount.upsert({ where: { code: clearingCode }, create: { code: clearingCode, name: "Paystack platform clearing", type: "ASSET", currency: refund.currency }, update: {} }),
      ]);
      if (!accounts[0] || !accounts[1]) throw Object.assign(new Error("Operational payment ledger allocation is missing."), { statusCode: 409, code: "OPERATIONAL_LEDGER_ALLOCATION_MISSING" });
      const balances = await tx.ledgerEntry.groupBy({ by: ["accountId", "side"], where: { accountId: { in: [accounts[0].id, accounts[1].id] } }, _sum: { amountMinor: true } });
      const balance = accountId => {
       const credits = balances.find(row => row.accountId === accountId && row.side === "CREDIT")?._sum.amountMinor ?? 0n;
       const debits = balances.find(row => row.accountId === accountId && row.side === "DEBIT")?._sum.amountMinor ?? 0n;
       return credits - debits;
      };
      const revenueRemaining = balance(accounts[1].id) > 0n ? balance(accounts[1].id) : 0n;
      const revenueRefund = refund.amountMinor < revenueRemaining ? refund.amountMinor : revenueRemaining;
      const fundsRefund = refund.amountMinor - revenueRefund;
      const common = { journalReference, currency: refund.currency, paymentAttemptId: refund.paymentAttemptId, parcelBookingId: refund.paymentAttempt.parcelBookingId, description: "Provider-confirmed refund reversal for operational trip funds and revenue" };
      const entries = [];
      if (revenueRefund > 0n) entries.push({ ...common, accountId: accounts[1].id, side: "DEBIT", amountMinor: revenueRefund });
      if (fundsRefund > 0n) entries.push({ ...common, accountId: accounts[0].id, side: "DEBIT", amountMinor: fundsRefund });
      entries.push({ ...common, accountId: accounts[2].id, side: "CREDIT", amountMinor: refund.amountMinor });
      await tx.ledgerEntry.createMany({ data: entries });
     } else if (!posted && platformRefund > 0n) {
      const accounts = await Promise.all([
       tx.ledgerAccount.upsert({ where: { code: "PLATFORM_CONNECTION_REVENUE_NGN" }, create: { code: "PLATFORM_CONNECTION_REVENUE_NGN", name: "Platform connection fee revenue", type: "REVENUE", currency: refund.currency }, update: {} }),
       tx.ledgerAccount.upsert({ where: { code: "PAYSTACK_CLEARING_NGN" }, create: { code: "PAYSTACK_CLEARING_NGN", name: "Paystack platform clearing", type: "ASSET", currency: refund.currency }, update: {} }),
      ]);
      const common = { journalReference, currency: refund.currency, paymentAttemptId: refund.paymentAttemptId, parcelBookingId: refund.paymentAttempt.parcelBookingId, rideBookingId: refund.paymentAttempt.rideBookingId, description: "Provider-confirmed platform refund reversal" };
      await tx.ledgerEntry.createMany({ data: [
       { ...common, accountId: accounts[0].id, side: "DEBIT", amountMinor: platformRefund },
       { ...common, accountId: accounts[1].id, side: "CREDIT", amountMinor: platformRefund },
      ] });
     }
    }
    return { count: 1 };
   });
  },
  getNotificationContext(reference) { return prismaClient.paymentAttempt.findUnique({where:{providerReference:reference},include:{parcelBooking:{include:{sender:{select:{id:true}},}},rideBooking:{include:{passenger:{select:{id:true}}}}}}); },
  markFailed({reference,providerEventId,eventType,payloadHash,providerPayload}) { return prismaClient.$transaction(async tx=>{
   const eventKey={provider_providerEventId:{provider:"PAYSTACK",providerEventId}};
   const prior=await tx.providerWebhookEvent.findUnique({where:eventKey});
   if(prior?.processedAt)return {replay:true,status:"already_processed"};
   if(!prior)await tx.providerWebhookEvent.create({data:{provider:"PAYSTACK",providerEventId,eventType,payloadHash}});
   const attempt=await tx.paymentAttempt.findUnique({where:{providerReference:reference}});
   if(!attempt)throw Object.assign(new Error("Payment reference was not found."),{statusCode:404,code:"PAYMENT_REFERENCE_NOT_FOUND"});
   if(attempt.status==="REVERSED") {
    return flagReversedPaymentWebhook(tx, eventKey, { attempt, reference, eventType, providerEventId });
   }
   if(attempt.status!=="SUCCEEDED") {
    await tx.paymentAttempt.update({where:{id:attempt.id},data:{status:"FAILED",failedAt:new Date(),providerPayload}});
    const mutableBookingPaymentStatuses = ["INITIALIZED", "PENDING", "FAILED", "ABANDONED"];
    if(attempt.parcelBookingId)await tx.parcelBooking.updateMany({where:{id:attempt.parcelBookingId,paymentStatus:{in:mutableBookingPaymentStatuses}},data:{paymentStatus:"FAILED"}});
    if(attempt.rideBookingId)await tx.rideBooking.updateMany({where:{id:attempt.rideBookingId,paymentStatus:{in:mutableBookingPaymentStatuses}},data:{paymentStatus:"FAILED"}});
   }
   await tx.providerWebhookEvent.update({where:eventKey,data:{processedAt:new Date()}});
   return {replay:false,status:"failed",reference};
  }); },
  settle({reference,amountMinor,currency,providerPayload,providerEventId,eventType,payloadHash}) { return prismaClient.$transaction(async tx => {
   const eventKey={provider_providerEventId:{provider:"PAYSTACK",providerEventId}};
   const prior=await tx.providerWebhookEvent.findUnique({where:eventKey});
   if(prior?.processedAt) return {replay:true,status:"already_processed"};
   if(!prior) await tx.providerWebhookEvent.create({data:{provider:"PAYSTACK",providerEventId,eventType,payloadHash}});
   const attempt=await tx.paymentAttempt.findUnique({where:{providerReference:reference}});
   if(!attempt) throw Object.assign(new Error("Payment reference was not found."),{statusCode:404,code:"PAYMENT_REFERENCE_NOT_FOUND"});
   if(attempt.status==="SUCCEEDED"){await tx.providerWebhookEvent.update({where:eventKey,data:{processedAt:new Date(),processingError:null}});return {replay:true,status:"already_settled"};}
   if(attempt.status==="REVERSED") return flagReversedPaymentWebhook(tx, eventKey, { attempt, reference, eventType, providerEventId });
   if(attempt.amountMinor!==BigInt(amountMinor)||attempt.currency!==currency) throw Object.assign(new Error("Verified payment amount does not match expected amount."),{statusCode:409,code:"PAYMENT_AMOUNT_MISMATCH"});
   let settlementContext;
   if(attempt.parcelBookingId){
    const b=await tx.parcelBooking.findUnique({where:{id:attempt.parcelBookingId}});
    if(!b||b.paymentStatus==="SUCCEEDED")throw Object.assign(new Error("Parcel booking already settled or missing."),{statusCode:409,code:"BOOKING_ALREADY_SETTLED"});
    if(b.paymentStatus==="REVERSED")return flagReversedPaymentWebhook(tx,eventKey,{attempt,reference,eventType,providerEventId});
    if(b.status==="CANCELLED"){
     await tx.parcelBooking.update({where:{id:b.id},data:{paymentStatus:"SUCCEEDED",paidAt:new Date()}});
     const lateSettlement=await createLateCancellationRefundReview(tx,{attempt,booking:b,bookingType:"PARCEL",reference});
     settlementContext=lateSettlement;
     await tx.bookingEvent.create({data:{parcelBookingId:b.id,eventType:"PAYMENT_CAPTURED_AFTER_CANCELLATION",fromStatus:"CANCELLED",toStatus:"CANCELLED",metadata:{reference,refundRequestReference:lateSettlement.refundRequestReference,supportTicketReference:lateSettlement.supportTicketReference}}});
    } else if(!["AWAITING_PAYMENT","PAYMENT_PENDING"].includes(b.status)){
     return flagUnexpectedPaymentBookingState(tx,eventKey,{attempt,booking:b,bookingType:"PARCEL",reference,eventType,providerEventId});
    } else {
     const manualOperational=b.pricingSnapshot?.source==="ADMIN_OPERATIONAL_TRIP";
     let nextStatus="DRIVER_ASSIGNED";
     if(manualOperational){
      const operationalLegs=await tx.deliveryLeg.findMany({where:{parcelBookingId:b.id},select:{metadata:true}});
      if(operationalLegs.some(leg=>leg.metadata?.executionType==="PARTNER"))nextStatus="AWAITING_PARTNER_ASSIGNMENT";
     }
     await tx.parcelBooking.update({where:{id:b.id},data:{paymentStatus:"SUCCEEDED",status:nextStatus,paidAt:new Date()}});
     if(!manualOperational){
      await tx.driverAssignment.updateMany({where:{parcelBookingId:b.id,status:"AWAITING_PAYMENT"},data:{status:"ACCEPTED",acceptedAt:new Date()}});
      await tx.deliveryLeg.updateMany({where:{parcelBookingId:b.id,status:"AWAITING_PAYMENT"},data:{status:"ASSIGNED",assignedAt:new Date()}});
     }
     settlementContext={userId:b.senderId,bookingId:b.id,bookingType:"PARCEL",publicReference:b.publicReference};
     await tx.bookingEvent.create({data:{parcelBookingId:b.id,eventType:"PAYMENT_CONFIRMED",fromStatus:b.status,toStatus:nextStatus,metadata:{reference,manualOperational}}});
    }
   }
   else if(attempt.rideBookingId){
    const b=await tx.rideBooking.findUnique({where:{id:attempt.rideBookingId}});
    if(!b||b.paymentStatus==="SUCCEEDED")throw Object.assign(new Error("Ride booking already settled or missing."),{statusCode:409,code:"BOOKING_ALREADY_SETTLED"});
    if(b.paymentStatus==="REVERSED")return flagReversedPaymentWebhook(tx,eventKey,{attempt,reference,eventType,providerEventId});
    if(b.status==="CANCELLED"){
     await tx.rideBooking.update({where:{id:b.id},data:{paymentStatus:"SUCCEEDED",paidAt:new Date()}});
     const lateSettlement=await createLateCancellationRefundReview(tx,{attempt,booking:b,bookingType:"RIDE",reference});
     settlementContext=lateSettlement;
     await tx.bookingEvent.create({data:{rideBookingId:b.id,eventType:"PAYMENT_CAPTURED_AFTER_CANCELLATION",fromStatus:"CANCELLED",toStatus:"CANCELLED",metadata:{reference,refundRequestReference:lateSettlement.refundRequestReference,supportTicketReference:lateSettlement.supportTicketReference}}});
    } else if(!["AWAITING_PAYMENT","PAYMENT_PENDING"].includes(b.status)){
     return flagUnexpectedPaymentBookingState(tx,eventKey,{attempt,booking:b,bookingType:"RIDE",reference,eventType,providerEventId});
    } else {
     await tx.rideBooking.update({where:{id:b.id},data:{paymentStatus:"SUCCEEDED",status:"DRIVER_ASSIGNED",paidAt:new Date()}});
     await tx.driverAssignment.updateMany({where:{rideBookingId:b.id,status:"AWAITING_PAYMENT"},data:{status:"ACCEPTED",acceptedAt:new Date()}});
     settlementContext={userId:b.passengerId,bookingId:b.id,bookingType:"RIDE",publicReference:b.publicReference};
     await tx.bookingEvent.create({data:{rideBookingId:b.id,eventType:"PAYMENT_CONFIRMED",fromStatus:b.status,toStatus:"DRIVER_ASSIGNED",metadata:{reference}}});
    }
   }
   else throw Object.assign(new Error("Payment attempt is not linked to a booking."),{statusCode:409,code:"PAYMENT_BOOKING_MISSING"});
   await tx.paymentAttempt.update({where:{id:attempt.id},data:{status:"SUCCEEDED",verifiedAt:new Date(),providerPayload}});
   const platform=attempt.platformAllocationMinor??0n;
   if(platform<0n||platform>attempt.amountMinor)throw Object.assign(new Error("Platform allocation is outside the captured amount."),{statusCode:409,code:"LEDGER_ALLOCATION_MISMATCH"});
   const manualOperational=attempt.splitConfigurationSnapshot?.pricingSource==="ADMIN_OPERATIONAL_TRIP";
   const journalReference="PAYMENT:"+reference;const posted=await tx.ledgerEntry.findFirst({where:{journalReference},select:{id:true}});
   if(!posted&&manualOperational){const clearingCode="PAYSTACK_CLEARING_"+currency;const fundsCode="OPERATIONAL_CUSTOMER_FUNDS_"+currency;const revenueCode="PLATFORM_OPERATIONAL_REVENUE_"+currency;const internalCosts=BigInt(attempt.splitConfigurationSnapshot?.internalExecutionCostMinor??"0");const platformRevenue=attempt.amountMinor-internalCosts;if(internalCosts<0n||platformRevenue<0n)throw Object.assign(new Error("Operational payment allocation exceeds the captured amount."),{statusCode:409,code:"OPERATIONAL_ALLOCATION_MISMATCH"});const accounts=await Promise.all([
    tx.ledgerAccount.upsert({where:{code:clearingCode},create:{code:clearingCode,name:"Paystack platform clearing",type:"ASSET",currency},update:{}}),
    tx.ledgerAccount.upsert({where:{code:fundsCode},create:{code:fundsCode,name:"Operational customer funds held for fulfilment",type:"LIABILITY",currency},update:{}}),
    tx.ledgerAccount.upsert({where:{code:revenueCode},create:{code:revenueCode,name:"Operational trip platform revenue",type:"REVENUE",currency},update:{}})
   ]);const common={journalReference,currency,paymentAttemptId:attempt.id,parcelBookingId:attempt.parcelBookingId,description:"Customer payment allocation for an admin-approved operational trip"};const entries=[{...common,accountId:accounts[0].id,side:"DEBIT",amountMinor:attempt.amountMinor}];if(internalCosts>0n)entries.push({...common,accountId:accounts[1].id,side:"CREDIT",amountMinor:internalCosts});if(platformRevenue>0n)entries.push({...common,accountId:accounts[2].id,side:"CREDIT",amountMinor:platformRevenue});await tx.ledgerEntry.createMany({data:entries});}
   else if(!posted&&platform>0n){const accounts=await Promise.all([
    tx.ledgerAccount.upsert({where:{code:"PAYSTACK_CLEARING_NGN"},create:{code:"PAYSTACK_CLEARING_NGN",name:"Paystack platform clearing",type:"ASSET",currency},update:{}}),
    tx.ledgerAccount.upsert({where:{code:"PLATFORM_CONNECTION_REVENUE_NGN"},create:{code:"PLATFORM_CONNECTION_REVENUE_NGN",name:"Platform connection fee revenue",type:"REVENUE",currency},update:{}})
   ]);const common={journalReference,currency,paymentAttemptId:attempt.id,description:"Fixed platform connection fee from Paystack split"};await tx.ledgerEntry.createMany({data:[
    {...common,accountId:accounts[0].id,side:"DEBIT",amountMinor:platform,parcelBookingId:attempt.parcelBookingId,rideBookingId:attempt.rideBookingId},
    {...common,accountId:accounts[1].id,side:"CREDIT",amountMinor:platform,parcelBookingId:attempt.parcelBookingId,rideBookingId:attempt.rideBookingId}
   ]});}
   await tx.providerWebhookEvent.update({where:eventKey,data:{processedAt:new Date(),processingError:null}});return {replay:false,status:settlementContext?.settledAfterCancellation?"settled_after_cancellation":"settled",reference,journalReference,...settlementContext};
  }); }
 };
}
