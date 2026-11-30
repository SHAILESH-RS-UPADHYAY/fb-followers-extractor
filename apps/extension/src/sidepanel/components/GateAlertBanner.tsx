import type { BlockReason } from "@fb-extractor/core";
import { ArrowRight, ArrowsClockwise, Warning } from "@phosphor-icons/react";

interface GateAlertBannerProps {
  reason: BlockReason;
  detail: string | null;
  onResume: () => void;
  onSkipTarget?: () => void;
  targetLabel?: string;
  hasMoreTargets?: boolean;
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
      "Facebook requested an identity or security check. Complete it manually in the tab, then click Resume.",
  },
  privacy_restricted: {
    title: "List Unavailable or Soft Cooldown",
    guidance:
      "Facebook hid remaining entries, reached this page's follower display cap, or triggered a temporary rate limit. Wait 10–15 min, refresh the tab, and click Resume — captured chunks are saved.",
  },
  rate_limited: {
    title: "Temporary Rate Limit",
    guidance:
      "Facebook slowed down requests. Wait a few minutes before resuming, and download buffered chunks safely.",
  },
  tab_closed: {
    title: "Target Tab Closed",
    guidance:
      "The Facebook tab was closed during extraction. Click Resume to reopen the current target URL.",
  },
};

export function GateAlertBanner({
  reason,
  detail,
  onResume,
  onSkipTarget,
  targetLabel,
  hasMoreTargets = false,
}: GateAlertBannerProps) {
  const copy = GATE_COPY[reason];

  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-md border border-[#F0DFB0] bg-[#FBF3DB] p-3.5 text-[#543800]"
    >
      <div className="flex items-start gap-2.5">
        <Warning weight="bold" className="mt-0.5 size-4 shrink-0 text-[#956400]" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="text-xs font-bold tracking-tight text-[#3E2A00]">{copy.title}</h3>
          <p className="text-xs leading-relaxed text-[#543800]">{copy.guidance}</p>
          {detail && (
            <p className="truncate font-mono text-[11px] text-[#7A5400]" title={detail}>
              {detail}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={onResume}
          className="inline-flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#D8BE78] bg-white px-3 text-xs font-semibold text-[#161614] transition-colors hover:bg-[#F7F6F3]"
        >
          <ArrowsClockwise weight="bold" className="size-3.5" />
          Resume Extraction
        </button>

        {hasMoreTargets && onSkipTarget && (
          <button
            type="button"
            onClick={onSkipTarget}
            title={targetLabel ? `Skip ${targetLabel} and advance to next profile` : undefined}
            className="inline-flex min-h-[36px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#D8BE78] bg-[#F7F6F3] px-3 text-xs font-semibold text-[#543800] transition-colors hover:bg-[#EFECE6]"
          >
            <span>Skip Target &amp; Continue</span>
            <ArrowRight weight="bold" className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
