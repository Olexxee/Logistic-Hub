CREATE TYPE "PartnerBeneficiaryType" AS ENUM ('REGISTERED_ENTITY', 'INDIVIDUAL');

CREATE TABLE "partner_beneficiary_identity_revisions" (
  "id" TEXT NOT NULL,
  "partnerId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "beneficiaryType" "PartnerBeneficiaryType" NOT NULL,
  "legalName" TEXT NOT NULL,
  "registrationType" TEXT,
  "registrationReference" TEXT,
  "verificationEvidenceReference" TEXT NOT NULL,
  "verifiedByUserId" TEXT NOT NULL,
  "verifiedAt" TIMESTAMP(3) NOT NULL,
  "effectiveFrom" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_beneficiary_identity_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_beneficiary_identity_registered_details_check"
    CHECK ("beneficiaryType" <> 'REGISTERED_ENTITY' OR
      ("registrationType" IS NOT NULL AND length(trim("registrationType")) > 0
       AND "registrationReference" IS NOT NULL AND length(trim("registrationReference")) > 0)),
  CONSTRAINT "partner_beneficiary_identity_legal_name_check" CHECK (length(trim("legalName")) > 1),
  CONSTRAINT "partner_beneficiary_identity_evidence_reference_check" CHECK (length(trim("verificationEvidenceReference")) > 2)
);

CREATE TABLE "partner_agreement_revisions" (
  "id" TEXT NOT NULL,
  "agreementId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "partnerId" TEXT NOT NULL,
  "beneficiaryIdentityRevisionId" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "effectiveFrom" TIMESTAMP(3) NOT NULL,
  "effectiveUntil" TIMESTAMP(3),
  "volumeCommitment" JSONB,
  "serviceStandards" JSONB,
  "custodyClaimsTerms" JSONB,
  "commissionBps" INTEGER NOT NULL DEFAULT 500,
  "termsSnapshot" JSONB NOT NULL,
  "approvedByUserId" TEXT NOT NULL,
  "approvedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_agreement_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_agreement_revisions_commission_bps_check" CHECK ("commissionBps" = 500),
  CONSTRAINT "partner_agreement_revisions_effective_window_check"
    CHECK ("effectiveUntil" IS NULL OR "effectiveUntil" > "effectiveFrom")
);

CREATE UNIQUE INDEX "partner_beneficiary_identity_revisions_partnerId_revision_key"
  ON "partner_beneficiary_identity_revisions"("partnerId", "revision");
CREATE INDEX "partner_beneficiary_identity_revisions_partnerId_effectiveF_idx"
  ON "partner_beneficiary_identity_revisions"("partnerId", "effectiveFrom", "revision");
CREATE UNIQUE INDEX "partner_agreement_revisions_agreementId_version_key"
  ON "partner_agreement_revisions"("agreementId", "version");
CREATE INDEX "partner_agreement_revisions_partnerId_effectiveFrom_effecti_idx"
  ON "partner_agreement_revisions"("partnerId", "effectiveFrom", "effectiveUntil");

