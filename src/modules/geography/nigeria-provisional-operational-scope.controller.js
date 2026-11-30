import { createNigeriaProvisionalOperationalScopeService } from "./nigeria-provisional-operational-scope.service.js";
import { nigeriaProvisionalOperationalScopeDisableSchema, nigeriaProvisionalOperationalScopeSchema } from "./nigeria-provisional-operational-scope.validator.js";

export function createNigeriaProvisionalOperationalScopeController({ prismaClient }) {
  const service = createNigeriaProvisionalOperationalScopeService({ prismaClient });
  return {
    disable: async (req, res, next) => {
      const parsed = nigeriaProvisionalOperationalScopeDisableSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "One or more fields are invalid.",
            details: parsed.error.issues.map(issue => ({ path: issue.path.join("."), message: issue.message })),
          },
        });
      }
      try {
        const data = await service.disable({ actorUserId: req.user.id, ...parsed.data });
        return res.status(200).json({ success: true, data });
      } catch (error) {
        return next(error);
      }
    },
    enable: async (req, res, next) => {
      const parsed = nigeriaProvisionalOperationalScopeSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "One or more fields are invalid.",
            details: parsed.error.issues.map(issue => ({ path: issue.path.join("."), message: issue.message })),
          },
        });
      }
      try {
        const { mode, ...input } = parsed.data;
        const data = mode === "REVIEWED"
          ? await service.enableReviewed({ actorUserId: req.user.id, ...input })
          : await service.enable({ actorUserId: req.user.id, ...input });
        return res.status(data.idempotent ? 200 : 201).json({ success: true, data });
      } catch (error) {
        return next(error);
      }
    },
  };
}
