import { assessParcelBookingLocations } from "../parcels/parcel-booking-location-assessment.js";
import { createParcelLocationAssessmentRepository } from "../parcels/parcel-location-assessment.repository.js";
import { ConflictError } from "../../shared/http/app-error.js";
import { createGeographicIntelligenceRepository } from "../geography/geographic-intelligence.repository.js";
import { createGeographicIntelligenceService } from "../geography/geographic-intelligence.service.js";

const activeParcelAvailability = (now) => ({
  serviceType: "PARCEL_DELIVERY",
  isEnabled: true,
  AND: [
    { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
    { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
  ],
});

function serializeOperationalHubPoint(point) {
  const hubLocation = point._resolvedHubLocation ?? {};
  return {
    id: point.id,
    name: point.name,
    address: point.address,
    latitude: String(point.latitude),
    longitude: String(point.longitude),
    openingHours: point.openingHours,
    acceptedParcelTypes: point.acceptedParcelTypes,
    hubLocation: {
      stateId: hubLocation.stateId ?? null,
      stateCode: hubLocation.stateCode ?? null,
      stateName: hubLocation.stateName ?? null,
      lgaId: hubLocation.lgaId ?? null,
      lgaName: hubLocation.lgaName ?? null,
      resolutionMethod: hubLocation.resolutionMethod ?? "UNRESOLVED",
    },
    serviceZone: {
      id: point.serviceZone.id,
      code: point.serviceZone.code,
      name: point.serviceZone.name,
      lga: point.serviceZone.lga?.name ?? null,
      state: {
        code: point.serviceZone.state.code,
        name: point.serviceZone.state.name,
        countryCode: point.serviceZone.state.country.code,
        countryName: point.serviceZone.state.country.name,
      },
    },
  };
}

function serializeDiscoverableHubPoint(point) {
  return {
    ...serializeOperationalHubPoint(point),
    publicService: {
      acceptsDropOff: point.publicServices[0].acceptsDropOff,
      supportsCollection: point.publicServices[0].supportsCollection,
      customerInstructions: point.publicServices[0].customerInstructions,
      publicNotice: point.publicServices[0].publicNotice,
    },
  };
}

async function resolveHubLgaMetadata(points, { prismaClient, geographicIntelligence, strict = false } = {}) {
  const unresolved = () => points.map(point => ({ ...point, _resolvedHubLocation: null }));
  if (!points.length) return points;
  if (!prismaClient.lGA?.findMany) {
    if (strict) throw new ConflictError("Hub location LGA filtering is unavailable.", "HUB_LGA_RESOLUTION_UNAVAILABLE");
    return unresolved();
  }
  const locations = points.map(point => ({
    key: `hub_${point.id}`,
    coordinates: { latitude: Number(point.latitude), longitude: Number(point.longitude) },
  }));
  const batch = await geographicIntelligence.resolveCoordinatesBatch({
    locations,
    inputSource: "HUB_LOCATION",
  });
  if (batch.status !== "RESOLVED") {
    if (strict) {
      const failure = batch.failures?.[0] ?? batch;
      throw new ConflictError(
        "Hub coordinates could not be resolved to canonical State/LGA identities for this LGA search.",
        failure.code ?? "HUB_LGA_RESOLUTION_UNAVAILABLE",
      );
    }
    return unresolved();
  }
  const resolvedPoints = points.map(point => batch.points[`hub_${point.id}`]);
  const lgaIds = [...new Set(resolvedPoints.map(point => point.administrative.lgaId))];
  const lgas = await prismaClient.lGA.findMany({
    where: { id: { in: lgaIds } },
    select: {
      id: true,
      name: true,
      state: { select: { id: true, code: true, name: true } },
    },
  });
  const lgaById = new Map(lgas.map(lga => [lga.id, lga]));
  return points.map(point => {
    const resolved = batch.points[`hub_${point.id}`];
    const lga = lgaById.get(resolved.administrative.lgaId);
    return {
      ...point,
      _resolvedHubLocation: {
        stateId: resolved.administrative.stateId,
        stateCode: lga?.state?.code ?? null,
        stateName: lga?.state?.name ?? null,
        lgaId: resolved.administrative.lgaId,
        lgaName: lga?.name ?? null,
        resolutionMethod: resolved.provenance.resolutionMethod,
      },
    };
  });
}

function pageFilteredPoints(points, query, serializer) {
  const cursorIndex = query.cursor ? points.findIndex(point => point.id === query.cursor) : -1;
  const remaining = query.cursor ? points.slice(cursorIndex + 1) : points;
  return pageResult(remaining.slice(0, query.limit + 1), query.limit, serializer);
}

function pagination(query) {
  return {
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  };
}

function pageResult(points, limit, serializer) {
  const hasMore = points.length > limit;
  const page = hasMore ? points.slice(0, limit) : points;
  return {
    data: page.map(serializer),
    nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
  };
}

export function createHubPointsService({ prismaClient, clock = () => new Date(), geographicIntelligence: suppliedGeographicIntelligence } = {}) {
  if (!prismaClient) throw new Error("A Prisma client is required.");
  const geographicIntelligence = suppliedGeographicIntelligence ?? createGeographicIntelligenceService({
    repository: createGeographicIntelligenceRepository({ prismaClient }),
  });

  return {
    // Existing operational directory contract. Do not require customer-facing opt-in here.
    async listActive(query) {
      const now = clock();
      const where = {
        status: "ACTIVE",
        serviceZone: {
          isActive: true,
          state: {
            isActive: true,
            country: { isActive: true, code: query.countryCode },
            ...(query.stateCode ? { code: query.stateCode } : {}),
          },
          availability: { some: activeParcelAvailability(now) },
          ...(query.serviceZoneId ? { id: query.serviceZoneId } : {}),
        },
        ...(query.q ? {
          OR: [
            { name: { contains: query.q, mode: "insensitive" } },
            { address: { contains: query.q, mode: "insensitive" } },
          ],
        } : {}),
      };
      const points = await prismaClient.hubPoint.findMany({
        where,
        include: {
          serviceZone: {
            include: {
              lga: { select: { name: true } },
              state: { include: { country: { select: { code: true, name: true } } } },
            },
          },
        },
        ...(query.lgaName
          ? { orderBy: [{ name: "asc" }, { id: "asc" }] }
          : pagination(query)),
      });
      const enriched = query.lgaName || query.includeLocationLga
        ? await resolveHubLgaMetadata(points, {
            prismaClient, geographicIntelligence, strict: Boolean(query.lgaName),
          })
        : points.map(point => ({ ...point, _resolvedHubLocation: null }));
      if (query.lgaName) {
        const filtered = enriched.filter(point => point._resolvedHubLocation?.lgaName?.toLocaleLowerCase() === query.lgaName.toLocaleLowerCase());
        return pageFilteredPoints(filtered, query, serializeOperationalHubPoint);
      }
      return pageResult(enriched, query.limit, serializeOperationalHubPoint);
    },

    // Customer-facing directory. Public eligibility is intentionally stricter.
    async listDiscoverable(query) {
      const now = clock();
      let resolvedServiceZoneId = query.serviceZoneId;
      if (query.mode === "SERVICEABLE") {
        const assessment = await prismaClient.$transaction(async tx => {
          const db = createParcelLocationAssessmentRepository({ tx });
          return assessParcelBookingLocations({
            db,
            input: {
              pickup: { latitude: query.latitude, longitude: query.longitude },
              destination: { latitude: query.latitude, longitude: query.longitude },
              ...(query.addressStateId && query.addressLgaId ? {
                pickupStateId: query.addressStateId,
                pickupLgaId: query.addressLgaId,
                destinationStateId: query.addressStateId,
                destinationLgaId: query.addressLgaId,
              } : {}),
            },
            now,
          });
        }, { isolationLevel: "Serializable" });
        const actualZoneId = assessment.pickupZone.id;
        if (resolvedServiceZoneId && resolvedServiceZoneId !== actualZoneId) {
          throw new ConflictError(
            "The supplied service-zone filter does not match the zone resolved for this address.",
            "SERVICE_ZONE_RESOLUTION_MISMATCH",
          );
        }
        resolvedServiceZoneId = actualZoneId;
      }
      const where = {
        status: "ACTIVE",
        publicServices: {
          some: {
            serviceType: "PARCEL_DELIVERY",
            isDiscoverable: true,
            OR: [{ acceptsDropOff: true }, { supportsCollection: true }],
            AND: [{
              OR: [
                { unavailableFrom: null },
                { unavailableFrom: { gt: now } },
                { unavailableUntil: { lte: now } },
              ],
            }],
          },
        },
        serviceZone: {
          isActive: true,
          state: {
            isActive: true,
            country: { isActive: true, code: query.countryCode },
            ...(query.stateCode ? { code: query.stateCode } : {}),
          },
          availability: { some: activeParcelAvailability(now) },
          ...(resolvedServiceZoneId ? { id: resolvedServiceZoneId } : {}),
        },
        AND: [
          { OR: [{ partnerId: null }, { partner: { is: { status: "ACTIVE", verificationStatus: "VERIFIED" } } }] },
          ...(query.q ? [{
            OR: [
              { name: { contains: query.q, mode: "insensitive" } },
              { address: { contains: query.q, mode: "insensitive" } },
            ],
          }] : []),
        ],
      };
      const include = {
        publicServices: { where: { serviceType: "PARCEL_DELIVERY", isDiscoverable: true }, take: 1 },
        serviceZone: {
          include: {
            lga: { select: { name: true } },
            state: { include: { country: { select: { code: true, name: true } } } },
          },
        },
      };

      if (query.latitude === undefined) {
        const points = await prismaClient.hubPoint.findMany({
          where,
          include,
          ...(query.lgaName
            ? { orderBy: [{ name: "asc" }, { id: "asc" }] }
            : pagination(query)),
        });
        const enriched = query.lgaName || query.includeLocationLga
          ? await resolveHubLgaMetadata(points, {
              prismaClient, geographicIntelligence, strict: Boolean(query.lgaName),
            })
          : points.map(point => ({ ...point, _resolvedHubLocation: null }));
        if (query.lgaName) {
          const filtered = enriched.filter(point => point._resolvedHubLocation?.lgaName?.toLocaleLowerCase() === query.lgaName.toLocaleLowerCase());
          return pageFilteredPoints(filtered, query, serializeDiscoverableHubPoint);
        }
        return pageResult(enriched, query.limit, serializeDiscoverableHubPoint);
      }

      // Nearby discovery uses PostgreSQL Haversine distance, filtering and ordering
      // before LIMIT. The cursor binds the last exact distance and hub ID.
      const { Prisma } = await import("@prisma/client");
      const radiusMeters = query.radiusMeters ?? 10000;
      const distanceExpression = Prisma.sql`(
        6371000.0 * 2.0 * ASIN(SQRT(LEAST(1.0,
          POWER(SIN(RADIANS(hp.latitude::double precision - ${query.latitude}) / 2.0), 2.0) +
          COS(RADIANS(${query.latitude})) * COS(RADIANS(hp.latitude::double precision)) *
          POWER(SIN(RADIANS(hp.longitude::double precision - ${query.longitude}) / 2.0), 2.0)
        )))
      )`;
      const filters = [
        Prisma.sql`hp.status = 'ACTIVE'`,
        Prisma.sql`ps."isDiscoverable" = TRUE`,
        Prisma.sql`ps."serviceType" = 'PARCEL_DELIVERY'`,
        Prisma.sql`(ps."acceptsDropOff" = TRUE OR ps."supportsCollection" = TRUE)`,
        Prisma.sql`(ps."unavailableFrom" IS NULL OR ps."unavailableFrom" > ${now} OR ps."unavailableUntil" <= ${now})`,
        Prisma.sql`sz."isActive" = TRUE`,
        Prisma.sql`st."isActive" = TRUE`,
        Prisma.sql`co."isActive" = TRUE AND co.code = ${query.countryCode}`,
        Prisma.sql`sa."isEnabled" = TRUE AND sa."serviceType" = 'PARCEL_DELIVERY'`,
        Prisma.sql`(sa."startsAt" IS NULL OR sa."startsAt" <= ${now})`,
        Prisma.sql`(sa."endsAt" IS NULL OR sa."endsAt" >= ${now})`,
        Prisma.sql`(hp."partnerId" IS NULL OR (tp.status = 'ACTIVE' AND tp."verificationStatus" = 'VERIFIED'))`,
        Prisma.sql`${distanceExpression} <= ${radiusMeters}`,
      ];
      if (query.stateCode) filters.push(Prisma.sql`st.code = ${query.stateCode}`);
      if (resolvedServiceZoneId) filters.push(Prisma.sql`sz.id = ${resolvedServiceZoneId}`);
      if (query.q) {
        const pattern = `%${query.q}%`;
        filters.push(Prisma.sql`(hp.name ILIKE ${pattern} OR hp.address ILIKE ${pattern})`);
      }

      const searchKey = JSON.stringify({
        latitude: query.latitude,
        longitude: query.longitude,
        radiusMeters,
        countryCode: query.countryCode,
        stateCode: query.stateCode ?? null,
        serviceZoneId: resolvedServiceZoneId ?? null,
        lgaName: query.lgaName ?? null,
        q: query.q ?? null,
      });
      let cursorDistance = null;
      let cursorId = null;
      if (query.cursor) {
        try {
          const decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
          if (decoded?.v !== 1 || decoded.searchKey !== searchKey || !Number.isFinite(decoded.distanceMeters) ||
              typeof decoded.id !== "string" || !decoded.id) {
            throw new Error("Invalid nearby cursor");
          }
          cursorDistance = decoded.distanceMeters;
          cursorId = decoded.id;
        } catch {
          const error = new Error("The nearby search cursor is invalid. Restart the search.");
          error.statusCode = 400;
          error.code = "VALIDATION_ERROR";
          throw error;
        }
        filters.push(Prisma.sql`(
          ${distanceExpression} > ${cursorDistance} OR
          (${distanceExpression} = ${cursorDistance} AND hp.id > ${cursorId})
        )`);
      }

      const ranked = await prismaClient.$queryRaw(Prisma.sql`
        SELECT hp.id, ${distanceExpression} AS "distanceMeters"
        FROM hub_points hp
        JOIN service_zones sz ON sz.id = hp."serviceZoneId"
        JOIN states st ON st.id = sz."stateId"
        JOIN countries co ON co.id = st."countryId"
        LEFT JOIN transport_partners tp ON tp.id = hp."partnerId"
        JOIN service_availability sa ON sa."serviceZoneId" = sz.id
        JOIN hub_public_services ps ON ps."hubPointId" = hp.id
        WHERE ${Prisma.join(filters, " AND ")}
        ORDER BY "distanceMeters" ASC, hp.id ASC
        LIMIT ${query.lgaName ? 10000 : query.limit + 1}
      `);

      if (!ranked.length) return { data: [], nextCursor: null };
      const allPoints = await prismaClient.hubPoint.findMany({
        where: { ...where, id: { in: ranked.map(item => item.id) } },
        include,
      });
      const enrichedAllPoints = query.lgaName || query.includeLocationLga
        ? await resolveHubLgaMetadata(allPoints, {
            prismaClient, geographicIntelligence, strict: Boolean(query.lgaName),
          })
        : allPoints.map(point => ({ ...point, _resolvedHubLocation: null }));
      const byId = new Map(enrichedAllPoints.map(point => [point.id, point]));
      const eligibleRanks = query.lgaName
        ? ranked.filter(item => byId.get(item.id)?._resolvedHubLocation?.lgaName?.toLocaleLowerCase() === query.lgaName.toLocaleLowerCase())
        : ranked;
      const hasMore = eligibleRanks.length > query.limit;
      const pageRanks = hasMore ? eligibleRanks.slice(0, query.limit) : eligibleRanks;
      if (!pageRanks.length) return { data: [], nextCursor: null };
      const data = pageRanks.flatMap(item => {
        const point = byId.get(item.id);
        return point ? [{
          ...serializeDiscoverableHubPoint(point),
          distanceMeters: Math.round(Number(item.distanceMeters)),
        }] : [];
      });
      const last = pageRanks[pageRanks.length - 1];
      const nextCursor = hasMore ? Buffer.from(JSON.stringify({
        v: 1,
        searchKey,
        distanceMeters: Number(last.distanceMeters),
        id: last.id,
      })).toString("base64url") : null;
      return { data, nextCursor };
    },
  };
}
