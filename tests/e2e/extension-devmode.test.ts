import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright";

function makeScaleFollowersHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>MockScale Followers</title></head>
  <body style="margin:0;padding:24px;font-family:sans-serif;min-height:2200px;">
    <main role="main">
      <h1>MockScale Followers</h1>
      <div id="list" style="display:flex;flex-direction:column;gap:12px;"></div>
      <div id="bottom-spacer" style="height:800px;"></div>
    </main>
    <script>
      let batch = 0;
      let loading = false;
      async function fetchBatch() {
        if (loading || batch >= 3) return;
        loading = true;
        batch++;
        try {
          const res = await fetch('https://www.facebook.com/api/graphql/?batch=' + batch);
          const text = await res.text();
          const cleaned = text.replace(/^for \\(;;\\);\\s*/, '');
          const parsed = JSON.parse(cleaned);
          const edges = parsed?.data?.node?.pageItems?.edges || [];
          const list = document.getElementById('list');
          const marker = document.createElement('div');
          marker.textContent = 'Loaded batch ' + batch + ' (' + edges.length + ')';
          marker.style.minHeight = '520px';
          list.appendChild(marker);
        } finally {
          loading = false;
        }
      }
      void fetchBatch();
      window.addEventListener('scroll', () => {
        if (window.scrollY + window.innerHeight >= document.body.scrollHeight - 700) {
          void fetchBatch();
        }
      });
    </script>
  </body>
</html>`;
}

function makeScaleGraphqlPayload(batchNumber: number): string {
  const start = (batchNumber - 1) * 500 + 1;
  const edges = [];
  for (let i = 0; i < 500; i++) {
    const idNum = start + i;
    edges.push({
      node: {
        __typename: "User",
        id: `90000${idNum}`,
        name: `Scale Follower ${idNum}`,
        url: `https://www.facebook.com/scale.follower.${idNum}`,
        profile_picture: { uri: `https://scontent.fbcdn.net/s_${idNum}.jpg` },
        subtitle_text: {
          text: `${(idNum % 20) + 1} mutual friends · Lives in Bengaluru · Works at Civic Tech`,
        },
        bio_text: { text: `Profile bio #${idNum}` },
        category_type: "Creator",
        is_verified: idNum % 10 === 0,
        friendship_status: "CAN_REQUEST",
      },
    });
  }
  return `for (;;);\n${JSON.stringify({ data: { node: { pageItems: { edges } } } })}`;
}

