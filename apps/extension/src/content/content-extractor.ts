import {
  detectAccessGate,
  extractRecordsFromDomCandidates,
  extractRecordsFromGraphqlPayload,
  scrubSensitiveText,
  shouldTakeBatchRest,
  type FollowerRecord,
  type NormalizedTarget,
  type RawDomCandidate,
} from "@fb-extractor/core";
import type { ExtensionMessage } from "../shared/messages";

declare global {
  interface Window {
    __fbExtContentCleanup?: () => void;
  }
}

const HOOK_SOURCE = "fb-ext-main-hook";
const IPC_BATCH_SIZE = 150;
const ACTION_BUTTON_LABELS = new Set([
  "follow",
  "following",
  "add friend",
  "cancel request",
  "message",
  "friends",
  "remove",
  "more",
]);

interface ActiveScanSession {
  runId: string;
  target: NormalizedTarget;
  scrollDelayMinMs: number;
  scrollDelayMaxMs: number;
  restEveryRecords: number;
  restDurationMs: number;
  maxIdleScrolls: number;
  totalEmitted: number;
  lastRestAt: number;
  stopped: boolean;
  seenUrls: Set<string>;
  scannedAnchors: WeakSet<HTMLAnchorElement>;
}

// Clean up any stale listener/session from a previous extension reload
window.__fbExtContentCleanup?.();

let activeSession: ActiveScanSession | null = null;

