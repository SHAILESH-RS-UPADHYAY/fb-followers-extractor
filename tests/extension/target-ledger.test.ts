import { describe, expect, it } from "vitest";
import type { NormalizedTarget } from "../../packages/core/src/types";
import {
  activateCooldownTarget,
  applyTargetExtractedCount,
  applyTargetHeaderSignals,
  applyTargetStatus,
  canAdvanceAfterCooldown,
  initTargetLedger,
  mergeResumedTargetCount,
  resolveGateTransition,
  resolveSkipTargetStatus,
  startCooldownPlan,
} from "../../apps/extension/src/shared/target-ledger";

const SAMPLE_TARGETS: NormalizedTarget[] = [
  {
    kind: "direct",
    sourceInput: "https://www.facebook.com/alpha/followers",
    targetUrl: "https://www.facebook.com/alpha/followers",
    slugOrId: "alpha",
    followType: "followers",
  },
  {
    kind: "direct",
    sourceInput: "@beta",
    targetUrl: "https://www.facebook.com/beta/followers",
    slugOrId: "beta",
    followType: "followers",
  },
  {
    kind: "direct",
    sourceInput: "10000123456",
    targetUrl: "https://www.facebook.com/profile.php?id=10000123456&sk=following",
    slugOrId: "10000123456",
    followType: "following",
  },
];

