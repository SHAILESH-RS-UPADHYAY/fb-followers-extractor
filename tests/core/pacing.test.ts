import { describe, expect, it } from "vitest";
import { getPacingConfig, shouldTakeBatchRest } from "../../packages/core/src/pacing";

describe("pacing presets and cooldown helpers", () => {
  it("returns distinct standard and gentle pacing configurations", () => {
    const standard = getPacingConfig("standard");
    expect(standard.scrollDelayMinMs).toBe(1400);
    expect(standard.scrollDelayMaxMs).toBe(2800);
    expect(standard.restEveryRecords).toBe(0);

    const gentle = getPacingConfig("gentle");
    expect(gentle.scrollDelayMinMs).toBe(4000);
    expect(gentle.scrollDelayMaxMs).toBe(7000);
    expect(gentle.restEveryRecords).toBe(100);
    expect(gentle.restDurationMs).toBe(25000);
    expect(gentle.interTargetDelayMs).toBe(15000);
  });

  it("determines accurately when a periodic batch rest is due", () => {
    expect(shouldTakeBatchRest(99, 0, 100)).toBe(false);
    expect(shouldTakeBatchRest(100, 0, 100)).toBe(true);
    expect(shouldTakeBatchRest(150, 100, 100)).toBe(false);
    expect(shouldTakeBatchRest(205, 100, 100)).toBe(true);
    expect(shouldTakeBatchRest(500, 0, 0)).toBe(false);
  });
});
