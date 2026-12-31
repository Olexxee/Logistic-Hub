import { createParcelCommercialReadinessService } from "./parcel-commercial-readiness.service.js";
import { commercialReadinessBookingIdSchema } from "./parcel-commercial-readiness.validators.js";

export function createParcelCommercialReadinessController({ prismaClient, service }) {
  const readinessService = service ?? createParcelCommercialReadinessService({ prismaClient });
  return {
    assessBooking: async (req, res, next) => {
      const parsed = commercialReadinessBookingIdSchema.safeParse(req.params.bookingId);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: {
          code: "VALIDATION_ERROR",
          message: "A valid parcel booking identifier is required.",
          details: parsed.error.issues.map(issue => ({ path: issue.path.join("."), message: issue.message })),
        } });
      }
      try {
        const result = await readinessService.assessBooking({ bookingId: parsed.data });
        if (result.notFound) return res.status(404).json({ success: false, error: {
          code: "NOT_FOUND", message: "Parcel booking not found.",
        } });
        return res.status(200).json({ success: true, data: result });
      } catch (error) { return next(error); }
    },
  };
}
