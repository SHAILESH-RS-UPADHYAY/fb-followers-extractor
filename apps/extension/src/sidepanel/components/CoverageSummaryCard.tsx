import {
  scrubSensitiveText,
  type BatchCoverageReport,
  type TargetOutcomeStatus,
} from "@fb-extractor/core";
import { ChartBar, FileCode, FileCsv, FileText, Warning } from "@phosphor-icons/react";

interface CoverageSummaryCardProps {
  report: BatchCoverageReport;
  isActive: boolean;
  isExportingCoverage?: boolean;
  onDownloadCoverageCsv: () => void;
  onDownloadCoverageJson: () => void;
  onDownloadCoverageMarkdown: () => void;
}

const STATUS_COLORS: Record<TargetOutcomeStatus, { bg: string; text: string; label: string }> = {
  pending: { bg: "bg-[#F1F0EA]", text: "text-[#575650]", label: "Pending" },
  running: { bg: "bg-[#EDF3EC]", text: "text-[#2E5E33]", label: "Running" },
  completed: { bg: "bg-[#EDF3EC]", text: "text-[#2E5E33]", label: "Done" },
  paused: { bg: "bg-[#FBF3DB]", text: "text-[#956400]", label: "Paused" },
  skipped_privacy: { bg: "bg-[#FDEBEC]", text: "text-[#992B29]", label: "Skipped" },
  blocked_auth: { bg: "bg-[#FDEBEC]", text: "text-[#992B29]", label: "Auth" },
  blocked_rate_limit: { bg: "bg-[#FDEBEC]", text: "text-[#992B29]", label: "Rate" },
  failed: { bg: "bg-[#FDEBEC]", text: "text-[#992B29]", label: "Failed" },
};

function formatCount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return value.toLocaleString();
}

function formatPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value}%`;
}

export function CoverageSummaryCard({
  report,
  isActive,
  isExportingCoverage = false,
  onDownloadCoverageCsv,
  onDownloadCoverageJson,
  onDownloadCoverageMarkdown,
}: CoverageSummaryCardProps) {
  const blockedTotal = report.targetsRateLimited + report.targetsFailed;
  const disclosures = Array.from(
    new Set(
      report.capDisclosures
        .map((d) => scrubSensitiveText(d).trim())
        .filter((d) => d.length > 0)
    )
  );

  return (
    <section
      aria-label="Batch coverage summary"
      className="flex flex-col gap-3 rounded-md border border-[#E5E4DE] bg-white p-4"
    >
      {/* Headline */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ChartBar weight="bold" className="size-4 shrink-0 text-[#575650]" />
          <span className="truncate text-xs font-semibold tracking-tight text-[#161614]">
            Batch Coverage
          </span>
        </div>
        <span className="shrink-0 rounded-md border border-[#E5E4DE] bg-[#F7F6F3] px-2 py-0.5 font-mono text-[11px] font-bold text-[#161614] tabular-nums">
          {report.targetsCompleted}/{report.targetsTotal} · {formatPct(report.aggregateCoveragePercent)}
        </span>
      </div>

      {/* Summary metrics grid (380px safe) */}
      <div className="grid grid-cols-3 divide-x divide-[#E5E4DE] rounded-md border border-[#E5E4DE] bg-[#F7F6F3]">
        <div className="flex flex-col px-2.5 py-1.5">
          <span className="text-[10px] font-semibold tracking-wider text-[#575650] uppercase">
            Done / Skip
          </span>
          <span className="font-mono text-xs font-bold text-[#161614] tabular-nums">
            {report.targetsCompleted} / {report.targetsSkippedPrivacy}
          </span>
        </div>
        <div className="flex flex-col px-2.5 py-1.5">
          <span className="text-[10px] font-semibold tracking-wider text-[#575650] uppercase">
            Blocked
          </span>
          <span className="font-mono text-xs font-bold text-[#992B29] tabular-nums">
            {blockedTotal}
          </span>
        </div>
        <div className="flex flex-col px-2.5 py-1.5">
          <span className="text-[10px] font-semibold tracking-wider text-[#575650] uppercase">
            Captured
          </span>
          <span className="font-mono text-xs font-bold text-[#161614] tabular-nums">
            {formatCount(report.totalUniqueCaptured)}
          </span>
        </div>
      </div>

      {/* Per-target scrollable rows (compact even at 100 profiles) */}
      <ul
        className="flex max-h-[200px] flex-col divide-y divide-[#E5E4DE] overflow-y-auto"
        aria-label="Per-target coverage"
      >
        {report.targets.map((entry, idx) => {
          const statusMeta = STATUS_COLORS[entry.status];
          return (
            <li
              key={`${entry.targetUrl}-${entry.followType}-${idx}`}
              className="flex items-center gap-2 py-1.5"
            >
              <span
                className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusMeta.bg} ${statusMeta.text}`}
              >
                {statusMeta.label}
              </span>
              <span
                className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#161614]"
                title={entry.slugOrId}
              >
                {entry.slugOrId}
              </span>
              <span className="shrink-0 font-mono text-[10px] text-[#575650] tabular-nums">
                {formatCount(entry.extractedUnique)}/{formatCount(entry.reportedTotal)}
              </span>
              <span className="w-[38px] shrink-0 text-right font-mono text-[10px] font-semibold text-[#161614] tabular-nums">
                {formatPct(entry.coveragePercent)}
              </span>
            </li>
          );
        })}
      </ul>

      {/* Platform Cap & Disclosure Notes */}
      {disclosures.length > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-[#F0DFB0] bg-[#FBF3DB] px-3 py-2 text-[11px] text-[#956400]">
          <Warning weight="bold" className="mt-0.5 size-3.5 shrink-0" />
          <div className="flex min-w-0 flex-col gap-0.5">
            {disclosures.map((notice, i) => (
              <span key={i} className="break-words">
                {notice}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Coverage Download buttons */}
      {!isActive && (
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={isExportingCoverage}
            onClick={onDownloadCoverageCsv}
            className="inline-flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-[#D0CEC5] bg-white px-1.5 py-1.5 text-[10px] leading-none font-semibold whitespace-nowrap text-[#161614] hover:bg-[#F7F6F3] disabled:cursor-wait disabled:opacity-60"
          >
            <FileCsv weight="bold" className="size-3.5 shrink-0 text-[#2E5E33]" />
            <span>Coverage CSV</span>
          </button>
          <button
            type="button"
            disabled={isExportingCoverage}
            onClick={onDownloadCoverageJson}
            className="inline-flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-[#D0CEC5] bg-white px-1.5 py-1.5 text-[10px] leading-none font-semibold whitespace-nowrap text-[#161614] hover:bg-[#F7F6F3] disabled:cursor-wait disabled:opacity-60"
          >
            <FileCode weight="bold" className="size-3.5 shrink-0 text-[#575650]" />
            <span>Coverage JSON</span>
          </button>
          <button
            type="button"
            disabled={isExportingCoverage}
            onClick={onDownloadCoverageMarkdown}
            className="inline-flex min-h-[42px] cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-[#D0CEC5] bg-white px-1.5 py-1.5 text-[10px] leading-none font-semibold whitespace-nowrap text-[#161614] hover:bg-[#F7F6F3] disabled:cursor-wait disabled:opacity-60"
          >
            <FileText weight="bold" className="size-3.5 shrink-0 text-[#575650]" />
            <span>Coverage MD</span>
          </button>
        </div>
      )}
    </section>
  );
}
