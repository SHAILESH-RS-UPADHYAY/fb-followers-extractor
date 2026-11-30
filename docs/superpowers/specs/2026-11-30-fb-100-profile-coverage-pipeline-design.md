# Facebook 100-Profile Batch Queue, Clean Pipeline & Coverage Report — Design Specification

**Date:** 2026-11-30  
**Project Root:** `C:/Users/DELL/project/fb-followers-extractor`  
**Status:** Draft for User Review  

---

## 1. Objective & Honest Scope Boundaries

Upgrade **Audience Ledger (`fb-followers-extractor`)** from a single-queue scraper into a **100-profile Facebook batch extraction pipeline** with auditable provenance, rename/deletion reconciliation, consented Meta archive ingestion, and honest per-target coverage reporting.

### Strict Architectural & Platform Rules
1. **Facebook-Focused Scope**: Focus exclusively on Facebook session capture (`apps/extension`, `apps/cli`) and Meta Download Your Information (`DYI`) exports. External paid/non-Facebook APIs (X API v2, Instagram Graph, YouTube Data API) are explicitly excluded from this milestone.
2. **Zero LLM Tokens & Zero Bypass**:
   - All extraction, parsing, deduplication, reconciliation, and coverage math remain 100% deterministic TypeScript/JavaScript.
   - Never bypass login walls, security checkpoints, IP blocks, rate-limit cooldowns, or Facebook's viewer visibility restrictions.
   - When Facebook renders a Page restriction banner (*"You'll see names and profile pictures displayed for friends and other Pages"*) or hides private lists (*"Only friends can see"*), document the cap honestly in the Coverage Report rather than hiding the gap.
3. **Backward Compatibility**: Existing `FollowerRecord`, `serializeRecordsToCsv` (18 columns), `serializeRecordsToJson`, and all 36 existing tests remain intact. New audited fields, provenance, and coverage outputs layer cleanly alongside existing exports.
4. **Secret Redaction**: Credentials, cookies (`c_user`, `xs`, `fb_dtsg`, `lsd`), and tokens are scrubbed before any storage, provenance metadata, logs, or CSV/JSON exports; provenance stores only non-secret user-supplied labels (`authorizingAccount`).

---

## 2. Architecture Overview

```text
  Consented Browser Session (Extension / CLI)       Consented Meta DYI Archive (.json)
       │   captures GraphQL + DOM + Page Header            │   fixes Meta Latin-1 UTF-8 mojibake
       └───────────────────────┬───────────────────────────┘
                               ▼
              Clean Pipeline (packages/core/src/pipeline.ts)
                - O(1) dedupe: immutable profileId -> canonical handle
                - Rename tracker: previousHandles[] + accountStatus="renamed"
                - Conservative baseline diff: missing_or_deleted (uncapped runs only)
                - Provenance ledger: sourceKind, authorizingAccount, collectedAt
                               │
          ┌────────────────────┼────────────────────┐
          ▼                    ▼                    ▼
    Target Ledger         Chunked Exports     Coverage Report
  (100-profile state)   (Standard & Audited   (.json, .csv, .md +
   per-target caps       CSV/JSON Streaming)   Extension UI Card)
```

---

## 3. Core Engine Design (`packages/core`)

### 3.1 Header Count & Visibility Cap Reader (`dom-parser.ts`)
- **`parseCompactCount(text: string): number | null`**: Parses localized/compact Facebook counters (`"1.6M followers"` -> `1600000`, `"842K followers"` -> `842000`, `"12,340 followers"` -> `12340`, `"5 following"` -> `5`).
- **`detectFacebookHeaderSignals({ headerText, bannerText, followType })`**:
  - Extracts `reportedTotal: number | null` matching `followType` (`followers` or `following`).
  - Captures `capNotice: string | null` when Facebook displays Page/profile visibility notices (`"friends and other Pages"`, `"only friends"`, `"no followers to show"`, or soft cooldown `"isn't available"`).

### 3.2 Canonical Schema & Provenance (`types.ts`, `pipeline.ts`)
- **Types**:
  ```typescript
  export type SourceKind = "consented_browser_session" | "consented_meta_export";
  export type AccountStatus = "active" | "renamed" | "missing_or_deleted";

  export interface ProvenanceEntry {
    sourceKind: SourceKind;
    sourceAdapter: string;
    sourceLabel: string;
    authorizingAccount: string;
    targetUrl: string;
    collectedAt: string;
  }

  export interface CanonicalAudienceRecord extends FollowerRecord {
    entityKey: string;
    platform: "facebook";
    previousHandles: string[];
    accountStatus: AccountStatus;
    firstSeenAt: string;
    lastSeenAt: string;
    missingSince: string | null;
    provenance: ProvenanceEntry[];
  }
  ```
