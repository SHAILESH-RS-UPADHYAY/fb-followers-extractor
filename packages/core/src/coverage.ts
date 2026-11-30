import { scrubSensitiveText } from "./sanitizer";
import type {
  BatchCoverageReport,
  TargetLedgerEntry,
  TargetOutcomeStatus,
} from "./types";

/** Exact column ordering for the per-target Coverage CSV export. */
export const COVERAGE_CSV_COLUMNS = [
  "slugOrId",
  "targetUrl",
  "followType",
  "status",
  "reportedTotal",
  "extractedUnique",
  "newUniqueContributed",
  "coveragePercent",
  "capNotice",
  "blockReason",
  "errorMessage",
  "startedAt",
  "finishedAt",
] as const;

export type CoverageCsvColumn = (typeof COVERAGE_CSV_COLUMNS)[number];

/** Pipeline summary counters fed into `buildBatchCoverageReport`. */
export interface CoveragePipelineStats {
  totalUnique: number;
  activeCount: number;
  renamedCount: number;
  missingOrDeletedCount: number;
}

/** Input payload required to build an auditable `BatchCoverageReport`. */
export interface BuildBatchCoverageReportInput {
  runId: string;
  authorizingAccount: string;
  targets: TargetLedgerEntry[];
  pipelineStats: CoveragePipelineStats;
  generatedAt?: string;
}

type CsvCellValue = string | number | boolean | null | undefined;

function assertNeverStatus(status: never): never {
  throw new Error(`Unhandled TargetOutcomeStatus: ${String(status)}`);
}

function computeTargetCoveragePercent(target: TargetLedgerEntry): number | null {
  if (target.reportedTotal === null || target.reportedTotal <= 0) {
    return null;
  }
  if (target.coveragePercent !== null && Number.isFinite(target.coveragePercent)) {
    return Math.min(100, Math.max(0, Number(target.coveragePercent.toFixed(2))));
  }
  const pct = (target.extractedUnique / target.reportedTotal) * 100;
  return Math.min(100, Math.max(0, Number(pct.toFixed(2))));
}

function normalizeTargetEntry(target: TargetLedgerEntry): TargetLedgerEntry {
  const cleanCapNotice = target.capNotice
    ? scrubSensitiveText(target.capNotice).trim() || null
    : null;
  const cleanError = target.errorMessage
    ? scrubSensitiveText(target.errorMessage).trim() || null
    : null;

  return {
    ...target,
    coveragePercent: computeTargetCoveragePercent(target),
    capNotice: cleanCapNotice,
    errorMessage: cleanError,
  };
}

function escapeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function formatCount(value: number | null): string {
  return value === null ? "N/A" : value.toLocaleString("en-US");
}

function formatPercent(value: number | null): string {
  return value === null ? "N/A" : `${value}%`;
}

/**
 * Aggregates per-target extraction ledgers and `AudiencePipeline` statistics into an
 * honest, auditable `BatchCoverageReport` without inflating coverage across unknown-total targets.
 */
export function buildBatchCoverageReport(
  input: BuildBatchCoverageReportInput
): BatchCoverageReport {
  const normalizedTargets = input.targets.map(normalizeTargetEntry);
  const generatedAt = input.generatedAt?.trim() || new Date().toISOString();
  const authorizingAccount = scrubSensitiveText(input.authorizingAccount).trim();

  let targetsCompleted = 0;
  let targetsSkippedPrivacy = 0;
  let targetsRateLimited = 0;
  let targetsFailed = 0;
  let targetsPending = 0;

  let reportedSum = 0;
  let hasReportedTotal = false;
  let matchedExtracted = 0;
  let missingReportedCount = 0;
  const disclosures = new Set<string>();

  for (const target of normalizedTargets) {
    const status: TargetOutcomeStatus = target.status;
    switch (status) {
      case "completed":
        targetsCompleted++;
        break;
      case "skipped_privacy":
        targetsSkippedPrivacy++;
        break;
      case "blocked_rate_limit":
        targetsRateLimited++;
        break;
      case "failed":
      case "blocked_auth":
        targetsFailed++;
        break;
      case "pending":
      case "running":
      case "paused":
        targetsPending++;
        break;
      default:
        assertNeverStatus(status);
    }

    if (target.reportedTotal !== null && Number.isFinite(target.reportedTotal)) {
      hasReportedTotal = true;
      reportedSum += target.reportedTotal;
      if (target.reportedTotal > 0) {
        matchedExtracted += target.extractedUnique;
      }
    } else {
      missingReportedCount++;
    }

    if (target.capNotice) {
      disclosures.add(target.capNotice);
    }
  }

  if (missingReportedCount > 0) {
    disclosures.add(
      `${missingReportedCount} of ${normalizedTargets.length} target(s) did not expose a reported header total and were excluded from aggregate coverage percentage.`
    );
  }

  const totalReportedSum = hasReportedTotal ? reportedSum : null;
  let aggregateCoveragePercent: number | null = null;
  if (totalReportedSum !== null && totalReportedSum > 0) {
    const rawPct = (matchedExtracted / totalReportedSum) * 100;
    aggregateCoveragePercent = Math.min(100, Math.max(0, Number(rawPct.toFixed(2))));
  }

  return {
    runId: input.runId,
    generatedAt,
    authorizingAccount,
    targetsTotal: normalizedTargets.length,
    targetsCompleted,
    targetsSkippedPrivacy,
    targetsRateLimited,
    targetsFailed,
    targetsPending,
    totalReportedSum,
    totalUniqueCaptured: input.pipelineStats.totalUnique,
    aggregateCoveragePercent,
    activeCount: input.pipelineStats.activeCount,
    renamedCount: input.pipelineStats.renamedCount,
    missingOrDeletedCount: input.pipelineStats.missingOrDeletedCount,
    capDisclosures: Array.from(disclosures),
    targets: normalizedTargets,
  };
}

