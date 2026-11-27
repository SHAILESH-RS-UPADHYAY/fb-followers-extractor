# Facebook Followers & Following Extractor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a zero-LLM-token, script-driven alternative to Apify's Facebook Followers & Following Scraper featuring a shared TypeScript extraction core, a Manifest V3 Chrome Extension Side Panel, and a local Playwright CLI runner that export rich, deduplicated follower/following details in chunked JSON and CSV files.

**Architecture:** A TypeScript npm-workspaces monorepo splits pure parsing, URL/username normalization, deduplication, chunk buffering, and JSON/CSV serialization (`packages/core`) from two execution shells: a Chrome Extension MV3 Side Panel (`apps/extension`) running a passive MAIN-world GraphQL hook + ISOLATED DOM/scroll controller backed by IndexedDB, and a local Playwright persistent-profile runner (`apps/cli`) writing chunks directly to disk. Both shells respect access gates (pausing cleanly on login walls, privacy locks, rate limits, or checkpoints) and scrub sensitive tokens from all diagnostics.

**Tech Stack:** TypeScript 5, Node.js >=20, npm workspaces, Vitest, Vite, `@crxjs/vite-plugin`, React 19, Tailwind CSS v4, `@fontsource-variable/plus-jakarta-sans`, `@fontsource-variable/jetbrains-mono`, `lucide-react`, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-27-fb-followers-extractor-design.md`

## Global Constraints

- Zero LLM tokens and zero paid API credits; all extraction, normalization, and formatting must be 100% deterministic.
- Never harvest credentials, bypass login walls, evade anti-bot protections, or solve/bypass CAPTCHAs or checkpoints; stop/pause cleanly with an actionable `BlockReason`.
- Scrub `cookie`, `c_user`, `xs`, `fb_dtsg`, `lsd`, and `authorization` / `Bearer` tokens from all logs and error strings.
- Manifest V3 rules: declare `tabs`, `storage`, `scripting`, `sidePanel`, `downloads`, `alarms` plus `host_permissions: ["https://*.facebook.com/*"]` (never rely on `activeTab` from a Side Panel button click); open Side Panel via `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` with no `default_popup`; hold zero mutable run state in service-worker globals; include generated `16x16`, `48x48`, and `128x128` PNG icons; set `build.modulePreload = false`.
- Extension UI must bundle fonts locally (no external CDN script/style dependencies under extension CSP), use cool slate `#F8FAFC` / `#FFFFFF` surfaces with Cobalt `#2563EB` primary accent (<=10%), `tabular-nums`, WCAG AA >=4.5:1 contrast, 44px minimum primary touch targets, and `prefers-reduced-motion`.

## Review Focus

- Facebook `/api/graphql/` payloads prefixed with `for (;;);` and containing multi-line NDJSON where one line is an error/meta block and another holds `edges[].node` follower items.
- Mixed user inputs in bulk paste: full Facebook URLs (with `m.`, `web.`, `profile.php?id=`, `/followers`, `?fbclid=...`), bare `@handle` or `username`, bare numeric IDs (`100001234567890`), multi-word display names (`"Virat Kohli"`), and invalid non-Facebook external domains.
- Duplicate profiles arriving across overlapping GraphQL responses and DOM fallback scans, plus `resultsLimit` terminating mid-chunk without losing the partial chunk.
- Follower names, bios, categories, and subtitles containing commas, double quotes, embedded newlines, Unicode, and emojis breaking CSV columns or Excel UTF-8 opening.
- Login wall, privacy lock, or checkpoint appearing mid-scroll: extraction must flush buffered items, scrub sensitive tokens, transition cleanly to `blocked`, and allow resume after manual resolution.

---

### Task 1: Monorepo Scaffold, Core Types & Input Normalization

