CREATE OR REPLACE FUNCTION invalidate_nigeria_boundary_attestation_on_canonical_change()
RETURNS TRIGGER AS $$
DECLARE
  affects_nigeria BOOLEAN := FALSE;
BEGIN
  IF TG_TABLE_NAME = 'countries' THEN
    IF TG_OP = 'INSERT' THEN
      affects_nigeria := NEW."code" = 'NG';
    ELSIF TG_OP = 'DELETE' THEN
      affects_nigeria := OLD."code" = 'NG';
    ELSE
      affects_nigeria := OLD."code" = 'NG' OR NEW."code" = 'NG';
    END IF;
  ELSIF TG_TABLE_NAME = 'states' THEN
    IF TG_OP = 'INSERT' THEN
      SELECT EXISTS (
        SELECT 1 FROM "countries"
        WHERE "id" = NEW."countryId" AND "code" = 'NG'
      ) INTO affects_nigeria;
    ELSIF TG_OP = 'DELETE' THEN
      SELECT EXISTS (
        SELECT 1 FROM "countries"
        WHERE "id" = OLD."countryId" AND "code" = 'NG'
      ) INTO affects_nigeria;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM "countries"
        WHERE "id" IN (OLD."countryId", NEW."countryId") AND "code" = 'NG'
      ) INTO affects_nigeria;
    END IF;
  ELSIF TG_TABLE_NAME = 'lgas' THEN
    IF TG_OP = 'INSERT' THEN
      SELECT EXISTS (
        SELECT 1
        FROM "states" s
        JOIN "countries" c ON c."id" = s."countryId"
        WHERE s."id" = NEW."stateId" AND c."code" = 'NG'
      ) INTO affects_nigeria;
    ELSIF TG_OP = 'DELETE' THEN
      SELECT EXISTS (
        SELECT 1
        FROM "states" s
        JOIN "countries" c ON c."id" = s."countryId"
        WHERE s."id" = OLD."stateId" AND c."code" = 'NG'
      ) INTO affects_nigeria;
    ELSE
      SELECT EXISTS (
        SELECT 1
        FROM "states" s
        JOIN "countries" c ON c."id" = s."countryId"
        WHERE s."id" IN (OLD."stateId", NEW."stateId") AND c."code" = 'NG'
      ) INTO affects_nigeria;
    END IF;
  END IF;

  IF affects_nigeria THEN
    UPDATE "administrative_boundary_datasets"
    SET "verificationStatus" = 'PENDING',
        "verificationReportSha256" = NULL,
        "verifiedAt" = NULL,
        "verifiedByUserId" = NULL,
        "verificationRevision" = "verificationRevision" + 1,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "sourceKey" = 'GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER invalidate_nigeria_boundary_attestation_on_state_change
AFTER INSERT OR UPDATE OR DELETE ON "states"
FOR EACH ROW
EXECUTE FUNCTION invalidate_nigeria_boundary_attestation_on_canonical_change();

CREATE TRIGGER invalidate_nigeria_boundary_attestation_on_lga_change
AFTER INSERT OR UPDATE OR DELETE ON "lgas"
FOR EACH ROW
EXECUTE FUNCTION invalidate_nigeria_boundary_attestation_on_canonical_change();

CREATE TRIGGER invalidate_nigeria_boundary_attestation_on_country_change
AFTER INSERT OR UPDATE OR DELETE ON "countries"
FOR EACH ROW
EXECUTE FUNCTION invalidate_nigeria_boundary_attestation_on_canonical_change();
