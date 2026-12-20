-- CreateTable
CREATE TABLE "driver_service_availability" (
    "id" TEXT NOT NULL,
    "driverProfileId" TEXT NOT NULL,
    "serviceType" "ServiceType" NOT NULL,
    "isAvailable" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "driver_service_availability_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "driver_service_availability_driverProfileId_serviceType_key"
ON "driver_service_availability"("driverProfileId", "serviceType");

-- CreateIndex
CREATE INDEX "driver_service_availability_serviceType_isAvailable_idx"
ON "driver_service_availability"("serviceType", "isAvailable");

-- AddForeignKey
ALTER TABLE "driver_service_availability"
ADD CONSTRAINT "driver_service_availability_driverProfileId_fkey"
FOREIGN KEY ("driverProfileId") REFERENCES "driver_profiles"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