describe("target-ledger", () => {
  describe("initTargetLedger", () => {
    it("initializes target 0 as running with startedAt and remaining targets as pending with zeroed counters", () => {
      const startedAt = "2026-11-30T07:00:00.000Z";
      const ledger = initTargetLedger(SAMPLE_TARGETS, startedAt);

      expect(ledger).toHaveLength(3);
      expect(ledger[0]).toEqual({
        targetUrl: "https://www.facebook.com/alpha/followers",
        sourceInput: "https://www.facebook.com/alpha/followers",
        slugOrId: "alpha",
        followType: "followers",
        status: "running",
        reportedTotal: null,
        extractedUnique: 0,
        newUniqueContributed: 0,
        coveragePercent: null,
        capNotice: null,
        blockReason: null,
        errorMessage: null,
        startedAt,
        finishedAt: null,
      });

      expect(ledger[1]).toMatchObject({
        slugOrId: "beta",
        followType: "followers",
        status: "pending",
        reportedTotal: null,
        extractedUnique: 0,
        newUniqueContributed: 0,
        coveragePercent: null,
        capNotice: null,
        blockReason: null,
        errorMessage: null,
        startedAt: null,
        finishedAt: null,
      });

      expect(ledger[2]).toMatchObject({
        slugOrId: "10000123456",
        followType: "following",
        status: "pending",
        startedAt: null,
        finishedAt: null,
      });
    });

    it("returns an empty array when given zero targets and generates an ISO timestamp when startedAt is omitted", () => {
      expect(initTargetLedger([])).toEqual([]);

      const ledger = initTargetLedger([SAMPLE_TARGETS[0]!]);
      expect(ledger[0]?.status).toBe("running");
      expect(ledger[0]?.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  describe("applyTargetHeaderSignals", () => {
    it("immutably sets valid reportedTotal and capNotice and recomputes coveragePercent", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      const withCounts = applyTargetExtractedCount(initial, 0, 333);
      const updated = applyTargetHeaderSignals(withCounts, 0, {
        reportedTotal: 1000,
        capNotice: "Facebook displays friends and other Pages only for this Page.",
      });

      expect(updated).not.toBe(withCounts);
      expect(withCounts[0]?.reportedTotal).toBeNull();
      expect(updated[0]).toMatchObject({
        reportedTotal: 1000,
        extractedUnique: 333,
        coveragePercent: 33.3,
        capNotice: "Facebook displays friends and other Pages only for this Page.",
      });
    });

    it("caps coveragePercent at 100 and yields null when reportedTotal is zero", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      const withCounts = applyTargetExtractedCount(initial, 0, 1200);

      const capped = applyTargetHeaderSignals(withCounts, 0, {
        reportedTotal: 1000,
        capNotice: null,
      });
      expect(capped[0]?.coveragePercent).toBe(100);

      const zeroTotal = applyTargetHeaderSignals(withCounts, 0, {
        reportedTotal: 0,
        capNotice: "No followers to show",
      });
      expect(zeroTotal[0]?.reportedTotal).toBe(0);
      expect(zeroTotal[0]?.coveragePercent).toBeNull();
    });

    it("ignores negative and non-finite reportedTotal values without wiping prior valid totals", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      const valid = applyTargetHeaderSignals(initial, 0, {
        reportedTotal: 500,
        capNotice: null,
      });

      const afterNegative = applyTargetHeaderSignals(valid, 0, {
        reportedTotal: -25,
        capNotice: "Cap banner",
      });
      expect(afterNegative[0]?.reportedTotal).toBe(500);
      expect(afterNegative[0]?.capNotice).toBe("Cap banner");

      const afterNan = applyTargetHeaderSignals(afterNegative, 0, {
        reportedTotal: Number.NaN,
        capNotice: null,
      });
      expect(afterNan[0]?.reportedTotal).toBe(500);

      const afterInfinity = applyTargetHeaderSignals(afterNan, 0, {
        reportedTotal: Number.POSITIVE_INFINITY,
        capNotice: null,
      });
      expect(afterInfinity[0]?.reportedTotal).toBe(500);
    });

    it("returns ledger unchanged for out-of-bounds targetIndex and scrubs sensitive tokens in capNotice", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      expect(
        applyTargetHeaderSignals(initial, 99, { reportedTotal: 500, capNotice: null })
      ).toEqual(initial);

      const scrubbed = applyTargetHeaderSignals(initial, 0, {
        reportedTotal: null,
        capNotice: "Notice with xs=secret_token_123",
      });
      expect(scrubbed[0]?.capNotice).toBe("Notice with xs=[REDACTED]");
    });
  });

  describe("applyTargetExtractedCount", () => {
    it("updates extractedUnique monotonically and recomputes coveragePercent", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      const withHeader = applyTargetHeaderSignals(initial, 1, {
        reportedTotal: 400,
        capNotice: null,
      });

      const step1 = applyTargetExtractedCount(withHeader, 1, 150);
      expect(step1[1]?.extractedUnique).toBe(150);
      expect(step1[1]?.coveragePercent).toBe(37.5);
      expect(withHeader[1]?.extractedUnique).toBe(0);

      // Lower stale batch count must not regress monotonic extractedUnique
      const stale = applyTargetExtractedCount(step1, 1, 90);
      expect(stale[1]?.extractedUnique).toBe(150);
      expect(stale[1]?.coveragePercent).toBe(37.5);

      // Higher count advances cleanly
      const step2 = applyTargetExtractedCount(stale, 1, 300);
      expect(step2[1]?.extractedUnique).toBe(300);
      expect(step2[1]?.coveragePercent).toBe(75);
    });

    it("leaves coveragePercent null when reportedTotal is null and ignores negative or NaN counts", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      const updated = applyTargetExtractedCount(initial, 0, 42);
      expect(updated[0]?.extractedUnique).toBe(42);
      expect(updated[0]?.coveragePercent).toBeNull();

      expect(applyTargetExtractedCount(updated, 0, -5)[0]?.extractedUnique).toBe(42);
      expect(applyTargetExtractedCount(updated, 0, Number.NaN)[0]?.extractedUnique).toBe(42);
      expect(applyTargetExtractedCount(updated, -1, 99)).toEqual(updated);
    });
  });

  describe("applyTargetStatus", () => {
    it("immutably updates status, optional extractedUnique/coveragePercent, blockReason, errorMessage, and timestamps", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      const withHeader = applyTargetHeaderSignals(initial, 0, {
        reportedTotal: 200,
        capNotice: null,
      });

      const done = applyTargetStatus(withHeader, 0, {
        status: "completed",
        extractedUnique: 180,
        finishedAt: "2026-11-30T07:05:00.000Z",
      });
      expect(done[0]).toMatchObject({
        status: "completed",
        extractedUnique: 180,
        coveragePercent: 90,
        finishedAt: "2026-11-30T07:05:00.000Z",
      });
      expect(withHeader[0]?.status).toBe("running");

      const failed = applyTargetStatus(done, 1, {
        status: "blocked_auth",
        blockReason: "checkpoint",
        errorMessage: "Check failed with c_user=99999",
        startedAt: "2026-11-30T07:05:10.000Z",
        finishedAt: null,
      });
      expect(failed[1]).toMatchObject({
        status: "blocked_auth",
        blockReason: "checkpoint",
        errorMessage: "Check failed with c_user=[REDACTED]",
        startedAt: "2026-11-30T07:05:10.000Z",
        finishedAt: null,
      });
    });
  });

  describe("resolveGateTransition", () => {
    it("auto-skips ONLY explicit_private when autoSkipPrivacy is true and more targets remain", () => {
      expect(
        resolveGateTransition({
          reason: "privacy_restricted",
          privacyKind: "explicit_private",
          autoSkipPrivacy: true,
          targetIndex: 0,
          totalTargets: 3,
        })
      ).toEqual({
        action: "skip_to_next",
        targetStatus: "skipped_privacy",
      });
    });

    it("pauses on explicit_private when on the last target or when autoSkipPrivacy is false", () => {
      expect(
        resolveGateTransition({
          reason: "privacy_restricted",
          privacyKind: "explicit_private",
          autoSkipPrivacy: true,
          targetIndex: 2,
          totalTargets: 3,
        })
      ).toEqual({
        action: "pause_blocked",
        targetStatus: "skipped_privacy",
      });

      expect(
        resolveGateTransition({
          reason: "privacy_restricted",
          privacyKind: "explicit_private",
          autoSkipPrivacy: false,
          targetIndex: 0,
          totalTargets: 3,
        })
      ).toEqual({
        action: "pause_blocked",
        targetStatus: "skipped_privacy",
      });
    });

    it("pauses with blocked_rate_limit on soft_unavailable or unclassified privacy_restricted so remaining targets are protected", () => {
      expect(
        resolveGateTransition({
          reason: "privacy_restricted",
          privacyKind: "soft_unavailable",
          autoSkipPrivacy: true,
          targetIndex: 0,
          totalTargets: 100,
        })
      ).toEqual({
        action: "pause_blocked",
        targetStatus: "blocked_rate_limit",
      });

      expect(
        resolveGateTransition({
          reason: "privacy_restricted",
          privacyKind: null,
          autoSkipPrivacy: true,
          targetIndex: 0,
          totalTargets: 100,
        })
      ).toEqual({
        action: "pause_blocked",
        targetStatus: "blocked_rate_limit",
      });
    });

    it("pauses with appropriate status on rate_limited, login_wall, checkpoint, and tab_closed", () => {
      expect(
        resolveGateTransition({
          reason: "rate_limited",
          autoSkipPrivacy: true,
          targetIndex: 0,
          totalTargets: 5,
        })
      ).toEqual({
        action: "pause_blocked",
        targetStatus: "blocked_rate_limit",
      });

      expect(
        resolveGateTransition({
          reason: "login_wall",
          autoSkipPrivacy: true,
          targetIndex: 0,
          totalTargets: 5,
        })
      ).toEqual({
        action: "pause_blocked",
        targetStatus: "blocked_auth",
      });

      expect(
        resolveGateTransition({
          reason: "checkpoint",
          autoSkipPrivacy: true,
          targetIndex: 0,
          totalTargets: 5,
        })
      ).toEqual({
        action: "pause_blocked",
        targetStatus: "blocked_auth",
      });

      expect(
        resolveGateTransition({
          reason: "tab_closed",
          autoSkipPrivacy: true,
          targetIndex: 0,
          totalTargets: 5,
        })
      ).toEqual({
        action: "pause_blocked",
        targetStatus: "paused",
      });
    });
  });

  describe("startCooldownPlan & cooldownToken guards", () => {
    it("finalizes finished target, leaves next target pending during cooldown, and advances targetIndex with a fresh cooldownToken", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      const plan = startCooldownPlan({
        runId: "run_1",
        ledger: initial,
        targetIndex: 0,
        totalTargets: SAMPLE_TARGETS.length,
        finishedStatus: "completed",
        finalExtracted: 42,
        interTargetDelayMs: 15000,
        cooldownPrefix: "Cooling down",
        finishedAt: "2026-11-30T07:02:00.000Z",
        token: "tok_abc",
      });

      expect(plan.kind).toBe("cooldown");
      if (plan.kind !== "cooldown") throw new Error("Expected cooldown plan");
      expect(plan.nextIndex).toBe(1);
      expect(plan.cooldownToken).toBe("tok_abc");
      expect(plan.pacingNote).toBe("Cooling down 15s before next profile...");
      expect(plan.targetLedger[0]).toMatchObject({
        status: "completed",
        extractedUnique: 42,
        finishedAt: "2026-11-30T07:02:00.000Z",
      });
      // Next target must stay pending until cooldown completes so a mid-cooldown pause keeps target 0 completed
      expect(plan.targetLedger[1]?.status).toBe("pending");
      expect(plan.targetLedger[1]?.startedAt).toBeNull();
    });

    it("returns completed plan when finishing the final target", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      const plan = startCooldownPlan({
        runId: "run_1",
        ledger: initial,
        targetIndex: 2,
        totalTargets: SAMPLE_TARGETS.length,
        finishedStatus: "skipped_privacy",
        finalExtracted: 0,
        interTargetDelayMs: 15000,
        finishedAt: "2026-11-30T07:10:00.000Z",
      });

      expect(plan.kind).toBe("completed");
      expect(plan.cooldownToken).toBeNull();
      expect(plan.targetLedger[2]?.status).toBe("skipped_privacy");
    });

    it("verifies runId, running status, and matching cooldownToken before advancing after cooldown", () => {
      const plan = { runId: "run_1", cooldownToken: "tok_abc" };
      expect(
        canAdvanceAfterCooldown(
          { runId: "run_1", status: "running", cooldownToken: "tok_abc" },
          plan
        )
      ).toBe(true);
      expect(
        canAdvanceAfterCooldown(
          { runId: "run_1", status: "paused", cooldownToken: "tok_abc" },
          plan
        )
      ).toBe(false);
      expect(
        canAdvanceAfterCooldown(
          { runId: "run_1", status: "running", cooldownToken: "tok_other" },
          plan
        )
      ).toBe(false);
      expect(
        canAdvanceAfterCooldown(
          { runId: "run_1", status: "running", cooldownToken: null },
          plan
        )
      ).toBe(false);
      expect(
        canAdvanceAfterCooldown(
          { runId: "run_2", status: "running", cooldownToken: "tok_abc" },
          plan
        )
      ).toBe(false);
    });

    it("activates the next pending target cleanly once cooldown succeeds", () => {
      const initial = initTargetLedger(SAMPLE_TARGETS, "2026-11-30T07:00:00.000Z");
      const plan = startCooldownPlan({
        runId: "run_1",
        ledger: initial,
        targetIndex: 0,
        totalTargets: 3,
        finishedStatus: "completed",
        finalExtracted: 10,
        interTargetDelayMs: 15000,
        finishedAt: "2026-11-30T07:01:00.000Z",
        token: "tok_1",
      });
      const activated = activateCooldownTarget(
        plan.targetLedger,
        1,
        "2026-11-30T07:01:15.000Z"
      );

      expect(activated[0]?.status).toBe("completed");
      expect(activated[1]).toMatchObject({
        status: "running",
        startedAt: "2026-11-30T07:01:15.000Z",
        finishedAt: null,
        blockReason: null,
        errorMessage: null,
      });
    });
  });

  describe("resolveSkipTargetStatus", () => {
    it("rejects idle, completed, failed, navigating, or null runId as no-op", () => {
      expect(
        resolveSkipTargetStatus({ runId: null, status: "running", blockReason: null })
      ).toBeNull();
      expect(
        resolveSkipTargetStatus({ runId: "run_1", status: "idle", blockReason: null })
      ).toBeNull();
      expect(
        resolveSkipTargetStatus({ runId: "run_1", status: "completed", blockReason: null })
      ).toBeNull();
      expect(
        resolveSkipTargetStatus({ runId: "run_1", status: "failed", blockReason: null })
      ).toBeNull();
      expect(
        resolveSkipTargetStatus({ runId: "run_1", status: "navigating", blockReason: null })
      ).toBeNull();
    });

    it("maps rate_limited and auth blocks cleanly while mapping privacy/manual skips to skipped_privacy", () => {
      expect(
        resolveSkipTargetStatus({
          runId: "run_1",
          status: "blocked",
          blockReason: "rate_limited",
        })
      ).toBe("blocked_rate_limit");
      expect(
        resolveSkipTargetStatus({
          runId: "run_1",
          status: "blocked",
          blockReason: "login_wall",
        })
      ).toBe("blocked_auth");
      expect(
        resolveSkipTargetStatus({
          runId: "run_1",
          status: "blocked",
          blockReason: "checkpoint",
        })
      ).toBe("blocked_auth");
      expect(
        resolveSkipTargetStatus({
          runId: "run_1",
          status: "blocked",
          blockReason: "privacy_restricted",
        })
      ).toBe("skipped_privacy");
      expect(
        resolveSkipTargetStatus({
          runId: "run_1",
          status: "paused",
          blockReason: null,
        })
      ).toBe("skipped_privacy");
      expect(
        resolveSkipTargetStatus({
          runId: "run_1",
          status: "running",
          blockReason: null,
        })
      ).toBe("skipped_privacy");
    });
  });

  describe("mergeResumedTargetCount", () => {
    it("uses Math.max across prior and resumed session counts without double-counting reloaded top cards", () => {
      expect(mergeResumedTargetCount(50, 50)).toBe(50);
      expect(mergeResumedTargetCount(50, 20)).toBe(50);
      expect(mergeResumedTargetCount(50, 72)).toBe(72);
      expect(mergeResumedTargetCount(0, 15)).toBe(15);
      expect(mergeResumedTargetCount(-1, Number.NaN)).toBe(0);
    });
  });
});
