import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { createPublicGeographyService } from "./geography.public.service.js";
import { publicLgasQuerySchema, publicStatesQuerySchema } from "./geography.public.validators.js";

function sendValidationError(res, issues) {
  return res.status(400).json({
    success: false,
    error: {
      code: "VALIDATION_ERROR",
      message: "One or more query parameters are invalid.",
      details: issues.map(({ path, message }) => ({ path: path.join("."), message })),
    },
  });
}

export function createPublicGeographyController({ prismaClient }) {
  const service = createPublicGeographyService({ prismaClient });

  return {
    listStates: asyncWrapper(async (req, res) => {
      const parsed = publicStatesQuerySchema.safeParse(req.query);
      if (!parsed.success) return sendValidationError(res, parsed.error.issues);
      const items = await service.listStates(parsed.data);
      return res.status(200).json({ success: true, data: { items } });
    }),

    listLgas: asyncWrapper(async (req, res) => {
      const parsed = publicLgasQuerySchema.safeParse(req.query);
      if (!parsed.success) return sendValidationError(res, parsed.error.issues);
      const items = await service.listLgas(parsed.data);
      return res.status(200).json({ success: true, data: { items } });
    }),
  };
}
