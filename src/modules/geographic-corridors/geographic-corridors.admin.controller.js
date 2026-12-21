import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { ValidationError } from "../../shared/http/app-error.js";
import { createGeographicCorridorsAdminService } from "./geographic-corridors.admin.service.js";
import { corridorAvailabilityUpdateSchema, corridorCreateSchema, corridorIdSchema, corridorListSchema } from "./geographic-corridors.admin.validators.js";

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ValidationError("One or more fields are invalid.", result.error.issues.map(issue => ({
      path: issue.path.join("."),
      message: issue.message,
    })));
  }
  return result.data;
}

export function createGeographicCorridorsAdminController({ prismaClient }) {
  const service = createGeographicCorridorsAdminService({ prismaClient });
  return {
    list: asyncWrapper(async (req, res) => {
      const filters = parse(corridorListSchema, req.query);
      const items = await service.list(filters);
      return res.status(200).json({ success: true, data: { items } });
    }),
    create: asyncWrapper(async (req, res) => {
      const input = parse(corridorCreateSchema, req.body);
      const corridor = await service.create(input, req.user.id);
      return res.status(201).json({ success: true, data: { corridor } });
    }),
    updateAvailability: asyncWrapper(async (req, res) => {
      const { corridorId } = parse(corridorIdSchema, req.params);
      const input = parse(corridorAvailabilityUpdateSchema, req.body);
      const corridor = await service.updateAvailability(corridorId, input, req.user.id);
      return res.status(200).json({ success: true, data: { corridor } });
    }),
  };
}
