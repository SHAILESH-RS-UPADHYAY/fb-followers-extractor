# Facebook Followers & Following Extractor — Design Specification

**Date:** 2026-11-27  
**Project Root:** `C:/Users/DELL/project/fb-followers-extractor`  
**Status:** Draft for User Review  

---

## 1. Purpose & Core Constraints

Build a **zero-LLM-token, script-driven alternative** to `apify/facebook-followers-following-scraper` that lets users paste one or more Facebook Page or Profile URLs, extract visible followers or following lists in deterministic batches (**chunks**), and export clean **JSON** and **CSV** files locally.

### Hard Architectural Constraints
1. **Zero LLM Tokens & Zero Paid Credits**: All extraction, normalization, deduplication, chunking, and export run via deterministic TypeScript/JavaScript. No AI models, no Apify tokens, and no external SaaS dependencies.
2. **Strict Access & Anti-Bot Respect**:
   - Never harvest credentials, bypass login walls, evade anti-bot protections, or solve/bypass CAPTCHAs or checkpoints.
   - The Chrome Extension operates exclusively inside the user's own active Chrome session.
   - The local Playwright CLI uses a persistent local browser profile (`userDataDir`) where the user signs in manually if needed.
   - If Facebook presents a login wall, privacy restriction (`Friends only` / `Only me`), HTTP `429` rate limit, or security checkpoint, extraction pauses/stops immediately and surfaces an actionable status banner to the user.
3. **Sensitive Data Scrubbing**: Any cookies, `c_user`, `xs`, `fb_dtsg`, `lsd`, or `authorization` bearer values encountered in debug/network diagnostics are stripped before logging or persistence.
4. **Manifest V3 Rules**:
   - Use `tabs` + `host_permissions` (`https://*.facebook.com/*`) rather than `activeTab`, because button clicks inside a Chrome Side Panel do not activate `activeTab`.
   - Open the Side Panel via `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` with no `default_popup`.
   - Keep zero mutable state in service worker memory variables; persist run state in `chrome.storage.local` and chunk records in IndexedDB.
   - Bundle real `16x16`, `48x48`, and `128x128` PNG icons, bundle fonts locally (no external font CDN dependencies in extension CSP), and set `build.modulePreload = false` in Vite/CRXJS for clean Chrome Web Store compatibility.

---

## 2. Monorepo Structure & Tech Stack

**Workspace Manager:** `npm` workspaces + TypeScript (`5.x`)  
**Runtime Baseline:** Node.js `>=20` (tested on `v25.9.0`)

```text
fb-followers-extractor/
├── docs/
│   └── superpowers/
│       └── specs/
│           └── 2026-11-27-fb-followers-extractor-design.md
├── packages/
│   └── core/                     # Shared deterministic extraction, chunking & export engine
│       ├── src/
│       │   ├── types.ts          # Shared interfaces & schemas
│       │   ├── url.ts            # Facebook Page/Profile URL normalization
│       │   ├── graphql-parser.ts # Recursive GraphQL/NDJSON/XSSI response walker
│       │   ├── dom-parser.ts     # Fallback DOM card parser & gate detector
│       │   ├── chunk-manager.ts  # O(1) deduplicator, limit cap, fixed-size chunker
│       │   ├── exporter.ts       # JSON envelope + RFC 4180 UTF-8 BOM CSV serializer
│       │   ├── sanitizer.ts      # Credential/token log scrubber
│       │   └── index.ts
│       └── package.json
├── apps/
│   ├── extension/                # Chrome Manifest V3 Extension (Side Panel UI)
│   │   ├── public/icons/         # Generated icon-16.png, icon-48.png, icon-128.png
│   │   ├── src/
│   │   │   ├── background/       # MV3 service worker (tab control, scripting, downloads)
│   │   │   ├── content/          # MAIN-world GraphQL observer + ISOLATED scroll/DOM bridge
│   │   │   ├── sidepanel/        # React + Tailwind v4 + shadcn-style Side Panel app
│   │   │   │   ├── db/           # IndexedDB chunk & run persistence
│   │   │   │   └── components/   # Input form, live stream status, chunk cards, preview
│   │   │   └── shared/           # Chrome message contracts & storage helpers
│   │   ├── manifest.ts           # CRXJS defineManifest
│   │   ├── vite.config.ts
│   │   └── package.json
│   └── cli/                      # Local Apify-compatible Playwright script runner
│       ├── src/
│       │   ├── cli.ts            # CLI entrypoint reading input.json / flags
│       │   ├── runner.ts         # Playwright persistent-profile crawler + GraphQL listener
│       │   └── storage.ts        # Disk chunk writer (storage/datasets/<runId>/)
│       ├── input.example.json    # Apify-compatible example configuration
│       └── package.json
├── tests/
│   ├── core/                     # Vitest unit suites for all core modules
│   ├── e2e/                      # Playwright fixture server + end-to-end chunk verification
│   └── fixtures/                 # Mock infinite-scroll Facebook HTML + GraphQL payloads
├── package.json
└── tsconfig.base.json
```

