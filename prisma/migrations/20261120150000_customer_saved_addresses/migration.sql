CREATE TABLE "customer_saved_addresses" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "label" VARCHAR(50) NOT NULL,
  "formattedAddress" VARCHAR(500) NOT NULL,
  "latitude" DECIMAL(10,7) NOT NULL,
  "longitude" DECIMAL(10,7) NOT NULL,
  "stateId" TEXT,
  "lgaId" TEXT,
  "apartmentOrUnit" VARCHAR(160),
  "floor" VARCHAR(80),
  "deliveryInstructions" VARCHAR(1000),
  "isPreferredPickup" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "customer_saved_addresses_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_saved_addresses_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "customer_saved_addresses_userId_createdAt_idx" ON "customer_saved_addresses"("userId", "createdAt");
CREATE UNIQUE INDEX "customer_saved_addresses_one_preferred_pickup_per_user"
  ON "customer_saved_addresses"("userId") WHERE "isPreferredPickup" = true;