**Files:**
- Create: `package.json`
- Create: `tsconfig.base.json`
- Create: `vitest.config.ts`
- Create: `packages/core/package.json`
- Create: `packages/core/tsconfig.json`
- Create: `packages/core/src/types.ts`
- Create: `packages/core/src/url.ts`
- Test: `tests/core/url.test.ts`

**Interfaces:**
- Produces in `packages/core/src/types.ts`:
  - `FollowType = "followers" | "following"`
  - `EntityType = "User" | "Page" | "Profile" | "Unknown"`
  - `RunStatus = "idle" | "navigating" | "running" | "paused" | "blocked" | "completed" | "failed"`
  - `BlockReason = "login_wall" | "checkpoint" | "privacy_restricted" | "rate_limited" | "tab_closed"`
  - `StartUrlEntry = { url: string }`
  - `ExtractorInput`, `FollowerRecord`, `FollowerChunk`, `ChunkMetadata`, `NormalizedTarget`
- Produces in `packages/core/src/url.ts`:
  - `normalizeTargetInput(rawInput: string, followType: FollowType): NormalizedTarget`
  - `parseBulkInputs(rawText: string, followType: FollowType): { valid: NormalizedTarget[]; invalid: Array<{ input: string; reason: string }> }`
  - `canonicalizeProfileUrl(rawUrl: string): string`
  - `extractUsernameFromUrl(canonicalUrl: string): string | null`

- [ ] **Step 1: Scaffold root monorepo & `packages/core` configs**

Create `package.json` (with `"workspaces": ["packages/*", "apps/*"]` and root scripts `test`, `build`, `typecheck`), `tsconfig.base.json`, `vitest.config.ts`, `packages/core/package.json`, `packages/core/tsconfig.json`, and `packages/core/src/types.ts`, then install root dev dependencies (`typescript`, `vitest`, `@types/node`).

- [ ] **Step 2: Write the failing unit test `tests/core/url.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  canonicalizeProfileUrl,
  extractUsernameFromUrl,
  normalizeTargetInput,
  parseBulkInputs,
} from "../../packages/core/src/url";

describe("normalizeTargetInput", () => {
  it("normalizes vanity URLs, mobile subdomains, and tracking params", () => {
    const res = normalizeTargetInput(
      "https://m.facebook.com/Cristiano/?fbclid=abc123&mibextid=xyz",
      "followers"
    );
    expect(res.kind).toBe("direct");
    expect(res.targetUrl).toBe("https://www.facebook.com/Cristiano/followers");
    expect(res.slugOrId).toBe("Cristiano");
  });

  it("normalizes profile.php?id= URLs and preserves sk parameter", () => {
    const res = normalizeTargetInput(
      "https://web.facebook.com/profile.php?id=100001234567890&ref=bookmarks",
      "following"
    );
    expect(res.kind).toBe("direct");
    expect(res.targetUrl).toBe(
      "https://www.facebook.com/profile.php?id=100001234567890&sk=following"
    );
    expect(res.slugOrId).toBe("100001234567890");
  });

  it("normalizes bare @handles, usernames, and numeric IDs", () => {
    expect(normalizeTargetInput("@zuck", "followers").targetUrl).toBe(
      "https://www.facebook.com/zuck/followers"
    );
    expect(normalizeTargetInput("nasa.earth", "following").targetUrl).toBe(
      "https://www.facebook.com/nasa.earth/following"
    );
    expect(normalizeTargetInput("10000987654321", "followers").targetUrl).toBe(
      "https://www.facebook.com/profile.php?id=10000987654321&sk=followers"
    );
  });

  it("resolves multi-word display names as search targets", () => {
    const res = normalizeTargetInput("Virat Kohli", "followers");
    expect(res.kind).toBe("search");
    expect(res.targetUrl).toBe("https://www.facebook.com/search/people/?q=Virat%20Kohli");
  });

  it("rejects non-Facebook URLs and empty input", () => {
    expect(() => normalizeTargetInput("https://instagram.com/user", "followers")).toThrow();
    expect(() => normalizeTargetInput("   ", "followers")).toThrow();
  });
});

describe("parseBulkInputs & profile helpers", () => {
  it("parses mixed newline/comma inputs and separates invalid entries", () => {
    const parsed = parseBulkInputs("zuck\nhttps://example.com/bad, 10000123456", "followers");
    expect(parsed.valid).toHaveLength(2);
    expect(parsed.invalid).toHaveLength(1);
  });

  it("canonicalizes profile URLs and extracts username", () => {
    const url = canonicalizeProfileUrl("https://m.facebook.com/john.doe/?fref=nf");
    expect(url).toBe("https://www.facebook.com/john.doe");
    expect(extractUsernameFromUrl(url)).toBe("john.doe");
    expect(extractUsernameFromUrl("https://www.facebook.com/profile.php?id=12345")).toBeNull();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/core/url.test.ts`
