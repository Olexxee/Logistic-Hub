import { createNigeriaBoundaryMappingReviewService } from "./nigeria-boundary-mapping-review.service.js";
import { nigeriaBoundaryMappingReviewSchema } from "./nigeria-boundary-mapping-review.validator.js";

export function createNigeriaBoundaryMappingReviewController({ prismaClient }) {
  const service = createNigeriaBoundaryMappingReviewService({ prismaClient });
  return {
    review: async (req, res, next) => {
      const level = String(req.params.level ?? "").toUpperCase();
      if (!["STATE", "LGA"].includes(level)) {
        return res.status(400).json({ success: false, error: { code: "MAPPING_LEVEL_INVALID", message: "Mapping level must be STATE or LGA." } });
      }
      const parsed = nigeriaBoundaryMappingReviewSchema.safeParse(req.body);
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
      if (level === "STATE" && !parsed.data.stateId) {
        return res.status(400).json({ success: false, error: { code: "CANONICAL_STATE_ID_REQUIRED", message: "A canonical State target is required." } });
      }
      if (level === "LGA" && !parsed.data.lgaId) {
        return res.status(400).json({ success: false, error: { code: "CANONICAL_LGA_ID_REQUIRED", message: "A canonical LGA target is required." } });
      }
      if (level === "STATE" && parsed.data.lgaId) {
        return res.status(400).json({ success: false, error: { code: "CANONICAL_TARGET_LEVEL_MISMATCH", message: "A State mapping cannot target an LGA." } });
      }
      if (level === "LGA" && parsed.data.stateId) {
        return res.status(400).json({ success: false, error: { code: "CANONICAL_TARGET_LEVEL_MISMATCH", message: "An LGA mapping derives its State from the selected canonical LGA." } });
      }
      try {
        const result = await service.review({ actorUserId: req.user.id, level, input: parsed.data });
        return res.status(200).json({ success: true, data: result });
      } catch (error) {
        return next(error);
      }
    },
  };
}