ALTER TABLE "partner_beneficiary_identity_revisions"
  ADD CONSTRAINT "partner_beneficiary_identity_revisions_partnerId_fkey"
  FOREIGN KEY ("partnerId") REFERENCES "transport_partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "partner_beneficiary_identity_revisions_verifiedByUserId_fkey"
  FOREIGN KEY ("verifiedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "partner_agreement_revisions"
  ADD CONSTRAINT "partner_agreement_revisions_agreementId_fkey"
  FOREIGN KEY ("agreementId") REFERENCES "partner_agreements"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "partner_agreement_revisions_partnerId_fkey"
  FOREIGN KEY ("partnerId") REFERENCES "transport_partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "partner_agreement_revisions_beneficiaryIdentityRevisionId_fkey"
  FOREIGN KEY ("beneficiaryIdentityRevisionId") REFERENCES "partner_beneficiary_identity_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "partner_agreement_revisions_approvedByUserId_fkey"
  FOREIGN KEY ("approvedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION validate_partner_beneficiary_identity_revision() RETURNS trigger AS $fn$
DECLARE
  partner_status "PartnerStatus";
  verification_status "VerificationStatus";
BEGIN
  SELECT "status", "verificationStatus"
    INTO partner_status, verification_status
    FROM "transport_partners"
    WHERE "id" = NEW."partnerId"
    FOR SHARE;

  IF partner_status IS DISTINCT FROM 'ACTIVE' OR verification_status IS DISTINCT FROM 'VERIFIED' THEN
    RAISE EXCEPTION 'Beneficiary identity revisions require an active verified partner'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."effectiveFrom" <> NEW."verifiedAt" THEN
    RAISE EXCEPTION 'Beneficiary identity effective time must equal its verification time'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;

CREATE TRIGGER "partner_beneficiary_identity_revisions_verified_partner"
  BEFORE INSERT ON "partner_beneficiary_identity_revisions"
  FOR EACH ROW EXECUTE FUNCTION validate_partner_beneficiary_identity_revision();

CREATE FUNCTION validate_partner_agreement_revision_insert() RETURNS trigger AS $fn$
DECLARE
  agreement_row RECORD;
  identity_row RECORD;
BEGIN
  SELECT "partnerId", "status", "approvedAt", "reference", "currency",
         "effectiveFrom", "effectiveUntil", "volumeCommitment",
         "serviceStandards", "custodyClaimsTerms"
    INTO agreement_row
    FROM "partner_agreements"
    WHERE "id" = NEW."agreementId"
    FOR SHARE;

  SELECT "partnerId", "effectiveFrom"
    INTO identity_row
    FROM "partner_beneficiary_identity_revisions"
    WHERE "id" = NEW."beneficiaryIdentityRevisionId"
    FOR SHARE;

  IF agreement_row."partnerId" IS DISTINCT FROM NEW."partnerId"
    OR identity_row."partnerId" IS DISTINCT FROM NEW."partnerId" THEN
    RAISE EXCEPTION 'Agreement revision, partner and beneficiary identity must belong to the same partner'
      USING ERRCODE = 'check_violation';
  END IF;

  IF agreement_row."status" IS DISTINCT FROM 'ACTIVE'
    OR agreement_row."approvedAt" IS DISTINCT FROM NEW."approvedAt"
    OR identity_row."effectiveFrom" > NEW."approvedAt" THEN
    RAISE EXCEPTION 'Agreement revision requires an active agreement and effective verified beneficiary'
      USING ERRCODE = 'check_violation';
  END IF;

  IF agreement_row."reference" IS DISTINCT FROM NEW."reference"
    OR agreement_row."currency" IS DISTINCT FROM NEW."currency"
    OR agreement_row."effectiveFrom" IS DISTINCT FROM NEW."effectiveFrom"
    OR agreement_row."effectiveUntil" IS DISTINCT FROM NEW."effectiveUntil"
    OR COALESCE(agreement_row."volumeCommitment", 'null'::jsonb) IS DISTINCT FROM COALESCE(NEW."volumeCommitment", 'null'::jsonb)
    OR COALESCE(agreement_row."serviceStandards", 'null'::jsonb) IS DISTINCT FROM COALESCE(NEW."serviceStandards", 'null'::jsonb)
    OR COALESCE(agreement_row."custodyClaimsTerms", 'null'::jsonb) IS DISTINCT FROM COALESCE(NEW."custodyClaimsTerms", 'null'::jsonb) THEN
    RAISE EXCEPTION 'Agreement revision must snapshot the approved agreement terms exactly'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;

CREATE TRIGGER "partner_agreement_revisions_approved_snapshot"
  BEFORE INSERT ON "partner_agreement_revisions"
  FOR EACH ROW EXECUTE FUNCTION validate_partner_agreement_revision_insert();

CREATE FUNCTION prevent_partner_snapshot_mutation() RETURNS trigger AS $fn$
BEGIN
  RAISE EXCEPTION 'Verified beneficiary and approved agreement revisions are immutable'
    USING ERRCODE = 'check_violation';
END;
$fn$ LANGUAGE plpgsql;

CREATE TRIGGER "partner_beneficiary_identity_revisions_immutable"
  BEFORE UPDATE OR DELETE ON "partner_beneficiary_identity_revisions"
  FOR EACH ROW EXECUTE FUNCTION prevent_partner_snapshot_mutation();

CREATE TRIGGER "partner_agreement_revisions_immutable"
  BEFORE UPDATE OR DELETE ON "partner_agreement_revisions"
  FOR EACH ROW EXECUTE FUNCTION prevent_partner_snapshot_mutation();
