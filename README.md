# FB Followers & Following Extractor

A **zero-LLM-token, zero-Apify-credit** local alternative to `apify/facebook-followers-following-scraper`. Paste one or more Facebook profile/page links, `@handles`, bare usernames, or numeric IDs to extract visible follower/following details into fixed-size **JSON** and **CSV** chunks.

## Features

- **Zero LLM / API Token Cost**: Pure deterministic JavaScript/TypeScript GraphQL response interception + DOM card parsing fallback.
- **Apify-Compatible Input & Enriched Output**: Accepts URLs, `@handles`, bare usernames, or numeric profile IDs, and exports 18 structured fields (`followType`, `profileId`, `username`, `title`, `url`, `image`, `subtitle`, `bio`, `category`, `location`, `workOrEducation`, `mutualFriendsCount`, `isVerified`, `entityType`, `friendshipStatus`, `sourceInput`, `sourceUrl`, `extractedAt`).
- **Chunked Local Downloads**: Configure custom chunk sizes (`100` / `250` / `500` / `1,000` / `2,500` / `5,000`) and max follower limits (`All`, `500`, `1K`, `10K`, `50K`, `100K`, `500K`, `1M`, or custom) with IndexedDB `unlimitedStorage` persistence, paginated chunk browsing, and streaming Blob JSON/CSV exports.
- **Respects Platform Gates**: Uses your own logged-in Chrome browser (Extension) or persistent local Playwright profile (`apps/cli`). Automatically pauses on login walls, privacy restrictions, rate limits, or security checks, and scrubs sensitive cookies/tokens (`c_user`, `xs`, `fb_dtsg`, `lsd`, `Authorization`) from diagnostics.

## Workspace Layout

- `packages/core`: Shared URL/username normalizer, GraphQL NDJSON/XSSI parser, DOM fallback parser, gate detector, deduplicating `ChunkManager`, token sanitizer, and JSON + UTF-8 BOM CSV serializer.
- `apps/extension`: Chrome Manifest V3 Extension (`Side Panel` UI, `MAIN`-world GraphQL observer, `ISOLATED` scroll/DOM bridge, IndexedDB storage).
- `apps/cli`: Local Playwright persistent-profile runner writing `chunk_NNN.json`, `chunk_NNN.csv`, `manifest.json`, and `merged.json`/`merged.csv` into `storage/datasets/<runId>/`.
- `tests/`: Vitest unit, 10K-scale validation, and Playwright E2E tests (including Developer Mode unpacked extension testing).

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
4. Log in to Facebook in Chrome, click the **FB Followers Extractor** toolbar icon to open the Side Panel, paste a profile link or username (e.g. `https://www.facebook.com/DKShivakumar.official/followers` or `@cristiano`), set your **Chunk Size** and **Followers Limit**, and click **Start Zero-Token Extraction**.
5. Download individual chunks (`JSON` / `CSV`) or **All CSV** / **All JSON** directly from the **Chunks** tab.

### 3. Run Local Playwright Script (CLI)
```bash
# Headed mode (opens persistent Chromium window so you can sign in once if prompted)
npm run extract -- --url "https://www.facebook.com/DKShivakumar.official/followers" --type followers --chunk-size 500 --limit 2000

# Using an Apify-style input.json
npm run extract -- --input apps/cli/input.example.json
```

Output chunks are written to `storage/datasets/run_<timestamp>/` (`chunk_001.json`, `chunk_001.csv`, ..., `merged.json`, `merged.csv`, `manifest.json`).

## Testing

```bash
npm run typecheck
npm test
```
