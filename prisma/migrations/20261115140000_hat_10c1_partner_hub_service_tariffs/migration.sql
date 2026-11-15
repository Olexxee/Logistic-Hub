CREATE TYPE "PartnerHubServiceRateCardStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED');
CREATE TYPE "PartnerHubServiceCategory" AS ENUM ('RECEIVING', 'CUSTODY', 'DRIVER_ASSIGNMENT');
CREATE TYPE "PartnerHubServiceUnit" AS ENUM ('PER_ACCEPTED_PACKAGE', 'PER_CUSTODY_INTERVAL_PACKAGE', 'PER_QUALIFYING_ASSIGNMENT');

CREATE TABLE "partner_hub_service_rate_cards" (
  "id" TEXT NOT NULL,
  "agreementId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "PartnerHubServiceRateCardStatus" NOT NULL DEFAULT 'DRAFT',
  "currency" TEXT NOT NULL DEFAULT 'NGN',
  "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "effectiveUntil" TIMESTAMP(3),
  "publishedAt" TIMESTAMP(3),
  "retiredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "partner_hub_service_rate_cards_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "partner_hub_service_rates" (
  "id" TEXT NOT NULL,
  "rateCardId" TEXT NOT NULL,
  "serviceCategory" "PartnerHubServiceCategory" NOT NULL,
  "serviceUnit" "PartnerHubServiceUnit" NOT NULL,
  "unitAmountMinor" BIGINT NOT NULL,
  "hubPointId" TEXT,
  "packageCategory" TEXT,
  "minWeightGrams" INTEGER,
  "maxWeightGrams" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_hub_service_rates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_hub_service_rates_positive_amount_check" CHECK ("unitAmountMinor" > 0),
  CONSTRAINT "partner_hub_service_rates_weight_range_check" CHECK ("minWeightGrams" IS NULL OR "maxWeightGrams" IS NULL OR "maxWeightGrams" >= "minWeightGrams")
);

CREATE UNIQUE INDEX "partner_hub_service_rate_cards_agreementId_version_key"
  ON "partner_hub_service_rate_cards"("agreementId", "version");
CREATE INDEX "partner_hub_service_rate_cards_agreementId_status_effectiveFrom_effectiveUntil_idx"
  ON "partner_hub_service_rate_cards"("agreementId", "status", "effectiveFrom", "effectiveUntil");
CREATE INDEX "partner_hub_service_rates_rateCardId_serviceCategory_serviceUnit_idx"
  ON "partner_hub_service_rates"("rateCardId", "serviceCategory", "serviceUnit");
CREATE INDEX "partner_hub_service_rates_hubPointId_idx"
  ON "partner_hub_service_rates"("hubPointId");

ALTER TABLE "partner_hub_service_rate_cards"
  ADD CONSTRAINT "partner_hub_service_rate_cards_agreementId_fkey"
  FOREIGN KEY ("agreementId") REFERENCES "partner_agreements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "partner_hub_service_rates"
  ADD CONSTRAINT "partner_hub_service_rates_rateCardId_fkey"
  FOREIGN KEY ("rateCardId") REFERENCES "partner_hub_service_rate_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "partner_hub_service_rates"
  ADD CONSTRAINT "partner_hub_service_rates_hubPointId_fkey"
  FOREIGN KEY ("hubPointId") REFERENCES "hub_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Published and retired tariff content is immutable at the database boundary.
CREATE FUNCTION prevent_published_hub_service_rate_mutation() RETURNS trigger AS $$
DECLARE
  card_status "PartnerHubServiceRateCardStatus";
BEGIN
  SELECT "status" INTO card_status
  FROM "partner_hub_service_rate_cards"
  WHERE "id" = COALESCE(NEW."rateCardId", OLD."rateCardId");

  IF card_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'Hub-service rates can only be changed while their card is DRAFT'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "partner_hub_service_rates_draft_only"
  BEFORE INSERT OR UPDATE OR DELETE ON "partner_hub_service_rates"
  FOR EACH ROW EXECUTE FUNCTION prevent_published_hub_service_rate_mutation();

CREATE FUNCTION protect_hub_service_rate_card_publication() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'DRAFT' THEN
    RETURN NEW;
  END IF;

  IF OLD."status" = 'DRAFT' AND NEW."status" = 'ACTIVE'
    AND OLD."agreementId" = NEW."agreementId"
    AND OLD."version" = NEW."version"
    AND OLD."currency" = NEW."currency"
    AND OLD."effectiveFrom" = NEW."effectiveFrom"
    AND OLD."effectiveUntil" IS NOT DISTINCT FROM NEW."effectiveUntil"
    AND OLD."publishedAt" IS NOT DISTINCT FROM NEW."publishedAt"
    AND NEW."publishedAt" IS NOT NULL
    AND OLD."retiredAt" IS NOT DISTINCT FROM NEW."retiredAt" THEN
    RETURN NEW;
  END IF;

  IF OLD."status" = 'ACTIVE' AND NEW."status" = 'RETIRED'
    AND OLD."agreementId" = NEW."agreementId"
    AND OLD."version" = NEW."version"
    AND OLD."currency" = NEW."currency"
    AND OLD."effectiveFrom" = NEW."effectiveFrom"
    AND OLD."effectiveUntil" IS NOT DISTINCT FROM NEW."effectiveUntil"
    AND OLD."publishedAt" IS NOT DISTINCT FROM NEW."publishedAt"
    AND OLD."retiredAt" IS NOT DISTINCT FROM NEW."retiredAt"
    AND NEW."retiredAt" IS NOT NULL THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Published hub-service rate cards are immutable'
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "partner_hub_service_rate_cards_immutable_after_publish"
  BEFORE UPDATE OR DELETE ON "partner_hub_service_rate_cards"
  FOR EACH ROW EXECUTE FUNCTION protect_hub_service_rate_card_publication();
