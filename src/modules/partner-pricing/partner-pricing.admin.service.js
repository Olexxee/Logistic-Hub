import { createPartnerPricingAdminRepository } from "./partner-pricing.admin.repository.js";

function audit(tx, { actorUserId, entityType, entityId, action, reason = null, before = null, after = null }) {
  return tx.operationalAuditEvent.create({ data: { actorUserId, entityType, entityId, action, reason, before, after } });
}
async function parentRowLockedTransaction(prismaClient, callback) {
  // READ COMMITTED is intentional: after waiting for the parent FOR UPDATE lock,
  // the next statement must see child versions committed by the previous holder.
  return prismaClient.$transaction(callback, { isolationLevel: "ReadCommitted" });
}

async function serializableTransaction(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await prismaClient.$transaction(callback, { isolationLevel: "Serializable" }); }
    catch (error) { if (error?.code !== "P2034" || attempt >= 2) throw error; }
  }
}

function rateCardPublishBlocker(card, now) {
  if (card.status !== "DRAFT") return "NOT_DRAFT";
  const agreement = card.agreement;
  if (agreement.status !== "ACTIVE" || agreement.effectiveFrom > now ||
    (agreement.effectiveUntil && agreement.effectiveUntil <= now) ||
    agreement.partner.status !== "ACTIVE" || agreement.partner.verificationStatus !== "VERIFIED") {
    return "PARTNER_AGREEMENT_INELIGIBLE";
  }
  if (card.effectiveFrom > now || (card.effectiveUntil && card.effectiveUntil <= now)) return "OUTSIDE_EFFECTIVE_DATES";
  if (!card.rates.length) return "NO_ACTIVE_RATES";
  return null;
}

