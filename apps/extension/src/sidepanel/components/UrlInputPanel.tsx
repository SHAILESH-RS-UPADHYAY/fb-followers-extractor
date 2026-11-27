import type { FollowSelection, NormalizedTarget } from "@fb-extractor/core";
import { Compass, Link2, Play, Sparkles } from "lucide-react";

interface UrlInputPanelProps {
  rawInput: string;
  onRawInputChange: (val: string) => void;
  followSelection: FollowSelection;
  onFollowSelectionChange: (val: FollowSelection) => void;
  chunkSize: number;
  onChunkSizeChange: (val: number) => void;
  resultsLimit: number;
  onResultsLimitChange: (val: number) => void;
  flatJson: boolean;
  onFlatJsonChange: (val: boolean) => void;
  parsedValid: NormalizedTarget[];
  parsedInvalid: Array<{ input: string; reason: string }>;
  isBusy: boolean;
  onUseCurrentTab: () => void;
  onStartRun: () => void;
}

const CHUNK_PRESETS = [100, 250, 500, 1000];
const RELATIONSHIP_OPTIONS: Array<{ value: FollowSelection; label: string }> = [
  { value: "followers", label: "Followers" },
  { value: "following", label: "Following" },
  { value: "both", label: "Both" },
];

export function UrlInputPanel({
  rawInput,
  onRawInputChange,
  followSelection,
  onFollowSelectionChange,
  chunkSize,
  onChunkSizeChange,
  resultsLimit,
  onResultsLimitChange,
  flatJson,
  onFlatJsonChange,
  parsedValid,
  parsedInvalid,
  isBusy,
  onUseCurrentTab,
  onStartRun,
}: UrlInputPanelProps) {
  return (
    <section
      aria-label="Extraction configuration"
      className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="fb-target-input"
            className="text-xs font-semibold tracking-wide text-slate-700 uppercase"
          >
            Profile Links, Usernames, or IDs
          </label>
          <button
            type="button"
            onClick={onUseCurrentTab}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <Compass className="size-3.5 text-blue-600" />
            Use Active Tab
          </button>
        </div>

        <textarea
          id="fb-target-input"
          rows={4}
          value={rawInput}
          onChange={(e) => onRawInputChange(e.target.value)}
          placeholder={
            "Paste one per line or comma-separated:\nhttps://www.facebook.com/DKShivakumar.official/followers\n@cristiano\n100001234567890"
          }
          className="w-full resize-y rounded-lg border border-slate-300 bg-slate-50/70 px-3 py-2.5 font-mono text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20"
        />

        {parsedValid.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {parsedValid.slice(0, 6).map((target) => (
              <span
                key={target.targetUrl}
                title={target.targetUrl}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-800"
              >
                <Link2 className="size-3 shrink-0" />
                <span className="truncate font-mono">{target.slugOrId}</span>
                <span className="text-blue-600">/{target.followType}</span>
                {target.kind === "search" && (
                  <span className="rounded bg-amber-100 px-1 text-[10px] text-amber-800">
                    search
                  </span>
                )}
              </span>
            ))}
            {parsedValid.length > 6 && (
              <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                +{parsedValid.length - 6} more
              </span>
            )}
          </div>
        )}

        {parsedInvalid.length > 0 && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            {parsedInvalid[0]?.input}: {parsedInvalid[0]?.reason}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-xs font-semibold tracking-wide text-slate-700 uppercase">
          List Type
        </span>
        <div
          role="group"
          aria-label="Follow list type"
          className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-200 bg-slate-100 p-1"
        >
          {RELATIONSHIP_OPTIONS.map((opt) => {
            const active = followSelection === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => onFollowSelectionChange(opt.value)}
                className={`min-h-[36px] cursor-pointer rounded-md text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  active
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="chunk-size-select"
            className="text-xs font-semibold tracking-wide text-slate-700 uppercase"
          >
            Chunk Size
          </label>
          <select
            id="chunk-size-select"
            value={chunkSize}
            onChange={(e) => onChunkSizeChange(Number(e.target.value))}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20"
          >
            {CHUNK_PRESETS.map((size) => (
              <option key={size} value={size}>
                {size} rows / chunk
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="results-limit-input"
            className="text-xs font-semibold tracking-wide text-slate-700 uppercase"
          >
            Followers Limit (0 = All)
          </label>
          <input
            id="results-limit-input"
            type="number"
            min={0}
            step={100}
            value={resultsLimit}
            onChange={(e) => onResultsLimitChange(Math.max(0, Number(e.target.value) || 0))}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs font-medium text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5" aria-label="Quick follower limit presets">
        <span className="mr-1 text-[11px] font-medium text-slate-500">Quick limit:</span>
        {[
          { label: "All", value: 0 },
          { label: "500", value: 500 },
          { label: "1K", value: 1000 },
          { label: "2.5K", value: 2500 },
          { label: "5K", value: 5000 },
          { label: "10K", value: 10000 },
        ].map((preset) => {
          const active = resultsLimit === preset.value;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => onResultsLimitChange(preset.value)}
              className={`cursor-pointer rounded-md border px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                active
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
        <span className="flex items-center gap-2 font-medium text-slate-700">
          <Sparkles className="size-3.5 text-slate-500" />
          Flat Apify JSON array (omit envelope)
        </span>
        <input
          type="checkbox"
          checked={flatJson}
          onChange={(e) => onFlatJsonChange(e.target.checked)}
          className="size-4 accent-blue-600"
        />
      </label>

      <button
        type="button"
        disabled={isBusy || parsedValid.length === 0}
        onClick={onStartRun}
        className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white shadow-xs transition-transform hover:bg-blue-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        <Play className="size-4 fill-current" />
        Start Zero-Token Extraction
      </button>
    </section>
  );
}
