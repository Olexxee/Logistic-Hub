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
CREATE INDEX "partner_beneficiary_identity_revisions_partnerId_effectiveFrom_revision_idx"
  ON "partner_beneficiary_identity_revisions"("partnerId", "effectiveFrom", "revision");
CREATE UNIQUE INDEX "partner_agreement_revisions_agreementId_version_key"
  ON "partner_agreement_revisions"("agreementId", "version");
CREATE INDEX "partner_agreement_revisions_partnerId_effectiveFrom_effectiveUntil_idx"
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

CREATE FUNCTION prevent_partner_snapshot_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Verified beneficiary and approved agreement revisions are immutable'
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "partner_beneficiary_identity_revisions_immutable"
  BEFORE UPDATE OR DELETE ON "partner_beneficiary_identity_revisions"
  FOR EACH ROW EXECUTE FUNCTION prevent_partner_snapshot_mutation();

CREATE TRIGGER "partner_agreement_revisions_immutable"
  BEFORE UPDATE OR DELETE ON "partner_agreement_revisions"
  FOR EACH ROW EXECUTE FUNCTION prevent_partner_snapshot_mutation();
