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
});
