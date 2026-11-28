import type { PacingConfig, PacingMode } from "./types";

const PACING_CONFIGS: Record<PacingMode, PacingConfig> = {
  standard: {
    mode: "standard",
    scrollDelayMinMs: 1400,
    scrollDelayMaxMs: 2800,
    restEveryRecords: 0,
    restDurationMs: 0,
    interTargetDelayMs: 2000,
  },
  gentle: {
    mode: "gentle",
    scrollDelayMinMs: 4000,
    scrollDelayMaxMs: 7000,
    restEveryRecords: 100,
    restDurationMs: 25000,
    interTargetDelayMs: 15000,
  },
};

/**
 * Returns deterministic scroll/cooldown settings for either Standard or Gentle human-paced extraction.
 */
export function getPacingConfig(mode: PacingMode): PacingConfig {
  return { ...PACING_CONFIGS[mode] };
}

/**
 * Returns true when enough new records have been collected since the last rest interval
 * to trigger a protective cooldown pause.
 */
export function shouldTakeBatchRest(
  totalExtracted: number,
  lastRestAt: number,
  restEveryRecords: number
): boolean {
  if (restEveryRecords <= 0) return false;
  return totalExtracted - lastRestAt >= restEveryRecords;
}
