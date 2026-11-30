import { describe, expect, it } from "vitest";
import {
  buildBatchCoverageReport,
  formatCoverageReportMarkdown,
  serializeCoverageReportCsv,
} from "../../packages/core/src/coverage";
import type { TargetLedgerEntry } from "../../packages/core/src/types";

function makeTarget(overrides: Partial<TargetLedgerEntry> = {}): TargetLedgerEntry {
  return {
    targetUrl: "https://www.facebook.com/page1/followers",
    sourceInput: "page1",
    slugOrId: "page1",
    followType: "followers",
    status: "completed",
    reportedTotal: 1000,
    extractedUnique: 400,
    newUniqueContributed: 380,
    coveragePercent: 40,
    capNotice: null,
    blockReason: null,
    errorMessage: null,
    startedAt: "2026-11-30T06:00:00.000Z",
    finishedAt: "2026-11-30T06:05:00.000Z",
    ...overrides,
  };
}

describe("buildBatchCoverageReport", () => {
  it("accounts for every TargetOutcomeStatus, computes honest aggregate coverage without unknown-total inflation, and deduplicates cap disclosures", () => {
    const targets: TargetLedgerEntry[] = [
      makeTarget({
        slugOrId: "page_capped_1",
        targetUrl: "https://www.facebook.com/page_capped_1/followers",
        status: "completed",
        reportedTotal: 1000,
        extractedUnique: 400,
        newUniqueContributed: 400,
        coveragePercent: 40,
        capNotice: "Facebook displays friends and other Pages only for this Page.",
      }),
      makeTarget({
        slugOrId: "page_capped_2",
        targetUrl: "https://www.facebook.com/page_capped_2/followers",
        status: "completed",
        reportedTotal: 500,
        extractedUnique: 200,
        newUniqueContributed: 180,
        coveragePercent: null,
        capNotice: "Facebook displays friends and other Pages only for this Page.",
      }),
      makeTarget({
        slugOrId: "unknown_total_user",
        targetUrl: "https://www.facebook.com/unknown_total_user/followers",
        status: "completed",
        reportedTotal: null,
        extractedUnique: 900,
        newUniqueContributed: 900,
        coveragePercent: null,
        capNotice: null,
      }),
      makeTarget({
        slugOrId: "private_profile",
        status: "skipped_privacy",
        reportedTotal: null,
        extractedUnique: 0,
        newUniqueContributed: 0,
        coveragePercent: null,
        capNotice: "Only friends can see this profile's follower or following list.",
        blockReason: "privacy_restricted",
      }),
      makeTarget({
        slugOrId: "rate_limited_page",
        status: "blocked_rate_limit",
        reportedTotal: 500,
        extractedUnique: 50,
        newUniqueContributed: 50,
        coveragePercent: 10,
        blockReason: "rate_limited",
      }),
      makeTarget({
        slugOrId: "auth_blocked_page",
        status: "blocked_auth",
        reportedTotal: null,
        extractedUnique: 0,
        newUniqueContributed: 0,
        coveragePercent: null,
        blockReason: "login_wall",
      }),
      makeTarget({
        slugOrId: "failed_page",
        status: "failed",
        reportedTotal: null,
        extractedUnique: 0,
        newUniqueContributed: 0,
        coveragePercent: null,
        errorMessage: "Navigation timeout",
      }),
      makeTarget({
        slugOrId: "paused_page",
        status: "paused",
        reportedTotal: null,
        extractedUnique: 25,
        newUniqueContributed: 25,
        coveragePercent: null,
      }),
      makeTarget({
        slugOrId: "running_page",
        status: "running",
        reportedTotal: null,
        extractedUnique: 0,
        newUniqueContributed: 0,
        coveragePercent: null,
      }),
      makeTarget({
        slugOrId: "pending_page",
        status: "pending",
        reportedTotal: null,
        extractedUnique: 0,
        newUniqueContributed: 0,
        coveragePercent: null,
      }),
    ];

    const report = buildBatchCoverageReport({
      runId: "run_batch_10",
      authorizingAccount: "ops@team.org c_user=999 xs=topsecret Authorization: Bearer abcdef1234",
      targets,
      pipelineStats: {
        totalUnique: 1555,
        activeCount: 1500,
        renamedCount: 15,
        missingOrDeletedCount: 40,
      },
      generatedAt: "2026-11-30T07:00:00.000Z",
    });

    expect(report.runId).toBe("run_batch_10");
    expect(report.generatedAt).toBe("2026-11-30T07:00:00.000Z");
    expect(report.authorizingAccount).toBe(
      "ops@team.org c_user=[REDACTED] xs=[REDACTED] Authorization: Bearer [REDACTED]"
    );

    expect(report.targetsTotal).toBe(10);
    expect(report.targetsCompleted).toBe(3);
    expect(report.targetsSkippedPrivacy).toBe(1);
    expect(report.targetsRateLimited).toBe(1);
    expect(report.targetsFailed).toBe(2); // blocked_auth + failed
    expect(report.targetsPending).toBe(3); // paused + running + pending

    // Reported totals: 1000 + 500 + 500 = 2000; matched extracted across those 3: 400 + 200 + 50 = 650
    // Unknown-total targets (900 + 25 extracted) MUST NOT inflate aggregate percentage!
    expect(report.totalReportedSum).toBe(2000);
    expect(report.totalUniqueCaptured).toBe(1555);
    expect(report.aggregateCoveragePercent).toBe(32.5);
    expect(report.activeCount).toBe(1500);
    expect(report.renamedCount).toBe(15);
    expect(report.missingOrDeletedCount).toBe(40);

    // Target 2 had null coveragePercent with reportedTotal 500 & extractedUnique 200 -> populated as 40
    expect(report.targets[1]?.coveragePercent).toBe(40);

    // Deduplicated cap notices + disclosure for targets lacking reportedTotal
    expect(report.capDisclosures).toContain(
      "Facebook displays friends and other Pages only for this Page."
    );
    expect(report.capDisclosures).toContain(
      "Only friends can see this profile's follower or following list."
    );
    expect(
      report.capDisclosures.filter(
        (d) => d === "Facebook displays friends and other Pages only for this Page."
      )
    ).toHaveLength(1);
    expect(
      report.capDisclosures.some((d) => /7.*10.*reported/i.test(d) || /excluded/i.test(d))
    ).toBe(true);
  });

  it("returns null aggregateCoveragePercent when reported totals are missing or zero, and clamps over-100% ratios to 100", () => {
    const allUnknown = buildBatchCoverageReport({
      runId: "run_unknown",
      authorizingAccount: "acct_1",
      targets: [
        makeTarget({
          reportedTotal: null,
          extractedUnique: 120,
          coveragePercent: null,
        }),
      ],
      pipelineStats: {
        totalUnique: 120,
        activeCount: 120,
        renamedCount: 0,
        missingOrDeletedCount: 0,
      },
      generatedAt: "2026-11-30T07:00:00.000Z",
    });

    expect(allUnknown.totalReportedSum).toBeNull();
    expect(allUnknown.aggregateCoveragePercent).toBeNull();
    expect(allUnknown.capDisclosures.length).toBeGreaterThanOrEqual(1);

    const zeroReported = buildBatchCoverageReport({
      runId: "run_zero",
      authorizingAccount: "acct_1",
      targets: [
        makeTarget({
          reportedTotal: 0,
          extractedUnique: 0,
          coveragePercent: null,
        }),
      ],
      pipelineStats: {
        totalUnique: 0,
        activeCount: 0,
        renamedCount: 0,
        missingOrDeletedCount: 0,
      },
      generatedAt: "2026-11-30T07:00:00.000Z",
    });
    expect(zeroReported.totalReportedSum).toBe(0);
    expect(zeroReported.aggregateCoveragePercent).toBeNull();

    const slightlyOver = buildBatchCoverageReport({
      runId: "run_clamped",
      authorizingAccount: "acct_1",
      targets: [
        makeTarget({
          reportedTotal: 100,
          extractedUnique: 108,
          coveragePercent: null,
        }),
      ],
      pipelineStats: {
        totalUnique: 108,
        activeCount: 108,
        renamedCount: 0,
        missingOrDeletedCount: 0,
      },
      generatedAt: "2026-11-30T07:00:00.000Z",
    });
    expect(slightlyOver.aggregateCoveragePercent).toBe(100);
    expect(slightlyOver.targets[0]?.coveragePercent).toBe(100);
    expect(slightlyOver.capDisclosures).toEqual([]);
  });

  it("ignores negative, NaN, and Infinity reportedTotal values and handles empty target lists cleanly", () => {
    const invalidReported = buildBatchCoverageReport({
      runId: "run_invalid_totals",
      authorizingAccount: "acct_1",
      targets: [
        makeTarget({
          slugOrId: "neg_target",
          reportedTotal: -50,
          extractedUnique: 40,
          coveragePercent: 80,
        }),
        makeTarget({
          slugOrId: "nan_target",
          reportedTotal: Number.NaN,
          extractedUnique: 20,
          coveragePercent: null,
        }),
        makeTarget({
          slugOrId: "inf_target",
          reportedTotal: Number.POSITIVE_INFINITY,
          extractedUnique: 10,
          coveragePercent: null,
        }),
      ],
      pipelineStats: {
        totalUnique: 70,
        activeCount: 70,
        renamedCount: 0,
        missingOrDeletedCount: 0,
      },
      generatedAt: "2026-11-30T08:00:00.000Z",
    });

    expect(invalidReported.totalReportedSum).toBeNull();
    expect(invalidReported.aggregateCoveragePercent).toBeNull();
    expect(invalidReported.targets.map((t) => t.reportedTotal)).toEqual([null, null, null]);
    expect(invalidReported.targets.map((t) => t.coveragePercent)).toEqual([null, null, null]);
    expect(invalidReported.capDisclosures.some((d) => /3 of 3/i.test(d))).toBe(true);

    const emptyBatch = buildBatchCoverageReport({
      runId: "run_empty",
      authorizingAccount: "acct_1",
      targets: [],
      pipelineStats: {
        totalUnique: 0,
        activeCount: 0,
        renamedCount: 0,
        missingOrDeletedCount: 0,
      },
      generatedAt: "2026-11-30T08:00:00.000Z",
    });

    expect(emptyBatch.targetsTotal).toBe(0);
    expect(emptyBatch.totalReportedSum).toBeNull();
    expect(emptyBatch.aggregateCoveragePercent).toBeNull();
    expect(emptyBatch.capDisclosures).toEqual([]);
  });

  it("scrubs sensitive tokens across runId, targetUrl, sourceInput, slugOrId, capNotice, and errorMessage", () => {
    const report = buildBatchCoverageReport({
      runId: "run_1 c_user=12345 xs=secret99",
      authorizingAccount: "Bearer tokensecret1234",
      targets: [
        makeTarget({
          slugOrId: "slug xs=abc123",
          sourceInput: "https://www.facebook.com/test?fb_dtsg=dtsgval",
          targetUrl: "https://www.facebook.com/test/followers?c_user=10001&xs=tok123",
          capNotice: "Cap reached Authorization: Bearer abcdef12345",
          errorMessage: "Failed with lsd=lsdsecret",
        }),
      ],
      pipelineStats: {
        totalUnique: 10,
        activeCount: 10,
        renamedCount: 0,
        missingOrDeletedCount: 0,
      },
      generatedAt: "2026-11-30T08:00:00.000Z",
    });

    expect(report.runId).toContain("c_user=[REDACTED]");
    expect(report.runId).toContain("xs=[REDACTED]");
    expect(report.runId).not.toContain("12345");
    expect(report.runId).not.toContain("secret99");
    expect(report.authorizingAccount).toBe("Bearer [REDACTED]");
    expect(report.targets[0]?.slugOrId).toBe("slug xs=[REDACTED]");
    expect(report.targets[0]?.sourceInput).toContain("fb_dtsg=[REDACTED]");
    expect(report.targets[0]?.targetUrl).toContain("c_user=[REDACTED]");
    expect(report.targets[0]?.targetUrl).toContain("xs=[REDACTED]");
    expect(report.targets[0]?.capNotice).toBe("Cap reached Authorization: Bearer [REDACTED]");
    expect(report.targets[0]?.errorMessage).toBe("Failed with lsd=[REDACTED]");
  });
});

