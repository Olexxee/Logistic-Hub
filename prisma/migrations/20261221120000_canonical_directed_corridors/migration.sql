-- Canonical endpoints are independent of service-zone polygons and IDs.
-- Endpoint identity is stable and unique: STATE:<stateId> or LGA:<lgaId>.
CREATE TYPE "GeographicEndpointScope" AS ENUM ('STATE', 'LGA');

CREATE TABLE "geographic_endpoints" (
    "id" TEXT NOT NULL,
    "scope" "GeographicEndpointScope" NOT NULL,
    "stateId" TEXT NOT NULL,
    "lgaId" TEXT,
    "canonicalKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "geographic_endpoints_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "geographic_endpoints_scope_shape_check" CHECK (
      ("scope" = 'STATE' AND "lgaId" IS NULL AND "canonicalKey" = 'STATE:' || "stateId")
      OR
      ("scope" = 'LGA' AND "lgaId" IS NOT NULL AND "canonicalKey" = 'LGA:' || "lgaId")
    ),
    CONSTRAINT "geographic_endpoints_state_fkey"
      FOREIGN KEY ("stateId") REFERENCES "states"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "geographic_endpoints_lga_state_fkey"
      FOREIGN KEY ("lgaId", "stateId") REFERENCES "lgas"("id", "stateId")
      ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "geographic_endpoints_canonicalKey_key"
  ON "geographic_endpoints"("canonicalKey");
CREATE INDEX "geographic_endpoints_state_scope_idx"
  ON "geographic_endpoints"("stateId", "scope");
CREATE INDEX "geographic_endpoints_lga_idx"
  ON "geographic_endpoints"("lgaId");

CREATE TABLE "geographic_corridors" (
    "id" TEXT NOT NULL,
    "originEndpointId" TEXT NOT NULL,
    "destinationEndpointId" TEXT NOT NULL,
    "serviceType" "ServiceType" NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "allowsLgaFallback" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "geographic_corridors_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "geographic_corridors_distinct_endpoints_check"
      CHECK ("originEndpointId" <> "destinationEndpointId"),
    CONSTRAINT "geographic_corridors_effective_window_check"
      CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "endsAt" > "startsAt"),
    CONSTRAINT "geographic_corridors_origin_fkey"
      FOREIGN KEY ("originEndpointId") REFERENCES "geographic_endpoints"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "geographic_corridors_destination_fkey"
      FOREIGN KEY ("destinationEndpointId") REFERENCES "geographic_endpoints"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "geographic_corridors_directed_service_key"
  ON "geographic_corridors"("originEndpointId", "destinationEndpointId", "serviceType");
CREATE INDEX "geographic_corridors_effective_idx"
  ON "geographic_corridors"("serviceType", "isEnabled", "startsAt", "endsAt");
CREATE INDEX "geographic_corridors_destination_lookup_idx"
  ON "geographic_corridors"("destinationEndpointId", "serviceType", "isEnabled");

-- Mixed STATE/LGA endpoint pairs are deliberately unsupported. A corridor
-- may be LGA->LGA or STATE->STATE only. State fallback is only valid for
-- a State-to-State corridor and must be explicitly enabled.
CREATE FUNCTION enforce_geographic_corridor_endpoint_scopes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  origin_scope "GeographicEndpointScope";
  destination_scope "GeographicEndpointScope";
BEGIN
  SELECT "scope" INTO origin_scope
  FROM "geographic_endpoints"
  WHERE "id" = NEW."originEndpointId";

  SELECT "scope" INTO destination_scope
  FROM "geographic_endpoints"
  WHERE "id" = NEW."destinationEndpointId";

  IF origin_scope IS NULL OR destination_scope IS NULL THEN
    RAISE EXCEPTION 'Both geographic corridor endpoints must exist'
      USING ERRCODE = '23503';
  END IF;

  IF origin_scope <> destination_scope THEN
    RAISE EXCEPTION 'Geographic corridors must use matching endpoint scopes'
      USING ERRCODE = '23514';
  END IF;

  IF NEW."allowsLgaFallback" AND origin_scope <> 'STATE' THEN
    RAISE EXCEPTION 'LGA fallback is only valid for State-to-State corridors'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "geographic_corridors_endpoint_scope_guard"
BEFORE INSERT OR UPDATE OF "originEndpointId", "destinationEndpointId", "allowsLgaFallback"
ON "geographic_corridors"
FOR EACH ROW
EXECUTE FUNCTION enforce_geographic_corridor_endpoint_scopes();

-- Canonical endpoint identity is immutable. If administrative identities ever
-- need correction, create an explicit governed correction workflow rather
-- than silently moving historical corridors to another geography.
CREATE FUNCTION prevent_geographic_endpoint_identity_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."scope" IS DISTINCT FROM OLD."scope"
    OR NEW."stateId" IS DISTINCT FROM OLD."stateId"
    OR NEW."lgaId" IS DISTINCT FROM OLD."lgaId"
    OR NEW."canonicalKey" IS DISTINCT FROM OLD."canonicalKey" THEN
    RAISE EXCEPTION 'Canonical geographic endpoint identity is immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "geographic_endpoints_identity_immutable"
BEFORE UPDATE OF "scope", "stateId", "lgaId", "canonicalKey"
ON "geographic_endpoints"
FOR EACH ROW
EXECUTE FUNCTION prevent_geographic_endpoint_identity_mutation();
