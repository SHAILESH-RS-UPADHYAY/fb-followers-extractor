import readline from "node:readline/promises";
import { stdin as inputStream, stdout as outputStream } from "node:process";
import { chromium, type Page, type Response } from "playwright";
import {
  ChunkManager,
  detectAccessGate,
  expandBulkInputs,
  extractRecordsFromDomCandidates,
  extractRecordsFromGraphqlPayload,
  scrubSensitiveText,
  shouldTakeBatchRest,
  type BlockReason,
  type FollowSelection,
  type RawDomCandidate,
  type RunStatus,
  type StartUrlEntry,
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
}

export interface RunnerResult {
  runId: string;
  status: RunStatus;
  blockReason: BlockReason | null;
  blockDetail: string | null;
  totalRecords: number;
  totalChunks: number;
  outputDir: string;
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

async function scanDomAndGates(page: Page): Promise<{
  candidates: RawDomCandidate[];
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

    const main = document.querySelector('[role="main"]') ?? document.body;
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

    const hasLoginForm = Boolean(
      document.querySelector('form[action*="login"], input[name="pass"], [name="login"]')
    );
    const bodyTextSnippet = (document.body?.innerText ?? "").slice(0, 2500);

    return {
      candidates,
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
  const rawInputText = options.startUrls.map((u) => u.url).join("\n");
  const { valid: targets, invalid } = expandBulkInputs(rawInputText, options.followType, {
    allowLocalhost: options.allowLocalhost,
  });

  if (targets.length === 0) {
    const reason = invalid[0]?.reason ?? "No valid Facebook URLs or profile names provided.";
    throw new Error(reason);
  }

  const storage = new DatasetStorage(options.outputDir, runId, options.flatJson);
  let activeSourceUrl = targets[0]!.targetUrl;
  let status: RunStatus = "running";
  let blockReason: BlockReason | null = null;
  let blockDetail: string | null = null;
  let pendingQueue = Promise.resolve();

  const chunkManager = new ChunkManager({
    chunkSize: options.chunkSize,
    resultsLimit: options.resultsLimit,
    allowLocalhost: options.allowLocalhost,
    onChunkReady: (chunk) => {
      storage.writeChunk(chunk, activeSourceUrl);
    },
  });

  const context = await chromium.launchPersistentContext(options.userDataDir, {
    headless: options.headless,
    channel: options.browserChannel,
    viewport: { width: 1280, height: 900 },
  });

  try {
    const page = context.pages()[0] ?? (await context.newPage());
    let currentTarget = targets[0]!;
    let limitReached = false;

    const handleResponse = (response: Response) => {
      const url = response.url().toLowerCase();
      if (!url.includes("/api/graphql") && !url.includes("graphql")) return;
      pendingQueue = pendingQueue.then(async () => {
        if (limitReached) return;
        try {
          const text = await response.text();
          const extracted = extractRecordsFromGraphqlPayload(text, {
            followType: currentTarget.followType,
            sourceInput: currentTarget.sourceInput,
            sourceUrl: currentTarget.targetUrl,
            extractedAt: new Date().toISOString(),
            allowLocalhost: options.allowLocalhost,
          });
          if (extracted.length > 0) {
            const res = await chunkManager.addBatch(extracted);
            if (res.limitReached) limitReached = true;
          }
        } catch {
          // Ignore opaque/aborted responses
        }
      });
    };

    page.on("response", handleResponse);

    for (let targetIndex = 0; targetIndex < targets.length; targetIndex++) {
      const target = targets[targetIndex]!;
      if (limitReached) break;
      if (targetIndex > 0 && (options.interTargetDelayMs ?? 0) > 0) {
        await sleep(options.interTargetDelayMs!);
      }
      currentTarget = target;
      activeSourceUrl = target.targetUrl;

      await page.goto(target.targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
      await sleep(750);

      let idleCycles = 0;
      let lastHeight = await page.evaluate(() => document.documentElement.scrollHeight);
      let lastRestAt = chunkManager.getStats().totalAccepted;

      while (!limitReached) {
        await pendingQueue;

        const { candidates, gateSignals } = await scanDomAndGates(page);
        const gate = detectAccessGate(gateSignals);
        if (gate) {
          if ((gate === "login_wall" || gate === "checkpoint") && !options.headless && !options.nonInteractive) {
            await promptManualResolution(gate, gateSignals.url);
            await sleep(800);
            continue;
          }
          status = "blocked";
          blockReason = gate;
          blockDetail = scrubSensitiveText(`Detected ${gate} at ${gateSignals.url}`);
          break;
        }

        const domRecords = extractRecordsFromDomCandidates(candidates, {
          followType: target.followType,
          sourceInput: target.sourceInput,
          sourceUrl: target.targetUrl,
          extractedAt: new Date().toISOString(),
          allowLocalhost: options.allowLocalhost,
        });

        const addRes = await chunkManager.addBatch(domRecords);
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

      if (status === "blocked") break;
    }

    await pendingQueue;
    await chunkManager.flush();

    if (status !== "blocked") {
      status = "completed";
    }

    if (options.merge && storage.allRecords.length > 0) {
      storage.writeMerged(
        activeSourceUrl,
        targets[0]!.followType
      );
    }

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
    };
  } finally {
    await context.close();
  }
}
