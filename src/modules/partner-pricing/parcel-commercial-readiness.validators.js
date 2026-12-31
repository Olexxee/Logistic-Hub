import { z } from "zod";

export const commercialReadinessBookingIdSchema = z.string().trim().min(1).max(128);