describe("formatCoverageReportMarkdown and serializeCoverageReportCsv", () => {
  it("formats Markdown summary with target breakdown and disclosures", () => {
    const report = buildBatchCoverageReport({
      runId: "run_md_1",
      authorizingAccount: "acct_team",
      targets: [
        makeTarget({
          slugOrId: "acme.page",
          reportedTotal: 1600000,
          extractedUnique: 1200,
          newUniqueContributed: 1200,
          coveragePercent: 0.08,
          capNotice: "Facebook displays friends and other Pages | capped",
        }),
        makeTarget({
          slugOrId: "private.user",
          status: "skipped_privacy",
          reportedTotal: null,
          extractedUnique: 0,
          newUniqueContributed: 0,
          coveragePercent: null,
          blockReason: "privacy_restricted",
        }),
      ],
      pipelineStats: {
        totalUnique: 1200,
        activeCount: 1180,
        renamedCount: 5,
        missingOrDeletedCount: 15,
      },
      generatedAt: "2026-11-30T07:30:00.000Z",
    });

    const md = formatCoverageReportMarkdown(report);
    expect(md).toContain("run_md_1");
    expect(md).toContain("acct_team");
    expect(md).toContain("1,600,000");
    expect(md).toContain("1,200");
    expect(md).toContain("0.08%");
    expect(md).toContain("acme.page");
    expect(md).toContain("private.user");
    expect(md).toContain("skipped_privacy");
    expect(md).toContain("Facebook displays friends and other Pages \\| capped");
  });

  it("serializes UTF-8 BOM RFC 4180 CSV with exact 13 columns and safe quoting", () => {
    const report = buildBatchCoverageReport({
      runId: "run_csv_1",
      authorizingAccount: "acct_team",
      targets: [
        makeTarget({
          slugOrId: "page,one",
          targetUrl: "https://www.facebook.com/page1/followers",
          followType: "followers",
          status: "completed",
          reportedTotal: 2500,
          extractedUnique: 500,
          newUniqueContributed: 495,
          coveragePercent: 20,
          capNotice: 'Visible: "friends, and other Pages"\nLine 2',
          blockReason: null,
          errorMessage: null,
          startedAt: "2026-11-30T06:00:00.000Z",
          finishedAt: "2026-11-30T06:02:00.000Z",
        }),
      ],
      pipelineStats: {
        totalUnique: 495,
        activeCount: 495,
        renamedCount: 0,
        missingOrDeletedCount: 0,
      },
      generatedAt: "2026-11-30T07:30:00.000Z",
    });

    const csv = serializeCoverageReportCsv(report);
    expect(csv.startsWith("\uFEFF")).toBe(true);

    const withoutBom = csv.slice(1);
    const lines = withoutBom.split("\r\n");
    expect(lines[0]).toBe(
      "slugOrId,targetUrl,followType,status,reportedTotal,extractedUnique,newUniqueContributed,coveragePercent,capNotice,blockReason,errorMessage,startedAt,finishedAt"
    );
    expect(csv).toContain('"page,one"');
    expect(csv).toContain('"Visible: ""friends, and other Pages""\nLine 2"');
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("normalizes multi-line capNotice, preserves combined notes in Markdown, and scrubs direct un-sanitized reports in Markdown and CSV", () => {
    const rawUnsanitizedReport = {
      runId: "run_raw\nxs=secret_cookie",
      generatedAt: "2026-11-30T08:30:00.000Z",
      authorizingAccount: "ops@team.org\nBearer secret_token_123",
      targetsTotal: 1,
      targetsCompleted: 0,
      targetsSkippedPrivacy: 1,
      targetsRateLimited: 0,
      targetsFailed: 0,
      targetsPending: 0,
      totalReportedSum: 500,
      totalUniqueCaptured: 0,
      aggregateCoveragePercent: 0,
      activeCount: 0,
      renamedCount: 0,
      missingOrDeletedCount: 0,
      capDisclosures: ["Line 1\nLine 2 | c_user=98765"],
      targets: [
        makeTarget({
          slugOrId: "target|one\nc_user=111",
          targetUrl: "https://www.facebook.com/target?xs=tokval",
          sourceInput: "target",
          status: "skipped_privacy",
          reportedTotal: 500,
          extractedUnique: 0,
          newUniqueContributed: 0,
          coveragePercent: 0,
          capNotice: "Only friends\ncan see | xs=leak99",
          blockReason: "privacy_restricted",
          errorMessage: "Skipped cleanly Authorization: Bearer topsecret99",
        }),
      ],
    };

    const md = formatCoverageReportMarkdown(rawUnsanitizedReport);
    expect(md).not.toContain("secret_cookie");
    expect(md).not.toContain("secret_token_123");
    expect(md).not.toContain("98765");
    expect(md).not.toContain("leak99");
    expect(md).not.toContain("topsecret99");
    expect(md).toContain("- **Run ID:** run_raw xs=[REDACTED]");
    expect(md).toContain("- Line 1 Line 2 | c_user=[REDACTED]");
    expect(md).toContain(
      "| target\\|one c_user=[REDACTED] | followers | skipped_privacy | 500 | 0 | 0 | 0% | Only friends can see \\| xs=[REDACTED]; privacy_restricted; Skipped cleanly Authorization: Bearer [REDACTED] |"
    );

    const csv = serializeCoverageReportCsv(rawUnsanitizedReport);
    expect(csv).not.toContain("secret_cookie");
    expect(csv).not.toContain("tokval");
    expect(csv).not.toContain("leak99");
    expect(csv).not.toContain("topsecret99");
    expect(csv).toContain("c_user=[REDACTED]");
    expect(csv).toContain("xs=[REDACTED]");
    expect(csv).toContain("Bearer [REDACTED]");
  });
});
