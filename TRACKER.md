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
- [ ] **In Progress** — Building and verifying `packages/core`, `apps/extension`, `apps/cli`, and Playwright E2E test suites.
