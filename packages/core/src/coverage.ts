import { serializeTableToCsv, type CsvCellValue } from "./exporter";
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

function assertNeverStatus(status: never): never {
  throw new Error(`Unhandled TargetOutcomeStatus: ${String(status)}`);
}

function sanitizeReportedTotal(value: number | null): number | null {
  if (value === null || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

function sanitizeNullableText(value: string | null): string | null {
  if (!value) return null;
  const cleaned = scrubSensitiveText(value).trim();
  return cleaned.length > 0 ? cleaned : null;
}

function computeTargetCoveragePercent(
  reportedTotal: number | null,
  extractedUnique: number,
  existingCoveragePercent: number | null
): number | null {
  if (reportedTotal === null || !Number.isFinite(reportedTotal) || reportedTotal <= 0) {
    return null;
  }
  if (existingCoveragePercent !== null && Number.isFinite(existingCoveragePercent)) {
    return Math.min(100, Math.max(0, Number(existingCoveragePercent.toFixed(2))));
  }
  if (!Number.isFinite(extractedUnique) || extractedUnique < 0) {
    return 0;
  }
  const pct = (extractedUnique / reportedTotal) * 100;
  return Math.min(100, Math.max(0, Number(pct.toFixed(2))));
}

function normalizeTargetEntry(target: TargetLedgerEntry): TargetLedgerEntry {
  const cleanReportedTotal = sanitizeReportedTotal(target.reportedTotal);

  return {
    ...target,
    targetUrl: scrubSensitiveText(target.targetUrl).trim(),
    sourceInput: scrubSensitiveText(target.sourceInput).trim(),
    slugOrId: scrubSensitiveText(target.slugOrId).trim(),
    reportedTotal: cleanReportedTotal,
    coveragePercent: computeTargetCoveragePercent(
      cleanReportedTotal,
      target.extractedUnique,
      target.coveragePercent
    ),
    capNotice: sanitizeNullableText(target.capNotice),
    errorMessage: sanitizeNullableText(target.errorMessage),
  };
}

function normalizeMarkdownInline(value: string): string {
  return scrubSensitiveText(value).replace(/\r?\n+/g, " ").trim();
}

function escapeMarkdownTableCell(value: string): string {
  return normalizeMarkdownInline(value).replace(/\|/g, "\\|");
}

function formatTargetMarkdownNotes(target: TargetLedgerEntry): string {
  const parts: string[] = [];
  for (const raw of [target.capNotice, target.blockReason, target.errorMessage]) {
    if (!raw) continue;
    const cleaned = escapeMarkdownTableCell(raw);
    if (cleaned) {
      parts.push(cleaned);
    }
  }
  return parts.length > 0 ? parts.join("; ") : "-";
}

function formatCount(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "N/A" : value.toLocaleString("en-US");
}

function formatPercent(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "N/A" : `${value}%`;
}

function scrubCsvCellValue(value: CsvCellValue): CsvCellValue {
  return typeof value === "string" ? scrubSensitiveText(value) : value;
}

/**
 * Aggregates per-target extraction ledgers and `AudiencePipeline` statistics into an
 * honest, auditable `BatchCoverageReport` without inflating coverage across unknown-total targets.
 */
export function buildBatchCoverageReport(
  input: BuildBatchCoverageReportInput
): BatchCoverageReport {
  const normalizedTargets = input.targets.map(normalizeTargetEntry);
  const runId = scrubSensitiveText(input.runId).trim();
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

    if (target.reportedTotal !== null) {
      hasReportedTotal = true;
      reportedSum += target.reportedTotal;
      if (
        target.reportedTotal > 0 &&
        Number.isFinite(target.extractedUnique) &&
        target.extractedUnique > 0
      ) {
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
    runId,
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
 * scrubbed metadata, platform-cap disclosures, and a per-target coverage table.
 */
export function formatCoverageReportMarkdown(report: BatchCoverageReport): string {
  const safeRunId = normalizeMarkdownInline(report.runId);
  const safeGeneratedAt = normalizeMarkdownInline(report.generatedAt);
  const safeAuthorizingAccount = normalizeMarkdownInline(report.authorizingAccount);

  const lines: string[] = [
    "# Batch Coverage Report",
    "",
    `- **Run ID:** ${safeRunId}`,
    `- **Generated At:** ${safeGeneratedAt}`,
    `- **Authorizing Account:** ${safeAuthorizingAccount || "(unspecified)"}`,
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

  const cleanDisclosures = report.capDisclosures
    .map((disclosure) => normalizeMarkdownInline(disclosure))
    .filter((disclosure) => disclosure.length > 0);

  if (cleanDisclosures.length === 0) {
    lines.push("- None");
  } else {
    for (const disclosure of cleanDisclosures) {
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
    const cleanReported = sanitizeReportedTotal(target.reportedTotal);
    const cleanCoverage = computeTargetCoveragePercent(
      cleanReported,
      target.extractedUnique,
      target.coveragePercent
    );
    lines.push(
      `| ${escapeMarkdownTableCell(target.slugOrId)} | ${target.followType} | ${target.status} | ${formatCount(cleanReported)} | ${formatCount(target.extractedUnique)} | ${formatCount(target.newUniqueContributed)} | ${formatPercent(cleanCoverage)} | ${formatTargetMarkdownNotes(target)} |`
    );
  }

  lines.push("");
  return lines.join("\n");
}

/**
 * Serializes per-target coverage ledger rows into UTF-8 BOM + RFC 4180 CSV with secret scrubbing.
 */
export function serializeCoverageReportCsv(report: BatchCoverageReport): string {
  return serializeTableToCsv(
    report.targets,
    COVERAGE_CSV_COLUMNS,
    (target, col) => scrubCsvCellValue(target[col])
  );
}
