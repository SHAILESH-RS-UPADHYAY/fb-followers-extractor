import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveRunnerOptionsFromArgs } from "../../apps/cli/src/cli";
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

  it("runs mixed multi-target batch with privacy skip, 1.6M header cap, Meta DYI import, conservative baseline reconciliation, and coverage outputs", async () => {
    const outDir = path.join(tempRoot, "run-multi-coverage");
    const coverageDir = path.join(tempRoot, "run-multi-cov-out");
    const profileDir = path.join(tempRoot, "profile-multi");
    const baselinePath = path.join(tempRoot, "baseline-canonical.json");
    const metaImportPath = path.join(tempRoot, "followers_v2.json");

    fs.writeFileSync(
      metaImportPath,
      JSON.stringify({
        followers_v2: [
          {
            title: "Jos\u00c3\u00a9 Silva",
            string_list_data: [
              {
                href: `${mockServer.baseUrl}/jose.silva`,
                value: "jose.silva",
                timestamp: 1732924800,
              },
            ],
          },
        ],
      }),
      "utf8"
    );

    fs.writeFileSync(
      baselinePath,
      JSON.stringify([
        {
          followType: "followers",
          profileId: "999000111",
          username: "absent.user",
          title: "Absent Baseline User",
          url: `${mockServer.baseUrl}/absent.user`,
          image: null,
          subtitle: null,
          bio: null,
          category: null,
          location: null,
          workOrEducation: null,
          mutualFriendsCount: null,
          isVerified: false,
          entityType: "User",
          friendshipStatus: null,
          sourceInput: "TestBrand",
          sourceUrl: `${mockServer.baseUrl}/TestBrand/followers`,
          extractedAt: "2026-10-01T00:00:00.000Z",
          entityKey: "fb:id:999000111",
          platform: "facebook",
          previousHandles: [],
          accountStatus: "active",
          firstSeenAt: "2026-10-01T00:00:00.000Z",
          lastSeenAt: "2026-10-01T00:00:00.000Z",
          missingSince: null,
          provenance: [],
        },
      ]),
      "utf8"
    );

    const result = await runExtraction({
      startUrls: [
        { url: `${mockServer.baseUrl}/TestBrand/followers` },
        { url: `${mockServer.baseUrl}/PrivateOnly/followers` },
        { url: `${mockServer.baseUrl}/CappedHero/followers` },
      ],
      followType: "followers",
      resultsLimit: 0,
      chunkSize: 100,
      scrollDelayMinMs: 180,
      scrollDelayMaxMs: 280,
      maxIdleScrolls: 2,
      headless: true,
      userDataDir: profileDir,
      outputDir: outDir,
      coverageOut: coverageDir,
      merge: true,
      flatJson: false,
      allowLocalhost: true,
      nonInteractive: true,
      skipPrivacy: true,
      authorizingAccount: "Ops CLI Lead",
      importMetaFiles: [metaImportPath],
      baselinePath,
    });

    expect(result.status).toBe("completed");
    expect(result.totalRecords).toBe(8); // 7 from TestBrand + 1 new (Nikola Tesla) from CappedHero

    expect(fs.existsSync(path.join(outDir, "canonical.json"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "audited.csv"))).toBe(true);
    expect(fs.existsSync(path.join(coverageDir, "coverage-report.json"))).toBe(true);
    expect(fs.existsSync(path.join(coverageDir, "coverage-report.csv"))).toBe(true);
    expect(fs.existsSync(path.join(coverageDir, "coverage-report.md"))).toBe(true);

    const canonical = JSON.parse(fs.readFileSync(path.join(outDir, "canonical.json"), "utf8"));
    expect(canonical.some((r: { title: string }) => r.title === "José Silva")).toBe(true);
    expect(canonical.some((r: { title: string }) => r.title === "Nikola Tesla")).toBe(true);

    // Conservative baseline rule: because run hit a visibility cap + privacy skip, absent baseline entity stays "active"
    const absentEntity = canonical.find((r: { profileId: string }) => r.profileId === "999000111");
    expect(absentEntity).toBeTruthy();
    expect(absentEntity.accountStatus).toBe("active");

    const auditedCsv = fs.readFileSync(path.join(outDir, "audited.csv"), "utf8");
    expect(auditedCsv.startsWith("\uFEFF")).toBe(true);
    const headerCols = auditedCsv.slice(1).split("\r\n")[0]?.split(",") ?? [];
    expect(headerCols).toHaveLength(24);
    expect(auditedCsv).toContain("Ops CLI Lead");

    const coverageJson = JSON.parse(
      fs.readFileSync(path.join(coverageDir, "coverage-report.json"), "utf8")
    );
    expect(coverageJson.targetsCompleted).toBeGreaterThanOrEqual(2);
    expect(coverageJson.targetsSkippedPrivacy).toBe(1);
    expect(coverageJson.totalReportedSum).toBeGreaterThanOrEqual(1600000);
    expect(coverageJson.capDisclosures.some((d: string) => d.includes("friends and other Pages"))).toBe(
      true
    );

    const testBrandLedger = coverageJson.targets.find((t: { slugOrId: string }) =>
      t.slugOrId.includes("TestBrand")
    );
    const cappedHeroLedger = coverageJson.targets.find((t: { slugOrId: string }) =>
      t.slugOrId.includes("CappedHero")
    );
    expect(testBrandLedger?.extractedUnique).toBe(7);
    expect(testBrandLedger?.newUniqueContributed).toBe(7);
    // CappedHero has Ada (duplicate of TestBrand) + Nikola (new): 2 extracted on target, 1 net new
    expect(cappedHeroLedger?.extractedUnique).toBe(2);
    expect(cappedHeroLedger?.newUniqueContributed).toBe(1);

    const coverageMd = fs.readFileSync(path.join(coverageDir, "coverage-report.md"), "utf8");
    expect(coverageMd).toContain("skipped_privacy");
    expect(coverageMd).toContain("1,600,000");
  }, 60000);

  it("pauses safely on soft unavailability even when skipPrivacy is true so queued targets are protected", async () => {
    const outDir = path.join(tempRoot, "run-soft-cooldown");
    const profileDir = path.join(tempRoot, "profile-soft-cooldown");

    const result = await runExtraction({
      startUrls: [
        { url: `${mockServer.baseUrl}/SoftUnavailable/followers` },
        { url: `${mockServer.baseUrl}/TestBrand/followers` },
      ],
      followType: "followers",
      resultsLimit: 0,
      chunkSize: 100,
      scrollDelayMinMs: 180,
      scrollDelayMaxMs: 280,
      maxIdleScrolls: 2,
      headless: true,
      userDataDir: profileDir,
      outputDir: outDir,
      merge: false,
      flatJson: false,
      allowLocalhost: true,
      nonInteractive: true,
      skipPrivacy: true,
    });

    expect(result.status).toBe("blocked");
    expect(result.totalRecords).toBe(0);
    const covJson = JSON.parse(
      fs.readFileSync(path.join(outDir, "coverage-report.json"), "utf8")
    );
    expect(covJson.targetsSkippedPrivacy).toBe(0);
    expect(covJson.targetsRateLimited).toBe(1);
    expect(covJson.targetsPending).toBe(1);
  }, 45000);

  it("marks absent baseline entities missing_or_deleted strictly on verified uncapped runs and parses CLI batch flags cleanly", async () => {
    const urlFilePath = path.join(tempRoot, "targets-100.txt");
    fs.writeFileSync(
      urlFilePath,
      `# Batch target list\n${mockServer.baseUrl}/TestBrand/followers\n@sample_two\n`,
      "utf8"
    );

    const parsedOpts = resolveRunnerOptionsFromArgs(
      [
        "--url-file",
        urlFilePath,
        "--skip-privacy",
        "--auth-account",
        "CLI Batch Operator",
        "--import-meta",
        "meta1.json,meta2.json",
        "--baseline",
        "prior.json",
        "--coverage-out",
        "cov-out",
        "--headless",
        "--allow-localhost",
        "--non-interactive",
      ],
      tempRoot,
      process.cwd()
    );

    expect(parsedOpts.startUrls).toHaveLength(2);
    expect(parsedOpts.skipPrivacy).toBe(true);
    expect(parsedOpts.authorizingAccount).toBe("CLI Batch Operator");
    expect(parsedOpts.importMetaFiles).toEqual([
      path.resolve(tempRoot, "meta1.json"),
      path.resolve(tempRoot, "meta2.json"),
    ]);
    expect(parsedOpts.baselinePath).toBe(path.resolve(tempRoot, "prior.json"));
    expect(parsedOpts.coverageOut).toBe(path.resolve(tempRoot, "cov-out"));

    const outDir = path.join(tempRoot, "run-uncapped-baseline");
    const profileDir = path.join(tempRoot, "profile-uncapped");
    const baselinePath = path.join(tempRoot, "baseline-uncapped.json");
    fs.writeFileSync(
      baselinePath,
      JSON.stringify([
        {
          followType: "followers",
          profileId: "888000111",
          username: "removed.account",
          title: "Removed Account",
          url: `${mockServer.baseUrl}/removed.account`,
          image: null,
          subtitle: null,
          bio: null,
          category: null,
          location: null,
          workOrEducation: null,
          mutualFriendsCount: null,
          isVerified: false,
          entityType: "User",
          friendshipStatus: null,
          sourceInput: "TestBrand",
          sourceUrl: `${mockServer.baseUrl}/TestBrand/followers`,
          extractedAt: "2026-10-01T00:00:00.000Z",
          entityKey: "fb:id:888000111",
          platform: "facebook",
          previousHandles: [],
          accountStatus: "active",
          firstSeenAt: "2026-10-01T00:00:00.000Z",
          lastSeenAt: "2026-10-01T00:00:00.000Z",
          missingSince: null,
          provenance: [],
        },
      ]),
      "utf8"
    );

    const result = await runExtraction({
      startUrls: [{ url: `${mockServer.baseUrl}/TestBrand/followers` }],
      followType: "followers",
      resultsLimit: 0,
      chunkSize: 50,
      scrollDelayMinMs: 180,
      scrollDelayMaxMs: 280,
      maxIdleScrolls: 2,
      headless: true,
      userDataDir: profileDir,
      outputDir: outDir,
      merge: true,
      flatJson: false,
      allowLocalhost: true,
      nonInteractive: true,
      authorizingAccount: "CLI Batch Operator",
      baselinePath,
    });

    expect(result.status).toBe("completed");
    const canonical = JSON.parse(fs.readFileSync(path.join(outDir, "canonical.json"), "utf8"));
    const removed = canonical.find((r: { profileId: string }) => r.profileId === "888000111");
    expect(removed).toBeTruthy();
    expect(removed.accountStatus).toBe("missing_or_deleted");
    expect(removed.missingSince).toBeTruthy();
  }, 45000);
});
