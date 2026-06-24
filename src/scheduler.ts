export const HARD_MIN_NOTIFICATION_GAP_MS = 3 * 60 * 1000;
export const PREFERRED_NOTIFICATION_GAP_MS = 10 * 60 * 1000;

export function createRandomOffsets(count: number, durationMs: number): number[] {
  return Array.from({ length: count }, () => Math.floor(Math.random() * durationMs)).sort(
    (a, b) => a - b,
  );
}

export function getMaxNotificationCount(durationMs: number, gapMs: number): number {
  return Math.floor(durationMs / gapMs) + 1;
}

export function createSpacedOffsets(count: number, durationMs: number, gapMs: number): number[] {
  const flexibleDurationMs = durationMs - (count - 1) * gapMs;
  return createRandomOffsets(count, flexibleDurationMs).map(
    (offset, index) => offset + index * gapMs,
  );
}

export function createNotificationOffsets(count: number, durationMs: number): number[] {
  if (durationMs >= (count - 1) * PREFERRED_NOTIFICATION_GAP_MS) {
    return createSpacedOffsets(count, durationMs, PREFERRED_NOTIFICATION_GAP_MS);
  }

  if (durationMs >= (count - 1) * HARD_MIN_NOTIFICATION_GAP_MS) {
    return createSpacedOffsets(count, durationMs, HARD_MIN_NOTIFICATION_GAP_MS);
  }

  return [];
}