describe("Chrome Extension Developer Mode E2E (1K+ bulk extraction)", () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fb-ext-devmode-"));
  });

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("loads unpacked dist/ extension, runs MAIN+ISOLATED extraction for 1,000 followers across 2 chunks, and downloads valid CSV/JSON", async () => {
    const distDir = path.resolve(process.cwd(), "apps/extension/dist");
    const userDataDir = path.join(tempDir, "chrome-profile");
    const downloadsDir = path.join(tempDir, "downloads");
    fs.mkdirSync(downloadsDir, { recursive: true });

    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: true,
      downloadsPath: downloadsDir,
      args: [
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
      ],
    });

    try {
      await context.route("https://www.facebook.com/**", async (route) => {
        const url = route.request().url();
        if (url.includes("/api/graphql/")) {
          const parsedUrl = new URL(url);
          const batch = Number(parsedUrl.searchParams.get("batch") ?? "1");
          await route.fulfill({
            status: 200,
            contentType: "application/json; charset=utf-8",
            body: makeScaleGraphqlPayload(batch),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: makeScaleFollowersHtml(),
        });
      });

      let [serviceWorker] = context.serviceWorkers();
      if (!serviceWorker) {
        serviceWorker = await context.waitForEvent("serviceworker", { timeout: 15000 });
      }
      const extensionId = new URL(serviceWorker.url()).hostname;
      expect(extensionId).toBeTruthy();

      const sidePanelPage = await context.newPage();
      await sidePanelPage.setViewportSize({ width: 400, height: 800 });
      await sidePanelPage.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`, {
        waitUntil: "domcontentloaded",
      });

      await sidePanelPage
        .getByLabel("Profile Links, Usernames, or IDs")
        .fill("https://www.facebook.com/MockScale/followers");

      // Choose 1K quick limit preset (tests user-configured download count = 1,000)
      await sidePanelPage.getByRole("button", { name: "1K", exact: true }).click();
      const limitVal = await sidePanelPage.getByLabel(/Followers Limit/i).inputValue();
      expect(limitVal).toBe("1000");

      // Use Standard pacing in automated E2E so 1,000 mock followers finish rapidly
      await sidePanelPage
        .getByRole("group", { name: /Scroll pacing mode/i })
        .getByRole("button", { name: /Standard/i })
        .click();

      await sidePanelPage.getByRole("button", { name: /Extract Followers/i }).click();

      // Wait until Chunks (2) appears (1,000 followers / 500 chunk size = 2 chunks)
      try {
        await sidePanelPage
          .getByRole("button", { name: /^Chunks \(2\)$/i })
          .waitFor({ state: "visible", timeout: 25000 });
      } catch (err) {
        const debugInfo = await sidePanelPage.evaluate(async () => ({
          storage: await chrome.storage.local.get(null),
          bodyText: document.body.innerText,
        }));
        console.error("EXT_DEBUG:", JSON.stringify(debugInfo, null, 2));
        throw err;
      }

      await sidePanelPage.getByRole("button", { name: /^Chunks \(2\)$/i }).click();
      await sidePanelPage.getByText("#001").waitFor({ state: "visible" });
      await sidePanelPage.getByText("#002").waitFor({ state: "visible" });

      // Check Chunk #001 preview modal shows rich follower details
      await sidePanelPage.getByRole("button", { name: /Preview/i }).first().click();
      await sidePanelPage.getByText("Scale Follower 1", { exact: true }).waitFor({ state: "visible" });
      await sidePanelPage.getByRole("button", { name: /Close preview/i }).click();

      // Trigger download of All CSV and All JSON via the real chrome.downloads API
      await sidePanelPage.getByRole("button", { name: /All CSV/i }).click();
      await sidePanelPage.getByRole("button", { name: /All JSON/i }).click();

      // Poll chrome.downloads API inside extension context until both downloads complete
      let csvPath: string | null = null;
      let jsonPath: string | null = null;
      for (let attempt = 0; attempt < 30; attempt++) {
        const items = await sidePanelPage.evaluate(async () => {
          return chrome.downloads.search({ orderBy: ["-startTime"] });
        });
        const csvMatch = items.find(
          (d) => (d.mime === "text/csv" || d.filename.endsWith(".csv")) && d.state === "complete"
        );
        const jsonMatch = items.find(
          (d) =>
            (d.mime === "application/json" || d.filename.endsWith(".json")) &&
            d.state === "complete"
        );
        if (csvMatch?.filename) csvPath = csvMatch.filename;
        if (jsonMatch?.filename) jsonPath = jsonMatch.filename;
        if (csvPath && jsonPath) break;
        await new Promise((r) => setTimeout(r, 200));
      }

      expect(csvPath).toBeTruthy();
      expect(jsonPath).toBeTruthy();
      const csvContent = fs.readFileSync(csvPath!, "utf8");
      expect(csvContent.startsWith("\uFEFF")).toBe(true);
      const csvLines = csvContent.slice(1).trimEnd().split("\r\n");
      expect(csvLines).toHaveLength(1001); // 1 header + 1,000 unique followers
      expect(csvContent).toContain("Scale Follower 1");
      expect(csvContent).toContain("Scale Follower 1000");

      const jsonParsed = JSON.parse(fs.readFileSync(jsonPath!, "utf8"));
      expect(jsonParsed.metadata.itemCount).toBe(1000);
      expect(jsonParsed.data).toHaveLength(1000);
    } finally {
      await context.close();
    }
  }, 60000);

  it("extracts Facebook-style 2-column grid cards with avatar+mutuals and succeeds on same-tab re-run", async () => {
    const distDir = path.resolve(process.cwd(), "apps/extension/dist");
    const userDataDir = path.join(tempDir, "chrome-profile-grid");
    const downloadsDir = path.join(tempDir, "downloads-grid");
    fs.mkdirSync(downloadsDir, { recursive: true });

    const gridHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /></head>
<body>
  <main role="main">
    <a href="/DKShivakumar.official">1.6M followers</a>
    <a href="/l.php?u=https%3A%2F%2Fexample.com">Learn more</a>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
      <div style="display:flex;gap:12px;">
        <a href="/ashok.negi.1069"><img src="https://example.com/ashok.jpg" /></a>
        <div>
          <a href="/ashok.negi.1069"><span>Ashok Negi</span></a>
          <div>13 mutual friends</div>
        </div>
        <div role="button" aria-label="More">...</div>
      </div>
      <div style="display:flex;gap:12px;">
        <a href="/ASHARMA143"><img src="https://example.com/amit.jpg" /></a>
        <div>
          <a href="/ASHARMA143"><span>Amit Sharma</span></a>
          <div>2 mutual friends</div>
        </div>
        <div role="button" aria-label="More">...</div>
      </div>
    </div>
  </main>
</body></html>`;

    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: true,
      downloadsPath: downloadsDir,
      args: [
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
      ],
    });

    try {
      await context.route("https://www.facebook.com/**", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: gridHtml,
        });
      });

      let [sw] = context.serviceWorkers();
      if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15000 });
      const extensionId = new URL(sw.url()).hostname;

      const fbPage = await context.newPage();
      await fbPage.goto("https://www.facebook.com/DKShivakumar.official/followers", {
        waitUntil: "domcontentloaded",
      });

      const sidePanelPage = await context.newPage();
      await sidePanelPage.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`, {
        waitUntil: "domcontentloaded",
      });

      await sidePanelPage
        .getByLabel("Profile Links, Usernames, or IDs")
        .fill("https://www.facebook.com/DKShivakumar.official/followers");

      // Use Standard pacing for fast mock test verification
      await sidePanelPage
        .getByRole("group", { name: /Scroll pacing mode/i })
        .getByRole("button", { name: /Standard/i })
        .click();

      // Run #1 on already-open same URL tab
      await sidePanelPage.getByRole("button", { name: /Extract Followers/i }).click();
      await sidePanelPage
        .getByRole("button", { name: /^Chunks \(1\)$/i })
        .waitFor({ state: "visible", timeout: 35000 });

      // Run #2 immediately again on the SAME tab (verifies re-injection cleanup & same-URL path)
      await sidePanelPage.getByRole("button", { name: /Extract Followers/i }).click();
      await sidePanelPage
        .getByRole("button", { name: /^Chunks \(1\)$/i })
        .waitFor({ state: "visible", timeout: 35000 });

      await sidePanelPage.getByRole("button", { name: /^Chunks \(1\)$/i }).click();
      await sidePanelPage.getByRole("button", { name: /Preview/i }).first().click();
      await sidePanelPage.getByText("Ashok Negi", { exact: true }).waitFor({ state: "visible" });
      await sidePanelPage.getByText("13 mutual", { exact: true }).waitFor({ state: "visible" });
      await sidePanelPage.getByText("Amit Sharma", { exact: true }).waitFor({ state: "visible" });
      await sidePanelPage.getByText("2 mutual", { exact: true }).waitFor({ state: "visible" });
    } finally {
      await context.close();
    }
  }, 90000);

  it("auto-skips explicit private profile, captures 1.6M header cap notice, and downloads Coverage & Audited CSVs", async () => {
    const distDir = path.resolve(process.cwd(), "apps/extension/dist");
    const userDataDir = path.join(tempDir, "chrome-profile-coverage");
    const downloadsDir = path.join(tempDir, "downloads-coverage");
    fs.mkdirSync(downloadsDir, { recursive: true });

    const privateHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /></head>
<body>
  <main role="main">
    <h1>Private Profile</h1>
    <div>Only friends can see PrivateProfile's followers.</div>
  </main>
</body></html>`;

    const cappedPageHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /></head>
