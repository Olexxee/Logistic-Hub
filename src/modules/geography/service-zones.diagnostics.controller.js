import { createServiceZonesDiagnosticsService } from "./service-zones.diagnostics.service.js";

export function createServiceZonesDiagnosticsController({ prismaClient }) {
  const service = createServiceZonesDiagnosticsService({ prismaClient });

  return {
    canonicalBoundaries: async (_req, res, next) => {
      try {
        const data = await service.getCanonicalBoundaryDiagnostics();
        return res.status(200).json({ success: true, data });
      } catch (error) {
        return next(error);
      }
    },
  };
}
