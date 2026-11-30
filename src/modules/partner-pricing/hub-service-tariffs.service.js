import { createHubServiceTariffsRepository } from "./hub-service-tariffs.repository.js";

const expectedUnit = {
  RECEIVING: "PER_ACCEPTED_PACKAGE",
  CUSTODY: "PER_CUSTODY_INTERVAL_PACKAGE",
  DRIVER_ASSIGNMENT: "PER_QUALIFYING_ASSIGNMENT",
};

async function parentRowLockedTransaction(prismaClient, callback) {
  // READ COMMITTED is intentional: the next statement after the parent lock
  // must see versions committed while this transaction waited for that lock.
  return prismaClient.$transaction(callback, { isolationLevel: "ReadCommitted" });
}

async function serializable(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await prismaClient.$transaction(callback, { isolationLevel: "Serializable" }); }
    catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return (!aEnd || bStart < aEnd) && (!bEnd || aStart < bEnd);
}
function cardEligible(card, eventAt) {
  return card.status === "ACTIVE"
    && card.effectiveFrom <= eventAt
    && (!card.effectiveUntil || card.effectiveUntil > eventAt)
    && card.agreement.status === "ACTIVE"
    && card.agreement.effectiveFrom <= eventAt
    && (!card.agreement.effectiveUntil || card.agreement.effectiveUntil > eventAt)
    && card.agreement.partner.status === "ACTIVE"
    && card.agreement.partner.verificationStatus === "VERIFIED";
}
function selectorsOverlap(a, b) {
  const categoryOverlap = !a.packageCategory || !b.packageCategory || a.packageCategory === b.packageCategory;
  const aMin = a.minWeightGrams ?? 0;
  const bMin = b.minWeightGrams ?? 0;
  const aMax = a.maxWeightGrams ?? Number.POSITIVE_INFINITY;
  const bMax = b.maxWeightGrams ?? Number.POSITIVE_INFINITY;
  return categoryOverlap && aMin <= bMax && bMin <= aMax;
}
function validateRateShape(rate) {
  if (expectedUnit[rate.serviceCategory] !== rate.serviceUnit) return "SERVICE_UNIT_MISMATCH";
  if (rate.serviceCategory === "DRIVER_ASSIGNMENT" &&
    (rate.packageCategory || rate.minWeightGrams !== undefined || rate.maxWeightGrams !== undefined)) return "PACKAGE_SELECTOR_NOT_ALLOWED";
  return null;
}
function assertNoAmbiguousRows(rates) {
  for (let i = 0; i < rates.length; i += 1) {
    for (let j = i + 1; j < rates.length; j += 1) {
      const a = rates[i], b = rates[j];
      if (a.serviceCategory !== b.serviceCategory || a.serviceUnit !== b.serviceUnit || a.hubPointId !== b.hubPointId) continue;
      if (selectorsOverlap(a, b)) return true;
    }
  }
  return false;
}

