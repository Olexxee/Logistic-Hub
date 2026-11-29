/** Service availability windows are half-open: [startsAt, endsAt). */
export function isServiceAvailabilityEffective(value, now) {
  return Boolean(value?.isEnabled
    && (!value.startsAt || new Date(value.startsAt) <= now)
    && (!value.endsAt || new Date(value.endsAt) > now));
}

export function activeServiceAvailabilityWhere(now, serviceType) {
  return {
    ...(serviceType ? { serviceType } : {}),
    isEnabled: true,
    AND: [
      { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
      { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
    ],
  };
}
