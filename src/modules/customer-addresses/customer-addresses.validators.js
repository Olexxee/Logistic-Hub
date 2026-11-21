import { z } from "zod";
import { ValidationError } from "../../shared/http/app-error.js";

const addressFields = {
  label: z.string().trim().min(1).max(50),
  formattedAddress: z.string().trim().min(3).max(500),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  stateId: z.string().trim().min(1).max(128).optional().nullable(),
  lgaId: z.string().trim().min(1).max(128).optional().nullable(),
  apartmentOrUnit: z.string().trim().max(160).optional().nullable(),
  floor: z.string().trim().max(80).optional().nullable(),
  deliveryInstructions: z.string().trim().max(1000).optional().nullable(),
  isPreferredPickup: z.boolean().optional(),
};

const createSchema = z.object(addressFields).strict();
const updateSchema = z.object(Object.fromEntries(
  Object.entries(addressFields).map(([key, value]) => [key, value.optional()]),
)).strict().refine(value => Object.keys(value).length > 0, "Provide at least one field to update.");
const idSchema = z.string().trim().min(1).max(128);

function validate(schema, source) {
  return (req, _res, next) => {
    const result = schema.safeParse(source === "params" ? req.params : req.body);
    if (!result.success) {
      return next(new ValidationError("Saved address details are invalid.", result.error.issues.map(issue => ({
        field: issue.path.join("."),
        message: issue.message,
      }))));
    }
    if (source === "params") req.validatedParams = result.data;
    else req.validatedBody = result.data;
    return next();
  };
}

export const validateCreateCustomerAddress = validate(createSchema, "body");
export const validateUpdateCustomerAddress = validate(updateSchema, "body");
export const validateCustomerAddressId = validate(z.object({ addressId: idSchema }).strict(), "params");
