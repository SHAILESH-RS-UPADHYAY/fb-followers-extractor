import type { PersistedRunState } from "../../shared/messages";
import { Pause, Play, Stop } from "@phosphor-icons/react";

interface LiveProgressPanelProps {
  runState: PersistedRunState;
  totalExtracted: number;
  bufferedCount: number;
  chunksReady: number;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onOpenChunks: () => void;
}

const STATUS_BADGE: Record<PersistedRunState["status"], { label: string; classes: string }> = {
  idle: { label: "Idle", classes: "bg-[#F1F0EA] text-[#575650] border-[#E5E4DE]" },
  navigating: { label: "Opening Tab", classes: "bg-[#E1F3FE] text-[#1F6C9F] border-[#C5E4FA]" },
  running: { label: "Extracting", classes: "bg-[#EDF3EC] text-[#2E5E33] border-[#CBE0C9]" },
  paused: { label: "Paused", classes: "bg-[#FBF3DB] text-[#956400] border-[#F0DFB0]" },
  blocked: { label: "Action Needed", classes: "bg-[#FDEBEC] text-[#992B29] border-[#F5C6C7]" },
  completed: { label: "Completed", classes: "bg-[#18181B] text-white border-[#18181B]" },
  failed: { label: "Failed", classes: "bg-[#FDEBEC] text-[#992B29] border-[#F5C6C7]" },
};

export function LiveProgressPanel({
  runState,
  totalExtracted,
  bufferedCount,
  chunksReady,
  onPause,
  onResume,
  onStop,
  onOpenChunks,
}: LiveProgressPanelProps) {
  const badge = STATUS_BADGE[runState.status];
  const activeTarget = runState.targets[runState.targetIndex];
  const pct = Math.min(100, Math.round((bufferedCount / Math.max(1, runState.chunkSize)) * 100));
  const isActive = runState.status === "running" || runState.status === "navigating";

  return (
    <section
      aria-label="Live extraction status"
      className="flex flex-col gap-3 rounded-md border border-[#E5E4DE] bg-white p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.classes}`}
        >
          {isActive && (
            <span className="size-1.5 rounded-full bg-[#2E5E33] motion-safe:animate-pulse" />
          )}
          {badge.label}
        </span>

        <span className="font-mono text-[11px] text-[#575650] tabular-nums">
          Target {Math.min(runState.targetIndex + 1, Math.max(1, runState.targets.length))}/
          {Math.max(1, runState.targets.length)}
        </span>
      </div>

      <div className="grid grid-cols-3 divide-x divide-[#E5E4DE] rounded-md border border-[#E5E4DE] bg-[#F7F6F3]">
        <div className="flex flex-col px-3 py-2">
          <span className="text-[10px] font-semibold tracking-wider text-[#575650] uppercase">
            Extracted
          </span>
          <span className="font-mono text-base font-bold text-[#161614] tabular-nums">
            {totalExtracted.toLocaleString()}
          </span>
        </div>
        <div className="flex flex-col px-3 py-2">
          <span className="text-[10px] font-semibold tracking-wider text-[#575650] uppercase">
            Chunks
          </span>
          <span className="font-mono text-base font-bold text-[#161614] tabular-nums">
            {chunksReady}
          </span>
        </div>
        <div className="flex flex-col px-3 py-2">
          <span className="text-[10px] font-semibold tracking-wider text-[#575650] uppercase">
            Buffer
          </span>
          <span className="font-mono text-base font-bold text-[#C2410C] tabular-nums">
            {bufferedCount}/{runState.chunkSize}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFECE6]">
          <div
            className="h-full rounded-full bg-[#18181B] transition-[width] duration-200"
            style={{ width: `${pct}%` }}
          />
        </div>
        {activeTarget && (
          <p className="truncate font-mono text-[11px] text-[#575650]" title={activeTarget.targetUrl}>
            {activeTarget.targetUrl}
          </p>
        )}
        {runState.pacingNote && (
          <div className="rounded-md border border-[#E5E4DE] bg-[#F7F6F3] px-2.5 py-1.5 font-mono text-[11px] text-[#575650]">
            {runState.pacingNote}
          </div>
        )}
        {runState.status === "failed" && runState.lastError && (
          <div
            role="alert"
            className="rounded-md border border-[#F5C6C7] bg-[#FDEBEC] px-2.5 py-1.5 text-[11px] text-[#992B29]"
          >
            {runState.lastError}
          </div>
        )}
      </div>

      {chunksReady > 0 && !isActive && (
        <button
          type="button"
          onClick={onOpenChunks}
          className="inline-flex min-h-[36px] w-full cursor-pointer items-center justify-center rounded-md border border-[#D0CEC5] bg-[#F7F6F3] px-3 text-xs font-semibold text-[#161614] hover:bg-[#EFECE6]"
        >
          View &amp; Download Chunks ({chunksReady})
        </button>
      )}

      {(isActive || runState.status === "paused") && (
        <div className="grid grid-cols-2 gap-2">
          {isActive ? (
            <button
              type="button"
              onClick={onPause}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#D0CEC5] bg-white px-3 text-xs font-semibold text-[#161614] hover:bg-[#F7F6F3]"
            >
              <Pause weight="bold" className="size-3.5" />
              Pause
            </button>
          ) : (
            <button
              type="button"
              onClick={onResume}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[#18181B] px-3 text-xs font-semibold text-white hover:bg-[#27272A]"
            >
              <Play weight="fill" className="size-3.5" />
              Resume
            </button>
          )}

          <button
            type="button"
            onClick={onStop}
            className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#F5C6C7] bg-[#FDEBEC] px-3 text-xs font-semibold text-[#992B29] hover:bg-[#FAD7D9]"
          >
            <Stop weight="fill" className="size-3.5" />
            Stop &amp; Save
          </button>
        </div>
      )}
    </section>
  );
}
