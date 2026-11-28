# Project Tracker — FB Followers & Following Extractor

Owner: Shailesh Upadhyay
Project Root: `C:/Users/DELL/project/fb-followers-extractor`
Created: 2026-11-27 13:02 IST

## Rules
- Append-only log: keep historical entries intact and append timestamped updates as features, fixes, and test runs complete.
- Zero LLM tokens / zero paid API credits: keep all parsing, chunking, and export 100% deterministic.
- Never bypass login walls, privacy locks, or security checkpoints; pause/stop cleanly and scrub sensitive tokens (`c_user`, `xs`, `fb_dtsg`, `lsd`, `authorization`).

## Architecture & Scope
- `packages/core`: Shared URL/username/ID normalizer, GraphQL payload walker, DOM card fallback parser, gate detector, O(1) deduplicating `ChunkManager`, token sanitizer, and JSON + UTF-8 BOM CSV exporter.
- `apps/extension`: Chrome Manifest V3 Extension (`Side Panel` UI, `MAIN`-world GraphQL hook, `ISOLATED` DOM/scroll script, IndexedDB chunk persistence, CRXJS + Vite + Tailwind v4).
- `apps/cli`: Local Apify-compatible Playwright persistent-profile runner + disk chunk storage (`storage/datasets/<runId>/`).
- `tests/`: Vitest unit suite (`tests/core/`) + Playwright fixture server & E2E verification (`tests/e2e/`).

## Progress Log
- [x] **2026-11-27 12:58 IST** — Installed `chrome-extensions` and `crxjs` skills from `skills.sh`; committed design spec at `docs/superpowers/specs/2026-11-27-fb-followers-extractor-design.md`.
- [x] **2026-11-27 13:01 IST** — Refined spec for bare profile names / `@handles` / numeric IDs and rich structured follower fields (18 CSV columns + metadata JSON); wrote TDD implementation plan at `docs/superpowers/plans/2026-11-27-fb-followers-extractor.md`.
- [x] **2026-11-27 13:04 IST** — Implemented `packages/core` (`url.ts`, `sanitizer.ts`, `graphql-parser.ts`, `dom-parser.ts`, `chunk-manager.ts`, `exporter.ts`); 22 unit tests passing across 6 core suites.
- [x] **2026-11-27 13:10 IST** — Built Chrome Extension MV3 (`apps/extension`) with CRXJS + Vite + React 19 + Tailwind v4, Side Panel UI (`Extract`, `Chunks`, `Runs`, `RowPreviewModal`, `GateAlertBanner`), IndexedDB chunk persistence, quick follower-limit presets (`All`, `500`, `1K`, `2.5K`, `5K`, `10K`), and generated PNG icons (`16x16`, `48x48`, `128x128`).
- [x] **2026-11-27 13:16 IST** — Implemented Playwright CLI runner (`apps/cli`), verified `10,000` follower extraction & 10x1K JSON/CSV chunk validation in `tests/core/scale-validation.test.ts` and `tests/e2e/cli-extraction.test.ts`, and verified 380px Side Panel UI in `tests/e2e/sidepanel-ui.test.ts`.
- [x] **2026-11-27 13:20 IST** — Registered `document_start` MAIN-world GraphQL observer + Blob `chrome.downloads` export; verified real Chrome Developer Mode unpacked extension (`tests/e2e/extension-devmode.test.ts`) extracting 1,000 followers across 2 chunks and downloading valid UTF-8 BOM CSV + JSON files.
- [x] **2026-11-27 13:21 IST** — Smoke-tested `https://www.facebook.com/DKShivakumar.official/followers` in unauthenticated headless Playwright CLI; confirmed gate detector safely transitions to `status: "blocked"` (`blockReason: "login_wall"`) without bypassing auth. Added `INIT_CWD` resolution fix in `apps/cli/src/cli.ts` and wrote `README.md`.
- [x] **2026-11-27 13:30 IST** — Redesigned Extension Side Panel UI & icons (`Audience Ledger`) into a warm editorial monochrome workstation (`#F7F6F3` stone canvas, `#FFFFFF` flat hairline panels, `#18181B` charcoal CTAs, `#C2410C` terracotta accents, bundled `Geist` + `JetBrains Mono`, `@phosphor-icons/react`, bespoke obsidian-and-bone PNG icons); visually verified screenshots (`before` vs `after`) and re-ran full build + 29/29 tests.
- [x] **2026-11-27 13:32 IST** — Diagnosed live Facebook extraction file (`Downloads/fb_chunk_001.json` & `.csv`, 67 records): added Facebook Collection Grid `title.text` / nested `node.id` GraphQL support, filtered `/l.php` and self-header count links (`1.6M followers`) from DOM fallback, and added spinner-aware + `scrollIntoView` container scrolling (`maxIdleScrolls: 8`).
- [x] **2026-11-27 15:02 IST** — Fixed `FAILED (0 rows)` bug on already-open tabs / extension reload (`window.__fbExtContentCleanup` replaces stale listener guard; `navigateToTarget` injects directly on matching active tabs; `LiveProgressPanel` renders `lastError`), upgraded `findCardContainerForAnchor` to capture avatar + `mutual friends` subtitles on 2-column Facebook grid cards, and verified with new E2E re-run test.
- [x] **2026-11-28 13:10 IST** — Added `Gentle (Recommended)` (4–7s randomized scroll + 25s periodic rest every 100 records + 15s inter-URL cooldown) and `Standard` pacing modes across `@fb-extractor/core` (`pacing.ts`), Extension Side Panel (`Scroll Pacing` toggle, live `pacingNote` status bar, soft rate-limit guidance in `GateAlertBanner`, quick `View & Download Chunks` CTA), and CLI (`--pacing gentle|standard`); updated Playwright UI/E2E suites and re-verified full build, typecheck, and all tests.
- [x] **2026-11-28 13:22 IST** — Hardened extension and core engine for 1,000,000+ record capacity within strict MV3/anti-bypass rules: added `unlimitedStorage` permission, moved off-panel capture to IndexedDB `pending_batches` store (eliminating 200-batch truncation and 10 MB `chrome.storage.local` quota caps) with off-panel `resultsLimit` guard, switched Side Panel chunk state from full record arrays to lightweight `StoredChunkMeta` + 25-per-page pagination, added streaming cursor IndexedDB reads + compact resume key seeding (`seedChunkFromDb`), eliminated `O(N^2)` DOM scans & full-page `innerText` reflows via `WeakSet` anchor tracking in `content-extractor.ts`, implemented Blob-part streaming merged CSV/JSON downloads with `chrome.downloads.onChanged` ObjectURL cleanup, and expanded UI presets (`2500`/`5000` chunks, `50K`/`100K`/`500K`/`1M` limits).

