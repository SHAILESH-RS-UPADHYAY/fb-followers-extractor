import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runExtraction } from "../../apps/cli/src/runner";
import { startMockFacebookServer, type MockServerHandle } from "../fixtures/mock-fb-server";

describe("CLI Playwright Extraction E2E", () => {
  let mockServer: MockServerHandle;
  let tempRoot: string;

  beforeAll(async () => {
    mockServer = await startMockFacebookServer();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fb-ext-e2e-"));
  });

  afterAll(async () => {
    await mockServer.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("extracts followers via GraphQL + DOM, deduplicates, chunks into JSON/CSV, and merges", async () => {
    const outDir = path.join(tempRoot, "run1");
    const profileDir = path.join(tempRoot, "profile1");

    const result = await runExtraction({
      startUrls: [{ url: `${mockServer.baseUrl}/TestBrand/followers` }],
      followType: "followers",
      resultsLimit: 0,
      chunkSize: 3,
      scrollDelayMinMs: 250,
      scrollDelayMaxMs: 400,
      maxIdleScrolls: 3,
      headless: true,
      userDataDir: profileDir,
      outputDir: outDir,
      merge: true,
      flatJson: false,
      allowLocalhost: true,
      nonInteractive: true,
    });

    expect(result.status).toBe("completed");
    expect(result.totalRecords).toBe(7);
    expect(result.totalChunks).toBe(3);

    expect(fs.existsSync(path.join(outDir, "chunk_001.json"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "chunk_001.csv"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "chunk_002.json"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "chunk_003.json"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "merged.json"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "merged.csv"))).toBe(true);

    const chunk1 = JSON.parse(fs.readFileSync(path.join(outDir, "chunk_001.json"), "utf8"));
    expect(chunk1.data).toHaveLength(3);

    const chunk3 = JSON.parse(fs.readFileSync(path.join(outDir, "chunk_003.json"), "utf8"));
    expect(chunk3.data).toHaveLength(1);

    const mergedCsv = fs.readFileSync(path.join(outDir, "merged.csv"), "utf8");
    expect(mergedCsv.startsWith("\uFEFF")).toBe(true);
    expect(mergedCsv).toContain('"Linus ""Git"", Torvalds"');
    expect(mergedCsv).toContain("Margaret Hamilton");
  });

  it("stops respectfully with blockReason=login_wall when hitting an auth gate", async () => {
    const outDir = path.join(tempRoot, "run-locked");
    const profileDir = path.join(tempRoot, "profile-locked");

    const result = await runExtraction({
      startUrls: [{ url: `${mockServer.baseUrl}/LockedUser/followers` }],
      followType: "followers",
      resultsLimit: 0,
      chunkSize: 5,
      scrollDelayMinMs: 200,
      scrollDelayMaxMs: 300,
      maxIdleScrolls: 2,
      headless: true,
      userDataDir: profileDir,
      outputDir: outDir,
      merge: false,
      flatJson: false,
      allowLocalhost: true,
      nonInteractive: true,
    });

    expect(result.status).toBe("blocked");
    expect(result.blockReason).toBe("login_wall");
  });

  it("extracts and validates 10,000 followers in 10x1K JSON & CSV chunks via real Playwright browser", async () => {
    const outDir = path.join(tempRoot, "run-10k");
    const profileDir = path.join(tempRoot, "profile-10k");

    const result = await runExtraction({
      startUrls: [{ url: `${mockServer.baseUrl}/Scale10K/followers` }],
      followType: "followers",
      resultsLimit: 10000,
      chunkSize: 1000,
      scrollDelayMinMs: 200,
      scrollDelayMaxMs: 300,
      maxIdleScrolls: 3,
      headless: true,
      userDataDir: profileDir,
      outputDir: outDir,
      merge: true,
      flatJson: false,
      allowLocalhost: true,
      nonInteractive: true,
    });

    expect(result.status).toBe("completed");
    expect(result.totalRecords).toBe(10000);
    expect(result.totalChunks).toBe(10);

    for (let i = 1; i <= 10; i++) {
      const num = String(i).padStart(3, "0");
      expect(fs.existsSync(path.join(outDir, `chunk_${num}.json`))).toBe(true);
      expect(fs.existsSync(path.join(outDir, `chunk_${num}.csv`))).toBe(true);
    }

    const mergedCsv = fs.readFileSync(path.join(outDir, "merged.csv"), "utf8");
    const lines = mergedCsv.slice(1).trimEnd().split("\r\n");
    expect(lines).toHaveLength(10001);
  }, 60000);
});