---

## 3. Data Contracts & Apify Parity

### Input Schema (`ExtractorInput`)
Mirrors `apify/facebook-followers-following-scraper` while adding local chunk controls:

```typescript
export type FollowType = "followers" | "following";

export interface StartUrlEntry {
  url: string;
}

export interface ExtractorInput {
  startUrls: StartUrlEntry[];       // Required: 1..N Facebook page/profile URLs
  followType: FollowType;           // "followers" | "following" (default: "followers")
  resultsLimit: number;             // 0 = unlimited until end-of-list or platform stop
  chunkSize: number;                // Default: 500 (allowed: 50..5000)
  scrollDelayMinMs: number;         // Default: 1200
  scrollDelayMaxMs: number;         // Default: 2500
  maxIdleScrolls: number;           // Default: 4 consecutive zero-new-item scrolls
}
```

### Output Record Schema (`FollowerRecord`)
Directly preserves Apify's primary fields (`followType`, `url`, `image`, `title`, `subtitle`) and adds deterministic identity, parsed context, and rich metadata extracted from GraphQL & DOM cards:

```typescript
export interface FollowerRecord {
  followType: FollowType;
  profileId: string;              // Numeric ID or canonical username slug
  username: string | null;        // Handle / vanity slug if present
  title: string;                  // Display name
  url: string;                    // Canonical profile URL
  image: string | null;           // Profile avatar URL
  subtitle: string | null;        // Raw subtitle line (e.g. "3 mutual friends · Lives in Delhi")
  bio: string | null;             // Bio / category / description text when exposed in card/GraphQL
  category: string | null;        // Page category or role tag if present
  location: string | null;        // Parsed "Lives in ..." / "From ..." snippet
  workOrEducation: string | null; // Parsed "Works at ..." / "Studies at ..." snippet
  mutualFriendsCount: number | null; // Numeric count parsed from mutual friends subtitle
  isVerified: boolean;            // Blue verification badge flag
  entityType: "User" | "Page" | "Profile" | "Unknown";
  friendshipStatus: string | null; // GraphQL / button relationship state if exposed
  sourceInput: string;            // Original URL, @handle, ID, or profile name pasted by user
  sourceUrl: string;              // Normalized target page URL being extracted
  extractedAt: string;            // ISO-8601 UTC timestamp
}
```

### Run & Gate States
```typescript
export type RunStatus =
  | "idle"
  | "navigating"
  | "running"
  | "paused"
  | "blocked"
  | "completed"
  | "failed";

export type BlockReason =
  | "login_wall"
  | "checkpoint"
  | "privacy_restricted"
  | "rate_limited"
  | "tab_closed";
```

---

## 4. Zero-Token Extraction Engine (`packages/core`)

### 4.1 URL & Profile Name Normalization (`url.ts`)
- Accepts full Facebook URLs (`https://www.facebook.com/PageName`, `https://m.facebook.com/...`, `https://web.facebook.com/...`, `https://www.facebook.com/profile.php?id=1000...`, or URLs with `/followers` / `/following`), **as well as bare inputs**:
  - Bare `@handle` or `username` (e.g., `Cristiano`, `@zuck`, `nasa.earth`) -> `https://www.facebook.com/<username>/<followType>`
  - Bare numeric profile ID (e.g., `100001234567890`) -> `https://www.facebook.com/profile.php?id=<id>&sk=<followType>`
  - Multi-word display name (e.g., `"Virat Kohli"`): resolves cleanly to a Facebook people/pages search URL (`https://www.facebook.com/search/top/?q=<encoded>`) with a clear UI hint or opens the first exact profile match when run interactively, while standard usernames/URLs jump directly to `/followers` or `/following`.
- Canonicalizes domain to `https://www.facebook.com`, strips tracking query parameters (`fbclid`, `mibextid`, `ref`), and preserves `sourceInput`.
- Rejects non-Facebook external URLs cleanly with explicit validation errors.

