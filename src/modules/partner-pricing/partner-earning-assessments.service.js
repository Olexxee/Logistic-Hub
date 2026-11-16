const POLICY_VERSION = "HAT-10C3-D-V1";
const ROUNDING_POLICY_VERSION = "HALF_UP_MINOR_UNIT_V1";
const COMMISSION_BPS = 500;

function effectiveAt(record, eventAt) {
  return record.effectiveFrom <= eventAt
    && (!record.effectiveUntil || record.effectiveUntil > eventAt);
}

function commissionFor(grossMinor) {
  return (grossMinor * BigInt(COMMISSION_BPS) + 5_000n) / 10_000n;
}

function matchingRateRows(rates, attribution, packageRow) {
  const candidates = rates.filter(rate =>
    rate.serviceCategory === "RECEIVING"
    && rate.serviceUnit === "PER_ACCEPTED_PACKAGE"
    && (!rate.packageCategory || rate.packageCategory === packageRow.packageCategory)
    && (rate.minWeightGrams == null
      || (packageRow.weightGrams != null && packageRow.weightGrams >= rate.minWeightGrams))
    && (rate.maxWeightGrams == null
      || (packageRow.weightGrams != null && packageRow.weightGrams <= rate.maxWeightGrams)));
  const hubSpecific = candidates.filter(rate => rate.hubPointId === attribution.hubPointId);
  return hubSpecific.length ? hubSpecific : candidates.filter(rate => rate.hubPointId == null);
}

/**
 * Creates receiving assessments inside the transaction that records the
 * accepted package attribution. Ineligible or ambiguous commercial evidence
 * is deliberately skipped; database integrity failures still abort intake.
 */
