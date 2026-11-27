import { ClockCounterClockwise, FolderOpen, Trash } from "@phosphor-icons/react";
import type { StoredRunSummary } from "../db/chunk-store";

interface RunHistoryPanelProps {
  runs: StoredRunSummary[];
  activeRunId: string | null;
  onSelectRun: (run: StoredRunSummary) => void;
  onDeleteRun: (runId: string) => void;
}

export function RunHistoryPanel({
  runs,
  activeRunId,
  onSelectRun,
  onDeleteRun,
}: RunHistoryPanelProps) {
  if (runs.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-[#D0CEC5] bg-white px-6 py-12 text-center">
        <ClockCounterClockwise weight="regular" className="size-7 text-[#787770]" />
        <h3 className="text-sm font-semibold text-[#161614]">No saved extraction runs</h3>
        <p className="max-w-[260px] text-xs leading-relaxed text-[#575650]">
          Completed and paused runs persist locally in IndexedDB so you can re-export chunks
          anytime.
        </p>
      </div>
    );
  }

  return (
    <ul
      className="divide-y divide-[#E5E4DE] rounded-md border border-[#E5E4DE] bg-white"
      aria-label="Run history"
    >
      {runs.map((run) => {
        const isSelected = run.runId === activeRunId;
        return (
          <li
            key={run.runId}
            className={`flex flex-col gap-2.5 p-3.5 ${isSelected ? "bg-[#F7F6F3]" : ""}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-xs font-semibold text-[#161614]">
                  {run.targets.map((t) => t.slugOrId).join(", ") || "Run"}
                </span>
                <span className="font-mono text-[11px] text-[#575650]">
                  {new Date(run.createdAt).toLocaleString()}
                </span>
              </div>
              <span className="shrink-0 rounded border border-[#E5E4DE] bg-[#F1F0EA] px-2 py-0.5 text-[10px] font-semibold text-[#161614] uppercase">
                {run.status}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-[#575650] tabular-nums">
                {run.totalRecords.toLocaleString()} rows · {run.totalChunks} chunks
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectRun(run)}
                  className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border border-[#D0CEC5] bg-white px-2.5 text-xs font-semibold text-[#161614] hover:bg-[#F7F6F3]"
                >
                  <FolderOpen weight="bold" className="size-3.5" />
                  Open
                </button>
                <button
                  type="button"
                  aria-label={`Delete run ${run.runId}`}
                  onClick={() => onDeleteRun(run.runId)}
                  className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md border border-[#F5C6C7] bg-[#FDEBEC] text-[#992B29] hover:bg-[#FAD7D9]"
                >
                  <Trash weight="bold" className="size-3.5" />
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
