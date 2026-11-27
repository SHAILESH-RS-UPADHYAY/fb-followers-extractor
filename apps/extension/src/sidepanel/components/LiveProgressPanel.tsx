import type { PersistedRunState } from "../../shared/messages";
import { Pause, Play, Square } from "lucide-react";

interface LiveProgressPanelProps {
  runState: PersistedRunState;
  totalExtracted: number;
  bufferedCount: number;
  chunksReady: number;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

const STATUS_BADGE: Record<PersistedRunState["status"], { label: string; classes: string }> = {
  idle: { label: "Idle", classes: "bg-slate-100 text-slate-700 border-slate-200" },
  navigating: { label: "Opening Tab", classes: "bg-blue-50 text-blue-700 border-blue-200" },
  running: { label: "Extracting", classes: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  paused: { label: "Paused", classes: "bg-amber-50 text-amber-800 border-amber-200" },
  blocked: { label: "Action Needed", classes: "bg-rose-50 text-rose-800 border-rose-200" },
  completed: { label: "Completed", classes: "bg-slate-900 text-white border-slate-900" },
  failed: { label: "Failed", classes: "bg-rose-50 text-rose-800 border-rose-200" },
};

export function LiveProgressPanel({
  runState,
  totalExtracted,
  bufferedCount,
  chunksReady,
  onPause,
  onResume,
  onStop,
}: LiveProgressPanelProps) {
  const badge = STATUS_BADGE[runState.status];
  const activeTarget = runState.targets[runState.targetIndex];
  const pct = Math.min(100, Math.round((bufferedCount / Math.max(1, runState.chunkSize)) * 100));
  const isActive = runState.status === "running" || runState.status === "navigating";

  return (
    <section
      aria-label="Live extraction status"
      className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.classes}`}
        >
          {isActive && <span className="size-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse" />}
          {badge.label}
        </span>

        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
          Target {Math.min(runState.targetIndex + 1, Math.max(1, runState.targets.length))}/
          {Math.max(1, runState.targets.length)}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-slate-50 p-2.5">
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            Extracted
          </span>
          <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
            {totalExtracted.toLocaleString()}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            Chunks
          </span>
          <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
            {chunksReady}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            In Buffer
          </span>
          <span className="font-mono text-base font-bold text-blue-700 tabular-nums">
            {bufferedCount}/{runState.chunkSize}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-blue-600 transition-[width] duration-200"
            style={{ width: `${pct}%` }}
          />
        </div>
        {activeTarget && (
          <p className="truncate font-mono text-[11px] text-slate-500" title={activeTarget.targetUrl}>
            {activeTarget.targetUrl}
          </p>
        )}
      </div>

      {(isActive || runState.status === "paused") && (
        <div className="grid grid-cols-2 gap-2">
          {isActive ? (
            <button
              type="button"
              onClick={onPause}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <Pause className="size-3.5" />
              Pause
            </button>
          ) : (
            <button
              type="button"
              onClick={onResume}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <Play className="size-3.5 fill-current" />
              Resume
            </button>
          )}

          <button
            type="button"
            onClick={onStop}
            className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-800 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
          >
            <Square className="size-3.5 fill-current" />
            Stop &amp; Save Chunk
          </button>
        </div>
      )}
    </section>
  );
}
