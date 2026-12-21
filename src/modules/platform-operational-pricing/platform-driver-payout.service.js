import { writeOperationalAuditEvent } from "../../shared/audit/operational-audit.js";
import { ConflictError, NotFoundError } from "../../shared/http/app-error.js";
import { assertLgaParcelServiceable, ensureLgaGeographicEndpoint } from "../geographic-corridors/geographic-endpoint.repository.js";

const view = row => ({ ...row, driverPayoutMinor: row.driverPayoutMinor.toString() });

function overlaps(a, b) {
  const aMax = a.maxWeightGrams ?? Number.MAX_SAFE_INTEGER;
  const bMax = b.maxWeightGrams ?? Number.MAX_SAFE_INTEGER;
  return a.minWeightGrams <= bMax && b.minWeightGrams <= aMax;
}

function scopeOf(rule) {
  return {
    serviceZoneId: rule.serviceZoneId ?? null,
    geographicEndpointId: rule.geographicEndpointId ?? null,
    legType: rule.legType,
    parcelCategory: rule.parcelCategory,
    currency: rule.currency,
  };
}

async function resolvePayoutLocator(tx, input) {
  if (input.stateId || input.lgaId) {
    const endpoint = await ensureLgaGeographicEndpoint(tx, { stateId: input.stateId, lgaId: input.lgaId });
    return { ...input, serviceZoneId: null, geographicEndpointId: endpoint.id };
  }
  const zone = await tx.serviceZone.findUnique({
    where: { id: input.serviceZoneId },
    select: { id: true },
  });
  if (!zone) throw new NotFoundError("Service zone not found.", "SERVICE_ZONE_NOT_FOUND");
  return { ...input, serviceZoneId: zone.id, geographicEndpointId: null };
}