export function createHubServiceTariffsService({ prismaClient, clock = () => new Date() }) {
  const repository = createHubServiceTariffsRepository({ prismaClient });
  return {
    async listCards({ agreementId, page = 1, limit = 20, status }) {
      const agreement = await prismaClient.partnerAgreement.findUnique({ where: { id: agreementId }, select: { id: true } });
      if (!agreement) return { notFound: true };
      const where = status ? { status } : {};
      const [items, total] = await Promise.all([
        repository.listCards({ agreementId, where, skip: (page - 1) * limit, take: limit }),
        repository.countCards({ agreementId, where }),
      ]);
      return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    },
    async getCard({ rateCardId }) {
      const rateCard = await repository.getCard(rateCardId);
      return rateCard ? { rateCard } : { notFound: true };
    },
    async createCard({ agreementId, input, actorUserId }) {
      return parentRowLockedTransaction(prismaClient, async tx => {
        // All hub-service tariff versions for an agreement share this parent-row
        // lock; the database unique index remains the final integrity barrier.
        await tx.$queryRaw`SELECT "id" FROM "partner_agreements" WHERE "id" = ${agreementId} FOR UPDATE`;
        const agreement = await repository.findAgreement(agreementId, tx);
        if (!agreement) return { notFound: true };
        if (!["DRAFT", "ACTIVE"].includes(agreement.status)) return { blocker: "AGREEMENT_NOT_EDITABLE" };
        if (input.effectiveFrom < agreement.effectiveFrom ||
          (agreement.effectiveUntil && (!input.effectiveUntil || input.effectiveUntil > agreement.effectiveUntil))) {
          return { blocker: "CARD_OUTSIDE_AGREEMENT_WINDOW" };
        }
        if (input.effectiveUntil && agreement.effectiveUntil && input.effectiveUntil > agreement.effectiveUntil) {
          return { blocker: "CARD_OUTSIDE_AGREEMENT_WINDOW" };
        }
        const latest = await repository.latestCard(agreementId, tx);
        const rateCard = await repository.createCard({
          agreementId, version: (latest?.version ?? 0) + 1,
          status: "DRAFT", currency: agreement.currency.toUpperCase(),
          effectiveFrom: input.effectiveFrom, effectiveUntil: input.effectiveUntil,
        }, tx);
        await repository.audit({
            actorUserId, entityType: "PARTNER_HUB_SERVICE_RATE_CARD", entityId: rateCard.id,
            action: "PARTNER_HUB_SERVICE_RATE_CARD_CREATED",
            after: { agreementId, version: rateCard.version, status: rateCard.status, currency: rateCard.currency },
        }, tx);
        return { rateCard };
      });
    },
    async createRate({ rateCardId, input, actorUserId }) {
      return serializable(prismaClient, async tx => {
        const card = await repository.getCard(rateCardId, tx);
        if (!card) return { notFound: true };
        if (card.status !== "DRAFT") return { blocker: "RATE_CARD_NOT_DRAFT" };
        const shapeBlocker = validateRateShape(input);
        if (shapeBlocker) return { blocker: shapeBlocker };
        if (input.hubPointId) {
          const hub = await tx.hubPoint.findUnique({ where: { id: input.hubPointId }, select: { id: true, partnerId: true } });
          if (!hub) return { blocker: "HUB_NOT_FOUND" };
          if (hub.partnerId !== card.agreement.partnerId) return { blocker: "HUB_PARTNER_MISMATCH" };
        }
        const candidate = {
          ...input,
          hubPointId: input.hubPointId ?? null,
          packageCategory: input.packageCategory ?? null,
          minWeightGrams: input.minWeightGrams ?? null,
          maxWeightGrams: input.maxWeightGrams ?? null,
        };
        const ambiguous = card.rates.some(existing =>
          existing.serviceCategory === candidate.serviceCategory
          && existing.serviceUnit === candidate.serviceUnit
          && existing.hubPointId === candidate.hubPointId
          && selectorsOverlap(existing, candidate));
        if (ambiguous) return { blocker: "RATE_SELECTOR_OVERLAP" };
        const rate = await repository.createRate({
          rateCardId, ...candidate, unitAmountMinor: BigInt(input.unitAmountMinor),
        }, tx);
        await repository.audit({
            actorUserId, entityType: "PARTNER_HUB_SERVICE_RATE_CARD", entityId: rateCardId,
            action: "PARTNER_HUB_SERVICE_RATE_ADDED",
            after: {
              rateId: rate.id, serviceCategory: rate.serviceCategory, serviceUnit: rate.serviceUnit,
              unitAmountMinor: rate.unitAmountMinor.toString(), hubPointId: rate.hubPointId,
              packageCategory: rate.packageCategory, minWeightGrams: rate.minWeightGrams,
              maxWeightGrams: rate.maxWeightGrams,
            },
        }, tx);
        return { rate: { ...rate, unitAmountMinor: rate.unitAmountMinor.toString() } };
      });
    },
    async publishCard({ rateCardId, actorUserId, reason }) {
      return serializable(prismaClient, async tx => {
        const now = clock();
        const card = await repository.getCard(rateCardId, tx);
        if (!card) return { notFound: true };
        if (card.status !== "DRAFT") return { blocker: "NOT_DRAFT" };
        const agreement = card.agreement;
        if (agreement.status !== "ACTIVE" || agreement.partner.status !== "ACTIVE" ||
          agreement.partner.verificationStatus !== "VERIFIED") return { blocker: "PARTNER_AGREEMENT_INELIGIBLE" };
        if (agreement.effectiveFrom > now || (agreement.effectiveUntil && agreement.effectiveUntil <= now)) {
          return { blocker: "AGREEMENT_OUTSIDE_EFFECTIVE_DATES" };
        }
        if (card.currency !== agreement.currency.toUpperCase()) return { blocker: "CURRENCY_MISMATCH" };
        if (card.effectiveFrom < agreement.effectiveFrom ||
          (agreement.effectiveUntil && (!card.effectiveUntil || card.effectiveUntil > agreement.effectiveUntil))) {
          return { blocker: "CARD_OUTSIDE_AGREEMENT_WINDOW" };
        }
        if (card.effectiveFrom > now || (card.effectiveUntil && card.effectiveUntil <= now)) return { blocker: "CARD_OUTSIDE_EFFECTIVE_DATES" };
        if (!card.rates.length) return { blocker: "NO_RATES" };
        if (card.rates.some(rate => validateRateShape(rate))) return { blocker: "INVALID_RATE_SHAPE" };
        if (assertNoAmbiguousRows(card.rates)) return { blocker: "AMBIGUOUS_RATE_SELECTORS" };
        for (const rate of card.rates) {
          if (rate.hubPointId) {
            const hub = await tx.hubPoint.findUnique({ where: { id: rate.hubPointId }, select: { partnerId: true, status: true } });
            if (!hub || hub.partnerId !== agreement.partnerId || hub.status !== "ACTIVE") return { blocker: "HUB_NOT_ELIGIBLE" };
          }
        }
        const overlapping = await tx.partnerHubServiceRateCard.findMany({
          where: {
            agreementId: card.agreementId, status: "ACTIVE", id: { not: card.id },
            effectiveFrom: { lt: card.effectiveUntil ?? new Date("9999-12-31T23:59:59.999Z") },
            OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: card.effectiveFrom } }],
          },
          select: { id: true, version: true, status: true, effectiveFrom: true, effectiveUntil: true },
        });
        if (overlapping.length) return { blocker: "ACTIVE_CARD_WINDOW_OVERLAP" };
        const published = await tx.partnerHubServiceRateCard.update({
          where: { id: card.id }, data: { status: "ACTIVE", publishedAt: now },
        });
        await repository.audit({
            actorUserId, entityType: "PARTNER_HUB_SERVICE_RATE_CARD", entityId: card.id,
            action: "PARTNER_HUB_SERVICE_RATE_CARD_PUBLISHED", reason,
            before: { status: card.status }, after: { status: published.status, publishedAt: now.toISOString(), version: published.version },
        }, tx);
        return { rateCard: published };
      });
    },
    async retireCard({ rateCardId, actorUserId, reason }) {
      return serializable(prismaClient, async tx => {
        const card = await tx.partnerHubServiceRateCard.findUnique({ where: { id: rateCardId } });
        if (!card) return { notFound: true };
        if (card.status !== "ACTIVE") return { blocker: "NOT_ACTIVE" };
        const now = clock();
        const retired = await tx.partnerHubServiceRateCard.update({
          where: { id: rateCardId }, data: { status: "RETIRED", retiredAt: now },
        });
        await repository.audit({
            actorUserId, entityType: "PARTNER_HUB_SERVICE_RATE_CARD", entityId: card.id,
            action: "PARTNER_HUB_SERVICE_RATE_CARD_RETIRED", reason,
            before: { status: card.status }, after: { status: retired.status, retiredAt: now.toISOString() },
        }, tx);
        return { rateCard: retired };
      });
    },
    async resolveRate({ partnerId, hubPointId, serviceCategory, serviceUnit, currency, packageCategory, weightGrams, eventAt }) {
      const at = eventAt instanceof Date ? eventAt : new Date(eventAt);
      if (!Number.isFinite(at.getTime()) || expectedUnit[serviceCategory] !== serviceUnit) return { blocker: "INVALID_SERVICE_CONTEXT" };
      const [partner, hub] = await Promise.all([
        prismaClient.transportPartner.findUnique({ where: { id: partnerId } }),
        prismaClient.hubPoint.findUnique({ where: { id: hubPointId } }),
      ]);
      if (!partner || partner.status !== "ACTIVE" || partner.verificationStatus !== "VERIFIED") return { blocker: "PARTNER_INELIGIBLE" };
      if (!hub || hub.status !== "ACTIVE" || hub.partnerId !== partnerId) return { blocker: "HUB_INELIGIBLE" };
      const agreements = await prismaClient.partnerAgreement.findMany({
        where: {
          partnerId, status: "ACTIVE", currency: currency.toUpperCase(),
          effectiveFrom: { lte: at },
          AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: at } }] }],
          hubServiceRateCards: { some: { status: "ACTIVE", effectiveFrom: { lte: at }, AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: at } }] }] } },
        },
        include: { hubServiceRateCards: { where: { status: "ACTIVE", currency: currency.toUpperCase(), effectiveFrom: { lte: at }, AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: at } }] }] }, include: { rates: true } } },
      });
      const activeCards = agreements.flatMap(agreement => agreement.hubServiceRateCards
        .filter(card => cardEligible({ ...card, agreement }, at))
        .map(card => ({ agreement, card })));
      if (activeCards.length !== 1) return { blocker: activeCards.length ? "AMBIGUOUS_ACTIVE_CARDS" : "NO_ACTIVE_TARIFF" };
      const { agreement, card } = activeCards[0];
      const rows = card.rates.filter(rate =>
        rate.serviceCategory === serviceCategory && rate.serviceUnit === serviceUnit
        && (!rate.packageCategory || rate.packageCategory === packageCategory)
        && (rate.minWeightGrams === null || rate.minWeightGrams === undefined || weightGrams >= rate.minWeightGrams)
        && (rate.maxWeightGrams === null || rate.maxWeightGrams === undefined || weightGrams <= rate.maxWeightGrams));
      const hubRows = rows.filter(rate => rate.hubPointId === hubPointId);
      const winning = hubRows.length ? hubRows : rows.filter(rate => rate.hubPointId === null);
      if (winning.length !== 1) return { blocker: winning.length ? "AMBIGUOUS_RATE" : "NO_MATCHING_RATE" };
      const rate = winning[0];
      return {
        rate: {
          partnerId, hubPointId, agreementId: agreement.id,
          rateCardId: card.id, rateCardVersion: card.version, rateId: rate.id,
          serviceCategory, serviceUnit, currency: card.currency,
          unitAmountMinor: rate.unitAmountMinor.toString(), packageCategory: rate.packageCategory,
          minWeightGrams: rate.minWeightGrams, maxWeightGrams: rate.maxWeightGrams,
          effectiveFrom: card.effectiveFrom, effectiveUntil: card.effectiveUntil,
        },
      };
    },
  };
}
