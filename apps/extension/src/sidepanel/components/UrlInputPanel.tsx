import type { FollowSelection, NormalizedTarget, PacingMode } from "@fb-extractor/core";
import { Crosshair, LinkSimple, Play, UploadSimple } from "@phosphor-icons/react";
import { useRef } from "react";

interface UrlInputPanelProps {
  rawInput: string;
  onRawInputChange: (val: string) => void;
  followSelection: FollowSelection;
  onFollowSelectionChange: (val: FollowSelection) => void;
  pacingMode: PacingMode;
  onPacingModeChange: (val: PacingMode) => void;
  chunkSize: number;
  onChunkSizeChange: (val: number) => void;
  resultsLimit: number;
  onResultsLimitChange: (val: number) => void;
  flatJson: boolean;
  onFlatJsonChange: (val: boolean) => void;
  authorizingAccount: string;
  onAuthorizingAccountChange: (val: string) => void;
  autoSkipPrivacy: boolean;
  onAutoSkipPrivacyChange: (val: boolean) => void;
  importStatus?: string | null;
  onImportMetaJson: (file: File) => void;
  parsedValid: NormalizedTarget[];
  parsedInvalid: Array<{ input: string; reason: string }>;
  isBusy: boolean;
  onUseCurrentTab: () => void;
  onStartRun: () => void;
}

const CHUNK_PRESETS = [100, 250, 500, 1000, 2500, 5000];
const RELATIONSHIP_OPTIONS: Array<{ value: FollowSelection; label: string }> = [
  { value: "followers", label: "Followers" },
  { value: "following", label: "Following" },
  { value: "both", label: "Both" },
];
const LIMIT_PRESETS = [
  { label: "All", value: 0 },
  { label: "500", value: 500 },
  { label: "1K", value: 1000 },
  { label: "10K", value: 10000 },
  { label: "50K", value: 50000 },
  { label: "100K", value: 100000 },
  { label: "500K", value: 500000 },
  { label: "1M", value: 1000000 },
];
const PACING_OPTIONS: Array<{ value: PacingMode; label: string; hint: string }> = [
  { value: "gentle", label: "Gentle (Recommended)", hint: "4–7s · 25s rest/100" },
  { value: "standard", label: "Standard", hint: "1.4–2.8s · No rest" },
];

