import { createServiceZonesDiagnosticsRepository } from "./service-zones.diagnostics.repository.js";
import { NIGERIA_GEOGRAPHY_SOURCE } from "../../../seed/nigeria-geography.js";

function countBy(rows, key) {
  return rows.reduce((counts, row) => {
    const value = row[key] ?? "UNSPECIFIED";
    counts[value] = (counts[value] ?? 0) + 1;
    return counts;
  }, {});
}

export function createServiceZonesDiagnosticsService({ prismaClient }) {
  const repository = createServiceZonesDiagnosticsRepository({ prismaClient });

  return {
    async getCanonicalBoundaryDiagnostics() {
      const datasets = await repository.listBoundaryDatasets();
      const zones = await repository.findRelevantZones();
      const latestDataset = datasets[0] ?? null;
      const inventory = latestDataset
        ? await repository.getDatasetInventory(latestDataset.id)
        : null;

      return {
        expectedCanonicalSnapshotKey: `NIGERIA_ADMINISTRATIVE_DIVISIONS:${NIGERIA_GEOGRAPHY_SOURCE.version}`,
        datasets: datasets.map(dataset => ({
          id: dataset.id,
          sourceKey: dataset.sourceKey,
          sourceVersion: dataset.sourceVersion,
          verificationStatus: dataset.verificationStatus,
          verifiedAt: dataset.verifiedAt,
          hasVerificationReportChecksum: Boolean(dataset.verificationReportSha256),
          verificationRevision: dataset.verificationRevision,
          createdAt: dataset.createdAt,
          updatedAt: dataset.updatedAt,
        })),
        latestDatasetInventory: inventory ? {
          featureCount: inventory.features.length,
          featureCountsByLevel: countBy(inventory.features, "level"),
          featureValidationCounts: countBy(inventory.features, "validationStatus"),
          stateMappingCount: inventory.stateMappings.length,
          stateMappingReviewCounts: countBy(inventory.stateMappings, "reviewStatus"),
          stateMappingSnapshotKeys: [...new Set(inventory.stateMappings.map(row => row.canonicalSnapshotKey))],
          lgaMappingCount: inventory.lgaMappings.length,
          lgaMappingReviewCounts: countBy(inventory.lgaMappings, "reviewStatus"),
          lgaMappingSnapshotKeys: [...new Set(inventory.lgaMappings.map(row => row.canonicalSnapshotKey))],
        } : null,
        relevantZones: zones.map(zone => ({
          id: zone.id,
          code: zone.code,
          name: zone.name,
          isActive: zone.isActive,
          state: zone.state,
          lga: zone.lga,
          coverageScope: zone.coverageScope ?? (zone.lgaId ? "SELECTED_LGAS" : "STATE_WIDE"),
          lgaAssociations: (zone.lgaAssociations ?? []).map(item => {
            const lga = item.lga ?? item;
            return {
              id: lga.id ?? item.lgaId,
              code: lga.code ?? null,
              name: lga.name ?? null,
            };
          }),
          hasLgaAssignment: Boolean(zone.lgaId || zone.lgaAssociations?.length),
          parcelAvailability: zone.availability.map(item => ({
            isEnabled: item.isEnabled,
            startsAt: item.startsAt,
            endsAt: item.endsAt,
          })),
        })),
      };
    },
  };
}