/**
 * Formats a `BatchCoverageReport` as human-readable Markdown with queue totals,
 * platform-cap disclosures, and a per-target coverage table.
 */
export function formatCoverageReportMarkdown(report: BatchCoverageReport): string {
  const lines: string[] = [
    "# Batch Coverage Report",
    "",
    `- **Run ID:** ${report.runId}`,
    `- **Generated At:** ${report.generatedAt}`,
    `- **Authorizing Account:** ${report.authorizingAccount || "(unspecified)"}`,
    "",
    "## Summary",
    "",
    `- **Targets Total:** ${formatCount(report.targetsTotal)}`,
    `- **Completed:** ${formatCount(report.targetsCompleted)}`,
    `- **Skipped (Privacy):** ${formatCount(report.targetsSkippedPrivacy)}`,
    `- **Blocked (Rate Limit):** ${formatCount(report.targetsRateLimited)}`,
    `- **Failed / Auth Blocked:** ${formatCount(report.targetsFailed)}`,
    `- **Pending / Running / Paused:** ${formatCount(report.targetsPending)}`,
    `- **Total Reported Header Sum:** ${formatCount(report.totalReportedSum)}`,
    `- **Total Unique Captured:** ${formatCount(report.totalUniqueCaptured)}`,
    `- **Aggregate Coverage:** ${formatPercent(report.aggregateCoveragePercent)}`,
    `- **Lifecycle Breakdown:** Active ${formatCount(report.activeCount)} · Renamed ${formatCount(report.renamedCount)} · Missing/Deleted ${formatCount(report.missingOrDeletedCount)}`,
    "",
    "## Platform Cap & Coverage Disclosures",
    "",
  ];

  if (report.capDisclosures.length === 0) {
    lines.push("- None");
  } else {
    for (const disclosure of report.capDisclosures) {
      lines.push(`- ${disclosure}`);
    }
  }

  lines.push(
    "",
    "## Per-Target Breakdown",
    "",
    "| Target | Type | Status | Reported | Extracted | New Unique | Coverage | Notes |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |"
  );

  for (const target of report.targets) {
    const note = target.capNotice || target.blockReason || target.errorMessage || "-";
    lines.push(
      `| ${escapeMarkdownCell(target.slugOrId)} | ${target.followType} | ${target.status} | ${formatCount(target.reportedTotal)} | ${formatCount(target.extractedUnique)} | ${formatCount(target.newUniqueContributed)} | ${formatPercent(target.coveragePercent)} | ${escapeMarkdownCell(note)} |`
    );
  }

  lines.push("");
  return lines.join("\n");
}

/**
 * Serializes per-target coverage ledger rows into UTF-8 BOM + RFC 4180 CSV.
 */
export function serializeCoverageReportCsv(report: BatchCoverageReport): string {
  const header = `\uFEFF${COVERAGE_CSV_COLUMNS.join(",")}\r\n`;
  if (report.targets.length === 0) {
    return header;
  }

  const rows = report.targets.map((target) =>
    COVERAGE_CSV_COLUMNS.map((col) => escapeCsvCell(target[col])).join(",")
  );
  return `${header}${rows.join("\r\n")}\r\n`;
}
