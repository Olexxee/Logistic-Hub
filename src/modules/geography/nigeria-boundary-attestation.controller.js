import { z } from "zod";
import { createNigeriaBoundaryAttestationService } from "./nigeria-boundary-attestation.service.js";

const attestSchema = z.object({
  reportSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export function createNigeriaBoundaryAttestationController({ prismaClient }) {
  const service = createNigeriaBoundaryAttestationService({ prismaClient });
  return {
    getOverview: async (_req, res, next) => {
      try {
        return res.status(200).json({ success: true, data: await service.getOverview() });
      } catch (error) {
        return next(error);
      }
    },
    getReport: async (_req, res, next) => {
      try {
        return res.status(200).json({ success: true, data: await service.getReport() });
      } catch (error) {
        return next(error);
      }
    },
    attest: async (req, res, next) => {
      const parsed = attestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "A valid SHA-256 attestation report digest is required.",
            details: parsed.error.issues.map(issue => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        });
      }
      try {
        const result = await service.attest({ actorUserId: req.user.id, reportSha256: parsed.data.reportSha256 });
        return res.status(200).json({ success: true, data: result });
      } catch (error) {
        return next(error);
      }
    },
  };
}