export function createPlatformDriverPayoutService({ prismaClient, clock = () => new Date() }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    async list(filters = {}) {
      const rows = await prismaClient.platformDriverPayoutRule.findMany({
        where: {
          ...(filters.serviceZoneId ? { serviceZoneId: filters.serviceZoneId } : {}),
          ...(filters.stateId || filters.lgaId ? { geographicEndpoint: { is: {
            ...(filters.stateId ? { stateId: filters.stateId } : {}),
            ...(filters.lgaId ? { lgaId: filters.lgaId } : {}),
          } } } : {}),
          ...(filters.legType ? { legType: filters.legType } : {}),
          ...(filters.parcelCategory ? { parcelCategory: filters.parcelCategory } : {}),
          ...(filters.currency ? { currency: filters.currency } : {}),
          ...(filters.status ? { status: filters.status } : {}),
        },
        include: {
          serviceZone: { select: { id: true, code: true, name: true } },
          geographicEndpoint: { select: { id: true, scope: true, canonicalKey: true, state: { select: { id: true, code: true, name: true } }, lga: { select: { id: true, code: true, name: true } } } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      });
      return rows.map(view);
    },

    async create(input, actorUserId) {
      const { reason, ...data } = input;
      return prismaClient.$transaction(async tx => {
        const resolvedData = await resolvePayoutLocator(tx, data);
        const identity = scopeOf(resolvedData);
        const last = await tx.platformDriverPayoutRule.findFirst({
          where: identity,
          orderBy: { version: "desc" },
          select: { version: true },
        });
        const rule = await tx.platformDriverPayoutRule.create({
          data: {
            ...identity,
            minWeightGrams: resolvedData.minWeightGrams,
            maxWeightGrams: resolvedData.maxWeightGrams ?? null,
            driverPayoutMinor: BigInt(resolvedData.driverPayoutMinor),
            effectiveFrom: resolvedData.effectiveFrom,
            effectiveUntil: resolvedData.effectiveUntil ?? null,
            version: (last?.version ?? 0) + 1,
            createdByUserId: actorUserId,
          },
        });
        await writeOperationalAuditEvent(tx, {
          actorUserId,
          entityType: "PLATFORM_DRIVER_PAYOUT_RULE",
          entityId: rule.id,
          action: "PLATFORM_DRIVER_PAYOUT_RULE_CREATED",
          reason,
          after: view(rule),
        });
        return view(rule);
      }, { isolationLevel: "Serializable" });
    },

    async publish(id, actorUserId, reason) {
      return prismaClient.$transaction(async tx => {
        const rule = await tx.platformDriverPayoutRule.findUnique({ where: { id } });
        if (!rule) throw new NotFoundError("Driver payout rule not found.", "PLATFORM_DRIVER_PAYOUT_RULE_NOT_FOUND");
        if (rule.status !== "DRAFT") throw new ConflictError("Only draft driver payout rules can be published.", "PLATFORM_DRIVER_PAYOUT_RULE_NOT_DRAFT");

        const now = clock();
        if (rule.geographicEndpointId) {
          const endpoint = await tx.geographicEndpoint.findUnique({
            where: { id: rule.geographicEndpointId },
            select: { id: true, scope: true, stateId: true, lgaId: true },
          });
          if (!endpoint || endpoint.scope !== "LGA" || !endpoint.lgaId) {
            throw new ConflictError("Canonical driver payout requires an LGA endpoint.", "PLATFORM_DRIVER_PAYOUT_LOCATION_UNAVAILABLE");
          }
          await assertLgaParcelServiceable(tx, {
            stateId: endpoint.stateId, lgaId: endpoint.lgaId, at: now,
            errorCode: "PLATFORM_DRIVER_PAYOUT_LOCATION_UNAVAILABLE",
          });
        }
        if (rule.effectiveFrom > now || (rule.effectiveUntil && rule.effectiveUntil <= now)) {
          throw new ConflictError("Driver payout rule is outside its effective window.", "PLATFORM_DRIVER_PAYOUT_RULE_OUTSIDE_EFFECTIVE_DATES");
        }

        const candidates = await tx.platformDriverPayoutRule.findMany({
          where: {
            id: { not: id },
            ...scopeOf(rule),
            status: "ACTIVE",
            effectiveFrom: { lt: rule.effectiveUntil ?? new Date("9999-12-31T00:00:00.000Z") },
            AND: [{ OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: rule.effectiveFrom } }] }],
          },
        });
        const overlap = candidates.find(candidate => overlaps(rule, candidate));
        if (overlap) {
          throw new ConflictError(
            "An active driver payout rule overlaps this zone, leg type, category, currency, weight range and effective period.",
            "PLATFORM_DRIVER_PAYOUT_RULE_OVERLAP",
          );
        }

        const updated = await tx.platformDriverPayoutRule.update({
          where: { id },
          data: { status: "ACTIVE", publishedAt: now },
        });
        await writeOperationalAuditEvent(tx, {
          actorUserId,
          entityType: "PLATFORM_DRIVER_PAYOUT_RULE",
          entityId: id,
          action: "PLATFORM_DRIVER_PAYOUT_RULE_PUBLISHED",
          reason,
          before: view(rule),
          after: view(updated),
        });
        return view(updated);
      }, { isolationLevel: "Serializable" });
    },

    async retire(id, actorUserId, reason) {
      return prismaClient.$transaction(async tx => {
        const rule = await tx.platformDriverPayoutRule.findUnique({ where: { id } });
        if (!rule) throw new NotFoundError("Driver payout rule not found.", "PLATFORM_DRIVER_PAYOUT_RULE_NOT_FOUND");
        if (rule.status !== "ACTIVE") throw new ConflictError("Only active driver payout rules can be retired.", "PLATFORM_DRIVER_PAYOUT_RULE_NOT_ACTIVE");
        const updated = await tx.platformDriverPayoutRule.update({ where: { id }, data: { status: "RETIRED" } });
        await writeOperationalAuditEvent(tx, {
          actorUserId,
          entityType: "PLATFORM_DRIVER_PAYOUT_RULE",
          entityId: id,
          action: "PLATFORM_DRIVER_PAYOUT_RULE_RETIRED",
          reason,
          before: view(rule),
          after: view(updated),
        });
        return view(updated);
      }, { isolationLevel: "Serializable" });
    },
  };
}
