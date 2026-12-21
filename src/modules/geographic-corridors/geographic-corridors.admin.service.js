import { writeOperationalAuditEvent } from "../../shared/audit/operational-audit.js";
import { ConflictError, NotFoundError, ValidationError } from "../../shared/http/app-error.js";
import { createGeographicCorridorsAdminRepository } from "./geographic-corridors.admin.repository.js";

const endpointSnapshot = endpoint => ({
  id: endpoint.id,
  scope: endpoint.scope,
  stateId: endpoint.stateId,
  lgaId: endpoint.lgaId,
  canonicalKey: endpoint.canonicalKey,
  state: endpoint.state,
  lga: endpoint.lga,
});

const dateValue = value => value == null ? null : new Date(value).getTime();

const corridorSnapshot = corridor => ({
  id: corridor.id,
  serviceType: corridor.serviceType,
  isEnabled: corridor.isEnabled,
  startsAt: corridor.startsAt,
  endsAt: corridor.endsAt,
  allowsLgaFallback: corridor.allowsLgaFallback,
  policyVersion: corridor.policyVersion,
  originEndpoint: corridor.originEndpoint ? endpointSnapshot(corridor.originEndpoint) : undefined,
  destinationEndpoint: corridor.destinationEndpoint ? endpointSnapshot(corridor.destinationEndpoint) : undefined,
});

async function withSerializableRetry(prismaClient, callback) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prismaClient.$transaction(callback, { isolationLevel: "Serializable", maxWait: 5000, timeout: 15000 });
    } catch (error) {
      if (error?.code !== "P2034" || attempt >= 2) throw error;
    }
  }
}

export function createGeographicCorridorsAdminService({ prismaClient }) {
  const read = createGeographicCorridorsAdminRepository({ prismaClient });

  async function resolveEndpoint(txRepo, endpoint) {
    const state = await txRepo.findState(endpoint.stateId);
    if (!state) throw new NotFoundError("The selected State was not found.", "GEOGRAPHIC_STATE_NOT_FOUND");

    if (endpoint.scope === "STATE") {
      return txRepo.upsertEndpoint({
        scope: "STATE",
        stateId: endpoint.stateId,
        lgaId: null,
        canonicalKey: `STATE:${endpoint.stateId}`,
      });
    }

    const lga = await txRepo.findLga(endpoint.lgaId, endpoint.stateId);
    if (!lga) throw new ValidationError("The selected LGA does not belong to the supplied State.", [
      { path: "lgaId", message: "Select an LGA that belongs to the supplied State." },
    ]);
    return txRepo.upsertEndpoint({
      scope: "LGA",
      stateId: endpoint.stateId,
      lgaId: endpoint.lgaId,
      canonicalKey: `LGA:${endpoint.lgaId}`,
    });
  }

  return {
    async list(filters = {}) {
      const where = {
        ...(filters.serviceType ? { serviceType: filters.serviceType } : {}),
        ...(filters.isEnabled !== undefined ? { isEnabled: filters.isEnabled } : {}),
        ...(filters.scope ? {
          originEndpoint: { scope: filters.scope },
          destinationEndpoint: { scope: filters.scope },
        } : {}),
        ...(filters.originStateId ? { originEndpoint: { ...(filters.scope ? { scope: filters.scope } : {}), stateId: filters.originStateId } } : {}),
        ...(filters.destinationStateId ? { destinationEndpoint: { ...(filters.scope ? { scope: filters.scope } : {}), stateId: filters.destinationStateId } } : {}),
      };
      const items = await read.listCorridors(where);
      return items.slice(0, filters.limit ?? 100);
    },

    async create(input, actorUserId) {
      try {
        return await withSerializableRetry(prismaClient, async tx => {
          const txRepo = createGeographicCorridorsAdminRepository({ prismaClient: tx });
          const origin = await resolveEndpoint(txRepo, input.origin);
          const destination = await resolveEndpoint(txRepo, input.destination);
          if (origin.id === destination.id) {
            throw new ValidationError("Origin and destination must differ.");
          }
          if (input.allowsLgaFallback && (origin.scope !== "STATE" || destination.scope !== "STATE")) {
            throw new ValidationError("LGA fallback is only valid on State-to-State corridors.");
          }
          const existing = await txRepo.findCorridorByIdentity(origin.id, destination.id, input.serviceType);
          if (existing) throw new ConflictError("This directed corridor already exists for the selected service.", "GEOGRAPHIC_CORRIDOR_EXISTS");

          const corridor = await txRepo.createCorridor({
            originEndpointId: origin.id,
            destinationEndpointId: destination.id,
            serviceType: input.serviceType,
            isEnabled: input.isEnabled,
            startsAt: input.startsAt ?? null,
            endsAt: input.endsAt ?? null,
            allowsLgaFallback: input.allowsLgaFallback,
          });
          await writeOperationalAuditEvent(tx, {
            actorUserId,
            entityType: "GEOGRAPHIC_CORRIDOR",
            entityId: corridor.id,
            action: "GEOGRAPHIC_CORRIDOR_CREATED",
            reason: input.reason,
            after: corridorSnapshot(corridor),
          });
          return corridor;
        });
      } catch (error) {
        if (error?.code === "P2002") {
          throw new ConflictError("This directed corridor already exists for the selected service.", "GEOGRAPHIC_CORRIDOR_EXISTS");
        }
        throw error;
      }
    },

    async updateAvailability(id, input, actorUserId) {
      return withSerializableRetry(prismaClient, async tx => {
        const txRepo = createGeographicCorridorsAdminRepository({ prismaClient: tx });
        const current = await txRepo.findCorridor(id);
        if (!current) throw new NotFoundError("Geographic corridor not found.", "GEOGRAPHIC_CORRIDOR_NOT_FOUND");
        const allowsLgaFallback = input.allowsLgaFallback ?? current.allowsLgaFallback;
        if (allowsLgaFallback && (current.originEndpoint.scope !== "STATE" || current.destinationEndpoint.scope !== "STATE")) {
          throw new ValidationError("LGA fallback is only valid on State-to-State corridors.");
        }
        const policyChanged = input.isEnabled !== current.isEnabled
          || (Object.hasOwn(input, "startsAt") && dateValue(input.startsAt) !== dateValue(current.startsAt))
          || (Object.hasOwn(input, "endsAt") && dateValue(input.endsAt) !== dateValue(current.endsAt))
          || (Object.hasOwn(input, "allowsLgaFallback") && input.allowsLgaFallback !== current.allowsLgaFallback);
        const data = {
          isEnabled: input.isEnabled,
          ...(policyChanged ? { policyVersion: { increment: 1 } } : {}),
          ...(Object.hasOwn(input, "startsAt") ? { startsAt: input.startsAt } : {}),
          ...(Object.hasOwn(input, "endsAt") ? { endsAt: input.endsAt } : {}),
          ...(Object.hasOwn(input, "allowsLgaFallback") ? { allowsLgaFallback: input.allowsLgaFallback } : {}),
        };
        const updated = await txRepo.updateCorridor(id, data);
        await writeOperationalAuditEvent(tx, {
          actorUserId,
          entityType: "GEOGRAPHIC_CORRIDOR",
          entityId: id,
          action: "GEOGRAPHIC_CORRIDOR_AVAILABILITY_UPDATED",
          reason: input.reason,
          before: corridorSnapshot(current),
          after: corridorSnapshot(updated),
        });
        return updated;
      });
    },
  };
}