- **`AudiencePipeline` Class (`packages/core/src/pipeline.ts`)**:
  - Maintains two $O(1)$ indices (`byProfileId: Map<string, number>`, `byHandle: Map<string, number>`) over a dense record array so multi-hundred-thousand-row reconciliations avoid $O(N^2)$ scans.
  - **`ingest(record: FollowerRecord, provenance: ProvenanceEntry)`**:
    1. Matches first by immutable `profileId` when numeric/distinct; falls back to lowercase normalized `username` / compact canonical URL key.
    2. On match: merges non-empty metadata fields (`image`, `subtitle`, `bio`, `category`, `location`, `workOrEducation`, `mutualFriendsCount`), sets `isVerified ||= incoming.isVerified`, updates `firstSeenAt`/`lastSeenAt`, and appends unique `ProvenanceEntry`.
    3. **Rename Handling**: If matched by `profileId` and incoming normalized `username` differs from an existing non-null `username`, records old handle in `previousHandles[]`, updates `username` & `url`, marks `accountStatus = "renamed"`, and binds both old and new handle keys in `byHandle`.
  - **`reconcileBaseline(baseline: CanonicalAudienceRecord[], options: { targetUrl?: string; pullWasCapped: boolean; reconciledAt: string })`**:
    - Merges prior baseline entities (`firstSeenAt`, `previousHandles`, prior `provenance`).
    - Marks absent baseline entities as `accountStatus = "missing_or_deleted"` (`missingSince = reconciledAt`) **strictly when `pullWasCapped === false`**. If a run stopped due to `resultsLimit`, `rate_limited`, `checkpoint`, `login_wall`, or a Facebook visibility cap banner, missing baseline records remain untouched so partial pulls never fabricate false deletions.

### 3.3 Consented Meta DYI Archive Importer (`packages/core/src/meta-export-importer.ts`)
- Parses Meta "Download Your Information" JSON exports (`followers.json`, `following.json`, `friends.json`) supporting `followers_v2`, `following_v2`, `friends_v2`, `relationships_followers`, and direct arrays containing `string_list_data`.
- Includes `decodeMetaMojibake(value: string)` decoding Meta's Latin-1 byte-escaped UTF-8 strings (`\u00c3\u00a9` / emojis) back into clean UTF-8.
- Emits `FollowerRecord[]` + matching `ProvenanceEntry` (`sourceKind: "consented_meta_export"`).

### 3.4 Audited Exports & Per-Target Coverage Report (`exporter.ts`, `coverage.ts`)
- **Audited CSV/JSON (`exporter.ts`)**:
  - Preserves existing 18-column `CSV_COLUMNS` and `serializeRecordsToCsv` unchanged.
  - Adds `AUDITED_CSV_COLUMNS` (`24` columns: original 18 + `accountStatus`, `previousHandles`, `firstSeenAt`, `lastSeenAt`, `missingSince`, `authorizingAccount`) with streaming `serializeAuditedCsvHeader`, `serializeAuditedCsvRows`, and canonical JSON stream helpers.
- **Per-Target Ledger & Coverage Report (`coverage.ts`)**:
  ```typescript
  export type TargetOutcomeStatus =
    | "pending"
    | "running"
    | "completed"
    | "skipped_privacy"
    | "blocked_auth"
    | "blocked_rate_limit"
    | "paused"
    | "failed";

  export interface TargetLedgerEntry {
    targetUrl: string;
    sourceInput: string;
    slugOrId: string;
    followType: FollowType;
    status: TargetOutcomeStatus;
    reportedTotal: number | null;
    extractedUnique: number;
    newUniqueContributed: number;
    coveragePercent: number | null;
    capNotice: string | null;
    blockReason: BlockReason | null;
    errorMessage: string | null;
    startedAt: string | null;
    finishedAt: string | null;
  }
  ```
  - `buildBatchCoverageReport(input)` aggregates targets done/skipped/blocked/pending, sums exposed `reportedTotal` vs `uniqueCaptured`, computes per-target and overall `%` coverage, lists `capDisclosures[]`, and exposes `formatCoverageReportMarkdown(report)` + `serializeCoverageReportCsv(report)`.

---

## 4. Extension 100-Profile Queue & UI (`apps/extension`)

