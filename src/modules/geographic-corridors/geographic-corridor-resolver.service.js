import { createGeographicCorridorResolverRepository } from "./geographic-corridor-resolver.repository.js";

const RESOLVER_VERSION = 1;
const SUPPORTED_SERVICE_TYPES = new Set(["PARCEL_DELIVERY", "PASSENGER_RIDE", "HUB_POINT", "BUSINESS_LOGISTICS"]);

const isValidId = value => typeof value === "string" && value.trim().length > 0;
const isValidDate = value => value instanceof Date && !Number.isNaN(value.getTime());

function corridorWindowStatus(corridor, now) {
  if (!corridor.isEnabled) return "CORRIDOR_DISABLED";
  if (corridor.startsAt && corridor.startsAt > now) return "CORRIDOR_NOT_YET_EFFECTIVE";
  if (corridor.endsAt && corridor.endsAt <= now) return "CORRIDOR_EXPIRED";
  return "RESOLVED";
}

function corridorSnapshot(corridor) {
  return {
    id: corridor.id,
    serviceType: corridor.serviceType,
    policyVersion: corridor.policyVersion,
    allowsLgaFallback: corridor.allowsLgaFallback,
    startsAt: corridor.startsAt,
    endsAt: corridor.endsAt,
  };
}

function endpointSnapshot({ stateId, lgaId, endpointId }) {
  return { stateId, lgaId, endpointId };
}

function validateInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("A corridor resolution input object is required.");
  }
  for (const field of [
    "originStateId",
    "originLgaId",
    "destinationStateId",
    "destinationLgaId",
    "serviceType",
  ]) {
    if (!isValidId(input[field])) throw new TypeError(`${field} must be a non-empty canonical identifier.`);
  }
  if (!SUPPORTED_SERVICE_TYPES.has(input.serviceType)) throw new TypeError("serviceType must be a supported canonical service type.");
  if (!isValidDate(input.now)) throw new TypeError("A valid transaction assessment timestamp is required.");
  if (input.originLgaId === input.destinationLgaId) {
    throw new TypeError("Origin and destination LGAs must differ.");
  }
}

