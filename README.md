# FB Followers & Following Extractor

A **zero-LLM-token, zero-Apify-credit** local alternative to `apify/facebook-followers-following-scraper`. Paste one or more Facebook profile/page links, `@handles`, bare usernames, or numeric IDs to extract visible follower/following details into fixed-size **JSON** and **CSV** chunks.

## Features

- **Zero LLM / API Token Cost**: Pure deterministic JavaScript/TypeScript GraphQL response interception + DOM card parsing fallback.
- **Apify-Compatible Input & Audited Clean Pipeline**: Accepts single or 100+ mixed URLs, `@handles`, bare usernames, or numeric profile IDs. Exports legacy 18-column CSV/JSON alongside 24-column **Audited CSV** (`audited.csv`), `canonical.json` (with immutable ID upgrades, rename history, conservative baseline reconciliation, and non-secret provenance), and **Batch Coverage Reports** (`coverage-report.json`, `.csv`, `.md`).
- **Consented Meta DYI Archive Import**: Ingest official Facebook "Download Your Information" JSON exports (`followers_v2`, `following_v2`, `friends_v2`, `relationships_followers`) with automatic Latin-1/UTF-8 mojibake repair and cross-source deduplication.
- **Chunked Local Downloads**: Configure custom chunk sizes (`100` / `250` / `500` / `1,000` / `2,500` / `5,000`) and max follower limits (`All`, `500`, `1K`, `10K`, `50K`, `100K`, `500K`, `1M`, or custom) with IndexedDB `unlimitedStorage` persistence, paginated chunk browsing, and streaming Blob exports.
- **Respects Platform Gates & Honest Visibility Caps**: Uses your own logged-in Chrome browser (Extension) or persistent local Playwright profile (`apps/cli`). Separates explicit private profiles (auto-skippable across multi-target batches) from soft cooldowns (`"This page isn't available"`), pauses safely on login walls, checkpoints, and rate limits, scrubs credentials (`c_user`, `xs`, `fb_dtsg`, `lsd`, `Authorization`), and documents Facebook Page visibility restrictions honestly in Coverage Reports.

## Workspace Layout

- `packages/core`: Shared URL/username normalizer, GraphQL & DOM parsers, Facebook header count & visibility cap detectors, `AudiencePipeline` (dedupe, rename tracking, baseline diffing), Meta DYI archive importer, `BatchCoverageReport` serializer, token sanitizer, `ChunkManager`, and 18-col + 24-col streaming CSV/JSON exporters.
- `apps/extension`: Chrome Manifest V3 Extension (`Side Panel` UI with live **Batch Coverage** card, Meta JSON import, Skip Target button, `MAIN`-world GraphQL observer, `ISOLATED` DOM bridge, IndexedDB persistence).
- `apps/cli`: Local Playwright persistent-profile batch runner writing `chunk_NNN.*`, `merged.*`, `canonical.json`, `audited.csv`, `coverage-report.{json,csv,md}`, and `manifest.json` into `storage/datasets/<runId>/`.
- `tests/`: Vitest core/extension unit suites, 100K-scale validation, Chrome Dev Mode E2E, `380px` Side Panel UI tests, and Playwright CLI E2E verification.

## Quick Start

### 1. Install & Build
```bash
npm install
npm run build
```

### 2. Load Chrome Extension in Developer Mode
1. Run `npm --workspace=@fb-extractor/extension run build` (outputs to `apps/extension/dist`).
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select `apps/extension/dist`.
4. Log in to Facebook in Chrome, click the **Audience Ledger — FB Followers Extractor** toolbar icon to open the Side Panel, paste up to 100+ profile links or usernames, optionally set an **Authorizing Session** provenance label or upload an official Meta archive via **Import Meta JSON**, and click **Extract Followers**.
5. Monitor per-target completion & platform cap disclosures in the live **Batch Coverage** card and export `All CSV`, `All JSON`, `Audited CSV`, `Audited JSON`, or `Coverage CSV / JSON / MD` from the **Extract** or **Chunks** tabs.

### 3. Run Local Playwright Script (CLI)
```bash
# Headed mode (opens persistent Chromium window so you can sign in once if prompted)
npm run extract -- --url "https://www.facebook.com/DKShivakumar.official/followers" --type followers --chunk-size 500 --limit 2000

# 100-profile batch queue with auto-skip for private profiles, Meta DYI merge, and baseline diff
npm run extract -- --url-file targets-100.txt --pacing gentle --skip-privacy --auth-account "Ops Admin" --import-meta followers_v2.json --baseline prior/canonical.json --out storage/datasets/batch_100

# Using an Apify-style input.json
npm run extract -- --input apps/cli/input.example.json
```

Outputs are written to `storage/datasets/run_<timestamp>/` (`chunk_001.json`, `chunk_001.csv`, ..., `merged.json`, `merged.csv`, `canonical.json`, `audited.csv`, `coverage-report.json`, `coverage-report.csv`, `coverage-report.md`, and `manifest.json`, or `--coverage-out <dir-or-file>`).

## Testing

```bash
npm run typecheck
npm test
```
