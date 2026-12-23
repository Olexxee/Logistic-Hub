import { z } from "zod";

const hubPointQueryFields = {
  countryCode: z.string().trim().regex(/^[A-Z]{2}$/).default("NG"),
  stateCode: z.string().trim().regex(/^NG-[A-Z]{2}$/).optional(),
  lgaName: z.string().trim().min(1).max(100).optional(),
  includeLocationLga: z.preprocess(
    value => value === "true" ? true : value === "false" ? false : value,
    z.boolean().default(false),
  ),
  addressStateId: z.string().trim().min(1).max(128).optional(),
  addressLgaId: z.string().trim().min(1).max(128).optional(),
  serviceZoneId: z.string().trim().min(1).max(128).optional(),
  q: z.string().trim().min(1).max(120).optional(),
  latitude: z.coerce.number().finite().min(-90).max(90).optional(),
  longitude: z.coerce.number().finite().min(-180).max(180).optional(),
  radiusMeters: z.coerce.number().int().min(1).max(50000).optional(),
  mode: z.enum(["NEARBY", "SERVICEABLE"]).optional(),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
};

const hubPointQueryObject = z.object(hubPointQueryFields).strict();

export const listHubPointsQuerySchema = hubPointQueryObject.superRefine((query, context) => {
  const hasLatitude = query.latitude !== undefined;
  const hasLongitude = query.longitude !== undefined;
  if (hasLatitude !== hasLongitude) {
    context.addIssue({
      code: "custom",
      message: "Latitude and longitude must be supplied together.",
      path: [hasLatitude ? "longitude" : "latitude"],
    });
  }
  if (query.mode === "SERVICEABLE" && !(hasLatitude && hasLongitude)) {
    context.addIssue({
      code: "custom",
      message: "Address-specific hub eligibility requires both latitude and longitude.",
      path: ["latitude"],
    });
  }
  if (query.mode === "SERVICEABLE" && query.countryCode !== "NG") {
    context.addIssue({
      code: "custom",
      message: "Address-specific hub eligibility is currently supported only for Nigeria.",
      path: ["countryCode"],
    });
  }
  const hasAddressStateId = query.addressStateId !== undefined;
  const hasAddressLgaId = query.addressLgaId !== undefined;
  if (hasAddressStateId !== hasAddressLgaId) {
    context.addIssue({
      code: "custom",
      message: "Address State and LGA IDs must be supplied together.",
      path: [hasAddressStateId ? "addressLgaId" : "addressStateId"],
    });
  }
  if ((hasAddressStateId || hasAddressLgaId) && query.mode !== "SERVICEABLE") {
    context.addIssue({
      code: "custom",
      message: "Canonical address identity is only valid for SERVICEABLE hub discovery.",
      path: ["mode"],
    });
  }
  if (query.radiusMeters !== undefined && !(hasLatitude && hasLongitude)) {
    context.addIssue({
      code: "custom",
      message: "A radius requires both latitude and longitude.",
      path: ["radiusMeters"],
    });
  }
  if (!hasLatitude && query.cursor && query.cursor.length > 128) {
    context.addIssue({
      code: "custom",
      message: "The alphabetical hub cursor is invalid.",
      path: ["cursor"],
    });
  }
  if (hasLatitude && hasLongitude && query.cursor) {
    try {
      const cursor = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
      if (cursor?.v !== 1 || typeof cursor.searchKey !== "string" ||
          !Number.isFinite(cursor.distanceMeters) || typeof cursor.id !== "string" || !cursor.id) {
        throw new Error("Invalid cursor");
      }
    } catch {
      context.addIssue({
        code: "custom",
        message: "The nearby cursor is invalid. Restart the search.",
        path: ["cursor"],
      });
    }
  }
});

// The legacy operational directory remains alphabetical and does not accept nearby-search parameters.
export const listOperationalHubPointsQuerySchema = hubPointQueryObject.omit({
  latitude: true,
  longitude: true,
  radiusMeters: true,
  mode: true,
  addressStateId: true,
  addressLgaId: true,
}).extend({
  cursor: z.string().trim().min(1).max(128).optional(),
}).strict();