### 4.1 Per-Target State Machine (`messages.ts`, `run-state.ts`, `background/index.ts`, `content-extractor.ts`)
- **Header Signal Capture**: `content-extractor.ts` runs `detectFacebookHeaderSignals` on target load and emits `TARGET_HEADER_SIGNALS` (`reportedTotal`, `capNotice`) stored directly on `state.targetLedger[state.targetIndex]`.
- **Smart Batch Gate Handling**:
  - **`privacy_restricted` (explicit private profile / empty list, i.e. `"only friends"` / `"no followers to show"`)**:
    - When `state.autoSkipPrivacy && hasNextTarget`, mark that target `skipped_privacy`, cool down `interTargetDelayMs`, and automatically advance cleanly to `targetIndex + 1`.
  - **Soft cooldown (`"this page isn't available"` / `"this content isn't available"` after rows were extracted, or consecutive unavailable responses)**:
    - Pause immediately (`status: "blocked"`) so the user can wait/cooldown safely rather than burning through remaining queued targets while rate-limited! Users can also click `Skip Target & Continue` manually if a specific single URL is genuinely dead/deactivated.
  - **`login_wall` / `checkpoint` / `rate_limited`**: Always pause immediately (`status: "blocked"`).
  - **Manual Skip Control**: `GateAlertBanner.tsx` provides both `Resume Extraction` and `Skip Target & Continue` (when `targetIndex + 1 < targets.length`) so blocked targets never stall a 100-profile queue.
- **Persistent Batch Resume & IndexedDB (`shared/chunk-store.ts`)**:
  - Store `targetLedger?: TargetLedgerEntry[]`, `authorizingAccount?: string`, and `coverageDisclosures?: string[]` directly on `StoredRunSummary` in IndexedDB `runs` store and `PersistedRunState` in `chrome.storage.local` (compatible with existing `DB_VERSION = 2` records), ensuring pause/resume across days picks up cleanly at the next unfinished target without repeating completed profiles.

### 4.2 Side Panel UX (`380px` Warm Editorial Layout)
- **`UrlInputPanel.tsx`**:
  - Adds compact batch controls: `Authorizing Account` input (optional non-secret provenance label), `"Auto-skip private/locked profiles"` toggle (on by default when `> 1` target pasted), and `"Import Meta Export (.json)"` action that ingests consented DYI files directly into IndexedDB + `Coverage Report`.
- **`GateAlertBanner.tsx`**: Adds `"Skip Target & Continue"` secondary button alongside `"Resume Extraction"` when more targets remain in queue.
- **`ChunkStreamPanel.tsx` / `CoverageSummaryCard.tsx`**:
  - Displays live **Batch Coverage Card** (`Completed / Total Targets`, `Unique Extracted`, `Reported Total`, `% Coverage`, active cap notes) with expandable/compact target status pills (`completed`, `skipped_privacy`, `blocked_rate_limit`, `pending`).
  - Adds **1-click Coverage Report Download (`.json` / `.csv` / `.md`)** and **Audited CSV / Audited JSON** streaming Blob downloads alongside standard Chunk & Merged CSV/JSON buttons.

---

## 5. CLI Support (`apps/cli`)

- `apps/cli/src/cli.ts`:
  - Adds `--url-file <path>` (read 100+ targets from newline-separated `.txt`), `--skip-privacy`, `--auth-account <label>`, `--import-meta <file1,file2>`, `--baseline <canonical.json>`, and `--coverage-out <dir-or-file>`.
- `apps/cli/src/runner.ts` & `storage.ts`:
  - Populates `TargetLedgerEntry[]` per URL (capturing header follower totals & visibility notices from DOM), enforces `--skip-privacy` safely without bypassing cooldowns/login gates, reconciles against `--baseline` via `AudiencePipeline`, and writes `audited.csv`, `canonical.json`, `coverage-report.json`, `coverage-report.csv`, and `coverage-report.md` alongside legacy `chunk_NNN.*`, `merged.*`, and `manifest.json`.

---

## 6. Verification Plan

1. **Core Unit Suites (`vitest`)**:
   - `dom-parser.test.ts`: Compact counter parsing (`1.6M`, `842K`, commas) and Meta Page banner detection.
   - `pipeline.test.ts`: Cross-target/source dedupe, rename tracking by immutable `profileId`, conservative deletion reconciliation (`pullWasCapped: true` vs `false`), and provenance merging.
   - `meta-export-importer.test.ts`: Meta DYI JSON parsing + Latin-1/UTF-8 mojibake decoding (`Ã©`, emoji).
   - `coverage.test.ts`: Aggregate coverage math, missing/unknown `reportedTotal` edge cases, Markdown & CSV serialization.
2. **CLI E2E (`tests/e2e/cli-extraction.test.ts`)**:
   - Multi-target fixture batch (`3` profiles: 1 normal, 1 privacy-restricted skipped with `--skip-privacy`, 1 capped with `"friends and other Pages"` notice) + baseline diff + verification of `coverage-report.json`, `coverage-report.csv`, `coverage-report.md`, and `audited.csv`.
3. **Extension E2E & `380px` UI (`tests/e2e/extension-devmode.test.ts`, `tests/e2e/sidepanel-ui.test.ts`)**:
   - Multi-target batch auto-skipping a privacy-locked profile + emitting Target Header count + Coverage Card rendering + Coverage CSV/JSON download + zero horizontal overflow at `380px` width.