Expected: FAIL (module `url.ts` does not exist yet).

- [ ] **Step 4: Implement `packages/core/src/url.ts`**

Implement `normalizeTargetInput`, `parseBulkInputs`, `canonicalizeProfileUrl`, and `extractUsernameFromUrl` handling `facebook.com` / `fb.com` hosts, `/followers` & `/following` deduplicated suffixes, `profile.php?id=` queries, `@handle` stripping, numeric ID matching (`/^\d{5,}$/`), multi-word display names (`/search/people/?q=...`), and tracking query cleanup.

- [ ] **Step 5: Run test to verify it passes and commit**

Run: `npx vitest run tests/core/url.test.ts`
Expected: PASS (all assertions green).
Commit: `git add package.json tsconfig.base.json vitest.config.ts packages/core tests/core/url.test.ts && git commit -m "feat(core): add workspace scaffold, core types, and URL/profile normalizer"`

---

### Task 2: Sanitizer, GraphQL Payload Walker & Rich Field Enrichment

**Files:**
- Create: `packages/core/src/sanitizer.ts`
- Create: `packages/core/src/graphql-parser.ts`
- Test: `tests/core/sanitizer.test.ts`
- Test: `tests/core/graphql-parser.test.ts`

**Interfaces:**
- Consumes: `FollowerRecord`, `FollowType`, `EntityType` from `packages/core/src/types.ts`; `canonicalizeProfileUrl`, `extractUsernameFromUrl` from `packages/core/src/url.ts`.
- Produces in `packages/core/src/sanitizer.ts`:
  - `scrubSensitiveText(input: string): string`
- Produces in `packages/core/src/graphql-parser.ts`:
  - `parseSubtitleDetails(subtitle: string | null): { location: string | null; workOrEducation: string | null; mutualFriendsCount: number | null }`
  - `extractRecordsFromGraphqlPayload(payloadText: string, ctx: { followType: FollowType; sourceInput: string; sourceUrl: string; extractedAt: string }): FollowerRecord[]`

- [ ] **Step 1: Write failing tests `tests/core/sanitizer.test.ts` and `tests/core/graphql-parser.test.ts`**

