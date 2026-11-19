export function computeWorkerPollDelayMs({
  hasWork,
  consecutiveFailures,
  activeIntervalMs,
  idleIntervalMs,
  maxFailureDelayMs,
}) {
  if (consecutiveFailures > 0) {
    return Math.min(
      maxFailureDelayMs,
      activeIntervalMs * (2 ** Math.min(consecutiveFailures, 5)),
    );
  }

  return hasWork ? activeIntervalMs : idleIntervalMs;
}
