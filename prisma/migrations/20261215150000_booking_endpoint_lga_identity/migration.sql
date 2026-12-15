-- Persist the canonical administrative identity already resolved during
-- booking assessment. Existing bookings remain nullable for compatibility;
-- new Parcel and Ride booking creation paths populate both endpoint pairs.
ALTER TABLE "parcel_bookings"
  ADD COLUMN "pickupStateId" TEXT,
  ADD COLUMN "pickupLgaId" TEXT,
  ADD COLUMN "destinationStateId" TEXT,
  ADD COLUMN "destinationLgaId" TEXT;

ALTER TABLE "ride_bookings"
  ADD COLUMN "pickupStateId" TEXT,
  ADD COLUMN "pickupLgaId" TEXT,
  ADD COLUMN "destinationStateId" TEXT,
  ADD COLUMN "destinationLgaId" TEXT;

-- A booking endpoint must store both its State and LGA identity or neither.
ALTER TABLE "parcel_bookings"
  ADD CONSTRAINT "parcel_bookings_pickup_geography_pair_check"
    CHECK (("pickupStateId" IS NULL AND "pickupLgaId" IS NULL) OR ("pickupStateId" IS NOT NULL AND "pickupLgaId" IS NOT NULL)),
  ADD CONSTRAINT "parcel_bookings_destination_geography_pair_check"
    CHECK (("destinationStateId" IS NULL AND "destinationLgaId" IS NULL) OR ("destinationStateId" IS NOT NULL AND "destinationLgaId" IS NOT NULL));

ALTER TABLE "ride_bookings"
  ADD CONSTRAINT "ride_bookings_pickup_geography_pair_check"
    CHECK (("pickupStateId" IS NULL AND "pickupLgaId" IS NULL) OR ("pickupStateId" IS NOT NULL AND "pickupLgaId" IS NOT NULL)),
  ADD CONSTRAINT "ride_bookings_destination_geography_pair_check"
    CHECK (("destinationStateId" IS NULL AND "destinationLgaId" IS NULL) OR ("destinationStateId" IS NOT NULL AND "destinationLgaId" IS NOT NULL));

-- Composite foreign keys make it impossible to persist an LGA with the wrong
-- State, even if an application caller supplies inconsistent identifiers.
ALTER TABLE "parcel_bookings"
  ADD CONSTRAINT "parcel_bookings_pickup_lga_state_fkey"
    FOREIGN KEY ("pickupLgaId", "pickupStateId") REFERENCES "lgas"("id", "stateId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "parcel_bookings_destination_lga_state_fkey"
    FOREIGN KEY ("destinationLgaId", "destinationStateId") REFERENCES "lgas"("id", "stateId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ride_bookings"
  ADD CONSTRAINT "ride_bookings_pickup_lga_state_fkey"
    FOREIGN KEY ("pickupLgaId", "pickupStateId") REFERENCES "lgas"("id", "stateId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ride_bookings_destination_lga_state_fkey"
    FOREIGN KEY ("destinationLgaId", "destinationStateId") REFERENCES "lgas"("id", "stateId")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "parcel_bookings_pickup_state_lga_idx"
  ON "parcel_bookings"("pickupStateId", "pickupLgaId");
CREATE INDEX "parcel_bookings_destination_state_lga_idx"
  ON "parcel_bookings"("destinationStateId", "destinationLgaId");
CREATE INDEX "ride_bookings_pickup_state_lga_idx"
  ON "ride_bookings"("pickupStateId", "pickupLgaId");
CREATE INDEX "ride_bookings_destination_state_lga_idx"
  ON "ride_bookings"("destinationStateId", "destinationLgaId");