### 4.2 Dual-Layer Extraction (Network GraphQL + DOM Fallback)
1. **Primary Layer — Passive GraphQL Response Parser (`graphql-parser.ts`)**:
   - Facebook paginates follower/following grids via `/api/graphql/` responses, sometimes prefixed with `for (;;);` and containing multiple newline-delimited JSON objects.
   - `extractRecordsFromGraphqlPayload` strips any `for (;;);` prefix, splits NDJSON lines safely, and recursively walks JSON trees for profile/follower connection nodes (`edges[].node`, `nodes[]`, or collection renderer nodes) carrying user/page identity fields (`id`, `name`, `url` / `profile_url`, `profile_picture.uri` / `image.uri`, `subtitle_text.text` / `social_context.text`).
   - Ignores unrelated feed/notification payloads and never touches authentication tokens.
2. **Fallback Layer — Deterministic DOM Card Parser (`dom-parser.ts`)**:
   - In the active page, scans `[role="main"]` list/grid card links (`a[href*="facebook.com"]`) paired with card images (`img`) and sibling subtitle text nodes, filtering out Facebook chrome links (`/groups/`, `/events/`, `/photo`, `/settings`, `/help`, etc.).
   - Also inspects DOM/URL indicators (`[name="login"]`, `/login`, `/checkpoint/`, `"This content isn't available"`, `"Only friends can see"`) to trigger an immediate `BlockReason` pause rather than looping blindly.

### 4.3 Deduplication & Chunking (`chunk-manager.ts`)
- Uses `dedupeKey = record.profileId || canonicalizeProfileUrl(record.url)` in an in-memory `Set<string>` (pre-seeded on resume from stored chunks).
- Enforces `resultsLimit` if `> 0`.
- Buffers accepted records until `buffer.length >= chunkSize`, then emits an immutable `FollowerChunk` (`chunkIndex` 1-based, `records`, `byteEstimate`, `createdAt`).
- Calls `flush()` on `pause()`, target completion, or `stop()`, so partial final chunks are never lost.

### 4.4 JSON & CSV Serialization (`exporter.ts`)
- **JSON Export**:
  - Structured envelope matching clean scraper standards:
    ```json
    {
      "metadata": {
        "source": "https://www.facebook.com/example/followers",
        "followType": "followers",
        "chunkIndex": 1,
        "itemCount": 500,
        "extractedAt": "2026-11-27T07:30:00.000Z"
      },
      "data": [ ... ]
    }
    ```
  - Also supports flat Apify-compatible JSON array export (`[{ followType, url, image, title, subtitle, ... }]`) via an export option toggle.
- **CSV Export**:
  - UTF-8 BOM (`\uFEFF`) prefix so Excel opens Unicode/emoji display names cleanly.
  - Exact header row: `followType,profileId,username,title,url,image,subtitle,bio,category,location,workOrEducation,mutualFriendsCount,isVerified,entityType,friendshipStatus,sourceInput,sourceUrl,extractedAt`.
  - RFC 4180 quoting for commas, double quotes (`""`), and newlines (`\r` / `\n`).

---

## 5. Chrome Extension MV3 (`apps/extension`)

### 5.1 Manifest & Permissions
- `manifest_version: 3`
- `permissions`: `["storage", "tabs", "scripting", "sidePanel", "downloads", "alarms"]`
- `host_permissions`: `["https://*.facebook.com/*"]`
- `side_panel`: `{ "default_path": "src/sidepanel/index.html" }`
- `action`: `{ "default_title": "Followers Extractor", "default_icon": ... }` (no `default_popup`, opened via `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`).

### 5.2 Cross-Context Flow
```text
Side Panel (React + IndexedDB)
   │  chrome.runtime.sendMessage (START_RUN / PAUSE / RESUME / STOP)
   ▼
Service Worker (background/index.ts + chrome.storage.local state)
   │  opens/updates target Facebook tab + injects scripts via chrome.scripting
   ├──► MAIN World Hook (main-world-hook.ts)
   │       Passively clones /api/graphql responses from fetch/XHR
   │       window.postMessage({ type: "FB_EXT_GQL", payload }, origin)
   │          │
   │          ▼
   └──► ISOLATED Content Script (content-extractor.ts)
           - Receives GraphQL payloads & runs DOM card scan fallback
           - Checks login/checkpoint/privacy gates before every scroll step
           - Executes jittered smooth scroll (1200-2500ms)
           - Streams parsed raw records back to Service Worker / Side Panel
```