export async function assessReceivingAttributions({ tx, attributionIds, assessedAt = new Date() }) {
  if (!tx?.hubIntakePackageAttribution?.findMany || !tx?.partnerEarningAssessment?.createMany) {
    throw new TypeError("A transaction client with receiving attribution and earning assessment queries is required.");
  }
  if (!Array.isArray(attributionIds) || !attributionIds.length) return { assessed: 0, skipped: 0 };
  if (!(assessedAt instanceof Date) || Number.isNaN(assessedAt.getTime())) {
    throw new TypeError("A valid assessment timestamp is required.");
  }

  const attributions = await tx.hubIntakePackageAttribution.findMany({
    where: { id: { in: [...new Set(attributionIds)] }, decision: "ACCEPTED" },
    include: {
      intakeRecord: { select: { id: true, deliveryLegId: true, hubPoint: { select: { id: true, status: true, partnerId: true } } } },
      package: { select: {
        id: true, parcelBookingId: true, packageSequence: true, packageCategory: true,
        weightGrams: true, lengthMm: true, widthMm: true, heightMm: true,
      } },
      partner: { select: { id: true, status: true, verificationStatus: true } },
    },
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
  });

  let assessed = 0;
  let skipped = 0;
  for (const attribution of attributions) {
    const eventAt = attribution.recordedAt;
    const packageRow = attribution.package;
    const partner = attribution.partner;
    const hub = attribution.intakeRecord?.hubPoint;
    if (!attribution.partnerId || !partner || partner.id !== attribution.partnerId
      || partner.status !== "ACTIVE" || partner.verificationStatus !== "VERIFIED"
      || !hub || hub.status !== "ACTIVE" || hub.partnerId !== attribution.partnerId
      || !packageRow || packageRow.parcelBookingId !== attribution.parcelBookingId
      || !attribution.intakeRecord?.deliveryLegId) {
      skipped += 1;
      continue;
    }

    const revisions = await tx.partnerAgreementRevision.findMany({
      where: {
        partnerId: attribution.partnerId,
        approvedAt: { lte: eventAt },
        effectiveFrom: { lte: eventAt },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: eventAt } }] }],
        agreement: { status: "ACTIVE", partnerId: attribution.partnerId, currency: { not: "" } },
        beneficiaryIdentityRevision: { effectiveFrom: { lte: eventAt } },
      },
      include: {
        agreement: { select: { id: true, status: true, currency: true, reference: true } },
        beneficiaryIdentityRevision: { select: {
          id: true, partnerId: true, revision: true, beneficiaryType: true, legalName: true,
          registrationType: true, registrationReference: true, verificationEvidenceReference: true,
          verifiedByUserId: true, verifiedAt: true, effectiveFrom: true,
        } },
      },
      orderBy: [{ effectiveFrom: "desc" }, { version: "desc" }],
    });
    if (revisions.length !== 1) {
      skipped += 1;
      continue;
    }
    const revision = revisions[0];
    const identity = revision.beneficiaryIdentityRevision;
    const agreement = revision.agreement;
    if (!identity || identity.partnerId !== attribution.partnerId
      || !identity.legalName?.trim() || !identity.verificationEvidenceReference?.trim()
      || identity.verifiedAt > eventAt || !effectiveAt(revision, eventAt)
      || agreement.status !== "ACTIVE" || !/^[A-Z]{3}$/.test(revision.currency)) {
      skipped += 1;
      continue;
    }

    const cards = await tx.partnerHubServiceRateCard.findMany({
      where: {
        agreementId: revision.agreementId,
        status: "ACTIVE",
        currency: revision.currency,
        publishedAt: { not: null, lte: eventAt },
        effectiveFrom: { lte: eventAt },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: eventAt } }] }],
      },
      include: { rates: true },
      orderBy: [{ version: "desc" }, { id: "asc" }],
    });
    if (cards.length !== 1) {
      skipped += 1;
      continue;
    }
    const card = cards[0];
    if (card.currency !== revision.currency || card.agreementId !== revision.agreementId) {
      skipped += 1;
      continue;
    }
    const matching = matchingRateRows(card.rates, attribution, packageRow);
    if (matching.length !== 1) {
      skipped += 1;
      continue;
    }
    const rate = matching[0];
    if (rate.unitAmountMinor <= 0n) {
      skipped += 1;
      continue;
    }

    const grossMinor = rate.unitAmountMinor;
    const commissionMinor = commissionFor(grossMinor);
    const inserted = await tx.partnerEarningAssessment.createMany({
      skipDuplicates: true,
      data: [{
        partnerId: attribution.partnerId,
        beneficiaryIdentityRevisionId: identity.id,
        agreementRevisionId: revision.id,
        rateCardId: card.id,
        rateId: rate.id,
        category: "RECEIVING",
        policyVersion: POLICY_VERSION,
        sourceReceivingAttributionId: attribution.id,
        sourceEventAt: eventAt,
        sourceEvidenceReference: attribution.id,
        parcelBookingId: attribution.parcelBookingId,
        deliveryLegId: attribution.intakeRecord.deliveryLegId,
        hubPointId: attribution.hubPointId,
        packageId: attribution.packageId,
        currency: card.currency,
        unitAmountMinor: grossMinor,
        quantity: 1n,
        grossEntitlementMinor: grossMinor,
        commissionBps: revision.commissionBps,
        commissionAmountMinor: commissionMinor,
        roundingPolicyVersion: ROUNDING_POLICY_VERSION,
        sourceSnapshot: {
          sourceType: "HUB_INTAKE_PACKAGE_ATTRIBUTION",
          attributionId: attribution.id,
          intakeRecordId: attribution.intakeRecordId,
          decision: attribution.decision,
          recordedAt: eventAt.toISOString(),
          recordedByUserId: attribution.recordedByUserId,
          parcelBookingId: attribution.parcelBookingId,
          deliveryLegId: attribution.intakeRecord.deliveryLegId,
          hubPointId: attribution.hubPointId,
          packageId: attribution.packageId,
          packageSequence: packageRow.packageSequence,
          packageCategory: packageRow.packageCategory,
          weightGrams: packageRow.weightGrams,
        },
        beneficiarySnapshot: {
          identityRevisionId: identity.id,
          revision: identity.revision,
          beneficiaryType: identity.beneficiaryType,
          legalName: identity.legalName,
          registrationType: identity.registrationType,
          registrationReference: identity.registrationReference,
          verificationEvidenceReference: identity.verificationEvidenceReference,
          verifiedByUserId: identity.verifiedByUserId,
          verifiedAt: identity.verifiedAt.toISOString(),
          effectiveFrom: identity.effectiveFrom.toISOString(),
        },
        agreementSnapshot: {
          agreementId: agreement.id,
          agreementRevisionId: revision.id,
          version: revision.version,
          reference: revision.reference,
          currency: revision.currency,
          effectiveFrom: revision.effectiveFrom.toISOString(),
          effectiveUntil: revision.effectiveUntil?.toISOString() ?? null,
          commissionBps: revision.commissionBps,
          termsSnapshot: revision.termsSnapshot,
          approvedByUserId: revision.approvedByUserId,
          approvedAt: revision.approvedAt.toISOString(),
        },
        rateSnapshot: {
          rateCardId: card.id,
          rateCardVersion: card.version,
          publishedAt: card.publishedAt.toISOString(),
          effectiveFrom: card.effectiveFrom.toISOString(),
          effectiveUntil: card.effectiveUntil?.toISOString() ?? null,
          rateId: rate.id,
          serviceCategory: rate.serviceCategory,
          serviceUnit: rate.serviceUnit,
          unitAmountMinor: rate.unitAmountMinor.toString(),
          currency: card.currency,
          hubPointId: rate.hubPointId,
          packageCategory: rate.packageCategory,
          minWeightGrams: rate.minWeightGrams,
          maxWeightGrams: rate.maxWeightGrams,
        },
        assessedAt,
      }],
    });
    assessed += inserted.count;
  }
  return { assessed, skipped };
}