<body>
  <main role="main">
    <h1>Public Capped Page</h1>
    <div>1.6M followers · 2 following</div>
    <div role="status">You'll see names and profile pictures displayed for friends and other Pages.</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
      <div style="display:flex;gap:12px;">
        <a href="/ashok.negi.1069"><img src="https://example.com/ashok.jpg" /></a>
        <div>
          <a href="/ashok.negi.1069"><span>Ashok Negi</span></a>
          <div>13 mutual friends</div>
        </div>
      </div>
      <div style="display:flex;gap:12px;">
        <a href="/ASHARMA143"><img src="https://example.com/amit.jpg" /></a>
        <div>
          <a href="/ASHARMA143"><span>Amit Sharma</span></a>
          <div>2 mutual friends</div>
        </div>
      </div>
    </div>
  </main>
</body></html>`;

    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium",
      headless: true,
      downloadsPath: downloadsDir,
      args: [
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
      ],
    });

    try {
      await context.route("https://www.facebook.com/**", async (route) => {
        const url = route.request().url();
        if (url.includes("/PrivateProfile")) {
          await route.fulfill({
            status: 200,
            contentType: "text/html; charset=utf-8",
            body: privateHtml,
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: cappedPageHtml,
        });
      });

      let [sw] = context.serviceWorkers();
      if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15000 });
      const extensionId = new URL(sw.url()).hostname;

      const sidePanelPage = await context.newPage();
      await sidePanelPage.setViewportSize({ width: 380, height: 800 });
      await sidePanelPage.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`, {
        waitUntil: "domcontentloaded",
      });

      await sidePanelPage
        .getByLabel("Profile Links, Usernames, or IDs")
        .fill(
          "https://www.facebook.com/PrivateProfile/followers\nhttps://www.facebook.com/DKShivakumar.official/followers"
        );
      await sidePanelPage.getByLabel(/Authorizing Session/i).fill("Admin Audit Handle");
      expect(await sidePanelPage.getByLabel(/Auto-skip private profiles/i).isChecked()).toBe(true);

      await sidePanelPage
        .getByRole("group", { name: /Scroll pacing mode/i })
        .getByRole("button", { name: /Standard/i })
        .click();

      await sidePanelPage.getByRole("button", { name: /Extract Followers/i }).click();

      // Wait for Target 1 auto-skip -> cooldown -> Target 2 completion -> Chunks (1)
      await sidePanelPage
        .getByRole("button", { name: /^Chunks \(1\)$/i })
        .waitFor({ state: "visible", timeout: 45000 });
      await sidePanelPage.getByText("Completed").waitFor({ state: "visible", timeout: 15000 });

      await sidePanelPage.getByText(/Batch Coverage/i).waitFor({ state: "visible" });
      await sidePanelPage.getByText(/friends and other Pages/i).waitFor({ state: "visible" });

      await sidePanelPage.getByRole("button", { name: /Coverage CSV/i }).click();

      let coverageDownloadId: number | null = null;
      let coverageCsvPath: string | null = null;
      for (let attempt = 0; attempt < 30; attempt++) {
        const items = await sidePanelPage.evaluate(async () =>
          chrome.downloads.search({ orderBy: ["-startTime"] })
        );
        const covMatch = items.find(
          (d) =>
            (d.mime === "text/csv" || d.filename.endsWith(".csv")) &&
            d.state === "complete"
        );
        if (covMatch?.filename) {
          coverageDownloadId = covMatch.id;
          coverageCsvPath = covMatch.filename;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }

      expect(coverageCsvPath).toBeTruthy();
      const coverageCsv = fs.readFileSync(coverageCsvPath!, "utf8");
      expect(coverageCsv).toContain("skipped_privacy");
      expect(coverageCsv).toContain("1600000");
      expect(coverageCsv).toContain("friends and other Pages");

      // Also verify 24-column Audited CSV export with Authorizing Session provenance
      await sidePanelPage.getByRole("button", { name: /^Chunks \(1\)$/i }).click();
      await sidePanelPage.getByRole("button", { name: /Audited CSV/i }).click();

      let auditedCsvPath: string | null = null;
      for (let attempt = 0; attempt < 30; attempt++) {
        const items = await sidePanelPage.evaluate(async () =>
          chrome.downloads.search({ orderBy: ["-startTime"] })
        );
        const audMatch = items.find(
          (d) =>
            d.id !== coverageDownloadId &&
            (d.mime === "text/csv" || d.filename.endsWith(".csv")) &&
            d.state === "complete"
        );
        if (audMatch?.filename) {
          auditedCsvPath = audMatch.filename;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }

      expect(auditedCsvPath).toBeTruthy();
      const auditedCsv = fs.readFileSync(auditedCsvPath!, "utf8");
      expect(auditedCsv).toContain("authorizingAccount");
      expect(auditedCsv).toContain("Admin Audit Handle");
      expect(auditedCsv).toContain("Ashok Negi");
    } finally {
      await context.close();
    }
  }, 90000);
});
