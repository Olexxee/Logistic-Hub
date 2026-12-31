function audit(tx, { actorUserId, entityId, action, reason, before = null, after = null }) {
  return tx.operationalAuditEvent.create({
    data: { actorUserId, entityType: "PRICING_RULE", entityId, action, reason, before, after },
  });
}

function view(rule) {
  return { ...rule, fixedConnectionFeeMinor: rule.fixedConnectionFeeMinor.toString(),
    minimumDriverFareMinor: rule.minimumDriverFareMinor.toString(),
    baseFareMinor: rule.baseFareMinor.toString(), perKmMinor: rule.perKmMinor.toString(),
    perMinuteMinor: rule.perMinuteMinor.toString() };
}

function overlaps(aFrom, aUntil, bFrom, bUntil) {
  return (!aUntil || bFrom < aUntil) && (!bUntil || aFrom < bUntil);
}

async function serializable(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prismaClient.$transaction(callback, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

export function createPricingRuleAdminService({ prismaClient, clock = () => new Date() }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  return {
    async list({ serviceType = "PARCEL_DELIVERY", serviceZoneId, isActive } = {}) {
      const rows = await prismaClient.pricingRule.findMany({
        where: { serviceType, ...(serviceZoneId !== undefined ? { serviceZoneId } : {}),
          ...(typeof isActive === "boolean" ? { isActive } : {}) },
        include: { serviceZone: { select: { id: true, code: true, name: true } } },
        orderBy: [{ serviceZoneId: "asc" }, { version: "desc" }, { createdAt: "desc" }],
      });
      return { items: rows.map(view) };
    },

    async createDraft({ input, actorUserId }) {
      return serializable(prismaClient, async tx => {
        if (input.serviceZoneId) {
          const zone = await tx.serviceZone.findUnique({ where: { id: input.serviceZoneId }, select: { id: true } });
          if (!zone) return { blocker: "SERVICE_ZONE_NOT_FOUND" };
        }
        const latest = await tx.pricingRule.findFirst({
          where: { serviceType: "PARCEL_DELIVERY", currency: input.currency, serviceZoneId: input.serviceZoneId ?? null },
          orderBy: [{ version: "desc" }, { createdAt: "desc" }],
          select: { version: true },
        });
        const rule = await tx.pricingRule.create({ data: {
          serviceType: "PARCEL_DELIVERY", currency: input.currency, serviceZoneId: input.serviceZoneId ?? null,
          fixedConnectionFeeMinor: BigInt(input.fixedConnectionFeeMinor),
          minimumDriverFareMinor: 0n, baseFareMinor: 0n, perKmMinor: 0n, perMinuteMinor: 0n,
          version: (latest?.version ?? 0) + 1, isActive: false,
          effectiveFrom: input.effectiveFrom, effectiveUntil: input.effectiveUntil ?? null,
        } });
        await audit(tx, { actorUserId, entityId: rule.id, action: "PARCEL_CONNECTION_FEE_DRAFT_CREATED",
          reason: input.reason, after: { serviceType: rule.serviceType, serviceZoneId: rule.serviceZoneId,
            currency: rule.currency, fixedConnectionFeeMinor: rule.fixedConnectionFeeMinor.toString(),
            version: rule.version, effectiveFrom: rule.effectiveFrom, effectiveUntil: rule.effectiveUntil } });
        return { rule: view(rule) };
      });
    },

    async updateDraft({ ruleId, input, actorUserId }) {
      return serializable(prismaClient, async tx => {
        const current = await tx.pricingRule.findUnique({ where: { id: ruleId } });
        if (!current) return { notFound: true };
        if (current.isActive) return { blocker: "PUBLISHED_RULE_IMMUTABLE" };
        if (current.serviceType !== "PARCEL_DELIVERY") return { blocker: "UNSUPPORTED_SERVICE_TYPE" };
        const changes = {
          fixedConnectionFeeMinor: BigInt(input.fixedConnectionFeeMinor),
          effectiveFrom: input.effectiveFrom,
          effectiveUntil: input.effectiveUntil ?? null,
        };
        const updated = await tx.pricingRule.update({ where: { id: ruleId }, data: changes });
        await audit(tx, { actorUserId, entityId: ruleId, action: "PARCEL_CONNECTION_FEE_DRAFT_UPDATED",
          reason: input.reason,
          before: { fixedConnectionFeeMinor: current.fixedConnectionFeeMinor.toString(),
            effectiveFrom: current.effectiveFrom, effectiveUntil: current.effectiveUntil },
          after: { fixedConnectionFeeMinor: updated.fixedConnectionFeeMinor.toString(),
            effectiveFrom: updated.effectiveFrom, effectiveUntil: updated.effectiveUntil } });
        return { rule: view(updated) };
      });
    },

    async publish({ ruleId, reason, actorUserId }) {
      return serializable(prismaClient, async tx => {
        const now = clock();
        const current = await tx.pricingRule.findUnique({ where: { id: ruleId } });
        if (!current) return { notFound: true };
        if (current.serviceType !== "PARCEL_DELIVERY") return { blocker: "UNSUPPORTED_SERVICE_TYPE" };
        if (current.isActive) return { rule: view(current), replay: true };
        if (current.effectiveFrom < now) return { blocker: "EFFECTIVE_FROM_IN_PAST" };
        if (current.effectiveUntil && current.effectiveUntil <= current.effectiveFrom) return { blocker: "INVALID_EFFECTIVE_WINDOW" };
        if (current.effectiveUntil && current.effectiveUntil <= now) return { blocker: "OUTSIDE_EFFECTIVE_DATES" };
        const conflicts = await tx.pricingRule.findMany({
          where: { id: { not: ruleId }, serviceType: current.serviceType, currency: current.currency,
            serviceZoneId: current.serviceZoneId, isActive: true,
            effectiveFrom: { lt: current.effectiveUntil ?? new Date("9999-12-31T23:59:59.999Z") },
            OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: current.effectiveFrom } }],
          },
          select: { id: true, effectiveFrom: true, effectiveUntil: true },
        });
        const overlapping = conflicts.filter(item => overlaps(current.effectiveFrom, current.effectiveUntil, item.effectiveFrom, item.effectiveUntil));
        const futureConflict = overlapping.find(item => item.effectiveFrom >= current.effectiveFrom);
        if (futureConflict) return { blocker: "OVERLAPPING_ACTIVE_RULE", conflictingRuleId: futureConflict.id };
        for (const previous of overlapping) {
          // Preserve the published fee and version; only close its validity window
          // at the successor's effective start so a new version can take effect.
          await tx.pricingRule.update({ where: { id: previous.id }, data: { effectiveUntil: current.effectiveFrom } });
          await audit(tx, { actorUserId, entityId: previous.id, action: "PARCEL_CONNECTION_FEE_SUPERSEDED",
            reason, before: { effectiveUntil: previous.effectiveUntil },
            after: { effectiveUntil: current.effectiveFrom, supersededByRuleId: ruleId } });
        }
        const updated = await tx.pricingRule.update({ where: { id: ruleId }, data: { isActive: true } });
        await audit(tx, { actorUserId, entityId: ruleId, action: "PARCEL_CONNECTION_FEE_PUBLISHED",
          reason, before: { isActive: false }, after: { isActive: true, version: updated.version,
            fixedConnectionFeeMinor: updated.fixedConnectionFeeMinor.toString(), publishedAt: now } });
        return { rule: view(updated) };
      });
    },
  };
}
