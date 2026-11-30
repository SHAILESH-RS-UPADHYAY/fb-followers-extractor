import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as inputStream, stdout as outputStream } from "node:process";
import { chromium, type Page, type Response } from "playwright";
import {
  AudiencePipeline,
  buildBatchCoverageReport,
  canonicalizeProfileUrl,
  classifyPrivacySignal,
  ChunkManager,
  detectAccessGate,
  detectFacebookHeaderSignals,
  expandBulkInputs,
  extractRecordsFromDomCandidates,
  extractRecordsFromGraphqlPayload,
  parseMetaDyiExport,
  scrubSensitiveText,
  shouldTakeBatchRest,
  type BatchCoverageReport,
  type BlockReason,
  type CanonicalAudienceRecord,
  type FollowerRecord,
  type FollowSelection,
  type NormalizedTarget,
  type ProvenanceEntry,
  type RawDomCandidate,
  type RunStatus,
  type StartUrlEntry,
  type TargetLedgerEntry,
} from "@fb-extractor/core";
import { DatasetStorage } from "./storage";

export interface RunnerOptions {
  startUrls: StartUrlEntry[];
  followType: FollowSelection;
  resultsLimit: number;
  chunkSize: number;
  scrollDelayMinMs: number;
  scrollDelayMaxMs: number;
  maxIdleScrolls: number;
  restEveryRecords?: number;
  restDurationMs?: number;
  interTargetDelayMs?: number;
  headless: boolean;
  userDataDir: string;
  outputDir: string;
  merge: boolean;
  flatJson: boolean;
  allowLocalhost?: boolean;
  nonInteractive?: boolean;
  browserChannel?: string;
  skipPrivacy?: boolean;
  authorizingAccount?: string;
  importMetaFiles?: string[];
  baselinePath?: string;
  coverageOut?: string;
}

