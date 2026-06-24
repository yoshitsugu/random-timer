import { describe, expect, it } from "vitest";
import {
  HARD_MIN_NOTIFICATION_GAP_MS,
  PREFERRED_NOTIFICATION_GAP_MS,
  createNotificationOffsets,
  getMaxNotificationCount,
} from "../src/scheduler";

function expectMinimumGap(offsets: number[], gapMs: number): void {
  for (let index = 1; index < offsets.length; index += 1) {
    expect(offsets[index] - offsets[index - 1]).toBeGreaterThanOrEqual(gapMs);
  }
}

describe("getMaxNotificationCount", () => {
  it("counts the first notification plus every possible hard gap", () => {
    expect(getMaxNotificationCount(0, HARD_MIN_NOTIFICATION_GAP_MS)).toBe(1);
    expect(getMaxNotificationCount(HARD_MIN_NOTIFICATION_GAP_MS - 1, HARD_MIN_NOTIFICATION_GAP_MS)).toBe(1);
    expect(getMaxNotificationCount(HARD_MIN_NOTIFICATION_GAP_MS, HARD_MIN_NOTIFICATION_GAP_MS)).toBe(2);
    expect(getMaxNotificationCount(9 * 60 * 1000, HARD_MIN_NOTIFICATION_GAP_MS)).toBe(4);
  });
});

describe("createNotificationOffsets", () => {
  it("uses the preferred 10-minute gap when the window can support it", () => {
    for (let sample = 0; sample < 100; sample += 1) {
      const offsets = createNotificationOffsets(5, 60 * 60 * 1000);

      expect(offsets).toHaveLength(5);
      expectMinimumGap(offsets, PREFERRED_NOTIFICATION_GAP_MS);
    }
  });

  it("falls back to the hard 3-minute gap when 10 minutes is not feasible", () => {
    for (let sample = 0; sample < 100; sample += 1) {
      const offsets = createNotificationOffsets(5, 15 * 60 * 1000);

      expect(offsets).toHaveLength(5);
      expectMinimumGap(offsets, HARD_MIN_NOTIFICATION_GAP_MS);
    }
  });

  it("does not create a schedule when the hard 3-minute gap is impossible", () => {
    expect(createNotificationOffsets(5, 11 * 60 * 1000)).toEqual([]);
  });
});