Write tests verifying:
- `scrubSensitiveText` redacts `c_user=...`, `xs=...`, `fb_dtsg=...`, `lsd=...`, `"cookie": "..."`, and `Authorization: Bearer ...` tokens while leaving display text intact.
- `parseSubtitleDetails` extracts `mutualFriendsCount: 14`, `location: "Mumbai, India"`, `workOrEducation: "Works at Open Research"` from compound Facebook subtitle strings (`"14 mutual friends · Lives in Mumbai, India · Works at Open Research"`).
- `extractRecordsFromGraphqlPayload` strips `for (;;);`, handles 2-line NDJSON where line 1 is `{ "errors": [...] }` and line 2 holds nested `node.profile_tile_sections` / `edges[].node` items with `id`, `name`, `url`, `profile_picture.uri`, `subtitle_text.text`, `bio_text.text`, `category_type`, `is_verified`, `friendship_status`, `__typename`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/core/sanitizer.test.ts tests/core/graphql-parser.test.ts`
Expected: FAIL (files missing).

- [ ] **Step 3: Implement `sanitizer.ts` and `graphql-parser.ts`**

Implement regex-based credential scrubbing in `sanitizer.ts` and recursive cycle-safe tree walking + subtitle field extraction in `graphql-parser.ts`.

- [ ] **Step 4: Run tests to verify they pass and commit**

Run: `npx vitest run tests/core/sanitizer.test.ts tests/core/graphql-parser.test.ts`
Expected: PASS.
Commit: `git add packages/core/src/sanitizer.ts packages/core/src/graphql-parser.ts tests/core/sanitizer.test.ts tests/core/graphql-parser.test.ts && git commit -m "feat(core): add token sanitizer and GraphQL rich follower parser"`

---

### Task 3: DOM Card Parser, Gate Detector, ChunkManager & JSON/CSV Exporter

**Files:**
- Create: `packages/core/src/dom-parser.ts`
- Create: `packages/core/src/chunk-manager.ts`
- Create: `packages/core/src/exporter.ts`
- Create: `packages/core/src/index.ts`
- Test: `tests/core/dom-parser.test.ts`
- Test: `tests/core/chunk-manager.test.ts`
- Test: `tests/core/exporter.test.ts`

**Interfaces:**
- Consumes: `FollowerRecord`, `FollowerChunk`, `BlockReason`, `FollowType` from `types.ts`; `canonicalizeProfileUrl`, `extractUsernameFromUrl` from `url.ts`; `parseSubtitleDetails` from `graphql-parser.ts`.
- Produces in `packages/core/src/dom-parser.ts`:
  - `RawDomCandidate` (`href`, `title`, `image`, `subtitleLines`, `isVerified`, `actionLabel`)
  - `DomGateSignals` (`url`, `hasLoginForm`, `bodyTextSnippet`)
  - `extractRecordsFromDomCandidates(candidates: RawDomCandidate[], ctx): FollowerRecord[]`
  - `detectAccessGate(signals: DomGateSignals): BlockReason | null`
- Produces in `packages/core/src/chunk-manager.ts`:
  - `ChunkManager` class (`constructor(options: { chunkSize: number; resultsLimit: number; seedKeys?: string[]; initialChunkIndex?: number; onChunkReady: (chunk: FollowerChunk) => void | Promise<void> })`, `addBatch(records: FollowerRecord[]): Promise<{ added: number; limitReached: boolean }>`, `flush(): Promise<FollowerChunk | null>`, `getStats(): { totalAccepted: number; bufferedCount: number; chunksEmitted: number; seenKeysCount: number }`)
- Produces in `packages/core/src/exporter.ts`:
  - `CSV_COLUMNS` (exact 18-column order)
  - `serializeRecordsToJson(records: FollowerRecord[], metadata: ChunkMetadata, options?: { flat?: boolean }): string`
  - `serializeRecordsToCsv(records: FollowerRecord[]): string`

- [ ] **Step 1: Write failing tests for `dom-parser`, `chunk-manager`, and `exporter`**

Test cases:
- `dom-parser`: filters Facebook chrome links (`/groups/`, `/events/`, `/photo`, `/settings`, `/help`, `/login`), turns valid profile cards into full `FollowerRecord`s, and returns `"login_wall"` / `"checkpoint"` / `"privacy_restricted"` / `"rate_limited"` accurately from `detectAccessGate`.
- `chunk-manager`: deduplicates repeated `profileId` and fallback canonical URL across batches, emits exact `chunkSize` chunks (e.g., `chunkSize = 2`, 5 items -> emits 2 chunks of 2 and `flush()` emits 1 chunk of 1), stops accepting beyond `resultsLimit`, and respects `seedKeys` on resume.
- `exporter`: produces pretty JSON `{ metadata, data }` and flat Apify-style array when `flat: true`; produces `\uFEFF` UTF-8 BOM CSV with 18 columns, RFC 4180 double-quote escaping (`"Say ""hi"", world"`), embedded newlines, and emojis.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/core/dom-parser.test.ts tests/core/chunk-manager.test.ts tests/core/exporter.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `dom-parser.ts`, `chunk-manager.ts`, `exporter.ts`, and `index.ts`**

Write clean, single-purpose implementations and export all core APIs from `packages/core/src/index.ts`.

- [ ] **Step 4: Run full core test suite and typecheck, then commit**

Run: `npx vitest run tests/core && npm run typecheck`
Expected: PASS (all core suites green, zero TS errors).
Commit: `git add packages/core tests/core && git commit -m "feat(core): add DOM fallback parser, gate detector, chunk manager, and JSON/CSV exporters"`

---

### Task 4: Chrome Extension MV3 Shell, Icons, Service Worker & Page Scripts

**Files:**
- Create: `apps/extension/package.json`
- Create: `apps/extension/tsconfig.json`
- Create: `apps/extension/vite.config.ts`
- Create: `apps/extension/manifest.ts`
- Create: `apps/extension/scripts/generate-icons.mjs`
- Create: `apps/extension/public/icons/icon-16.png`
- Create: `apps/extension/public/icons/icon-48.png`
- Create: `apps/extension/public/icons/icon-128.png`
- Create: `apps/extension/src/shared/messages.ts`
- Create: `apps/extension/src/shared/run-state.ts`
- Create: `apps/extension/src/content/main-world-hook.ts`
- Create: `apps/extension/src/content/content-extractor.ts`
- Create: `apps/extension/src/background/index.ts`

**Interfaces:**
- Consumes: `@fb-extractor/core` (`normalizeTargetInput`, `extractRecordsFromGraphqlPayload`, `extractRecordsFromDomCandidates`, `detectAccessGate`, `scrubSensitiveText`).
- Produces in `apps/extension/src/shared/messages.ts`:
  - Discriminated union messages: `START_RUN`, `PAUSE_RUN`, `RESUME_RUN`, `STOP_RUN`, `GET_RUN_STATE`, `EXTRACTED_BATCH`, `GATE_DETECTED`, `SCROLL_EXHAUSTED`, `DOWNLOAD_FILE`, `RUN_STATE_UPDATED`.

- [ ] **Step 1: Scaffold `apps/extension`, icon generator, `manifest.ts`, and `vite.config.ts`**

Install extension dependencies (`react`, `react-dom`, `@types/react`, `@types/react-dom`, `vite`, `@vitejs/plugin-react`, `@crxjs/vite-plugin`, `tailwindcss`, `@tailwindcss/vite`, `lucide-react`, `@fontsource-variable/plus-jakarta-sans`, `@fontsource-variable/jetbrains-mono`), generate valid `16x16`, `48x48`, `128x128` PNG icons via `scripts/generate-icons.mjs`, configure `defineManifest` with MV3 permissions (`storage`, `tabs`, `scripting`, `sidePanel`, `downloads`, `alarms`), `host_permissions: ["https://*.facebook.com/*"]`, and `build.modulePreload: false`.

- [ ] **Step 2: Implement `messages.ts`, `run-state.ts`, `main-world-hook.ts`, `content-extractor.ts`, and `background/index.ts`**

Ensure:
- `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` runs on install/startup (no `default_popup`).
- `main-world-hook.ts` uses an idempotent global guard (`window.__fbExtHookInstalled`) and clones `/api/graphql` responses passively via `fetch` + `XMLHttpRequest`, posting origin-checked messages to `content-extractor.ts`.
- `content-extractor.ts` uses `MutationObserver` / scroll loop with jittered smooth scroll, checks `detectAccessGate(...)` before every scroll cycle, extracts both GraphQL payloads and DOM fallback cards, and yields between batches.
- `background/index.ts` persists run state in `chrome.storage.local` (never JS globals), injects `main-world-hook` (`world: "MAIN"`, `?script&module`) and `content-extractor` (`?script`), manages `chrome.alarms` heartbeat while running, and handles `chrome.downloads.download` using data/blob URLs safely.

- [ ] **Step 3: Create placeholder `src/sidepanel/index.html` and verify extension build & PNG integrity**

Create minimal `src/sidepanel/index.html` + `src/sidepanel/main.tsx` entry (built out in Task 5) and run `npm --workspace=@fb-extractor/extension run build` plus a quick Node check verifying `dist/manifest.json` contains `manifest_version: 3`, `side_panel`, no `default_popup`, and valid PNG dimensions.
Commit: `git add apps/extension && git commit -m "feat(extension): add MV3 manifest, icons, service worker, and GraphQL/DOM extractor scripts"`

---

### Task 5: Chrome Extension Side Panel UI & IndexedDB Chunk Store

**Files:**
- Create: `apps/extension/src/sidepanel/db/chunk-store.ts`
- Create: `apps/extension/src/sidepanel/styles.css`
- Create: `apps/extension/src/sidepanel/components/UrlInputPanel.tsx`
- Create: `apps/extension/src/sidepanel/components/LiveProgressPanel.tsx`
- Create: `apps/extension/src/sidepanel/components/GateAlertBanner.tsx`
- Create: `apps/extension/src/sidepanel/components/ChunkStreamPanel.tsx`
- Create: `apps/extension/src/sidepanel/components/RowPreviewModal.tsx`
- Create: `apps/extension/src/sidepanel/components/RunHistoryPanel.tsx`
- Modify: `apps/extension/src/sidepanel/App.tsx`
- Modify: `apps/extension/src/sidepanel/main.tsx`
- Test: `tests/core/chunk-store-logic.test.ts`
- Test: `tests/e2e/sidepanel-ui.test.ts`

**Interfaces:**
- Consumes: `@fb-extractor/core` (`parseBulkInputs`, `ChunkManager`, `serializeRecordsToJson`, `serializeRecordsToCsv`, `FollowerRecord`, `FollowerChunk`), `apps/extension/src/shared/messages.ts`.
- Produces in `apps/extension/src/sidepanel/db/chunk-store.ts`:
  - `saveRunRecord`, `getRunRecord`, `listRunRecords`, `deleteRunRecord`, `saveChunkRecord`, `getChunksForRun`, `getAllRecordsForRun`.

- [ ] **Step 1: Implement IndexedDB `chunk-store.ts` & test helper logic**

Build `fb_extractor_db` IndexedDB wrapper storing `runs` (keyPath `runId`) and `chunks` (keyPath `id`, index `by_runId`) so multi-thousand-row extractions persist safely beyond `chrome.storage.local` quotas.

- [ ] **Step 2: Build Side Panel styling & UI components following `design-hybrid-frontend` & `ui-ux-pro-max`**

Apply cool neutral slate `#F8FAFC` / `#FFFFFF`, Cobalt `#2563EB` primary accent, bundled `Plus Jakarta Sans` + `JetBrains Mono` (`tabular-nums`), hairline borders `#E2E8F0`, 44px primary action buttons, visible focus rings, `prefers-reduced-motion`, and complete states across 3 crisp tabs (`Extract` | `Chunks` | `Runs`):
- Multi-line input accepting Facebook URLs, `@handles`, usernames, or numeric IDs, with live parsed target preview pills.
- `Followers` / `Following` toggle, `Chunk Size` (`100` / `250` / `500` / `1000`), `Max Results`, and `Flat Apify JSON` vs `Metadata Envelope JSON` switch.
- Live extraction card showing active chunk progress bar, total deduplicated count, current URL, Pause / Resume / Stop buttons, and `GateAlertBanner` for login/checkpoint recovery.
- Chunk cards with instant `JSON` & `CSV` download buttons, `Preview Rows` modal/sheet displaying avatar fallback, title, `@username`, verified badge, subtitle, bio, location, work/education, mutual friends count, and `Export Merged JSON / CSV`.

