import type { BlockReason } from "@fb-extractor/core";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface GateAlertBannerProps {
  reason: BlockReason;
  detail: string | null;
  onResume: () => void;
}

const GATE_COPY: Record<BlockReason, { title: string; guidance: string }> = {
  login_wall: {
    title: "Facebook Login Required",
    guidance:
      "Sign in to your Facebook account in the open tab, then click Resume below. This tool never stores passwords or bypasses login gates.",
  },
  checkpoint: {
    title: "Security Check Detected",
    guidance:
      "Facebook requested an identity or security verification. Complete it manually in the tab, then click Resume.",
  },
  privacy_restricted: {
    title: "List Hidden or Unavailable",
    guidance:
      "This profile's followers/following list is private, empty, or restricted for your account.",
  },
  rate_limited: {
    title: "Temporary Rate Limit",
    guidance:
      "Facebook slowed down requests. Wait a few minutes before resuming, and keep buffered chunks downloaded.",
  },
  tab_closed: {
    title: "Target Tab Closed",
    guidance:
      "The Facebook tab was closed during extraction. Click Resume to reopen the current target URL.",
  },
};

export function GateAlertBanner({ reason, detail, onResume }: GateAlertBannerProps) {
  const copy = GATE_COPY[reason];

  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-950"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
        <div className="flex flex-col gap-1">
          <h3 className="text-xs font-bold tracking-tight">{copy.title}</h3>
          <p className="text-xs leading-relaxed text-amber-900">{copy.guidance}</p>
          {detail && (
            <p className="truncate font-mono text-[11px] text-amber-800/80" title={detail}>
              {detail}
            </p>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onResume}
        className="inline-flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 text-xs font-semibold text-amber-950 transition-colors hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700"
      >
        <RefreshCw className="size-3.5" />
        Resume Extraction
      </button>
    </div>
  );
}
