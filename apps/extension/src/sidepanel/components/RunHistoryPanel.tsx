import { FolderOpen, History, Trash2 } from "lucide-react";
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
      <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <History className="size-7 text-slate-400" />
        <h3 className="text-sm font-semibold text-slate-800">No saved extraction runs</h3>
        <p className="max-w-[260px] text-xs leading-relaxed text-slate-500">
          Completed and paused extractions persist locally in IndexedDB so you can re-export chunks
          anytime.
        </p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-2" aria-label="Run history">
      {runs.map((run) => {
        const isSelected = run.runId === activeRunId;
        return (
          <li
            key={run.runId}
            className={`flex flex-col gap-2.5 rounded-xl border p-3.5 shadow-xs ${
              isSelected ? "border-blue-300 bg-blue-50/40" : "border-slate-200 bg-white"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-xs font-semibold text-slate-900">
                  {run.targets.map((t) => t.slugOrId).join(", ") || "Run"}
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  {new Date(run.createdAt).toLocaleString()}
                </span>
              </div>
              <span className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 uppercase">
                {run.status}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-slate-700 tabular-nums">
                {run.totalRecords.toLocaleString()} rows · {run.totalChunks} chunks
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectRun(run)}
                  className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <FolderOpen className="size-3.5" />
                  Open
                </button>
                <button
                  type="button"
                  aria-label={`Delete run ${run.runId}`}
                  onClick={() => onDeleteRun(run.runId)}
                  className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