- [ ] **Step 3: Write and run Playwright Side Panel UI verification (`tests/e2e/sidepanel-ui.test.ts`)**

Serve/preview the built extension sidepanel at `380x760` viewport with a mocked `window.chrome` shim, verify zero console/page errors, verify pasting mixed inputs (`@zuck`, `https://www.facebook.com/nasa`, `1000012345`), verify streaming mock `EXTRACTED_BATCH` messages create chunk cards, open row preview showing enriched fields, and verify JSON/CSV export actions.
Commit: `git add apps/extension tests && git commit -m "feat(extension): add IndexedDB chunk store and Side Panel UI"`

---

### Task 6: Local Playwright CLI Runner & Full E2E Verification

**Files:**
- Create: `apps/cli/package.json`
- Create: `apps/cli/tsconfig.json`
- Create: `apps/cli/input.example.json`
- Create: `apps/cli/src/storage.ts`
- Create: `apps/cli/src/runner.ts`
- Create: `apps/cli/src/cli.ts`
- Create: `tests/fixtures/mock-fb-server.ts`
- Test: `tests/e2e/cli-extraction.test.ts`

**Interfaces:**
- Consumes: `@fb-extractor/core` (`normalizeTargetInput`, `extractRecordsFromGraphqlPayload`, `extractRecordsFromDomCandidates`, `detectAccessGate`, `ChunkManager`, `serializeRecordsToJson`, `serializeRecordsToCsv`, `scrubSensitiveText`).
- Produces:
  - `DatasetStorage` in `apps/cli/src/storage.ts` writing `storage/datasets/<runId>/chunk_NNN.json`, `chunk_NNN.csv`, `manifest.json`, and optional `merged.json` / `merged.csv`.
  - `runExtraction(options)` in `apps/cli/src/runner.ts`.

