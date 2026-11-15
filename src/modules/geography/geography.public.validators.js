import { z } from "zod";

const countryCode = z.string().trim().length(2).regex(/^[A-Z]{2}$/).default("NG");
const stateId = z.string().trim().min(1).max(128);

export const publicStatesQuerySchema = z.object({ countryCode }).strict();
export const publicLgasQuerySchema = z.object({ countryCode, stateId }).strict();
