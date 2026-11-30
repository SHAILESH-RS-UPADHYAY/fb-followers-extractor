# Facebook 100-Profile Batch Queue, Clean Pipeline & Coverage Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade Audience Ledger (`packages/core`, `apps/extension`, `apps/cli`) to run auditable 100-profile Facebook batch queues with header cap capture, Meta DYI JSON import, cross-target deduplication/rename/deletion reconciliation, and per-target honest Coverage Reports.

**Architecture:** All canonical data transformation (`dom-parser` header signals, `AudiencePipeline` reconciliation, `meta-export-importer` with Latin-1/UTF-8 mojibake repair, `coverage` calculator, and streaming 24-column `AUDITED_CSV_COLUMNS` exporters) lives in runtime-portable `packages/core`. Both `apps/extension` (per-target state machine + smart privacy auto-skip + `380px` Side Panel coverage card/downloads) and `apps/cli` (`--url-file`, `--skip-privacy`, `--auth-account`, `--import-meta`, `--baseline`) consume those shared modules identically while keeping 100% compatibility with existing 18-column CSV/JSON flows.

**Tech Stack:** TypeScript 5.x, Vitest 2.x, Playwright (Chrome Dev Mode E2E + CLI E2E + UI), Chrome MV3 (`unlimitedStorage`, IndexedDB v2), React 19, Tailwind CSS v4, `@phosphor-icons/react`.

**Spec:** [2026-11-30-fb-100-profile-coverage-pipeline-design.md](../specs/2026-11-30-fb-100-profile-coverage-pipeline-design.md)

## Global Constraints

- Focus exclusively on Facebook session capture (`apps/extension`, `apps/cli`) and Meta Download Your Information (`DYI`) exports; exclude external X/IG/YouTube APIs.
- Keep zero LLM tokens and zero paid API credits: 100% deterministic TypeScript/JavaScript.
- Never bypass login walls, security checkpoints, IP blocks, rate-limit cooldowns, or Facebook visibility caps; report platform caps honestly in the Coverage Report.
- Preserve existing `FollowerRecord`, 18-column `CSV_COLUMNS`, `serializeRecordsToCsv`, `serializeRecordsToJson`, and all 36 passing tests.
- Scrub sensitive tokens (`c_user`, `xs`, `fb_dtsg`, `lsd`, `authorization` / `Bearer`) before persistence, logs, or exports; provenance stores only non-secret `authorizingAccount` labels.
- Keep Extension Side Panel responsive at `380px` width with zero horizontal overflow (`scrollWidth <= clientWidth`) and stream large datasets without full-record arrays in React state.

## Review Focus

1. **Soft Cooldown vs Explicit Privacy Lock Confusion**: When `"This page isn't available"` appears mid-batch after prior targets succeeded, `autoSkipPrivacy` must NOT auto-skip remaining targets (it could burn through 75 targets while rate-limited); only explicit private/empty markers (`"only friends can see"`, `"no followers to show"`) auto-skip, while unavailable pages pause (`blocked`) with optional manual `Skip Target & Continue`.
2. **Slug `profileId` Upgrade Without Duplicate Entities**: When one source emits slug-derived `profileId` (`"john.doe"`) and another emits numeric immutable ID (`"1000888"`) for the same normalized handle `john.doe`, `AudiencePipeline` must upgrade the existing entity's `profileId` cleanly and merge provenance rather than splitting into two rows or triggering a bogus rename.
3. **False Deletion Marks on Partial or Capped Runs**: When a run stops early (`resultsLimit`, `rate_limited`, `checkpoint`, `login_wall`, or a Facebook `"friends and other Pages"` cap notice), `reconcileBaseline(..., { pullWasCapped: true })` must leave absent baseline entities untouched (`"active"`), marking `"missing_or_deleted"` only on verified uncapped runs.
4. **Per-Target Unique Attribution Across 100 Targets**: Multi-target runs sharing one deduplicating `ChunkManager` must track each target's own `extractedUnique` and `newUniqueContributed` independently in `TargetLedgerEntry[]` instead of attributing cumulative totals from earlier targets.
5. **Meta DYI UTF-8 Mojibake & 100K+ Streaming Exports**: Meta DYI JSON files containing double-encoded Latin-1 sequences (`\u00c3\u00a9` or broken 4-byte emoji UTF-8) must decode cleanly without mangling normal ASCII/UTF-8 strings, and Side Panel audited CSV/JSON exports must stream IndexedDB chunks via `BlobPart[]` without holding canonical entity tables in React state.

