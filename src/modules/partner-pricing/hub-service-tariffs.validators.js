import { z } from "zod";

const id = z.string().trim().min(1).max(128);
const dateRange = value => !value.effectiveUntil || value.effectiveUntil > value.effectiveFrom;

export const hubServiceRateCardInputSchema = z.object({
  effectiveFrom: z.coerce.date(),
  effectiveUntil: z.coerce.date().optional(),
}).strict().refine(dateRange, { message: "effectiveUntil must be later than effectiveFrom.", path: ["effectiveUntil"] });

export const hubServiceRateInputSchema = z.object({
  serviceCategory: z.enum(["RECEIVING", "CUSTODY", "DRIVER_ASSIGNMENT"]),
  serviceUnit: z.enum(["PER_ACCEPTED_PACKAGE", "PER_CUSTODY_INTERVAL_PACKAGE", "PER_QUALIFYING_ASSIGNMENT"]),
  unitAmountMinor: z.string().regex(/^[1-9][0-9]{0,14}$/),
  hubPointId: id.optional(),
  packageCategory: z.string().trim().min(2).max(80).optional(),
  minWeightGrams: z.number().int().min(0).max(100000000).optional(),
  maxWeightGrams: z.number().int().min(1).max(100000000).optional(),
}).strict().refine(v => v.maxWeightGrams === undefined || v.minWeightGrams === undefined || v.maxWeightGrams >= v.minWeightGrams, {
  message: "maxWeightGrams must be greater than or equal to minWeightGrams.", path: ["maxWeightGrams"],
});

export const hubServiceRateCardListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["DRAFT", "ACTIVE", "RETIRED"]).optional(),
}).strict();

export const hubServicePublishSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
}).strict();

export const hubServiceRetireSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
}).strict();

export const hubServiceIdSchema = id;