export interface RunnerResult {
  runId: string;
  status: RunStatus;
  blockReason: BlockReason | null;
  blockDetail: string | null;
  totalRecords: number;
  totalChunks: number;
  outputDir: string;
  canonicalTotal?: number;
  coverageReport?: BatchCoverageReport;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomBetween(min: number, max: number): number {
  const low = Math.max(150, Math.min(min, max));
  const high = Math.max(low, max);
  return Math.floor(low + Math.random() * (high - low));
}

async function promptManualResolution(reason: BlockReason, url: string): Promise<void> {
  const rl = readline.createInterface({ input: inputStream, output: outputStream });
  try {
    await rl.question(
      `\n[PAUSED - ${reason}] Resolve the prompt manually in the open browser window (${url}), then press ENTER to continue... `
    );
  } finally {
    rl.close();
  }
}

function createInitialLedger(targets: ReadonlyArray<NormalizedTarget>): TargetLedgerEntry[] {
  return targets.map((target) => ({
    targetUrl: target.targetUrl,
    sourceInput: target.sourceInput,
    slugOrId: target.slugOrId,
    followType: target.followType,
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
  }));
}

function updateCoveragePercent(entry: TargetLedgerEntry): void {
  if (entry.reportedTotal === null || entry.reportedTotal <= 0) {
    entry.coveragePercent = null;
    return;
  }
  const pct = (entry.extractedUnique / entry.reportedTotal) * 100;
  entry.coveragePercent = Math.min(100, Math.max(0, Number(pct.toFixed(2))));
}

function perTargetDedupeKeys(record: FollowerRecord, allowLocalhost: boolean): string[] {
  const keys: string[] = [];
  if (record.profileId.trim()) {
    keys.push(`id:${record.profileId.trim()}`);
  }
  if (record.url.trim()) {
    try {
      keys.push(`url:${canonicalizeProfileUrl(record.url, { allowLocalhost }).toLowerCase()}`);
    } catch {
      keys.push(`raw:${record.url.trim().toLowerCase()}`);
    }
  }
  return keys;
}

function loadBaselineRecords(baselinePath: string): CanonicalAudienceRecord[] {
  const raw = fs.readFileSync(baselinePath, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  if (Array.isArray(parsed)) {
    return parsed as CanonicalAudienceRecord[];
  }
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    Array.isArray((parsed as { data?: unknown }).data)
  ) {
    return (parsed as { data: CanonicalAudienceRecord[] }).data;
  }
  throw new Error(
    `Invalid baseline file "${baselinePath}": expected CanonicalAudienceRecord[] or { data: [...] }.`
  );
}

async function scanDomAndGates(page: Page): Promise<{
  candidates: RawDomCandidate[];
  headerText: string;
  bannerText: string;
  gateSignals: { url: string; hasLoginForm: boolean; bodyTextSnippet: string };
}> {
  return page.evaluate(() => {
    const actionLabels = new Set([
      "follow",
      "following",
      "add friend",
      "cancel request",
      "message",
      "friends",
      "remove",
      "more",
    ]);

    const mainEl = document.querySelector('[role="main"]');
    const main = mainEl ?? document.body;
    const candidates: RawDomCandidate[] = [];
    const visitedCards = new Set<Element>();

    if (main) {
      const anchors = Array.from(main.querySelectorAll<HTMLAnchorElement>("a[href]"));
      for (const anchor of anchors) {
        const href = anchor.href;
        const title = (anchor.textContent ?? anchor.getAttribute("aria-label") ?? "").trim();
        if (!href || !title || title.length < 2) continue;

        const card =
          anchor.closest('[role="listitem"], [data-visualcompletion="ignore-dynamic"], article, li') ??
          anchor.parentElement?.parentElement ??
          anchor.parentElement;

        if (!card || visitedCards.has(card)) continue;
        visitedCards.add(card);

        const imgEl = card.querySelector<HTMLImageElement>("img[src]");
        const svgImg = card.querySelector<SVGImageElement>("image");
        const image =
          imgEl?.src ??
          svgImg?.getAttribute("xlink:href") ??
          svgImg?.getAttribute("href") ??
          null;

        const isVerified = Boolean(
          card.querySelector(
            '[aria-label*="Verified"], svg[aria-label*="Verified"], [data-verified="true"]'
          )
        );

        let actionLabel: string | null = null;
        const buttons = Array.from(card.querySelectorAll<HTMLElement>('button, [role="button"]'));
        for (const btn of buttons) {
          const label = (btn.getAttribute("aria-label") ?? btn.textContent ?? "").trim();
          if (label && actionLabels.has(label.toLowerCase())) {
            actionLabel = label;
            break;
          }
        }

        const rawLines = (card.textContent ?? "")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => {
            if (!line || line === title) return false;
            if (actionLabels.has(line.toLowerCase())) return false;
            return line.length <= 160;
          });

        candidates.push({
          href,
          title,
          image,
          subtitleLines: rawLines.slice(0, 4),
          isVerified,
          actionLabel,
        });
      }
    }

    const alerts = Array.from(document.querySelectorAll('[role="alert"], [role="status"]'))
      .slice(0, 5)
      .map((el) => (el.textContent ?? "").slice(0, 500))
      .join(" ")
      .slice(0, 1500);
    const dialogText = Array.from(document.querySelectorAll('[role="dialog"]'))
      .slice(0, 3)
      .map((el) => (el.textContent ?? "").slice(0, 500))
      .join(" ")
      .slice(0, 1500);

    let headerText = "";
    let bottomText = "";
    if (mainEl) {
      let container: Element = mainEl;
      for (let d = 0; d < 4 && container.childElementCount === 1; d++) {
        if (!container.firstElementChild) break;
        container = container.firstElementChild;
      }
      const children = Array.from(container.children);
      if (children.length === 0) {
        headerText = (container.textContent ?? "").slice(0, 1500);
        bottomText = headerText;
      } else {
        headerText = children
          .slice(0, 6)
          .map((el) => (el.textContent ?? "").slice(0, 600))
          .join(" ")
          .slice(0, 1500);
        bottomText = (children.length > 6 ? children.slice(-4) : [children[children.length - 1]!])
          .map((el) => (el.textContent ?? "").slice(-600))
          .join(" ")
          .slice(-1500);
      }
    } else {
      const bodyFallback = (document.body?.innerText ?? document.body?.textContent ?? "").slice(0, 2000);
      headerText = bodyFallback;
      bottomText = bodyFallback;
    }

    const hasLoginForm = Boolean(
      document.querySelector('form[action*="login"], input[name="pass"], [name="login"]')
    );
    const bodyTextSnippet = [dialogText, alerts, headerText, bottomText]
      .filter(Boolean)
      .join(" ")
      .slice(0, 3000);

    return {
      candidates,
      headerText,
      bannerText: [alerts, bottomText, dialogText].filter(Boolean).join(" ").slice(0, 2000),
      gateSignals: {
        url: window.location.href,
        hasLoginForm,
        bodyTextSnippet,
      },
    };
  });
}