---

### Task 1: Shared Types & Facebook Header/Privacy Signal Helpers (`packages/core`)

**Files:**
- Modify: `packages/core/src/types.ts:1-91`
- Modify: `packages/core/src/dom-parser.ts:1-183`
- Modify: `packages/core/src/index.ts:1-8`
- Test: `tests/core/dom-parser.test.ts`

**Interfaces:**
- Produces in `packages/core/src/types.ts`:
  - `SourceKind = "consented_browser_session" | "consented_meta_export"`
  - `AccountStatus = "active" | "renamed" | "missing_or_deleted"`
  - `ProvenanceEntry`, `CanonicalAudienceRecord`, `TargetOutcomeStatus`, `TargetLedgerEntry`, `BatchCoverageReport`
- Produces in `packages/core/src/dom-parser.ts`:
  - `parseCompactCount(text: string): number | null`
  - `detectFacebookHeaderSignals(signals: { headerText: string; bannerText: string; followType: FollowType }): { reportedTotal: number | null; capNotice: string | null }`
  - `classifyPrivacySignal(signals: DomGateSignals): "explicit_private" | "soft_unavailable" | null`

- [ ] **Step 1: Write the failing unit tests in `tests/core/dom-parser.test.ts`**
  Add tests verifying `parseCompactCount` (`"1.6M followers"`, `"842K followers"`, `"12,340 followers"`, `"5 following"`, invalid strings -> `null`), `detectFacebookHeaderSignals` (matching `followType` & `"friends and other Pages"` cap banner), and `classifyPrivacySignal` (`"Only friends can see"` -> `"explicit_private"`, `"This page isn't available"` -> `"soft_unavailable"`).

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run tests/core/dom-parser.test.ts`
  Expected: FAIL because `parseCompactCount`, `detectFacebookHeaderSignals`, and `classifyPrivacySignal` are not defined.

- [ ] **Step 3: Add spec types in `packages/core/src/types.ts` and implement header/privacy helpers in `packages/core/src/dom-parser.ts`**
  Keep `detectAccessGate` backward-compatible (`"privacy_restricted"`) while letting `classifyPrivacySignal` separate `"explicit_private"` (`"only friends can see"`, `"no followers to show"`) from `"soft_unavailable"` (`"this content isn't available"`, `"this page isn't available"`).

- [ ] **Step 4: Run test to verify it passes**
  Run: `npx vitest run tests/core/dom-parser.test.ts`
  Expected: PASS (all existing + new assertions).

- [ ] **Step 5: Commit**
  `git add packages/core/src/types.ts packages/core/src/dom-parser.ts tests/core/dom-parser.test.ts`
  `git commit -m "feat(core): add provenance/coverage types and Facebook header cap detectors"`

---

### Task 2: Clean Pipeline (`AudiencePipeline`) & 24-Column Audited Streaming Exporters (`packages/core`)

**Files:**
- Create: `packages/core/src/pipeline.ts`
- Modify: `packages/core/src/exporter.ts:1-110`
- Modify: `packages/core/src/index.ts:1-8`
- Create: `tests/core/pipeline.test.ts`
- Modify: `tests/core/exporter.test.ts`

**Interfaces:**
- Consumes: `CanonicalAudienceRecord`, `ProvenanceEntry`, `FollowerRecord` (`types.ts`), `canonicalizeProfileUrl` (`url.ts`).
- Produces in `packages/core/src/pipeline.ts`:
  - `class AudiencePipeline`:
    - `ingest(record: FollowerRecord, provenance: ProvenanceEntry): { entity: CanonicalAudienceRecord; isNew: boolean; renamed: boolean }`
    - `ingestMany(records: FollowerRecord[], provenance: ProvenanceEntry): { added: number; merged: number; renamed: number }`
    - `reconcileBaseline(baseline: CanonicalAudienceRecord[], options: { targetUrl?: string; pullWasCapped: boolean; reconciledAt: string }): { matched: number; markedMissing: number }`
    - `getRecords(): CanonicalAudienceRecord[]`
    - `getStats(): { totalUnique: number; activeCount: number; renamedCount: number; missingOrDeletedCount: number }`
- Produces in `packages/core/src/exporter.ts`:
  - `AUDITED_CSV_COLUMNS` (`24` columns: original `18` + `accountStatus`, `previousHandles`, `firstSeenAt`, `lastSeenAt`, `missingSince`, `authorizingAccount`)
  - `serializeAuditedCsvHeader(): string`
  - `serializeAuditedCsvRows(records: CanonicalAudienceRecord[]): string`
  - `serializeAuditedRecordsToCsv(records: CanonicalAudienceRecord[]): string`
  - `serializeCanonicalJsonStreamHead / Chunk / Tail`

- [ ] **Step 1: Write failing pipeline & audited exporter tests**
  In `tests/core/pipeline.test.ts`, assert:
  - Cross-source dedupe merges metadata & appends distinct `ProvenanceEntry[]` without duplicating row.
  - Slug-only `profileId` (`"john.doe"`) upgrades cleanly to numeric `profileId` (`"1000888"`) on handle match without creating a second entity or fake rename (Review Focus #2).
  - Immutable numeric `profileId` (`"1000888"`) with changed handle (`"john.new"`) moves `"john.doe"` into `previousHandles` and sets `accountStatus = "renamed"`.
  - `reconcileBaseline` marks absent entities `"missing_or_deleted"` when `pullWasCapped: false`, and leaves them `"active"` when `pullWasCapped: true` (Review Focus #3).
  In `tests/core/exporter.test.ts`, verify `AUDITED_CSV_COLUMNS` (`24` columns), UTF-8 BOM RFC 4180 escaping, and streaming canonical JSON chunks parsing identically via `JSON.parse`.

- [ ] **Step 2: Run tests to verify RED failure**
  Run: `npx vitest run tests/core/pipeline.test.ts tests/core/exporter.test.ts`
  Expected: FAIL (`Cannot find module ../../packages/core/src/pipeline` and missing audited exporter functions).

- [ ] **Step 3: Implement `packages/core/src/pipeline.ts`, audited exporters in `packages/core/src/exporter.ts`, and export from `packages/core/src/index.ts`**
  Keep `serializeRecordsToCsv` and `serializeRecordsToJson` untouched; build audited CSV/JSON helpers using shared `escapeCsvCell`.

- [ ] **Step 4: Run tests to verify GREEN**
  Run: `npx vitest run tests/core/pipeline.test.ts tests/core/exporter.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add packages/core/src/pipeline.ts packages/core/src/exporter.ts packages/core/src/index.ts tests/core/pipeline.test.ts tests/core/exporter.test.ts`
  `git commit -m "feat(core): add AudiencePipeline reconciliation and 24-col audited streaming exporters"`

---

### Task 3: Meta DYI Export Importer & 100-Profile Batch Coverage Report (`packages/core`)

**Files:**
- Create: `packages/core/src/meta-export-importer.ts`
- Create: `packages/core/src/coverage.ts`
- Modify: `packages/core/src/index.ts:1-8`
- Create: `tests/core/meta-export-importer.test.ts`
- Create: `tests/core/coverage.test.ts`

**Interfaces:**
- Consumes: `FollowerRecord`, `FollowType`, `TargetLedgerEntry`, `BatchCoverageReport`, `ProvenanceEntry` (`types.ts`), `AudiencePipeline` (`pipeline.ts`), `canonicalizeProfileUrl` (`url.ts`).
- Produces in `packages/core/src/meta-export-importer.ts`:
  - `decodeMetaMojibake(input: string): string`
  - `parseMetaDyiExport(jsonText: string, options: { followType?: FollowType; authorizingAccount: string; sourceLabel: string; targetUrl?: string; collectedAt?: string }): { records: FollowerRecord[]; provenance: ProvenanceEntry }`
- Produces in `packages/core/src/coverage.ts`:
  - `buildBatchCoverageReport(input: { runId: string; authorizingAccount: string; targets: TargetLedgerEntry[]; pipelineStats: { totalUnique: number; activeCount: number; renamedCount: number; missingOrDeletedCount: number }; generatedAt?: string }): BatchCoverageReport`
  - `formatCoverageReportMarkdown(report: BatchCoverageReport): string`
  - `serializeCoverageReportCsv(report: BatchCoverageReport): string`

- [ ] **Step 1: Write failing unit tests in `tests/core/meta-export-importer.test.ts` and `tests/core/coverage.test.ts`**
  Test Meta DYI formats (`followers_v2`, `following_v2`, `relationships_followers`, direct arrays), Latin-1/UTF-8 mojibake repair (`\u00c3\u00a9` -> `é` and emoji bytes while keeping ASCII/valid UTF-8 untouched — Review Focus #5), and `buildBatchCoverageReport` / Markdown / UTF-8 BOM CSV output including partial/capped and unknown-total targets.

- [ ] **Step 2: Run tests to verify RED failure**
  Run: `npx vitest run tests/core/meta-export-importer.test.ts tests/core/coverage.test.ts`
  Expected: FAIL (modules missing).

- [ ] **Step 3: Implement `meta-export-importer.ts`, `coverage.ts`, and re-export in `packages/core/src/index.ts`**

- [ ] **Step 4: Run tests to verify GREEN**
  Run: `npx vitest run tests/core/meta-export-importer.test.ts tests/core/coverage.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git add packages/core/src/meta-export-importer.ts packages/core/src/coverage.ts packages/core/src/index.ts tests/core/meta-export-importer.test.ts tests/core/coverage.test.ts`
  `git commit -m "feat(core): add Meta DYI importer with mojibake repair and BatchCoverageReport"`

---

### Task 4: Extension Per-Target State Machine, Header Reader & Smart Gate Skip (`apps/extension`)

**Files:**
- Create: `apps/extension/src/shared/target-ledger.ts`
- Modify: `apps/extension/src/shared/messages.ts`
- Modify: `apps/extension/src/shared/run-state.ts`
- Modify: `apps/extension/src/shared/chunk-store.ts`
- Modify: `apps/extension/src/content/content-extractor.ts`
- Modify: `apps/extension/src/background/index.ts`
- Create: `tests/extension/target-ledger.test.ts`

**Interfaces:**
- Consumes: `TargetLedgerEntry`, `TargetOutcomeStatus`, `detectFacebookHeaderSignals`, `classifyPrivacySignal`, `scrubSensitiveText`, `parseCompactCount` (`@fb-extractor/core`).
- Produces in `apps/extension/src/shared/target-ledger.ts`:
  - `initTargetLedger(targets: NormalizedTarget[]): TargetLedgerEntry[]`
  - `resolveGateTransition(options: { reason: BlockReason; privacyKind?: "explicit_private" | "soft_unavailable" | null; autoSkipPrivacy: boolean; targetIndex: number; totalTargets: number }): { action: "skip_to_next" | "pause_blocked"; targetStatus: TargetOutcomeStatus }`
- Produces in `apps/extension/src/shared/messages.ts` & `background/index.ts`:
  - `PersistedRunState`: adds optional `authorizingAccount?: string`, `autoSkipPrivacy?: boolean`, `targetLedger?: TargetLedgerEntry[]`, `currentTargetExtracted?: number`
  - `START_RUN`: accepts `authorizingAccount`, `autoSkipPrivacy`
  - New messages: `TARGET_HEADER_SIGNALS`, `SKIP_TARGET`, `REPORT_BATCH_DELTA` (keeps per-target counts synchronized cleanly even across 100 targets)
  - Updated `GATE_DETECTED` payload: optional `privacyKind?: "explicit_private" | "soft_unavailable"`

- [ ] **Step 1: Write failing unit tests in `tests/extension/target-ledger.test.ts`**
  Assert `initTargetLedger` sets target 0 `"running"` and rest `"pending"`; `resolveGateTransition` returns `"skip_to_next"` + `"skipped_privacy"` ONLY when `reason === "privacy_restricted"`, `privacyKind === "explicit_private"`, `autoSkipPrivacy: true`, and more targets remain; returns `"pause_blocked"` for `"soft_unavailable"` (`"This page isn't available"`), `"rate_limited"`, `"login_wall"`, and `"checkpoint"` (Review Focus #1).

- [ ] **Step 2: Run test to verify RED failure**
  Run: `npx vitest run tests/extension/target-ledger.test.ts`
  Expected: FAIL (`target-ledger` module not defined).

- [ ] **Step 3: Implement `target-ledger.ts`, extend `messages.ts` / `run-state.ts` / `chunk-store.ts`, update `content-extractor.ts` (`TARGET_HEADER_SIGNALS` + `classifyPrivacySignal`), and wire `targetLedger` lifecycle + `SKIP_TARGET` in `background/index.ts`**
  Keep optional defaults compatible with `sidepanel-ui.test.ts` mocks; track `currentTargetExtracted` per target cleanly (Review Focus #4).

- [ ] **Step 4: Run unit tests, build & typecheck**
  Run: `npx vitest run tests/extension/target-ledger.test.ts && npm run build && npm run typecheck`
  Expected: PASS cleanly with 0 TypeScript/Vite errors.

- [ ] **Step 5: Commit**
  `git add apps/extension/src/shared apps/extension/src/content apps/extension/src/background tests/extension/target-ledger.test.ts`
  `git commit -m "feat(extension): add 100-target ledger, header cap detection, and safe privacy skip"`

---

### Task 5: Side Panel Batch Controls, Meta DYI Import & Coverage Report Downloads (`apps/extension`)

**Files:**
- Modify: `apps/extension/src/sidepanel/components/UrlInputPanel.tsx`
- Modify: `apps/extension/src/sidepanel/components/GateAlertBanner.tsx`
- Create: `apps/extension/src/sidepanel/components/CoverageSummaryCard.tsx`
- Modify: `apps/extension/src/sidepanel/components/ChunkStreamPanel.tsx`
- Modify: `apps/extension/src/sidepanel/App.tsx`
- Modify: `tests/e2e/sidepanel-ui.test.ts`
- Modify: `tests/e2e/extension-devmode.test.ts`

**Interfaces:**
- Consumes: `AudiencePipeline`, `buildBatchCoverageReport`, `formatCoverageReportMarkdown`, `serializeCoverageReportCsv`, `serializeAuditedCsvHeader`, `serializeAuditedCsvRows`, `serializeCanonicalJsonStreamHead/Chunk/Tail`, `parseMetaDyiExport` (`@fb-extractor/core`), `streamChunksForRun` (`shared/chunk-store.ts`).
- Produces: Clean `380px`-safe Side Panel controls: `Authorizing Session` input, `Auto-skip private profiles` toggle, `Import Meta JSON` file button, `Skip Target & Continue` button in `GateAlertBanner`, `CoverageSummaryCard` showing targets completed/skipped/blocked + coverage % + 1-click downloads for `Audited CSV`, `Audited JSON`, `Coverage CSV`, and `Coverage Report (.json / .md)` streamed via `BlobPart[]` (Review Focus #5).

- [ ] **Step 1: Update E2E tests (`tests/e2e/sidepanel-ui.test.ts` and `tests/e2e/extension-devmode.test.ts`) for new UI & multi-target behavior**
  In `sidepanel-ui.test.ts`: assert `Authorizing Session`, `Auto-skip private profiles` toggle, `Import Meta JSON`, Coverage summary metrics (`Coverage`), and `380px` width zero overflow (`scrollWidth === clientWidth`).
  In `extension-devmode.test.ts`: add multi-target batch test covering 1 private `"Only friends can see followers"` target + 1 active Page with `"1.6M followers"` header & `"friends and other Pages"` notice -> verifies auto-skip advances cleanly, `Chunks` receives valid records, and Coverage CSV download contains honest `"1600000"` reported total + `"skipped_privacy"` + cap disclosure.

- [ ] **Step 2: Run E2E tests first to verify RED failure before UI implementation**
  Run: `npx vitest run tests/e2e/sidepanel-ui.test.ts`
  Expected: FAIL (new controls & Coverage card absent).

- [ ] **Step 3: Implement `CoverageSummaryCard.tsx` and wire updates into `UrlInputPanel.tsx`, `GateAlertBanner.tsx`, `ChunkStreamPanel.tsx`, and `App.tsx`**
  Ensure `App.tsx` maintains zero full-record arrays in React state: stream IndexedDB chunks on-demand through `AudiencePipeline` ONLY inside `handleDownloadAudited*` / `handleDownloadCoverage*`, keeping React state limited to `chunkMetas`, `targetLedger`, and `coverageSummary`.

- [ ] **Step 4: Build & run full Extension E2E + UI tests + capture `380px` screenshot**
  Run: `npm run build && npm run typecheck && npx vitest run tests/e2e/sidepanel-ui.test.ts tests/e2e/extension-devmode.test.ts`
  Expected: PASS cleanly with zero horizontal overflow at `380px`.

- [ ] **Step 5: Commit**
  `git add apps/extension/src/sidepanel tests/e2e/sidepanel-ui.test.ts tests/e2e/extension-devmode.test.ts`
  `git commit -m "feat(extension): add coverage report card, audited exports, and Meta DYI import UI"`

---

### Task 6: CLI 100-Profile Batch Queue, Baseline Reconciliation & Coverage Outputs (`apps/cli`)

**Files:**
- Modify: `apps/cli/src/cli.ts`
- Modify: `apps/cli/src/runner.ts`
- Modify: `apps/cli/src/storage.ts`
- Modify: `tests/e2e/cli-extraction.test.ts`
- Modify: `README.md`
- Modify: `TRACKER.md`

**Interfaces:**
- Consumes: `AudiencePipeline`, `buildBatchCoverageReport`, `formatCoverageReportMarkdown`, `serializeCoverageReportCsv`, `serializeAuditedRecordsToCsv`, `detectFacebookHeaderSignals`, `classifyPrivacySignal`, `parseMetaDyiExport`.
- Produces in `apps/cli`:
  - CLI flags: `--url-file <path>`, `--skip-privacy`, `--auth-account <label>`, `--import-meta <file1,file2>`, `--baseline <canonical.json>`, `--coverage-out <path>`
  - Outputs written per run (alongside existing `chunk_NNN.*`, `merged.*`, `manifest.json`): `canonical.json`, `audited.csv`, `coverage-report.json`, `coverage-report.csv`, `coverage-report.md`.

- [ ] **Step 1: Write failing multi-target + baseline CLI E2E test in `tests/e2e/cli-extraction.test.ts`**
  Assert that running `runExtraction` across a mixed batch (normal target + explicit `"Only friends"` private target with `skipPrivacy: true` + `"1.6M followers"` header target) against an optional `baselinePath` generates accurate `canonical.json`, `audited.csv`, `coverage-report.json`, `coverage-report.csv`, and `coverage-report.md` (with `pullWasCapped` preventing false deletion marks when any target hit a cap — Review Focus #3).

- [ ] **Step 2: Run CLI E2E test to verify RED failure**
  Run: `npx vitest run tests/e2e/cli-extraction.test.ts`
  Expected: FAIL (multi-target skip/coverage outputs missing).

- [ ] **Step 3: Implement updates in `apps/cli/src/storage.ts`, `apps/cli/src/runner.ts`, `apps/cli/src/cli.ts`, and update `README.md` + `TRACKER.md`**

- [ ] **Step 4: Run complete verification suite across entire monorepo**
  Run: `npm run build && npm run typecheck && npm test`
  Expected: Build + Typecheck exit 0; all unit, 100K-scale, CLI E2E, `380px` Side Panel UI, and Chrome Dev Mode E2E tests pass cleanly.

- [ ] **Step 5: Final Review & Commit**
  Inspect rendered UI screenshot at `380px` width, verify `git status --short`, and commit:
  `git add -A && git commit -m "feat(cli): add 100-profile URL list, privacy skip, baseline reconciliation, and coverage outputs"`
