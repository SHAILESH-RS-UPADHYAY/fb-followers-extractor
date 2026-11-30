import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright";

const MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

function startDistServer(rootDir: string): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const reqPath = (req.url ?? "/").split("?")[0] ?? "/";
    const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, "");
    let filePath = path.join(rootDir, safeRel === "/" ? "src/sidepanel/index.html" : safeRel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_MAP[ext] ?? "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

describe("Extension Side Panel UI Verification", () => {
  let server: { baseUrl: string; close: () => Promise<void> };

  beforeAll(async () => {
    const distDir = path.resolve(process.cwd(), "apps/extension/dist");
    server = await startDistServer(distDir);
  });

  afterAll(async () => {
    await server.close();
  });

  it("renders cleanly at 380px width, parses mixed inputs, streams chunks, and opens row preview", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 380, height: 780 } });
      const consoleErrors: string[] = [];
      page.on("pageerror", (err) => consoleErrors.push(err.message));
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });

      await page.addInitScript(() => {
        const listeners: Array<(msg: unknown) => void> = [];
        const store: Record<string, unknown> = {};
        (window as unknown as Record<string, unknown>).__mockEmit = (msg: unknown) => {
          for (const fn of listeners) fn(msg);
        };
        (window as unknown as Record<string, unknown>).chrome = {
          storage: {
            local: {
              get: async (k: string) => ({ [k]: store[k] }),
              set: async (obj: Record<string, unknown>) => Object.assign(store, obj),
              remove: async (k: string) => {
                delete store[k];
              },
            },
          },
          tabs: {
            query: async () => [{ id: 1, url: "https://www.facebook.com/DKShivakumar.official/followers" }],
          },
          runtime: {
            onMessage: {
              addListener: (fn: (msg: unknown) => void) => listeners.push(fn),
              removeListener: (fn: (msg: unknown) => void) => {
                const idx = listeners.indexOf(fn);
                if (idx >= 0) listeners.splice(idx, 1);
              },
            },
            sendMessage: async (msg: { type: string; payload?: Record<string, unknown> }) => {
              if (msg.type === "GET_RUN_STATE") return { ok: true, state: null };
              if (msg.type === "START_RUN") {
                (window as unknown as Record<string, string>).__activeRunId = String(
                  msg.payload?.runId ?? ""
                );
                return { ok: true };
              }
              return { ok: true };
            },
          },
        };
      });

      await page.goto(`${server.baseUrl}/src/sidepanel/index.html`, { waitUntil: "networkidle" });

      await page.getByLabel("Profile Links, Usernames, or IDs").fill(
        "https://www.facebook.com/DKShivakumar.official/followers\n@cristiano\n10000123456"
      );

      await page.getByText("DKShivakumar.official", { exact: true }).waitFor({ state: "visible" });
      await page.getByText("cristiano", { exact: true }).waitFor({ state: "visible" });
      await page.getByText("10000123456", { exact: true }).waitFor({ state: "visible" });

      const pacingGroup = page.getByRole("group", { name: /Scroll pacing mode/i });
      await pacingGroup.getByRole("button", { name: /Gentle \(Recommended\)/i }).waitFor({ state: "visible" });
      await pacingGroup.getByRole("button", { name: /Standard/i }).waitFor({ state: "visible" });

      const presetsGroup = page.getByLabel("Quick follower limit presets");
      await presetsGroup.getByRole("button", { name: "100K", exact: true }).waitFor({ state: "visible" });
      await presetsGroup.getByRole("button", { name: "1M", exact: true }).waitFor({ state: "visible" });
      await page.locator("#chunk-size-select option[value='5000']").waitFor({ state: "attached" });

      // New batch & provenance controls must be visible and cleanly constrained at 380px
      const authInput = page.getByLabel(/Authorizing Session/i);
      await authInput.waitFor({ state: "visible" });
      await authInput.fill("Main Ops Session");

      const autoSkipToggle = page.getByLabel(/Auto-skip private profiles/i);
      await autoSkipToggle.waitFor({ state: "visible" });
      expect(await autoSkipToggle.isChecked()).toBe(true);

      await page.getByRole("button", { name: /Import Meta JSON/i }).waitFor({ state: "visible" });

      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(hasOverflow).toBe(false);

      await pacingGroup.getByRole("button", { name: /Standard/i }).click();
      await page.getByRole("button", { name: /Extract Followers/i }).click();
      await page.waitForFunction(
        () => Boolean((window as unknown as Record<string, string>).__activeRunId),
        undefined,
        { timeout: 5000 }
      );

      // Simulate blocked gate with multiple targets so Skip Target & Continue renders cleanly
      await page.evaluate(() => {
        const w = window as unknown as {
          __activeRunId: string;
          __mockEmit: (msg: unknown) => void;
        };
        w.__mockEmit({
          type: "RUN_STATE_UPDATED",
          payload: {
            runId: w.__activeRunId,
            status: "blocked",
            blockReason: "rate_limited",
            blockDetail: "Soft cooldown triggered",
            activeTabId: 1,
            targets: [
              {
                kind: "direct",
                sourceInput: "DKShivakumar.official",
                targetUrl: "https://www.facebook.com/DKShivakumar.official/followers",
                slugOrId: "DKShivakumar.official",
                followType: "followers",
              },
              {
                kind: "direct",
                sourceInput: "@cristiano",
                targetUrl: "https://www.facebook.com/cristiano/followers",
                slugOrId: "cristiano",
                followType: "followers",
              },
            ],
            targetIndex: 0,
            chunkSize: 500,
            resultsLimit: 0,
            pacingMode: "standard",
            scrollDelayMinMs: 1200,
            scrollDelayMaxMs: 2500,
            restEveryRecords: 0,
            restDurationMs: 0,
            interTargetDelayMs: 0,
            pacingNote: null,
            maxIdleScrolls: 4,
            authorizingAccount: "Main Ops Session",
            autoSkipPrivacy: true,
            targetLedger: [
              {
                targetUrl: "https://www.facebook.com/DKShivakumar.official/followers",
                sourceInput: "DKShivakumar.official",
                slugOrId: "DKShivakumar.official",
                followType: "followers",
                status: "blocked_rate_limit",
                reportedTotal: 1600000,
                extractedUnique: 1,
                newUniqueContributed: 1,
                coveragePercent: 0,
                capNotice: "Facebook displays friends and other Pages only for this Page.",
                blockReason: "rate_limited",
                errorMessage: "Soft cooldown triggered",
                startedAt: new Date().toISOString(),
                finishedAt: null,
              },
              {
                targetUrl: "https://www.facebook.com/cristiano/followers",
                sourceInput: "@cristiano",
                slugOrId: "cristiano",
                followType: "followers",
                status: "pending",
                reportedTotal: null,
                extractedUnique: 0,
                newUniqueContributed: 0,
                coveragePercent: null,
                capNotice: null,
                blockReason: null,
                errorMessage: null,
                startedAt: null,
                finishedAt: null,
              },
            ],
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          },
        });
      });

      await page.getByRole("button", { name: /Skip Target & Continue/i }).waitFor({ state: "visible" });

      // Simulate extracted follower batch arriving from content script & flushing
      await page.evaluate(() => {
        const w = window as unknown as {
          __activeRunId: string;
          __mockEmit: (msg: unknown) => void;
        };
        w.__mockEmit({
          type: "EXTRACTED_BATCH",
          payload: {
            runId: w.__activeRunId,
            targetUrl: "https://www.facebook.com/DKShivakumar.official/followers",
            sourceInput: "DKShivakumar.official",
            followType: "followers",
            records: [
              {
                followType: "followers",
                profileId: "1001",
                username: "ananya.rao",
                title: "Ananya Rao",
                url: "https://www.facebook.com/ananya.rao",
                image: null,
                subtitle: "12 mutual friends · Lives in Bengaluru · Works at Civic Tech",
                bio: "Urban planner",
                category: null,
                location: "Bengaluru",
                workOrEducation: "Works at Civic Tech",
                mutualFriendsCount: 12,
                isVerified: true,
                entityType: "User",
                friendshipStatus: "CAN_REQUEST",
                sourceInput: "DKShivakumar.official",
                sourceUrl: "https://www.facebook.com/DKShivakumar.official/followers",
                extractedAt: new Date().toISOString(),
              },
            ],
          },
        });
      });

      await page.getByText("1", { exact: true }).first().waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
      await page.evaluate(() => {
        const w = window as unknown as {
          __activeRunId: string;
          __mockEmit: (msg: unknown) => void;
        };
        w.__mockEmit({
          type: "RUN_STATE_UPDATED",
          payload: {
            runId: w.__activeRunId,
            status: "completed",
            blockReason: null,
            blockDetail: null,
            activeTabId: 1,
            targets: [
              {
                kind: "direct",
                sourceInput: "DKShivakumar.official",
                targetUrl: "https://www.facebook.com/DKShivakumar.official/followers",
                slugOrId: "DKShivakumar.official",
                followType: "followers",
              },
            ],
            targetIndex: 0,
            chunkSize: 500,
            resultsLimit: 0,
            pacingMode: "standard",
            scrollDelayMinMs: 1200,
            scrollDelayMaxMs: 2500,
            restEveryRecords: 0,
            restDurationMs: 0,
            interTargetDelayMs: 0,
            pacingNote: null,
            maxIdleScrolls: 4,
            authorizingAccount: "Main Ops Session",
            autoSkipPrivacy: true,
            targetLedger: [
              {
                targetUrl: "https://www.facebook.com/DKShivakumar.official/followers",
                sourceInput: "DKShivakumar.official",
                slugOrId: "DKShivakumar.official",
                followType: "followers",
                status: "completed",
                reportedTotal: 1600000,
                extractedUnique: 1,
                newUniqueContributed: 1,
                coveragePercent: 0,
                capNotice: "Facebook displays friends and other Pages only for this Page.",
                blockReason: null,
                errorMessage: null,
                startedAt: new Date().toISOString(),
                finishedAt: new Date().toISOString(),
              },
            ],
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            lastError: null,
          },
        });
      });

      await page.getByText(/Batch Coverage/i).waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Coverage CSV/i }).waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Coverage MD/i }).waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Coverage JSON/i }).waitFor({ state: "visible" });

      const hasOverflowAfterCoverage = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(hasOverflowAfterCoverage).toBe(false);

      await page.getByRole("button", { name: /^Chunks \(1\)$/i }).click();
      await page.getByText("#001").waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Audited CSV/i }).waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Audited JSON/i }).waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Preview/i }).click();
      await page.getByText("Ananya Rao").waitFor({ state: "visible" });
      await page.getByText("Bengaluru").waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Close preview/i }).click();

      // Verify Meta DYI JSON import on Extract tab ingests mojibake-repaired records into Chunks & Coverage
      await page.getByRole("button", { name: /^Extract$/i }).click();
      const metaJsonPayload = JSON.stringify({
        followers_v2: [
          {
            title: "Jos\u00c3\u00a9 Silva",
            string_list_data: [
              {
                href: "https://www.facebook.com/jose.silva",
                value: "jose.silva",
                timestamp: 1732924800,
              },
            ],
          },
        ],
      });
      await page.getByLabel("Import Meta JSON file").setInputFiles({
        name: "followers_v2.json",
        mimeType: "application/json",
        buffer: Buffer.from(metaJsonPayload, "utf8"),
      });
      await page.getByText(/Imported 1 records/i).waitFor({ state: "visible" });
      await page.getByText("followers_v2.json", { exact: true }).waitFor({ state: "visible" });

      const hasOverflowAfterMeta = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(hasOverflowAfterMeta).toBe(false);

      await page.screenshot({
        path: "C:/Users/DELL/.gemini/antigravity/brain/31fdaec0-33a5-4168-973b-3a22acff69dc/after_task5_380px.png",
        fullPage: true,
      });

      // Confirm Meta record with repaired UTF-8 mojibake ("José Silva") persisted into IndexedDB chunk
      await page.getByRole("button", { name: /^Chunks \(2\)$/i }).click();
      await page.getByText("#002").waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Preview/i }).nth(1).click();
      await page.getByText("José Silva", { exact: true }).waitFor({ state: "visible" });
      await page.getByRole("button", { name: /Close preview/i }).click();

      expect(consoleErrors).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});