export function UrlInputPanel({
  rawInput,
  onRawInputChange,
  followSelection,
  onFollowSelectionChange,
  pacingMode,
  onPacingModeChange,
  chunkSize,
  onChunkSizeChange,
  resultsLimit,
  onResultsLimitChange,
  flatJson,
  onFlatJsonChange,
  authorizingAccount,
  onAuthorizingAccountChange,
  autoSkipPrivacy,
  onAutoSkipPrivacyChange,
  importStatus = null,
  onImportMetaJson,
  parsedValid,
  parsedInvalid,
  isBusy,
  onUseCurrentTab,
  onStartRun,
}: UrlInputPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <section
      aria-label="Extraction configuration"
      className="flex flex-col divide-y divide-[#E5E4DE] rounded-md border border-[#E5E4DE] bg-white"
    >
      {/* Section 1: Target input */}
      <div className="flex flex-col gap-2.5 p-4">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="fb-target-input"
            className="text-xs font-semibold tracking-tight text-[#161614]"
          >
            Target Profiles
          </label>
          <button
            type="button"
            onClick={onUseCurrentTab}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-[#E5E4DE] bg-[#F7F6F3] px-2.5 py-1 text-[11px] font-medium text-[#161614] transition-colors hover:bg-[#EFECE6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181B]"
          >
            <Crosshair weight="bold" className="size-3.5 text-[#C2410C]" />
            Use Active Tab
          </button>
        </div>

        <textarea
          id="fb-target-input"
          aria-label="Profile Links, Usernames, or IDs"
          rows={4}
          value={rawInput}
          onChange={(e) => onRawInputChange(e.target.value)}
          placeholder={"facebook.com/DKShivakumar.official\n@cristiano\n100001234567890"}
          className="w-full resize-y rounded-md border border-[#D0CEC5] bg-[#FBFBFA] px-3 py-2 font-mono text-xs leading-5 text-[#161614] placeholder:text-[#8E8C84] focus:border-[#18181B] focus:bg-white focus:outline-none"
        />

        <p className="text-[11px] leading-relaxed text-[#575650]">
          Paste one or multiple Facebook links, <span className="font-mono">@handles</span>,
          usernames, or numeric IDs.
        </p>

        {parsedValid.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {parsedValid.slice(0, 6).map((target) => (
              <span
                key={target.targetUrl}
                title={target.targetUrl}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-[#E5E4DE] bg-[#F7F6F3] px-2 py-0.5 text-[11px] font-medium text-[#161614]"
              >
                <LinkSimple weight="bold" className="size-3 shrink-0 text-[#575650]" />
                <span className="truncate font-mono">{target.slugOrId}</span>
                <span className="text-[#787770]">/{target.followType}</span>
                {target.kind === "search" && (
                  <span className="rounded bg-[#FBF3DB] px-1 text-[10px] font-semibold text-[#956400]">
                    search
                  </span>
                )}
              </span>
            ))}
            {parsedValid.length > 6 && (
              <span className="inline-flex items-center rounded-md border border-[#E5E4DE] bg-[#F7F6F3] px-2 py-0.5 font-mono text-[11px] text-[#575650]">
                +{parsedValid.length - 6} more
              </span>
            )}
          </div>
        )}

        {parsedInvalid.length > 0 && (
          <div
            role="alert"
            className="rounded-md border border-[#F5C6C7] bg-[#FDEBEC] px-3 py-2 text-xs text-[#992B29]"
          >
            {parsedInvalid[0]?.input}: {parsedInvalid[0]?.reason}
          </div>
        )}
      </div>

      {/* Section 2: Relationship & Batching */}
      <div className="flex flex-col gap-3.5 p-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold tracking-tight text-[#161614]">
            Relationship Scope
          </span>
          <div
            role="group"
            aria-label="Follow list type"
            className="grid grid-cols-3 gap-1 rounded-md border border-[#E5E4DE] bg-[#F7F6F3] p-1"
          >
            {RELATIONSHIP_OPTIONS.map((opt) => {
              const active = followSelection === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onFollowSelectionChange(opt.value)}
                  className={`min-h-[32px] cursor-pointer rounded-[4px] text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#18181B] ${
                    active
                      ? "border border-[#E5E4DE] bg-white text-[#161614]"
                      : "text-[#575650] hover:text-[#161614]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="chunk-size-select"
              className="text-xs font-semibold tracking-tight text-[#161614]"
            >
              Chunk Size
            </label>
            <select
              id="chunk-size-select"
              value={chunkSize}
              onChange={(e) => onChunkSizeChange(Number(e.target.value))}
              className="min-h-[38px] rounded-md border border-[#D0CEC5] bg-white px-2.5 font-mono text-xs font-medium text-[#161614] focus:border-[#18181B] focus:outline-none"
            >
              {CHUNK_PRESETS.map((size) => (
                <option key={size} value={size}>
                  {size} rows / file
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="results-limit-input"
              className="text-xs font-semibold tracking-tight text-[#161614]"
            >
              Followers Limit
            </label>
            <input
              id="results-limit-input"
              aria-label="Followers Limit (0 = All)"
              type="number"
              min={0}
              step={100}
              value={resultsLimit}
              onChange={(e) => onResultsLimitChange(Math.max(0, Number(e.target.value) || 0))}
              className="min-h-[38px] rounded-md border border-[#D0CEC5] bg-white px-2.5 font-mono text-xs font-medium text-[#161614] tabular-nums focus:border-[#18181B] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#575650]">
            <span>Max rows preset</span>
            <span className="font-mono text-[#787770]">
              {resultsLimit === 0 ? "All visible" : `${resultsLimit.toLocaleString()} max`}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1" aria-label="Quick follower limit presets">
            {LIMIT_PRESETS.map((preset) => {
              const active = resultsLimit === preset.value;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onResultsLimitChange(preset.value)}
                  className={`min-h-[30px] cursor-pointer rounded-md border font-mono text-[11px] font-semibold transition-colors ${
                    active
                      ? "border-[#18181B] bg-[#18181B] text-white"
                      : "border-[#E5E4DE] bg-[#F7F6F3] text-[#161614] hover:bg-[#EFECE6]"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold tracking-tight text-[#161614]">
            Scroll Pacing
          </span>
          <div
            role="group"
            aria-label="Scroll pacing mode"
            className="grid grid-cols-2 gap-1.5"
          >
            {PACING_OPTIONS.map((opt) => {
              const active = pacingMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onPacingModeChange(opt.value)}
                  className={`flex flex-col items-start rounded-md border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? "border-[#18181B] bg-[#F7F6F3] text-[#161614]"
                      : "border-[#E5E4DE] bg-white text-[#575650] hover:bg-[#FBFBFA]"
                  }`}
                >
                  <span className="text-[11px] font-semibold text-[#161614]">{opt.label}</span>
                  <span className="font-mono text-[10px] text-[#787770]">{opt.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Authorizing Session (Provenance Label) & Auto-skip privacy toggle */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="authorizing-session-input"
            className="text-xs font-semibold tracking-tight text-[#161614]"
          >
            Authorizing Session
          </label>
          <input
            id="authorizing-session-input"
            aria-label="Authorizing Session"
            type="text"
            value={authorizingAccount}
            onChange={(e) => onAuthorizingAccountChange(e.target.value)}
            placeholder="e.g. Brand Admin (Main Session)"
            className="min-h-[36px] w-full rounded-md border border-[#D0CEC5] bg-white px-2.5 text-xs text-[#161614] placeholder:text-[#8E8C84] focus:border-[#18181B] focus:outline-none"
          />
          <span className="text-[10px] text-[#787770]">
            Non-secret provenance label recorded in audited exports &amp; coverage reports.
          </span>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[#575650]">
          <span className="font-medium text-[#161614]">Auto-skip private profiles</span>
          <input
            type="checkbox"
            aria-label="Auto-skip private profiles"
            checked={autoSkipPrivacy}
            onChange={(e) => onAutoSkipPrivacyChange(e.target.checked)}
            className="size-4 shrink-0 accent-[#18181B]"
          />
        </label>
      </div>

      {/* Section 3: Output mode + Primary CTA + Meta DYI Import */}
      <div className="flex flex-col gap-3 bg-[#FBFBFA] p-4">
        <label className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[#575650]">
          <span className="font-medium">Flat JSON array (Apify item format)</span>
          <input
            type="checkbox"
            checked={flatJson}
            onChange={(e) => onFlatJsonChange(e.target.checked)}
            className="size-4 accent-[#18181B]"
          />
        </label>

        <button
          type="button"
          disabled={isBusy || parsedValid.length === 0}
          onClick={onStartRun}
          className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-[#18181B] px-4 text-sm font-semibold text-white transition-all hover:bg-[#27272A] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-[#E5E4DE] disabled:text-[#787770] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181B]"
        >
          <Play weight="fill" className="size-3.5" />
          Extract Followers
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          aria-label="Import Meta JSON file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onImportMetaJson(file);
          }}
        />
        <button
          type="button"
          disabled={isBusy}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex min-h-[36px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#D0CEC5] bg-white px-3 text-xs font-semibold text-[#161614] transition-colors hover:bg-[#F7F6F3] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <UploadSimple weight="bold" className="size-3.5 text-[#575650]" />
          Import Meta JSON
        </button>

        {importStatus && (
          <div className="rounded-md border border-[#CBE0C9] bg-[#EDF3EC] px-2.5 py-1.5 text-[11px] font-medium text-[#2E5E33]">
            {importStatus}
          </div>
        )}
      </div>
    </section>
  );
}