### 5.3 Side Panel UI & Visual Craft (`design-hybrid-frontend` Product App Register)
- **Design Read**: Precision data-extraction workstation tailored for narrow Side Panel viewports (`360px–480px` width) with Swiss-data tactile clarity.
- **Dials**: `DESIGN_VARIANCE: 4`, `MOTION_INTENSITY: 4`, `VISUAL_DENSITY: 6`.
- **Typography & Palette**:
  - Bundled `@fontsource-variable/plus-jakarta-sans` (UI) + `@fontsource-variable/jetbrains-mono` (`tabular-nums` for counts, chunk indices, timers, profile IDs).
  - Cool crisp canvas `#F8FAFC`, pure surface `#FFFFFF`, hairline borders `#E2E8F0`, slate ink `#0F172A` / `#475569`, single Cobalt primary accent `#2563EB` (`<=10%` area), semantic status badges (Emerald/Amber/Rose), WCAG AA `>=4.5:1` contrast, `44px` minimum primary button targets, and `prefers-reduced-motion` support.
- **Three Focused Views (Tabs)**:
  1. **Extract**: Multi-line URL / username / profile-ID input textarea (paste links, `@handles`, usernames, or IDs), `Followers` / `Following` toggle group, `Chunk Size` selector (`100` / `250` / `500` / `1000`), `Max Results` input, primary `Start Extraction` / `Pause` / `Resume` controls, and live progress card (extracted count, active chunk progress bar, current target, gate alerts with one-click `Resume after resolving`).
  2. **Chunks**: Live stream of finalized and active chunks (`Chunk #001 · 500 rows`), per-chunk `JSON` & `CSV` download buttons, `Preview Rows` drawer/table showing avatar fallback + name + username + verified badge + subtitle/bio/location/work + profile link, and `Export Merged JSON / CSV`.
  3. **Runs**: Local IndexedDB run history with status badges, resume/re-open, and delete-run cleanup.

---

## 6. Local Playwright CLI & Script Runner (`apps/cli`)

- **Command**:
  ```bash
  npm run extract -- --input ./input.json
  # or inline:
  npm run extract -- --url "https://www.facebook.com/ExamplePage" --type followers --chunk-size 500 --limit 2000
  ```
- **Persistent Session Flow**:
  - Opens Chromium (`chromium.launchPersistentContext(userDataDir, { headless })`) using `--user-data-dir ./storage/browser-profile`.
  - Attaches `page.on("response", ...)` directly to capture `/api/graphql/` payloads cleanly without modifying page JS prototypes.
  - If Facebook redirects to a login wall or checkpoint while `headless: false`, prints a clear prompt in the terminal waiting for the user to log in manually inside the open browser window and press `Enter` to continue (or exits gracefully with partial chunks saved if `headless: true`).
- **Disk Storage Layout (Apify-style)**:
  ```text
  storage/datasets/<runId>/
  ├── manifest.json       # Run config, status, deduped count, chunk list
  ├── chunk_001.json
  ├── chunk_001.csv
  ├── chunk_002.json
  ├── chunk_002.csv
  └── merged.json / merged.csv (generated on completion if --merge is enabled)
  ```

---

## 7. Verification & Testing Strategy

1. **Core Unit Suite (`vitest`)**:
   - `url.test.ts`: Vanity slugs, `profile.php?id=`, `m.facebook.com`, trailing `/followers`, invalid URLs.
   - `graphql-parser.test.ts`: `for (;;);` prefix stripping, NDJSON multi-block responses, nested user/page edge shapes, missing avatars/subtitles.
   - `dom-parser.test.ts`: Card extraction, chrome link filtering, login-wall & checkpoint detection.
   - `chunk-manager.test.ts`: Cross-batch deduplication, `resultsLimit` cutoff, exact chunk boundaries, final partial-chunk flush.
   - `exporter.test.ts`: JSON metadata envelope, flat JSON mode, UTF-8 BOM CSV with commas/quotes/newlines/emojis.
   - `sanitizer.test.ts`: Scrubbing `c_user`, `xs`, `fb_dtsg`, and bearer headers.
2. **Playwright E2E Fixture Suite**:
   - Local HTTP test server serving a realistic infinite-scroll follower-list web app that emits `/api/graphql` JSON batches as the user scrolls, plus a gated login-wall route.
   - Verifies `apps/cli` extracts exact expected records across multiple chunks (`chunk_001.json`, `chunk_001.csv`, `chunk_002.json`, `chunk_002.csv`) and pauses cleanly on the login-wall fixture.
3. **Extension Build & UI Verification**:
   - Build `apps/extension` with Vite + CRXJS (`npm run build`), verify `dist/manifest.json`, icons, content scripts, and service worker bundle cleanly with zero TypeScript errors.
   - Render the built Side Panel UI in Playwright (with mocked `chrome.*` storage/runtime shim) to verify layout, contrast, responsive narrow width (`380px`), empty/running/chunked/blocked states, and JSON/CSV download triggers.
