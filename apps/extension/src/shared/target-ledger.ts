import {
  scrubSensitiveText,
  type BlockReason,
  type NormalizedTarget,
  type RunStatus,
  type TargetLedgerEntry,
  type TargetOutcomeStatus,
} from "@fb-extractor/core";

/** Signals describing whether a detected privacy block is an explicit lock or a soft error. */
export type PrivacySignalKind = "explicit_private" | "soft_unavailable";

/** Header counter and visibility-cap banner signals observed on a target page. */
export interface TargetHeaderSignals {
  reportedTotal: number | null;
  capNotice: string | null;
}

/** Partial per-target lifecycle update applied to a `TargetLedgerEntry`. */
export interface TargetStatusUpdate {
  status: TargetOutcomeStatus;
  extractedUnique?: number;
  blockReason?: BlockReason | null;
  errorMessage?: string | null;
  finishedAt?: string | null;
  startedAt?: string | null;
}

/** Parameters controlling whether a detected gate pauses the batch or safely skips a private target. */
export interface GateTransitionOptions {
  reason: BlockReason;
  privacyKind?: PrivacySignalKind | null;
  autoSkipPrivacy: boolean;
  targetIndex: number;
  totalTargets: number;
}

/** Resolved queue action and per-target ledger status produced by `resolveGateTransition`. */
export interface GateTransitionResult {
  action: "skip_to_next" | "pause_blocked";
  targetStatus: TargetOutcomeStatus;
}

/** Input options for building a race-safe target completion / inter-target cooldown plan. */
export interface StartCooldownPlanOptions {
  runId: string;
  ledger: readonly TargetLedgerEntry[];
  targetIndex: number;
  totalTargets: number;
  finishedStatus: TargetOutcomeStatus;
  finalExtracted: number;
  interTargetDelayMs: number;
  cooldownPrefix?: string;
  finishedAt?: string;
  token?: string;
  blockReason?: BlockReason | null;
  errorMessage?: string | null;
}

/** Deterministic state transition produced when a target ends or skips. */
export type CooldownTransitionPlan =
  | {
      kind: "completed";
      runId: string;
      nextIndex: number;
      cooldownToken: null;
      pacingNote: null;
      delayMs: 0;
      targetLedger: TargetLedgerEntry[];
    }
  | {
      kind: "cooldown";
      runId: string;
      nextIndex: number;
      cooldownToken: string;
      pacingNote: string;
      delayMs: number;
      targetLedger: TargetLedgerEntry[];
    }
  | {
      kind: "advance_now";
      runId: string;
      nextIndex: number;
      cooldownToken: null;
      pacingNote: null;
      delayMs: 0;
      targetLedger: TargetLedgerEntry[];
    };

function assertNeverReason(reason: never): never {
  throw new Error(`Unhandled BlockReason: ${String(reason)}`);
}

function generateCooldownToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `cd_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function computeCoveragePercent(
  extractedUnique: number,
  reportedTotal: number | null
): number | null {
  if (reportedTotal === null || !Number.isFinite(reportedTotal) || reportedTotal <= 0) {
    return null;
  }
  if (!Number.isFinite(extractedUnique) || extractedUnique < 0) {
    return 0;
  }
  return Math.min(100, Number(((extractedUnique / reportedTotal) * 100).toFixed(2)));
}

function updateLedgerEntry(
  ledger: readonly TargetLedgerEntry[],
  targetIndex: number,
  updater: (entry: TargetLedgerEntry) => TargetLedgerEntry
): TargetLedgerEntry[] {
  if (targetIndex < 0 || targetIndex >= ledger.length) {
    return [...ledger];
  }
  return ledger.map((entry, idx) => (idx === targetIndex ? updater(entry) : entry));
}

function sanitizeOptionalText(value: string | null): string | null {
  if (value === null) return null;
  const cleaned = scrubSensitiveText(value).trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Merges a prior target extracted count with a resumed session's emitted count via
 * `Math.max` so reloading and re-scanning top-of-page cards never double-counts records.
 */
export function mergeResumedTargetCount(
  existingExtracted: number,
  resumedSessionExtracted: number
): number {
  const safeExisting =
    Number.isFinite(existingExtracted) && existingExtracted >= 0
      ? Math.floor(existingExtracted)
      : 0;
  const safeResumed =
    Number.isFinite(resumedSessionExtracted) && resumedSessionExtracted >= 0
      ? Math.floor(resumedSessionExtracted)
      : 0;
  return Math.max(safeExisting, safeResumed);
}

/**
 * Initializes an auditable `TargetLedgerEntry[]` for a target batch, marking
 * target `0` as `"running"` and remaining targets `1..N-1` as `"pending"`.
 */
export function initTargetLedger(
  targets: readonly NormalizedTarget[],
  startedAt?: string
): TargetLedgerEntry[] {
  const firstStartedAt = startedAt ?? new Date().toISOString();

  return targets.map((target, index) => ({
    targetUrl: target.targetUrl,
    sourceInput: target.sourceInput,
    slugOrId: target.slugOrId,
    followType: target.followType,
    status: index === 0 ? "running" : "pending",
    reportedTotal: null,
    extractedUnique: 0,
    newUniqueContributed: 0,
    coveragePercent: null,
    capNotice: null,
    blockReason: null,
    errorMessage: null,
    startedAt: index === 0 ? firstStartedAt : null,
    finishedAt: null,
  }));
}

/**
 * Immutably updates a target's reported header total (ignoring negative or non-finite values)
 * and scrubbed cap notice, recomputing `coveragePercent` when `reportedTotal > 0`.
 */
export function applyTargetHeaderSignals(
  ledger: readonly TargetLedgerEntry[],
  targetIndex: number,
  signals: TargetHeaderSignals
): TargetLedgerEntry[] {
  return updateLedgerEntry(ledger, targetIndex, (entry) => {
    const validTotal =
      signals.reportedTotal !== null &&
      Number.isFinite(signals.reportedTotal) &&
      signals.reportedTotal >= 0
        ? signals.reportedTotal
        : entry.reportedTotal;

    const nextCapNotice =
      signals.capNotice !== null ? sanitizeOptionalText(signals.capNotice) : entry.capNotice;

    return {
      ...entry,
      reportedTotal: validTotal,
      capNotice: nextCapNotice,
      coveragePercent: computeCoveragePercent(entry.extractedUnique, validTotal),
    };
  });
}

/**
 * Immutably advances a target's monotonic `extractedUnique` count and recomputes `coveragePercent`.
 */
export function applyTargetExtractedCount(
  ledger: readonly TargetLedgerEntry[],
  targetIndex: number,
  extractedUnique: number
): TargetLedgerEntry[] {
  if (!Number.isFinite(extractedUnique) || extractedUnique < 0) {
    return [...ledger];
  }
  const normalizedCount = Math.floor(extractedUnique);

  return updateLedgerEntry(ledger, targetIndex, (entry) => {
    const nextExtracted = mergeResumedTargetCount(entry.extractedUnique, normalizedCount);
    return {
      ...entry,
      extractedUnique: nextExtracted,
      coveragePercent: computeCoveragePercent(nextExtracted, entry.reportedTotal),
    };
  });
}

/**
 * Immutably applies a target lifecycle status transition along with optional counts,
 * scrubbed error metadata, block reason, and timestamps.
 */
export function applyTargetStatus(
  ledger: readonly TargetLedgerEntry[],
  targetIndex: number,
  update: TargetStatusUpdate
): TargetLedgerEntry[] {
  return updateLedgerEntry(ledger, targetIndex, (entry) => {
    const nextExtracted =
      update.extractedUnique !== undefined &&
      Number.isFinite(update.extractedUnique) &&
      update.extractedUnique >= 0
        ? mergeResumedTargetCount(entry.extractedUnique, update.extractedUnique)
        : entry.extractedUnique;

    return {
      ...entry,
      status: update.status,
      extractedUnique: nextExtracted,
      coveragePercent: computeCoveragePercent(nextExtracted, entry.reportedTotal),
      blockReason: update.blockReason !== undefined ? update.blockReason : entry.blockReason,
      errorMessage:
        update.errorMessage !== undefined
          ? sanitizeOptionalText(update.errorMessage)
          : entry.errorMessage,
      startedAt: update.startedAt !== undefined ? update.startedAt : entry.startedAt,
      finishedAt: update.finishedAt !== undefined ? update.finishedAt : entry.finishedAt,
    };
  });
}

/**
 * Finalizes the current target entry and produces a cooldown or immediate-advance plan.
 * During cooldown, the finished target is locked as finalized while the next entry stays
 * `"pending"` until `activateCooldownTarget` runs after the delay.
 */
export function startCooldownPlan(
  options: StartCooldownPlanOptions
): CooldownTransitionPlan {
  const finishedAt = options.finishedAt ?? new Date().toISOString();
  const updatedLedger = applyTargetStatus(options.ledger, options.targetIndex, {
    status: options.finishedStatus,
    extractedUnique: options.finalExtracted,
    finishedAt,
    ...(options.blockReason !== undefined ? { blockReason: options.blockReason } : {}),
    ...(options.errorMessage !== undefined ? { errorMessage: options.errorMessage } : {}),
  });

  const nextIndex = options.targetIndex + 1;
  if (nextIndex >= options.totalTargets) {
    return {
      kind: "completed",
      runId: options.runId,
      nextIndex,
      cooldownToken: null,
      pacingNote: null,
      delayMs: 0,
      targetLedger: updatedLedger,
    };
  }

  if (options.interTargetDelayMs > 0) {
    const secs = Math.round(options.interTargetDelayMs / 1000);
    const prefix = options.cooldownPrefix ?? "Cooling down";
    return {
      kind: "cooldown",
      runId: options.runId,
      nextIndex,
      cooldownToken: options.token ?? generateCooldownToken(),
      pacingNote: `${prefix} ${secs}s before next profile...`,
      delayMs: options.interTargetDelayMs,
      targetLedger: updatedLedger,
    };
  }

  return {
    kind: "advance_now",
    runId: options.runId,
    nextIndex,
    cooldownToken: null,
    pacingNote: null,
    delayMs: 0,
    targetLedger: updatedLedger,
  };
}

/**
 * Checks whether an active run still owns the matching non-cancelled `cooldownToken`.
 */
export function canAdvanceAfterCooldown(
  state: { runId: string | null; status: RunStatus; cooldownToken?: string | null },
  plan: { runId: string; cooldownToken: string }
): boolean {
  return (
    state.runId === plan.runId &&
    state.status === "running" &&
    state.cooldownToken === plan.cooldownToken
  );
}

/**
 * Transitions the next target entry from `"pending"` to `"running"` after cooldown.
 */
export function activateCooldownTarget(
  ledger: readonly TargetLedgerEntry[],
  targetIndex: number,
  startedAt?: string
): TargetLedgerEntry[] {
  const now = startedAt ?? new Date().toISOString();
  const existingStartedAt = ledger[targetIndex]?.startedAt ?? now;
  return applyTargetStatus(ledger, targetIndex, {
    status: "running",
    blockReason: null,
    errorMessage: null,
    startedAt: existingStartedAt,
    finishedAt: null,
  });
}

/**
 * Validates whether `SKIP_TARGET` is allowed for the current run status and maps
 * the target outcome status from the active block reason. Returns `null` when no-op.
 */
export function resolveSkipTargetStatus(options: {
  runId: string | null;
  status: RunStatus;
  blockReason: BlockReason | null;
}): TargetOutcomeStatus | null {
  if (
    !options.runId ||
    (options.status !== "running" && options.status !== "paused" && options.status !== "blocked")
  ) {
    return null;
  }

  switch (options.blockReason) {
    case "rate_limited":
      return "blocked_rate_limit";
    case "login_wall":
    case "checkpoint":
      return "blocked_auth";
    case "privacy_restricted":
    case "tab_closed":
    case null:
      return "skipped_privacy";
    default:
      return assertNeverReason(options.blockReason);
  }
}

/**
 * Resolves whether an access gate should safely skip to the next target or pause the batch.
 * Only explicit private/empty profiles auto-skip while subsequent targets remain; soft
 * unavailability notices pause as rate-limited so queued targets are never burned.
 */
export function resolveGateTransition(options: GateTransitionOptions): GateTransitionResult {
  switch (options.reason) {
    case "privacy_restricted": {
      if (options.privacyKind === "explicit_private") {
        if (options.autoSkipPrivacy && options.targetIndex + 1 < options.totalTargets) {
          return { action: "skip_to_next", targetStatus: "skipped_privacy" };
        }
        return { action: "pause_blocked", targetStatus: "skipped_privacy" };
      }
      return { action: "pause_blocked", targetStatus: "blocked_rate_limit" };
    }
    case "rate_limited":
      return { action: "pause_blocked", targetStatus: "blocked_rate_limit" };
    case "login_wall":
    case "checkpoint":
      return { action: "pause_blocked", targetStatus: "blocked_auth" };
    case "tab_closed":
      return { action: "pause_blocked", targetStatus: "paused" };
    default:
      return assertNeverReason(options.reason);
  }
}
