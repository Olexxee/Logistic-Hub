import { loadOperationalNigeriaAdministrativeBoundarySnapshot } from "./nigeria-administrative-snapshot.repository.js";

export function createGeographicIntelligenceRepository({ prismaClient }) {
  if (!prismaClient) throw new Error("A Prisma client is required.");

  return {
    findVerifiedNigeriaAdministrativeBoundarySnapshot: () => loadOperationalNigeriaAdministrativeBoundarySnapshot(prismaClient),
  };
}
