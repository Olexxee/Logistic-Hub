export function buildModelOwnershipHotspots(ownershipCandidates) {
  return ownershipCandidates.map(item => {
    const writeUsages = item.nonRepositoryUsages.filter(usage => usage.operation === "WRITE");
    const readUsages = item.nonRepositoryUsages.filter(usage => usage.operation === "READ");
    const writeModules = [...new Set(writeUsages.map(usage => usage.module))].sort();
    const writeLayers = {};
    for (const usage of writeUsages) {
      writeLayers[usage.layer] = (writeLayers[usage.layer] ?? 0) + 1;
    }
    return {
      model: item.model,
      candidateRepositoryModules: item.candidateRepositoryModules,
      nonRepositoryWriteUsageCount: writeUsages.length,
      nonRepositoryWriteOccurrences: writeUsages.reduce((sum, usage) => sum + usage.occurrences, 0),
      nonRepositoryWriteModules: writeModules,
      nonRepositoryWriteModuleCount: writeModules.length,
      nonRepositoryWriteLayers: writeLayers,
      nonRepositoryReadUsageCount: readUsages.length,
    };
  }).filter(item => item.nonRepositoryWriteUsageCount > 0)
    .sort((left, right) =>
      right.nonRepositoryWriteModuleCount - left.nonRepositoryWriteModuleCount
      || right.nonRepositoryWriteUsageCount - left.nonRepositoryWriteUsageCount
      || right.nonRepositoryWriteOccurrences - left.nonRepositoryWriteOccurrences
      || left.model.localeCompare(right.model));
}