function randomBetween(min: number, max: number): number {
  const low = Math.max(400, Math.min(min, max));
  const high = Math.max(low, max);
  return Math.floor(low + Math.random() * (high - low));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function cancellableSleep(ms: number, isCancelled: () => boolean): Promise<void> {
  const slice = 500;
  let elapsed = 0;
  while (elapsed < ms && !isCancelled()) {
    await sleep(Math.min(slice, ms - elapsed));
    elapsed += slice;
  }
}

function profilePathKey(href: string): string {
  try {
    const u = new URL(href);
    if (u.pathname.toLowerCase() === "/profile.php") {
      return `/profile.php?id=${u.searchParams.get("id") ?? ""}`;
    }
    return u.pathname.replace(/\/+$/, "").toLowerCase();
  } catch {
    return href;
  }
}

function findCardContainerForAnchor(anchor: HTMLAnchorElement): Element | null {
  const explicitCard = anchor.closest('[role="listitem"], article, li');
  if (explicitCard) return explicitCard;

  const anchorKey = profilePathKey(anchor.href);
  let current: Element | null = anchor.parentElement;
  let best: Element | null = current;

  for (let depth = 0; depth < 7 && current; depth++) {
    if (current.getAttribute("role") === "main" || current === document.body) {
      break;
    }

    const links = Array.from(current.querySelectorAll<HTMLAnchorElement>("a[href]")).filter((a) => {
      const key = profilePathKey(a.href);
      return key !== "/" && !key.startsWith("/#");
    });

    const distinctTargets = new Set(links.map((a) => profilePathKey(a.href)));
    if (distinctTargets.size > 1 && !distinctTargets.has(anchorKey)) {
      break;
    }
    if (distinctTargets.size > 1) {
      // Entered a shared grid row/container holding multiple distinct people
      break;
    }

    best = current;
    if (current.querySelector("img[src], image")) {
      // Keep walking up one more level if the text lines are in a sibling column of the same single-profile card
      const parent = current.parentElement;
      if (parent && parent.getAttribute("role") !== "main" && parent !== document.body) {
        const parentLinks = Array.from(parent.querySelectorAll<HTMLAnchorElement>("a[href]"));
        const parentTargets = new Set(parentLinks.map((a) => profilePathKey(a.href)));
        if (parentTargets.size <= 1) {
          best = parent;
        }
      }
      break;
    }

    current = current.parentElement;
  }

  return best;
}

function scanDomCandidates(session: ActiveScanSession): RawDomCandidate[] {
  const main = document.querySelector('[role="main"]') ?? document.body;
  if (!main) return [];

  const anchors = Array.from(main.querySelectorAll<HTMLAnchorElement>("a[href]"));
  const candidates: RawDomCandidate[] = [];
  const visitedCards = new Set<Element>();
  const visitedKeys = new Set<string>();

  for (const anchor of anchors) {
    if (session.scannedAnchors.has(anchor)) continue;

    const href = anchor.href;
    if (!href) continue;

    const key = profilePathKey(href);
    if (session.seenUrls.has(key) || visitedKeys.has(key)) {
      session.scannedAnchors.add(anchor);
      continue;
    }

    const title = (anchor.textContent ?? anchor.getAttribute("aria-label") ?? "").trim();
    if (!title || title.length < 2) continue;

    session.scannedAnchors.add(anchor);
    const card = findCardContainerForAnchor(anchor);
    if (!card || visitedCards.has(card)) continue;

    visitedCards.add(card);
    visitedKeys.add(key);

    const imgEl = card.querySelector<HTMLImageElement>("img[src]");
    const svgImg = card.querySelector<SVGImageElement>("image");
    const image =
      imgEl?.src ??
      svgImg?.getAttribute("xlink:href") ??
      svgImg?.getAttribute("href") ??
      null;

    const isVerified = Boolean(
      card.querySelector('[aria-label*="Verified"], svg[aria-label*="Verified"], [data-verified="true"]')
    );

    let actionLabel: string | null = null;
    const buttons = Array.from(card.querySelectorAll<HTMLElement>('button, [role="button"]'));
    for (const btn of buttons) {
      const label = (btn.getAttribute("aria-label") ?? btn.textContent ?? "").trim();
      if (label && ACTION_BUTTON_LABELS.has(label.toLowerCase())) {
        actionLabel = label;
        break;
      }
    }

    const rawLines = ((card as HTMLElement).innerText ?? card.textContent ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => {
        if (!line || line === title) return false;
        if (ACTION_BUTTON_LABELS.has(line.toLowerCase())) return false;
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

  return candidates;
}

function emitUniqueRecords(session: ActiveScanSession, records: FollowerRecord[]): number {
  const fresh: FollowerRecord[] = [];
  for (const record of records) {
    const idKey = record.profileId ? `id:${record.profileId}` : "";
    const pathKey = record.url ? profilePathKey(record.url) : "";
    if ((idKey && session.seenUrls.has(idKey)) || (pathKey && session.seenUrls.has(pathKey))) {
      continue;
    }
    if (idKey) session.seenUrls.add(idKey);
    if (pathKey) session.seenUrls.add(pathKey);
    fresh.push(record);
  }

  if (fresh.length > 0) {
    session.totalEmitted += fresh.length;
    for (let i = 0; i < fresh.length; i += IPC_BATCH_SIZE) {
      const slice = fresh.slice(i, i + IPC_BATCH_SIZE);
      void chrome.runtime.sendMessage({
        type: "EXTRACTED_BATCH",
        payload: {
          runId: session.runId,
          targetUrl: session.target.targetUrl,
          sourceInput: session.target.sourceInput,
          followType: session.target.followType,
          records: slice,
        },
      } satisfies ExtensionMessage);
    }
  }
  return fresh.length;
}

function sampleGateText(): string {
  const main = document.querySelector('[role="main"]');
  const dialogText = document.querySelector('[role="dialog"]')?.textContent ?? "";
  if (!main || main.childElementCount < 300) {
    return (document.body?.innerText ?? dialogText).slice(0, 3000);
  }
  const children = Array.from(main.children);
  const edgeText = [...children.slice(0, 5), ...children.slice(-5)]
    .map((el) => el.textContent ?? "")
    .join(" ");
  return `${dialogText} ${edgeText}`.slice(0, 3000);
}

function checkGate(session: ActiveScanSession): boolean {
  const hasLoginForm = Boolean(
    document.querySelector('form[action*="login"], input[name="pass"], [name="login"]')
  );
  const bodyTextSnippet = sampleGateText();
  const reason = detectAccessGate({
    url: window.location.href,
    hasLoginForm,
    bodyTextSnippet,
  });

  if (reason) {
    session.stopped = true;
    void chrome.runtime.sendMessage({
      type: "GATE_DETECTED",
      payload: {
        runId: session.runId,
        reason,
        detail: scrubSensitiveText(`Detected ${reason} on ${window.location.href}`),
      },
    } satisfies ExtensionMessage);
    return true;
  }
  return false;
}

function scrollFacebookContainers(): void {
  const step = Math.max(480, Math.round(window.innerHeight * 0.85));
  window.scrollBy({ top: step, behavior: "smooth" });

  const main = document.querySelector('[role="main"]');
  if (main) {
    const scrollables = Array.from(main.querySelectorAll<HTMLElement>("div")).filter(
      (el) => el.scrollHeight > el.clientHeight + 80
    );
    for (const container of scrollables.slice(0, 3)) {
      container.scrollBy({ top: step, behavior: "smooth" });
    }
    const items = main.querySelectorAll('[role="listitem"], a[href]');
    const last = items[items.length - 1];
    if (last && "scrollIntoView" in last) {
      (last as HTMLElement).scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }
}

async function runScrollLoop(session: ActiveScanSession): Promise<void> {
  await sleep(900);

  let idleCycles = 0;
  let lastHeight = document.documentElement.scrollHeight;

  while (!session.stopped && activeSession === session) {
    if (checkGate(session)) return;

    const domRecords = extractRecordsFromDomCandidates(scanDomCandidates(session), {
      followType: session.target.followType,
      sourceInput: session.target.sourceInput,
      sourceUrl: session.target.targetUrl,
      extractedAt: new Date().toISOString(),
    });
    const addedFromDom = emitUniqueRecords(session, domRecords);

    scrollFacebookContainers();

    await cancellableSleep(
      randomBetween(session.scrollDelayMinMs, session.scrollDelayMaxMs),
      () => session.stopped || activeSession !== session
    );
    if (session.stopped || activeSession !== session) return;

    if (
      session.restDurationMs > 0 &&
      shouldTakeBatchRest(session.totalEmitted, session.lastRestAt, session.restEveryRecords)
    ) {
      session.lastRestAt = session.totalEmitted;
      const secs = Math.round(session.restDurationMs / 1000);
      void chrome.runtime.sendMessage({
        type: "PACING_STATUS",
        payload: {
          runId: session.runId,
          note: `Cooling down ${secs}s after ${session.totalEmitted} profiles to avoid rate limits...`,
        },
      } satisfies ExtensionMessage);
      await cancellableSleep(
        session.restDurationMs,
        () => session.stopped || activeSession !== session
      );
      if (session.stopped || activeSession !== session) return;
      void chrome.runtime.sendMessage({
        type: "PACING_STATUS",
        payload: { runId: session.runId, note: null },
      } satisfies ExtensionMessage);
    }

    const isLoadingSpinnerVisible = Boolean(
      document.querySelector('[role="main"] [role="progressbar"], [aria-label*="Loading"]')
    );
    const currentHeight = document.documentElement.scrollHeight;
    if (currentHeight <= lastHeight && addedFromDom === 0 && !isLoadingSpinnerVisible) {
      idleCycles++;
    } else {
      idleCycles = 0;
      lastHeight = currentHeight;
    }

    if (idleCycles >= session.maxIdleScrolls) {
      session.stopped = true;
      void chrome.runtime.sendMessage({
        type: "TARGET_EXHAUSTED",
        payload: {
          runId: session.runId,
          targetUrl: session.target.targetUrl,
        },
      } satisfies ExtensionMessage);
      return;
    }
  }
}

const handleWindowMessage = (event: MessageEvent) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data as { source?: string; payloadText?: string } | null;
  if (!data || data.source !== HOOK_SOURCE || typeof data.payloadText !== "string") return;
  if (!activeSession || activeSession.stopped) return;

  const records = extractRecordsFromGraphqlPayload(data.payloadText, {
    followType: activeSession.target.followType,
    sourceInput: activeSession.target.sourceInput,
    sourceUrl: activeSession.target.targetUrl,
    extractedAt: new Date().toISOString(),
  });
  emitUniqueRecords(activeSession, records);
};

const handleRuntimeMessage = (
  message: ExtensionMessage,
  _sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void
) => {
  if (message.type === "BEGIN_TARGET_SCAN") {
    if (activeSession) activeSession.stopped = true;

    const session: ActiveScanSession = {
      runId: message.payload.runId,
      target: message.payload.target,
      scrollDelayMinMs: message.payload.scrollDelayMinMs,
      scrollDelayMaxMs: message.payload.scrollDelayMaxMs,
      restEveryRecords: message.payload.restEveryRecords,
      restDurationMs: message.payload.restDurationMs,
      maxIdleScrolls: message.payload.maxIdleScrolls,
      totalEmitted: 0,
      lastRestAt: 0,
      stopped: false,
      seenUrls: new Set<string>(),
      scannedAnchors: new WeakSet<HTMLAnchorElement>(),
    };
    activeSession = session;
    window.postMessage({ source: "fb-ext-content-ready" }, window.location.origin);
    void runScrollLoop(session);
    sendResponse({ ok: true });
    return true;
  }

  if (message.type === "STOP_SCAN") {
    if (activeSession) {
      activeSession.stopped = true;
      activeSession = null;
    }
    sendResponse({ ok: true });
    return true;
  }

  return false;
};

window.addEventListener("message", handleWindowMessage);
chrome.runtime.onMessage.addListener(handleRuntimeMessage);

window.__fbExtContentCleanup = () => {
  if (activeSession) {
    activeSession.stopped = true;
    activeSession = null;
  }
  window.removeEventListener("message", handleWindowMessage);
  try {
    chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
  } catch {
    // Previous extension context may already be invalidated after reload
  }
};
