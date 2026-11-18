CREATE TYPE "PartnerPublicListingStatus" AS ENUM ('NOT_REQUESTED', 'REQUESTED', 'APPROVED', 'REJECTED', 'WITHDRAWN');

CREATE TABLE "transport_partner_public_profiles" (
  "id" TEXT NOT NULL,
  "partnerId" TEXT NOT NULL,
  "status" "PartnerPublicListingStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
  "displayName" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "logoUrl" TEXT,
  "websiteUrl" TEXT,
  "consentAt" TIMESTAMP(3),
  "requestedByUserId" TEXT,
  "reviewedByUserId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "transport_partner_public_profiles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "transport_partner_public_profiles_partnerId_key" ON "transport_partner_public_profiles"("partnerId");
CREATE INDEX "transport_partner_public_profiles_status_updatedAt_idx" ON "transport_partner_public_profiles"("status", "updatedAt");
ALTER TABLE "transport_partner_public_profiles" ADD CONSTRAINT "transport_partner_public_profiles_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "transport_partners"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "transport_partner_public_profiles" ADD CONSTRAINT "transport_partner_public_profiles_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "transport_partner_public_profiles" ADD CONSTRAINT "transport_partner_public_profiles_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