export function createPartnerPricingAdminService({ prismaClient, clock = () => new Date() }) {
  const repository = createPartnerPricingAdminRepository({ prismaClient });
  return {
    async listPartners({ page = 1, limit = 20, search, status, verificationStatus } = {}) {
      const where = {
        ...(status ? { status } : {}),
        ...(verificationStatus ? { verificationStatus } : {}),
        ...(search ? { OR: [
          { displayName: { contains: search, mode: "insensitive" } },
          { legalName: { contains: search, mode: "insensitive" } },
          { contactName: { contains: search, mode: "insensitive" } },
          { contactEmail: { contains: search, mode: "insensitive" } },
        ] } : {}),
      };
      const [items, total] = await Promise.all([
        repository.listPartners({ where, skip: (page - 1) * limit, take: limit }),
        repository.countPartners(where),
      ]);
      return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    },
    async getPartner({ partnerId }) {
      const partner = await repository.findPartnerAdmin(partnerId);
      return partner ? { partner } : { notFound: true };
    },
    async updatePartner({ partnerId, input, actorUserId }) {
      return serializableTransaction(prismaClient, async tx => {
        const current = await tx.transportPartner.findUnique({ where: { id: partnerId } });
        if (!current) return { notFound: true };
        if (current.status === "CLOSED") return { blocker: "PARTNER_CLOSED" };
        const { reason, ...changes } = input;
        const updated = await tx.transportPartner.update({ where: { id: partnerId }, data: changes });
        await audit(tx, {
          actorUserId, entityType: "TRANSPORT_PARTNER", entityId: partnerId,
          action: "PARTNER_PROFILE_UPDATED", reason,
          before: Object.fromEntries(Object.keys(changes).map(key => [key, current[key]])),
          after: Object.fromEntries(Object.keys(changes).map(key => [key, updated[key]])),
        });
        return { partner: updated };
      });
    },
    async createPartner({ input, actorUserId }) {
      return serializableTransaction(prismaClient, async tx => {
        const partner = await tx.transportPartner.create({ data: input });
        await audit(tx, { actorUserId, entityType: "TRANSPORT_PARTNER", entityId: partner.id, action: "PARTNER_CREATED", after: { status: partner.status, verificationStatus: partner.verificationStatus, displayName: partner.displayName } });
        return { partner };
      });
    },
    async setPartnerStatus({ partnerId, input, actorUserId }) {
      return serializableTransaction(prismaClient, async tx => {
        const current = await tx.transportPartner.findUnique({ where: { id: partnerId } });
        if (!current) return { notFound: true };
        const { reason, ...statusInput } = input;
        const nextVerification = statusInput.verificationStatus ?? current.verificationStatus;
        if (current.status === "CLOSED") {
          return statusInput.status === "CLOSED" && nextVerification === current.verificationStatus
            ? { partner: current, replay: true }
            : { blocker: "PARTNER_CLOSED" };
        }
        if (current.status === statusInput.status && nextVerification === current.verificationStatus) return { partner: current, replay: true };
        const allowedTransitions = {
          PENDING: ["PENDING", "ACTIVE", "SUSPENDED", "CLOSED"],
          ACTIVE: ["ACTIVE", "SUSPENDED", "CLOSED"],
          SUSPENDED: ["SUSPENDED", "ACTIVE", "CLOSED"],
        };
        if (!allowedTransitions[current.status]?.includes(statusInput.status)) return { blocker: "PARTNER_INVALID_STATUS_TRANSITION" };
        if (statusInput.status === "ACTIVE" && nextVerification !== "VERIFIED") return { blocker: "PARTNER_NOT_VERIFIED" };
        if (current.status === "ACTIVE" && nextVerification !== "VERIFIED" && !["SUSPENDED", "CLOSED"].includes(statusInput.status)) {
          return { blocker: "PARTNER_MUST_BE_SUSPENDED" };
        }
        if (statusInput.status === "ACTIVE") {
          const activeOwners = await tx.transportPartnerMember.count({
            where: { partnerId, isActive: true, role: "OWNER", user: { status: "ACTIVE", emailVerifiedAt: { not: null }, role: { not: "ADMIN" } } },
          });
          if (!activeOwners) return { blocker: "PARTNER_OWNER_REQUIRED" };
        }
        if (["SUSPENDED", "CLOSED"].includes(statusInput.status)) {
          const activeAssignments = await tx.partnerDeliveryAssignment.count({
            where: { partnerId, status: { in: ["ASSIGNED", "ACCEPTED", "IN_TRANSIT"] } },
          });
          if (activeAssignments) return { blocker: "PARTNER_HAS_ACTIVE_ASSIGNMENTS" };
        }
        if (statusInput.status === "CLOSED") {
          const [activeMembers, openAgreements, unsettledPayables] = await Promise.all([
            tx.transportPartnerMember.count({ where: { partnerId, isActive: true } }),
            tx.partnerAgreement.count({ where: { partnerId, status: { in: ["DRAFT", "ACTIVE", "SUSPENDED"] } } }),
            tx.partnerPayable.count({ where: { partnerId, status: { in: ["PENDING_APPROVAL", "APPROVED", "IN_BATCH", "DISPUTED"] } } }),
          ]);
          if (activeMembers) return { blocker: "PARTNER_HAS_ACTIVE_MEMBERS" };
          if (openAgreements) return { blocker: "PARTNER_HAS_OPEN_AGREEMENTS" };
          if (unsettledPayables) return { blocker: "PARTNER_HAS_UNSETTLED_PAYABLES" };
        }
        if (statusInput.status === "SUSPENDED") {
          const activeAgreements = await tx.partnerAgreement.findMany({
            where: { partnerId, status: "ACTIVE" }, select: { id: true, status: true },
          });
          if (activeAgreements.length) {
            await tx.partnerAgreement.updateMany({
              where: { partnerId, status: "ACTIVE" }, data: { status: "SUSPENDED" },
            });
            for (const agreement of activeAgreements) {
              await audit(tx, {
                actorUserId, entityType: "PARTNER_AGREEMENT", entityId: agreement.id,
                action: "PARTNER_AGREEMENT_SUSPENDED_WITH_PARTNER",
                before: { status: agreement.status }, after: { status: "SUSPENDED", partnerId }, reason,
              });
            }
          }
        }
        if (["SUSPENDED", "CLOSED"].includes(statusInput.status)) {
          const activeHubs = await tx.hubPoint.findMany({
            where: { partnerId, status: "ACTIVE" },
            select: { id: true, status: true },
          });
          if (activeHubs.length) {
            await tx.hubPoint.updateMany({
              where: { partnerId, status: "ACTIVE" },
              data: { status: "SUSPENDED" },
            });
            for (const hub of activeHubs) {
              await audit(tx, {
                actorUserId,
                entityType: "HUB_POINT",
                entityId: hub.id,
                action: "HUB_SUSPENDED_WITH_PARTNER",
                reason,
                before: { status: hub.status, partnerId },
                after: { status: "SUSPENDED", partnerId, partnerStatus: statusInput.status },
              });
            }
          }
        }

        const updated = await tx.transportPartner.update({ where: { id: partnerId }, data: {
          status: statusInput.status,
          ...(statusInput.verificationStatus ? { verificationStatus: statusInput.verificationStatus } : {}),
          ...(nextVerification === "VERIFIED" ? { verifiedAt: current.verifiedAt ?? clock() } : { verifiedAt: statusInput.verificationStatus ? null : current.verifiedAt }),
        } });
        await audit(tx, { actorUserId, entityType: "TRANSPORT_PARTNER", entityId: partnerId, action: "PARTNER_STATUS_UPDATED", reason, before: { status: current.status, verificationStatus: current.verificationStatus }, after: { status: updated.status, verificationStatus: updated.verificationStatus } });
        return { partner: updated };
      });
    },
    async listBeneficiaryIdentityRevisions({ partnerId }) {
      const partner = await prismaClient.transportPartner.findUnique({ where: { id: partnerId }, select: { id: true } });
      if (!partner) return { notFound: true };
      const items = await prismaClient.partnerBeneficiaryIdentityRevision.findMany({
        where: { partnerId }, orderBy: [{ revision: "desc" }],
      });
      return { items };
    },
    async createBeneficiaryIdentityRevision({ partnerId, input, actorUserId }) {
      return serializableTransaction(prismaClient, async tx => {
        await tx.$queryRaw`SELECT "id" FROM "transport_partners" WHERE "id" = ${partnerId} FOR UPDATE`;
        const partner = await tx.transportPartner.findUnique({ where: { id: partnerId } });
        if (!partner) return { notFound: true };
        if (partner.status !== "ACTIVE" || partner.verificationStatus !== "VERIFIED") return { blocker: "PARTNER_NOT_ELIGIBLE" };
        if (input.beneficiaryType === "REGISTERED_ENTITY" && (!input.registrationType || !input.registrationReference)) {
          return { blocker: "REGISTRATION_DETAILS_REQUIRED" };
        }
        const latest = await tx.partnerBeneficiaryIdentityRevision.findFirst({
          where: { partnerId }, orderBy: { revision: "desc" },
        });
        const verifiedAt = clock();
        const identity = await tx.partnerBeneficiaryIdentityRevision.create({ data: {
          partnerId, revision: (latest?.revision ?? 0) + 1,
          beneficiaryType: input.beneficiaryType, legalName: input.legalName,
          registrationType: input.registrationType ?? null,
          registrationReference: input.registrationReference ?? null,
          verificationEvidenceReference: input.verificationEvidenceReference,
          verifiedByUserId: actorUserId, verifiedAt, effectiveFrom: verifiedAt,
        } });
        await audit(tx, {
          actorUserId, entityType: "PARTNER_BENEFICIARY_IDENTITY_REVISION", entityId: identity.id,
          action: "PARTNER_BENEFICIARY_IDENTITY_VERIFIED", reason: input.reason,
          after: { partnerId, revision: identity.revision, beneficiaryType: identity.beneficiaryType,
            legalName: identity.legalName, registrationType: identity.registrationType,
            registrationReference: identity.registrationReference,
            verificationEvidenceReference: identity.verificationEvidenceReference,
            verifiedAt: identity.verifiedAt.toISOString(), effectiveFrom: identity.effectiveFrom.toISOString() },
        });
        return { identity };
      });
    },
    async createAgreement({ partnerId, input, actorUserId }) {
      return serializableTransaction(prismaClient, async tx => {
        const partner = await tx.transportPartner.findUnique({ where: { id: partnerId }, select: { id: true, status: true } });
        if (!partner) return { notFound: true };
        if (partner.status === "CLOSED") return { blocker: "PARTNER_CLOSED" };
        const agreement = await tx.partnerAgreement.create({ data: {
          partnerId, reference: input.reference, currency: input.currency.toUpperCase(),
          effectiveFrom: input.effectiveFrom, effectiveUntil: input.effectiveUntil,
          volumeCommitment: input.volumeCommitment, serviceStandards: input.serviceStandards,
          custodyClaimsTerms: input.custodyClaimsTerms, status: "DRAFT",
        } });
        await audit(tx, { actorUserId, entityType: "PARTNER_AGREEMENT", entityId: agreement.id, action: "PARTNER_AGREEMENT_CREATED", after: { partnerId, reference: agreement.reference, status: agreement.status } });
        return { agreement };
      });
    },
    async activateAgreement({ agreementId, actorUserId, reason }) {
      return serializableTransaction(prismaClient, async tx => {
        const agreement = await tx.partnerAgreement.findUnique({ where: { id: agreementId }, include: { partner: true } });
        if (!agreement) return { notFound: true };
        await tx.$queryRaw`SELECT "id" FROM "transport_partners" WHERE "id" = ${agreement.partnerId} FOR UPDATE`;
        const now = clock();
        if (agreement.status !== "DRAFT") return { blocker: "NOT_DRAFT" };
        const creationEvent = await tx.operationalAuditEvent.findFirst({
          where: { entityType: "PARTNER_AGREEMENT", entityId: agreement.id, action: "PARTNER_AGREEMENT_CREATED" },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { actorUserId: true },
        });
        if (!creationEvent?.actorUserId || creationEvent.actorUserId === actorUserId) {
          return { blocker: "AGREEMENT_CREATOR_CANNOT_APPROVE" };
        }
        if (agreement.partner.status !== "ACTIVE" || agreement.partner.verificationStatus !== "VERIFIED") return { blocker: "PARTNER_NOT_ELIGIBLE" };
        if (agreement.effectiveFrom > now || (agreement.effectiveUntil && agreement.effectiveUntil <= now)) return { blocker: "OUTSIDE_EFFECTIVE_DATES" };
        const beneficiary = await tx.partnerBeneficiaryIdentityRevision.findFirst({
          where: { partnerId: agreement.partnerId, effectiveFrom: { lte: now } },
          orderBy: [{ effectiveFrom: "desc" }, { revision: "desc" }],
        });
        if (!beneficiary) return { blocker: "VERIFIED_BENEFICIARY_REQUIRED" };
        const existing = await tx.partnerAgreement.findFirst({ where: { partnerId: agreement.partnerId, status: "ACTIVE", id: { not: agreement.id } }, select: { id: true } });
        if (existing) return { blocker: "ACTIVE_AGREEMENT_EXISTS" };
        const updated = await tx.partnerAgreement.update({ where: { id: agreement.id }, data: { status: "ACTIVE", approvedAt: now } });
        const revision = await tx.partnerAgreementRevision.create({ data: {
          agreementId: agreement.id, version: 1, partnerId: agreement.partnerId,
          beneficiaryIdentityRevisionId: beneficiary.id, reference: agreement.reference,
          currency: agreement.currency.toUpperCase(), effectiveFrom: agreement.effectiveFrom,
          effectiveUntil: agreement.effectiveUntil, volumeCommitment: agreement.volumeCommitment,
          serviceStandards: agreement.serviceStandards, custodyClaimsTerms: agreement.custodyClaimsTerms,
          commissionBps: 500,
          termsSnapshot: {
            agreementId: agreement.id, reference: agreement.reference, partnerId: agreement.partnerId,
            beneficiary: { identityRevisionId: beneficiary.id, revision: beneficiary.revision,
              beneficiaryType: beneficiary.beneficiaryType, legalName: beneficiary.legalName,
              registrationType: beneficiary.registrationType, registrationReference: beneficiary.registrationReference,
              verificationEvidenceReference: beneficiary.verificationEvidenceReference, verifiedAt: beneficiary.verifiedAt.toISOString() },
            currency: agreement.currency.toUpperCase(), effectiveFrom: agreement.effectiveFrom.toISOString(),
            effectiveUntil: agreement.effectiveUntil?.toISOString() ?? null,
            volumeCommitment: agreement.volumeCommitment, serviceStandards: agreement.serviceStandards,
            custodyClaimsTerms: agreement.custodyClaimsTerms, commissionBps: 500,
          },
          approvedByUserId: actorUserId, approvedAt: now,
        } });
        await audit(tx, { actorUserId, entityType: "PARTNER_AGREEMENT", entityId: agreement.id, action: "PARTNER_AGREEMENT_ACTIVATED", reason, before: { status: agreement.status }, after: { status: updated.status, approvedAt: now.toISOString(), revisionId: revision.id, revision: revision.version, beneficiaryIdentityRevisionId: beneficiary.id, commissionBps: 500 } });
        return { agreement: updated, revision };
      });
    },
    async setAgreementStatus({ agreementId, status, actorUserId, reason }) {
      return serializableTransaction(prismaClient, async tx => {
        const current = await tx.partnerAgreement.findUnique({ where: { id: agreementId } });
        if (!current) return { notFound: true };
        if (["TERMINATED", "EXPIRED"].includes(current.status)) return { blocker: "AGREEMENT_TERMINAL" };
        if (status === "ACTIVE") return { blocker: "USE_ACTIVATION_ENDPOINT" };
        if (["SUSPENDED", "TERMINATED", "EXPIRED"].includes(status) && current.status === "ACTIVE") {
          const activeAssignments = await tx.partnerDeliveryAssignment.count({
            where: { agreementId, status: { in: ["ASSIGNED", "ACCEPTED", "IN_TRANSIT"] } },
          });
          if (activeAssignments) return { blocker: "AGREEMENT_HAS_ACTIVE_ASSIGNMENTS" };
        }
        const updated = await tx.partnerAgreement.update({ where: { id: agreementId }, data: { status } });
        await audit(tx, { actorUserId, entityType: "PARTNER_AGREEMENT", entityId: agreementId, action: "PARTNER_AGREEMENT_STATUS_UPDATED", reason, before: { status: current.status }, after: { status: updated.status } });
        return { agreement: updated };
      });
    },
    async createRateCard({ agreementId, input, actorUserId }) {
      return parentRowLockedTransaction(prismaClient, async tx => {
        // Serialize version allocation on the parent agreement row. The unique
        // (agreementId, version) index remains the final integrity barrier.
        await tx.$queryRaw`SELECT "id" FROM "partner_agreements" WHERE "id" = ${agreementId} FOR UPDATE`;
        const agreement = await tx.partnerAgreement.findUnique({ where: { id: agreementId } });
        if (!agreement) return { notFound: true };
        if (!["DRAFT", "ACTIVE"].includes(agreement.status)) return { blocker: "AGREEMENT_NOT_EDITABLE" };
        const latest = await tx.partnerRateCard.findFirst({ where: { agreementId }, orderBy: { version: "desc" }, select: { version: true } });
        const card = await tx.partnerRateCard.create({ data: {
          agreementId, version: (latest?.version ?? 0) + 1,
          currency: input.currency.toUpperCase(), effectiveFrom: input.effectiveFrom,
          effectiveUntil: input.effectiveUntil, status: "DRAFT",
        } });
        await audit(tx, { actorUserId, entityType: "PARTNER_RATE_CARD", entityId: card.id, action: "PARTNER_RATE_CARD_CREATED", after: { agreementId, version: card.version, status: card.status } });
        return { rateCard: card };
      });
    },
    async createRate({ rateCardId, input, actorUserId }) {
      return serializableTransaction(prismaClient, async tx => {
        const card = await tx.partnerRateCard.findUnique({ where: { id: rateCardId } });
        if (!card) return { notFound: true };
        if (card.status !== "DRAFT") return { blocker: "RATE_CARD_NOT_DRAFT" };
        if (input.geographicCorridorId) {
          const corridor = await tx.geographicCorridor.findUnique({
            where: { id: input.geographicCorridorId },
            select: { id: true, serviceType: true },
          });
          if (!corridor || corridor.serviceType !== "PARCEL_DELIVERY" || input.serviceType !== "PARCEL_DELIVERY") {
            return { blocker: "CANONICAL_CORRIDOR_INVALID" };
          }
        } else {
          const zones = await tx.serviceZone.findMany({ where: { id: { in: [input.originServiceZoneId, input.destinationServiceZoneId] }, isActive: true }, select: { id: true } });
          if (new Set(zones.map(zone => zone.id)).size !== 2) return { blocker: "SERVICE_ZONE_INACTIVE" };
        }
        const rate = await tx.partnerRate.create({ data: { rateCardId, ...input, transportChargeMinor: BigInt(input.transportChargeMinor) } });
        await audit(tx, { actorUserId, entityType: "PARTNER_RATE_CARD", entityId: rateCardId, action: "PARTNER_RATE_ADDED", after: { rateId: rate.id, geographicCorridorId: rate.geographicCorridorId, originServiceZoneId: rate.originServiceZoneId, destinationServiceZoneId: rate.destinationServiceZoneId, transportChargeMinor: rate.transportChargeMinor.toString() } });
        return { rate };
      });
    },
    async publishRateCard({ rateCardId, actorUserId, reason }) {
      return serializableTransaction(prismaClient, async tx => {
        const now = clock();
        const card = await tx.partnerRateCard.findUnique({ where: { id: rateCardId }, include: { agreement: { include: { partner: true } }, rates: { where: { isActive: true } } } });
        if (!card) return { notFound: true };
        const blocker = rateCardPublishBlocker(card, now);
        if (blocker) return { blocker };
        const previousCards = await tx.partnerRateCard.findMany({
          where: { agreementId: card.agreementId, status: "ACTIVE", id: { not: card.id } },
          select: { id: true, status: true, version: true },
        });
        if (previousCards.length) {
          await tx.partnerRateCard.updateMany({
            where: { id: { in: previousCards.map(previous => previous.id) } },
            data: { status: "RETIRED" },
          });
          for (const previous of previousCards) {
            await audit(tx, {
              actorUserId, entityType: "PARTNER_RATE_CARD", entityId: previous.id,
              action: "PARTNER_RATE_CARD_RETIRED_BY_NEW_VERSION", reason,
              before: { status: previous.status, version: previous.version },
              after: { status: "RETIRED", version: previous.version, replacementRateCardId: card.id },
            });
          }
        }
        const published = await tx.partnerRateCard.update({ where: { id: card.id }, data: { status: "ACTIVE", publishedAt: now }, select: {
          id: true, agreementId: true, version: true, status: true, currency: true,
          effectiveFrom: true, effectiveUntil: true, publishedAt: true, updatedAt: true,
        } });
        await audit(tx, { actorUserId, entityType: "PARTNER_RATE_CARD", entityId: card.id, action: "PARTNER_RATE_CARD_PUBLISHED", reason, before: { status: card.status }, after: { status: published.status, publishedAt: now.toISOString(), version: published.version } });
        return { rateCard: published };
      });
    },
    async listAgreements({ partnerId, page = 1, limit = 20, search, status } = {}) {
      const partner = await prismaClient.transportPartner.findUnique({ where: { id: partnerId }, select: { id: true } });
      if (!partner) return { notFound: true };
      const where = {
        ...(status ? { status } : {}),
        ...(search ? { reference: { contains: search, mode: "insensitive" } } : {}),
      };
      const [items, total] = await Promise.all([
        repository.listAgreements({ partnerId, where, skip: (page - 1) * limit, take: limit }),
        repository.countAgreements({ partnerId, where }),
      ]);
      return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    },
    async getAgreement({ agreementId }) {
      const agreement = await repository.findAgreementAdmin(agreementId);
      return agreement ? { agreement } : { notFound: true };
    },
    async listRateCards({ agreementId, page = 1, limit = 20, status } = {}) {
      const agreement = await prismaClient.partnerAgreement.findUnique({ where: { id: agreementId }, select: { id: true } });
      if (!agreement) return { notFound: true };
      const where = status ? { status } : {};
      const [items, total] = await Promise.all([
        repository.listRateCards({ agreementId, where, skip: (page - 1) * limit, take: limit }),
        repository.countRateCards({ agreementId, where }),
      ]);
      return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    },
    async getRateCard({ rateCardId }) {
      const rateCard = await repository.findRateCardAdmin(rateCardId);
      if (!rateCard) return { notFound: true };
      return { rateCard: {
        ...rateCard,
        rates: rateCard.rates.map(rate => ({ ...rate, transportChargeMinor: rate.transportChargeMinor.toString() })),
      } };
    },
  };
}
