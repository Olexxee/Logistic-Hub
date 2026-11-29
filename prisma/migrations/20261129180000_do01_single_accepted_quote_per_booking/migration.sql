DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "shipment_quotes"
    WHERE "status" = 'ACCEPTED'
    GROUP BY "parcelBookingId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot enforce one accepted shipment quote per booking: duplicate accepted quotes already exist.';
  END IF;
END
$$;

CREATE UNIQUE INDEX "shipment_quotes_one_accepted_per_booking_idx"
ON "shipment_quotes"("parcelBookingId")
WHERE "status" = 'ACCEPTED';