export async function runExtraction(options: RunnerOptions): Promise<RunnerResult> {
  const runId = `run_${Date.now()}`;
  const startedAt = new Date().toISOString();
  const cleanAuth = scrubSensitiveText(options.authorizingAccount ?? "").trim();
  const importMetaFiles = (options.importMetaFiles ?? []).filter((p) => p.trim().length > 0);

  const rawInputText = options.startUrls.map((u) => u.url).join("\n");
  const hasStartUrls = rawInputText.trim().length > 0;
  const parsedInputs = hasStartUrls
    ? expandBulkInputs(rawInputText, options.followType, {
        allowLocalhost: options.allowLocalhost,
      })
    : { valid: [] as NormalizedTarget[], invalid: [] };

  const targets = parsedInputs.valid;
  if (targets.length === 0 && importMetaFiles.length === 0) {
    const reason =
      parsedInputs.invalid[0]?.reason ?? "No valid Facebook URLs or profile names provided.";
    throw new Error(reason);
  }

  const storage = new DatasetStorage(options.outputDir, runId, options.flatJson);
  const pipeline = new AudiencePipeline({ allowLocalhost: options.allowLocalhost });
  const targetLedger = createInitialLedger(targets);

  let activeSourceUrl = targets[0]?.targetUrl ?? "";
  let status: RunStatus = "running";
  let blockReason: BlockReason | null = null;
  let blockDetail: string | null = null;
  let limitReached = false;
  let pendingQueue = Promise.resolve();

  const chunkManager = new ChunkManager({
    chunkSize: options.chunkSize,
    resultsLimit: options.resultsLimit,
    allowLocalhost: options.allowLocalhost,
    onChunkReady: (chunk) => {
      storage.writeChunk(chunk, activeSourceUrl);
    },
  });

  if (targets.length > 0) {
    const context = await chromium.launchPersistentContext(options.userDataDir, {
      headless: options.headless,
      channel: options.browserChannel,
      viewport: { width: 1280, height: 900 },
    });

    try {
      const page = context.pages()[0] ?? (await context.newPage());
      let acceptingTargetIndex = -1;
      const targetSeenSets = targets.map(() => new Set<string>());

      const ingestTargetRecords = async (
        targetIdx: number,
        target: NormalizedTarget,
        records: FollowerRecord[]
      ): Promise<{ added: number; limitReached: boolean }> => {
        if (records.length === 0 || targetIdx < 0 || targetIdx >= targetLedger.length) {
          return { added: 0, limitReached };
        }
        const ledgerEntry = targetLedger[targetIdx]!;
        const seenOnTarget = targetSeenSets[targetIdx]!;
        const allowHost = Boolean(options.allowLocalhost);

        const beforeAccepted = chunkManager.getStats().totalAccepted;
        const addRes = await chunkManager.addBatch(records);
        if (addRes.limitReached) {
          limitReached = true;
        }

        let remainingGlobal =
          options.resultsLimit > 0
            ? Math.max(0, options.resultsLimit - beforeAccepted)
            : Number.POSITIVE_INFINITY;

        const provenance: ProvenanceEntry = {
          sourceKind: "consented_browser_session",
          sourceAdapter: "cli-playwright",
          sourceLabel: target.sourceInput || target.targetUrl,
          authorizingAccount: cleanAuth,
          targetUrl: target.targetUrl,
          collectedAt: new Date().toISOString(),
        };

        // Respect resultsLimit exactly while still updating per-target stats & existing-entity provenance
        const knownKeys = new Set<string>();
        if (options.resultsLimit > 0 && addRes.limitReached) {
          for (const rec of pipeline.getRecords()) {
            for (const key of perTargetDedupeKeys(rec, allowHost)) {
              knownKeys.add(key);
            }
          }
        }

        for (const rec of records) {
          const dedupeKeys = perTargetDedupeKeys(rec, allowHost);
          const alreadySeenHere = dedupeKeys.some((k) => seenOnTarget.has(k));
          const alreadyInPipeline = dedupeKeys.some((k) => knownKeys.has(k));

          if (options.resultsLimit > 0 && !alreadyInPipeline && remainingGlobal <= 0) {
            break;
          }

          if (!alreadySeenHere) {
            for (const k of dedupeKeys) {
              seenOnTarget.add(k);
            }
            ledgerEntry.extractedUnique++;
          }

          const ing = pipeline.ingest(rec, provenance);
          if (ing.isNew) {
            for (const k of dedupeKeys) {
              knownKeys.add(k);
            }
            if (options.resultsLimit > 0) remainingGlobal--;
          }
        }

        ledgerEntry.newUniqueContributed += addRes.added;
        updateCoveragePercent(ledgerEntry);
        return { added: addRes.added, limitReached };
      };

      const handleResponse = (response: Response) => {
        const capturedIdx = acceptingTargetIndex;
        if (capturedIdx < 0) return;
        const url = response.url().toLowerCase();
        if (!url.includes("/api/graphql") && !url.includes("graphql")) return;

        const capturedTarget = targets[capturedIdx];
        if (!capturedTarget) return;

        pendingQueue = pendingQueue.then(async () => {
          if (limitReached || acceptingTargetIndex !== capturedIdx) return;
          try {
            const text = await response.text();
            const extracted = extractRecordsFromGraphqlPayload(text, {
              followType: capturedTarget.followType,
              sourceInput: capturedTarget.sourceInput,
              sourceUrl: capturedTarget.targetUrl,
              extractedAt: new Date().toISOString(),
              allowLocalhost: options.allowLocalhost,
            });
            if (extracted.length > 0) {
              await ingestTargetRecords(capturedIdx, capturedTarget, extracted);
            }
          } catch {
            // Ignore opaque/aborted responses
          }
        });
      };

      page.on("response", handleResponse);

      for (let targetIndex = 0; targetIndex < targets.length; targetIndex++) {
        if (limitReached) break;
        const target = targets[targetIndex]!;
        const ledgerEntry = targetLedger[targetIndex]!;

        if (targetIndex > 0 && (options.interTargetDelayMs ?? 0) > 0) {
          await sleep(options.interTargetDelayMs!);
        }

        activeSourceUrl = target.targetUrl;
        ledgerEntry.status = "running";
        ledgerEntry.startedAt = new Date().toISOString();

        acceptingTargetIndex = targetIndex;
        await page.goto(target.targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
        await sleep(750);

        let idleCycles = 0;
        let lastHeight = await page.evaluate(() => document.documentElement.scrollHeight);
        let lastRestAt = chunkManager.getStats().totalAccepted;
        let targetSkippedPrivacy = false;

        while (!limitReached) {
          await pendingQueue;

          const { candidates, headerText, bannerText, gateSignals } = await scanDomAndGates(page);
          const signals = detectFacebookHeaderSignals({
            headerText,
            bannerText,
            followType: target.followType,
          });
          if (signals.reportedTotal !== null && ledgerEntry.reportedTotal === null) {
            ledgerEntry.reportedTotal = signals.reportedTotal;
            updateCoveragePercent(ledgerEntry);
          }
          if (signals.capNotice && !ledgerEntry.capNotice) {
            ledgerEntry.capNotice = scrubSensitiveText(signals.capNotice).trim();
          }

          const gate = detectAccessGate(gateSignals);
          if (gate) {
            if (
              (gate === "login_wall" || gate === "checkpoint") &&
              !options.headless &&
              !options.nonInteractive
            ) {
              await promptManualResolution(gate, gateSignals.url);
              await sleep(800);
              continue;
            }

            const detail = scrubSensitiveText(`Detected ${gate} at ${gateSignals.url}`);
            if (gate === "privacy_restricted") {
              const privacyKind = classifyPrivacySignal(gateSignals);
              if (privacyKind === "explicit_private" && options.skipPrivacy) {
                ledgerEntry.status = "skipped_privacy";
                ledgerEntry.blockReason = gate;
                ledgerEntry.errorMessage = detail;
                ledgerEntry.finishedAt = new Date().toISOString();
                targetSkippedPrivacy = true;
                break;
              }
              ledgerEntry.status =
                privacyKind === "explicit_private" ? "skipped_privacy" : "blocked_rate_limit";
            } else if (gate === "rate_limited") {
              ledgerEntry.status = "blocked_rate_limit";
            } else {
              ledgerEntry.status = "blocked_auth";
            }

            ledgerEntry.blockReason = gate;
            ledgerEntry.errorMessage = detail;
            ledgerEntry.finishedAt = new Date().toISOString();
            status = "blocked";
            blockReason = gate;
            blockDetail = detail;
            break;
          }

          const domRecords = extractRecordsFromDomCandidates(candidates, {
            followType: target.followType,
            sourceInput: target.sourceInput,
            sourceUrl: target.targetUrl,
            extractedAt: new Date().toISOString(),
            allowLocalhost: options.allowLocalhost,
          });

          const addRes = await ingestTargetRecords(targetIndex, target, domRecords);
          await pendingQueue;

          if (addRes.limitReached || limitReached) {
            limitReached = true;
            break;
          }

          await page.evaluate(() => {
            window.scrollBy({
              top: Math.max(480, Math.round(window.innerHeight * 0.85)),
              behavior: "smooth",
            });
          });

          await sleep(randomBetween(options.scrollDelayMinMs, options.scrollDelayMaxMs));
          await pendingQueue;

          const acceptedSoFar = chunkManager.getStats().totalAccepted;
          if (
            !limitReached &&
            (options.restDurationMs ?? 0) > 0 &&
            shouldTakeBatchRest(acceptedSoFar, lastRestAt, options.restEveryRecords ?? 0)
          ) {
            lastRestAt = acceptedSoFar;
            await sleep(options.restDurationMs!);
          }

          const currentHeight = await page.evaluate(() => document.documentElement.scrollHeight);
          if (currentHeight <= lastHeight && addRes.added === 0) {
            idleCycles++;
          } else {
            idleCycles = 0;
            lastHeight = currentHeight;
          }

          if (idleCycles >= options.maxIdleScrolls) {
            break;
          }
        }

        await pendingQueue;
        acceptingTargetIndex = -1;

        if (!targetSkippedPrivacy && ledgerEntry.status === "running") {
          ledgerEntry.status = "completed";
          ledgerEntry.finishedAt = new Date().toISOString();
        }

        if (status === "blocked") break;
      }

      await pendingQueue;
      await chunkManager.flush();
    } finally {
      await context.close();
    }
  }

  for (const metaPath of importMetaFiles) {
    const metaJson = fs.readFileSync(metaPath, "utf8");
    const fileLabel = path.basename(metaPath);
    const metaStartedAt = new Date().toISOString();
    const imported = parseMetaDyiExport(metaJson, {
      authorizingAccount: cleanAuth,
      sourceLabel: fileLabel,
      allowLocalhost: options.allowLocalhost,
    });
    const ingested = pipeline.ingestMany(imported.records, imported.provenance, {
      allowLocalhost: options.allowLocalhost,
    });
    targetLedger.push({
      targetUrl: imported.provenance.targetUrl,
      sourceInput: fileLabel,
      slugOrId: fileLabel,
      followType: imported.records[0]?.followType ?? "followers",
      status: "completed",
      reportedTotal: imported.records.length,
      extractedUnique: imported.records.length,
      newUniqueContributed: ingested.added,
      coveragePercent: imported.records.length > 0 ? 100 : null,
      capNotice: null,
      blockReason: null,
      errorMessage: null,
      startedAt: metaStartedAt,
      finishedAt: new Date().toISOString(),
    });
  }

  if (status !== "blocked") {
    status = "completed";
  }

  const pullWasCapped =
    limitReached ||
    status !== "completed" ||
    targetLedger.some((entry) => Boolean(entry.capNotice) || entry.status !== "completed");

  if (options.baselinePath) {
    const baseline = loadBaselineRecords(options.baselinePath);
    pipeline.reconcileBaseline(baseline, {
      pullWasCapped,
      reconciledAt: new Date().toISOString(),
      allowLocalhost: options.allowLocalhost,
    });
  }

  if (options.merge && storage.allRecords.length > 0) {
    storage.writeMerged(activeSourceUrl, targets[0]?.followType ?? "followers");
  }

  const canonicalRecords = pipeline.getRecords();
  storage.writeCanonicalJson(
    canonicalRecords,
    activeSourceUrl || "meta-dyi://import",
    targets[0]?.followType ?? "followers"
  );
  storage.writeAuditedCsv(canonicalRecords);

  const coverageReport = buildBatchCoverageReport({
    runId,
    authorizingAccount: cleanAuth,
    targets: targetLedger,
    pipelineStats: pipeline.getStats(),
  });
  storage.writeCoverageOutputs(coverageReport, options.coverageOut);

  const stats = chunkManager.getStats();
  storage.writeManifest({
    runId,
    status,
    blockReason,
    blockDetail,
    totalRecords: stats.totalAccepted,
    totalChunks: stats.chunksEmitted,
    chunks: storage.chunks,
    startedAt,
    finishedAt: new Date().toISOString(),
  });

  return {
    runId,
    status,
    blockReason,
    blockDetail,
    totalRecords: stats.totalAccepted,
    totalChunks: stats.chunksEmitted,
    outputDir: storage.outputDir,
    canonicalTotal: canonicalRecords.length,
    coverageReport,
  };
}