- [ ] **Step 1: Write failing E2E test `tests/e2e/cli-extraction.test.ts` and mock Facebook fixture server `tests/fixtures/mock-fb-server.ts`**

Build a local HTTP test server simulating:
1. `/TestBrand/followers`: infinite-scroll page fetching `/api/graphql/` batches (`for (;;);` prefixed JSON with rich nodes) + rendering DOM cards, testing 2+ chunks (`chunkSize: 3`, 7 total items -> 3 chunks: 3, 3, 1).
2. `/LockedUser/followers`: renders a Facebook-style login wall (`[name="login"]`) and verifies `runExtraction` stops cleanly with `status: "blocked"` and `blockReason: "login_wall"` without throwing or losing prior data.

- [ ] **Step 2: Run E2E test to verify it fails**

Run: `npx vitest run tests/e2e/cli-extraction.test.ts`
Expected: FAIL (`runner.ts` not created yet).

- [ ] **Step 3: Implement `apps/cli/src/storage.ts`, `runner.ts`, `cli.ts`, and `input.example.json`**

Install `playwright` in `apps/cli`, implement persistent context (`launchPersistentContext`), `page.on("response")` GraphQL capture + DOM fallback scanner, interactive terminal pause on login wall when `headless: false`, disk chunk writer, and CLI flag parsing (`--input`, `--url`, `--type`, `--chunk-size`, `--limit`, `--merge`, `--headless`, `--out`).

- [ ] **Step 4: Run complete test, typecheck, and build verification across all packages**

Run: `npm run typecheck && npm test && npm --workspace=@fb-extractor/extension run build`
Expected: PASS — all unit tests, Playwright E2E extraction & UI tests, TypeScript checks, and Chrome Extension production build succeed cleanly.
Commit: `git add apps/cli tests package.json package-lock.json && git commit -m "feat(cli): add Playwright Apify-compatible runner and E2E verification"`