const CUSTODY_POLICY_VERSION = "HAT-10C3-E-V1";

function matchingCustodyRates(rates, source, pkg) {
  const matches = rates.filter(rate =>
    rate.serviceCategory === "CUSTODY" && rate.serviceUnit === "PER_CUSTODY_INTERVAL_PACKAGE"
    && (!rate.packageCategory || rate.packageCategory === pkg.packageCategory)
    && (rate.minWeightGrams == null || (pkg.weightGrams != null && pkg.weightGrams >= rate.minWeightGrams))
    && (rate.maxWeightGrams == null || (pkg.weightGrams != null && pkg.weightGrams <= rate.maxWeightGrams)));
  const specific = matches.filter(rate => rate.hubPointId === source.hubPointId);
  return specific.length ? specific : matches.filter(rate => rate.hubPointId == null);
}

export async function assessCustodyClosingEvents({ tx, openingEventIds, assessedAt = new Date() }) {
  if (!tx?.hubCustodyPackageEvent?.findMany || !tx?.partnerEarningAssessment?.createMany) throw new TypeError("Custody assessment requires a transaction client.");
  if (!Array.isArray(openingEventIds) || !openingEventIds.length) return { assessed: 0, skipped: 0 };
  if (!(assessedAt instanceof Date) || Number.isNaN(assessedAt.getTime())) throw new TypeError("A valid assessment timestamp is required.");
  const events = await tx.hubCustodyPackageEvent.findMany({
    where: { eventType: "CLOSED", openingEventId: { in: [...new Set(openingEventIds)] } },
    include: {
      openingEvent: true,
      handover: { select: { id: true, status: true, confirmedAt: true, confirmedByUserId: true, fromPartyType: true, fromPartyId: true, toPartyType: true, toPartyId: true } },
      intakeAttribution: { include: {
        intakeRecord: { select: { id: true, deliveryLegId: true, hubPoint: { select: { id: true, status: true, partnerId: true } } } },
        package: { select: { id: true, parcelBookingId: true, packageSequence: true, packageCategory: true, weightGrams: true } },
        partner: { select: { id: true, status: true, verificationStatus: true } },
      } },
    },
    orderBy: [{ eventAt: "asc" }, { id: "asc" }],
  });
  let assessed = 0, skipped = 0;
  for (const closing of events) {
    const source = closing.intakeAttribution, opening = closing.openingEvent;
    const pkg = source?.package, partner = source?.partner, hub = source?.intakeRecord?.hubPoint, handover = closing.handover;
    const eventAt = closing.eventAt;
    if (!source || source.decision !== "ACCEPTED" || !source.partnerId || !opening || opening.eventType !== "OPENED"
      || opening.intakeAttributionId !== source.id || opening.packageId !== closing.packageId
      || opening.parcelBookingId !== closing.parcelBookingId || opening.deliveryLegId !== closing.deliveryLegId
      || opening.hubPointId !== closing.hubPointId || opening.partnerId !== closing.partnerId || opening.eventAt > eventAt
      || !handover || handover.status !== "CONFIRMED" || handover.confirmedAt?.getTime() !== eventAt.getTime()
      || handover.confirmedByUserId !== closing.actorUserId || handover.fromPartyType !== "HUB" || handover.fromPartyId !== closing.hubPointId
      || !partner || partner.id !== closing.partnerId || partner.status !== "ACTIVE" || partner.verificationStatus !== "VERIFIED"
      || !hub || hub.id !== closing.hubPointId || hub.status !== "ACTIVE" || hub.partnerId !== closing.partnerId
      || !pkg || pkg.id !== closing.packageId || pkg.parcelBookingId !== closing.parcelBookingId
      || source.parcelBookingId !== closing.parcelBookingId || source.hubPointId !== closing.hubPointId
      || source.packageId !== closing.packageId) { skipped++; continue; }

    const revisions = await tx.partnerAgreementRevision.findMany({
      where: { partnerId: closing.partnerId, approvedAt: { lte: eventAt }, effectiveFrom: { lte: eventAt },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: eventAt } }] }],
        agreement: { status: "ACTIVE", partnerId: closing.partnerId, currency: { not: "" } },
        beneficiaryIdentityRevision: { effectiveFrom: { lte: eventAt } } },
      include: {
        agreement: { select: { id: true, status: true, currency: true, reference: true } },
        beneficiaryIdentityRevision: { select: { id: true, partnerId: true, revision: true, beneficiaryType: true, legalName: true, registrationType: true, registrationReference: true, verificationEvidenceReference: true, verifiedByUserId: true, verifiedAt: true, effectiveFrom: true } },
      },
      orderBy: [{ effectiveFrom: "desc" }, { version: "desc" }],
    });
    if (revisions.length !== 1) { skipped++; continue; }
    const revision = revisions[0], identity = revisions[0].beneficiaryIdentityRevision, agreement = revisions[0].agreement;
    if (!identity || identity.partnerId !== closing.partnerId || !identity.legalName?.trim()
      || !identity.verificationEvidenceReference?.trim() || identity.verifiedAt > eventAt || !effectiveAt(revision, eventAt)
      || agreement.status !== "ACTIVE" || !/^[A-Z]{3}$/.test(revision.currency)) { skipped++; continue; }

    const cards = await tx.partnerHubServiceRateCard.findMany({
      where: { agreementId: revision.agreementId, status: "ACTIVE", currency: revision.currency,
        publishedAt: { not: null, lte: eventAt }, effectiveFrom: { lte: eventAt },
        AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: eventAt } }] }] },
      include: { rates: true }, orderBy: [{ version: "desc" }, { id: "asc" }],
    });
    if (cards.length !== 1) { skipped++; continue; }
    const card = cards[0], matches = matchingCustodyRates(card.rates, closing, pkg);
    if (card.agreementId !== revision.agreementId || card.currency !== revision.currency || matches.length !== 1 || matches[0].unitAmountMinor <= 0n) { skipped++; continue; }
    const rate = matches[0], gross = rate.unitAmountMinor;
    const commission = (gross * BigInt(revision.commissionBps) + 5_000n) / 10_000n;
    const inserted = await tx.partnerEarningAssessment.createMany({ skipDuplicates: true, data: [{
      partnerId: closing.partnerId, beneficiaryIdentityRevisionId: identity.id, agreementRevisionId: revision.id,
      rateCardId: card.id, rateId: rate.id, category: "CUSTODY", policyVersion: CUSTODY_POLICY_VERSION,
      sourceCustodyClosingEventId: closing.id, sourceEventAt: eventAt, sourceEvidenceReference: closing.id,
      parcelBookingId: closing.parcelBookingId, deliveryLegId: closing.deliveryLegId, hubPointId: closing.hubPointId,
      packageId: closing.packageId, currency: card.currency, unitAmountMinor: gross, quantity: 1n,
      grossEntitlementMinor: gross, commissionBps: revision.commissionBps, commissionAmountMinor: commission,
      roundingPolicyVersion: ROUNDING_POLICY_VERSION,
      sourceSnapshot: {
        sourceType: "HUB_CUSTODY_PACKAGE_INTERVAL_CLOSED", closingEventId: closing.id, openingEventId: opening.id,
        intakeAttributionId: source.id, receivingDeliveryLegId: source.intakeRecord.deliveryLegId, openingDeliveryLegId: opening.deliveryLegId, closingDeliveryLegId: closing.deliveryLegId, openingHandoverId: opening.handoverId, closingHandoverId: closing.handoverId,
        parcelBookingId: closing.parcelBookingId, deliveryLegId: closing.deliveryLegId, hubPointId: closing.hubPointId,
        partnerId: closing.partnerId, packageId: closing.packageId, packageSequence: pkg.packageSequence,
        packageCategory: pkg.packageCategory, weightGrams: pkg.weightGrams,
        openedAt: opening.eventAt.toISOString(), closedAt: eventAt.toISOString(), closingActorUserId: closing.actorUserId,
        closingFromPartyType: closing.fromPartyType, closingFromPartyId: closing.fromPartyId,
        closingToPartyType: closing.toPartyType, closingToPartyId: closing.toPartyId,
      },
      beneficiarySnapshot: {
        identityRevisionId: identity.id, revision: identity.revision, beneficiaryType: identity.beneficiaryType,
        legalName: identity.legalName, registrationType: identity.registrationType, registrationReference: identity.registrationReference,
        verificationEvidenceReference: identity.verificationEvidenceReference, verifiedByUserId: identity.verifiedByUserId,
        verifiedAt: identity.verifiedAt.toISOString(), effectiveFrom: identity.effectiveFrom.toISOString(),
      },
      agreementSnapshot: {
        agreementId: agreement.id, agreementRevisionId: revision.id, version: revision.version, reference: revision.reference,
        currency: revision.currency, effectiveFrom: revision.effectiveFrom.toISOString(), effectiveUntil: revision.effectiveUntil?.toISOString() ?? null,
        commissionBps: revision.commissionBps, termsSnapshot: revision.termsSnapshot,
        approvedByUserId: revision.approvedByUserId, approvedAt: revision.approvedAt.toISOString(),
      },
      rateSnapshot: {
        rateCardId: card.id, rateCardVersion: card.version, publishedAt: card.publishedAt.toISOString(),
        effectiveFrom: card.effectiveFrom.toISOString(), effectiveUntil: card.effectiveUntil?.toISOString() ?? null,
        rateId: rate.id, serviceCategory: rate.serviceCategory, serviceUnit: rate.serviceUnit,
        unitAmountMinor: rate.unitAmountMinor.toString(), currency: card.currency, hubPointId: rate.hubPointId,
        packageCategory: rate.packageCategory, minWeightGrams: rate.minWeightGrams, maxWeightGrams: rate.maxWeightGrams,
      },
      assessedAt,
    }] });
    assessed += inserted.count;
  }
  return { assessed, skipped };
}