export function createGeographicCorridorResolver({ tx }) {
  if (!tx) throw new TypeError("A Prisma transaction client is required.");
  const repository = createGeographicCorridorResolverRepository({ prismaClient: tx });

  async function validateEndpointService({ role, stateId, lgaId, serviceType, now }) {
    const state = await repository.findState(stateId);
    if (!state || !state.isActive || !state.country?.isActive) {
      return { status: `${role}_STATE_UNAVAILABLE` };
    }

    const lga = await repository.findLga(lgaId, stateId);
    if (!lga) return { status: `${role}_LGA_INVALID` };

    const memberships = await repository.findEffectiveServiceMemberships(lgaId, stateId, serviceType, now);
    if (memberships.length === 0) {
      return { status: `${role}_SERVICE_UNAVAILABLE` };
    }

    return {
      status: "RESOLVED",
      serviceZoneIds: memberships.map(item => item.serviceZoneId),
    };
  }

  function resolvedResult({ corridor, matchMode, input, originEndpoint, destinationEndpoint, originService, destinationService, now }) {
    return {
      status: "RESOLVED",
      matchMode,
      serviceType: input.serviceType,
      origin: endpointSnapshot({
        stateId: input.originStateId,
        lgaId: input.originLgaId,
        endpointId: originEndpoint.id,
      }),
      destination: endpointSnapshot({
        stateId: input.destinationStateId,
        lgaId: input.destinationLgaId,
        endpointId: destinationEndpoint.id,
      }),
      corridor: corridorSnapshot(corridor),
      endpointServiceAvailability: {
        originServiceZoneIds: originService.serviceZoneIds,
        destinationServiceZoneIds: destinationService.serviceZoneIds,
      },
      resolvedAt: now.toISOString(),
      resolverVersion: RESOLVER_VERSION,
    };
  }

  return {
    async resolve(input) {
      validateInput(input);
      const { now, serviceType, originStateId, originLgaId, destinationStateId, destinationLgaId } = input;

      const originService = await validateEndpointService({
        role: "ORIGIN",
        stateId: originStateId,
        lgaId: originLgaId,
        serviceType,
        now,
      });
      if (originService.status !== "RESOLVED") return originService;

      const destinationService = await validateEndpointService({
        role: "DESTINATION",
        stateId: destinationStateId,
        lgaId: destinationLgaId,
        serviceType,
        now,
      });
      if (destinationService.status !== "RESOLVED") return destinationService;

      const originLgaEndpoint = await repository.findEndpointByCanonicalKey(`LGA:${originLgaId}`);
      const destinationLgaEndpoint = await repository.findEndpointByCanonicalKey(`LGA:${destinationLgaId}`);

      if (originLgaEndpoint && (
        originLgaEndpoint.scope !== "LGA"
        || originLgaEndpoint.stateId !== originStateId
        || originLgaEndpoint.lgaId !== originLgaId
      )) return { status: "ORIGIN_ENDPOINT_IDENTITY_INVALID" };

      if (destinationLgaEndpoint && (
        destinationLgaEndpoint.scope !== "LGA"
        || destinationLgaEndpoint.stateId !== destinationStateId
        || destinationLgaEndpoint.lgaId !== destinationLgaId
      )) return { status: "DESTINATION_ENDPOINT_IDENTITY_INVALID" };

      let exactCorridor = null;
      if (originLgaEndpoint && destinationLgaEndpoint) {
        exactCorridor = await repository.findDirectedCorridor(
          originLgaEndpoint.id,
          destinationLgaEndpoint.id,
          serviceType,
        );
      }

      if (exactCorridor) {
        const windowStatus = corridorWindowStatus(exactCorridor, now);
        if (windowStatus !== "RESOLVED") return { status: windowStatus, matchMode: "EXACT_LGA", corridorId: exactCorridor.id };
        if (
          exactCorridor.originEndpoint.scope !== "LGA"
          || exactCorridor.originEndpoint.stateId !== originStateId
          || exactCorridor.originEndpoint.lgaId !== originLgaId
          || exactCorridor.destinationEndpoint.scope !== "LGA"
          || exactCorridor.destinationEndpoint.stateId !== destinationStateId
          || exactCorridor.destinationEndpoint.lgaId !== destinationLgaId
        ) return { status: "CORRIDOR_ENDPOINT_IDENTITY_INVALID", matchMode: "EXACT_LGA", corridorId: exactCorridor.id };

        return resolvedResult({
          corridor: exactCorridor,
          matchMode: "EXACT_LGA",
          input,
          originEndpoint: originLgaEndpoint,
          destinationEndpoint: destinationLgaEndpoint,
          originService,
          destinationService,
          now,
        });
      }

      if (originStateId === destinationStateId) return { status: "STATE_FALLBACK_NOT_APPLICABLE" };

      const originStateEndpoint = await repository.findEndpointByCanonicalKey(`STATE:${originStateId}`);
      const destinationStateEndpoint = await repository.findEndpointByCanonicalKey(`STATE:${destinationStateId}`);
      if (!originStateEndpoint || !destinationStateEndpoint) return { status: "CORRIDOR_UNAVAILABLE" };

      if (
        originStateEndpoint.scope !== "STATE"
        || originStateEndpoint.stateId !== originStateId
        || originStateEndpoint.lgaId != null
        || destinationStateEndpoint.scope !== "STATE"
        || destinationStateEndpoint.stateId !== destinationStateId
        || destinationStateEndpoint.lgaId != null
      ) return { status: "STATE_ENDPOINT_IDENTITY_INVALID" };

      const stateCorridor = await repository.findDirectedCorridor(
        originStateEndpoint.id,
        destinationStateEndpoint.id,
        serviceType,
      );
      if (!stateCorridor) return { status: "CORRIDOR_UNAVAILABLE" };
      if (!stateCorridor.allowsLgaFallback) {
        return { status: "STATE_FALLBACK_NOT_AUTHORIZED", matchMode: "AUTHORIZED_STATE_FALLBACK", corridorId: stateCorridor.id };
      }

      const windowStatus = corridorWindowStatus(stateCorridor, now);
      if (windowStatus !== "RESOLVED") {
        return { status: windowStatus, matchMode: "AUTHORIZED_STATE_FALLBACK", corridorId: stateCorridor.id };
      }
      if (
        stateCorridor.originEndpoint.scope !== "STATE"
        || stateCorridor.originEndpoint.stateId !== originStateId
        || stateCorridor.originEndpoint.lgaId != null
        || stateCorridor.destinationEndpoint.scope !== "STATE"
        || stateCorridor.destinationEndpoint.stateId !== destinationStateId
        || stateCorridor.destinationEndpoint.lgaId != null
      ) return { status: "CORRIDOR_ENDPOINT_IDENTITY_INVALID", matchMode: "AUTHORIZED_STATE_FALLBACK", corridorId: stateCorridor.id };

      return resolvedResult({
        corridor: stateCorridor,
        matchMode: "AUTHORIZED_STATE_FALLBACK",
        input,
        originEndpoint: originStateEndpoint,
        destinationEndpoint: destinationStateEndpoint,
        originService,
        destinationService,
        now,
      });
    },
  };
}

export async function resolveGeographicCorridor(input) {
  if (!input?.tx) throw new TypeError("A Prisma transaction client is required.");
  const { tx, ...resolutionInput } = input;
  return createGeographicCorridorResolver({ tx }).resolve(resolutionInput);
}
