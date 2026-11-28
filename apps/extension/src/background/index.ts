import { scrubSensitiveText } from "@fb-extractor/core";
import mainWorldHookPath from "../content/main-world-hook?script&module";
import contentExtractorPath from "../content/content-extractor?script";
import { enqueuePendingBatch, getRunSummary } from "../shared/chunk-store";
import type { ExtensionMessage, PersistedRunState } from "../shared/messages";
import { createInitialRunState, loadRunState, saveRunState } from "../shared/run-state";

const HEARTBEAT_ALARM = "fb-ext-run-heartbeat";
let offPanelQueueChain: Promise<void> = Promise.resolve();

async function ensureMainWorldHookRegistered(): Promise<void> {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({
      ids: ["fb-main-world-hook"],
    });
    if (existing.length > 0) return;
    await chrome.scripting.registerContentScripts([
      {
        id: "fb-main-world-hook",
        matches: ["https://*.facebook.com/*"],
        js: [mainWorldHookPath],
        runAt: "document_start",
        world: "MAIN",
      },
    ]);
  } catch {
    // Fallback to programmatic injection if already registered or restricted
  }
}

async function enableActionSidePanel(): Promise<void> {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // Ignore on older Chrome builds where sidePanel behavior API is restricted
  }
}

void enableActionSidePanel();
void ensureMainWorldHookRegistered();

chrome.runtime.onInstalled.addListener(() => {
  void enableActionSidePanel();
  void ensureMainWorldHookRegistered();
});

chrome.runtime.onStartup.addListener(() => {
  void enableActionSidePanel();
  void ensureMainWorldHookRegistered();
});

async function broadcastState(state: PersistedRunState): Promise<void> {
  try {
    await chrome.runtime.sendMessage({
      type: "RUN_STATE_UPDATED",
      payload: state,
    } satisfies ExtensionMessage);
  } catch {
    // Side panel may be closed
  }
}

async function injectMainWorldHook(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      files: [mainWorldHookPath],
    });
  } catch {
    // Ignore early-navigation frame errors
  }
}

async function sendTabMessageWithRetry(
  tabId: number,
  message: ExtensionMessage,
  retries = 25,
  delayMs = 80
): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < retries; i++) {
    try {
      await chrome.tabs.sendMessage(tabId, message);
      return;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Content script did not respond");
}

async function injectAndBeginScan(tabId: number, state: PersistedRunState): Promise<void> {
  const target = state.targets[state.targetIndex];
  if (!target || !state.runId) return;

  const runningState = await saveRunState({
    ...state,
    status: "running",
    blockReason: null,
    blockDetail: null,
    lastError: null,
  });
  await broadcastState(runningState);

  await injectMainWorldHook(tabId);

  await chrome.scripting.executeScript({
    target: { tabId },
    files: [contentExtractorPath],
  });

  await sendTabMessageWithRetry(tabId, {
    type: "BEGIN_TARGET_SCAN",
    payload: {
      runId: state.runId,
      target,
      scrollDelayMinMs: state.scrollDelayMinMs,
      scrollDelayMaxMs: state.scrollDelayMaxMs,
      restEveryRecords: state.restEveryRecords,
      restDurationMs: state.restDurationMs,
      maxIdleScrolls: state.maxIdleScrolls,
    },
  });
}

function urlsMatchSameTarget(currentUrl: string | undefined, targetUrl: string): boolean {
  if (!currentUrl) return false;
  return currentUrl.replace(/\/+$/, "") === targetUrl.replace(/\/+$/, "");
}

async function navigateToTarget(state: PersistedRunState): Promise<void> {
  const target = state.targets[state.targetIndex];
  if (!target) {
    const doneState = await saveRunState({ ...state, status: "completed" });
    await chrome.alarms.clear(HEARTBEAT_ALARM);
    await broadcastState(doneState);
    return;
  }

  let tabId = state.activeTabId;
  let currentTabUrl: string | undefined;
  let currentTabStatus: string | undefined;

  // Prefer the currently active Facebook tab if it already matches the target URL,
  // otherwise reuse tracked tabId if valid.
  const [focusedTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (focusedTab?.id && urlsMatchSameTarget(focusedTab.url, target.targetUrl)) {
    tabId = focusedTab.id;
    currentTabUrl = focusedTab.url;
    currentTabStatus = focusedTab.status;
  } else if (tabId !== null) {
    try {
      const existing = await chrome.tabs.get(tabId);
      currentTabUrl = existing.url;
      currentTabStatus = existing.status;
    } catch {
      tabId = null;
    }
  }

  // If still no tracked tab exists, check if the active tab is on Facebook
  if (tabId === null && focusedTab?.id && focusedTab.url?.includes("facebook.com")) {
    tabId = focusedTab.id;
    currentTabUrl = focusedTab.url;
    currentTabStatus = focusedTab.status;
  }

  // Create at about:blank first and persist activeTabId + status BEFORE navigating
  // so tabs.onUpdated never races ahead of chrome.storage.local state writes.
  if (tabId === null) {
    const tab = await chrome.tabs.create({ url: "about:blank", active: true });
    tabId = tab.id ?? null;
    currentTabUrl = "about:blank";
    currentTabStatus = "loading";
  }

  const next = await saveRunState({
    ...state,
    activeTabId: tabId,
    status: "navigating",
    blockReason: null,
    blockDetail: null,
    lastError: null,
  });
  await chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 1 });
  await broadcastState(next);

  if (tabId !== null) {
    if (urlsMatchSameTarget(currentTabUrl, target.targetUrl) && currentTabStatus === "complete") {
      try {
        await injectAndBeginScan(tabId, next);
      } catch (err) {
        const failed = await saveRunState({
          ...next,
          status: "failed",
          lastError: scrubSensitiveText(
            err instanceof Error ? err.message : "Failed to inject extractor scripts"
          ),
        });
        await broadcastState(failed);
      }
      return;
    }
    await chrome.tabs.update(tabId, { url: target.targetUrl, active: true });
  }
}

async function stopActiveTabScan(tabId: number | null): Promise<void> {
  if (tabId === null) return;
  try {
    await chrome.tabs.sendMessage(tabId, { type: "STOP_SCAN" } satisfies ExtensionMessage);
  } catch {
    // Tab might be closed or navigated away
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== "loading" && changeInfo.status !== "complete") return;
  void (async () => {
    const state = await loadRunState();
    if (state.status !== "navigating" || state.activeTabId !== tabId) return;
    if (!tab.url || tab.url === "about:blank") return;

    if (changeInfo.status === "loading") {
      await injectMainWorldHook(tabId);
      return;
    }

    try {
      await injectAndBeginScan(tabId, state);
    } catch (err) {
      const failed = await saveRunState({
        ...state,
        status: "failed",
        lastError: scrubSensitiveText(err instanceof Error ? err.message : "Failed to inject scripts"),
      });
      await broadcastState(failed);
    }
  })();
});

chrome.tabs.onRemoved.addListener((closedTabId) => {
  void (async () => {
    const state = await loadRunState();
    if (
      state.activeTabId === closedTabId &&
      (state.status === "running" || state.status === "navigating")
    ) {
      const blocked = await saveRunState({
        ...state,
        activeTabId: null,
        status: "blocked",
        blockReason: "tab_closed",
        blockDetail: "The active Facebook tab was closed while extraction was running.",
      });
      await chrome.alarms.clear(HEARTBEAT_ALARM);
      await broadcastState(blocked);
    }
  })();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== HEARTBEAT_ALARM) return;
  void (async () => {
    const state = await loadRunState();
    if (state.status !== "running" && state.status !== "navigating") {
      await chrome.alarms.clear(HEARTBEAT_ALARM);
      return;
    }
    if (state.activeTabId !== null) {
      try {
        await chrome.tabs.get(state.activeTabId);
      } catch {
        const blocked = await saveRunState({
          ...state,
          activeTabId: null,
          status: "blocked",
          blockReason: "tab_closed",
          blockDetail: "Target tab is no longer open.",
        });
        await chrome.alarms.clear(HEARTBEAT_ALARM);
        await broadcastState(blocked);
      }
    }
  })();
});

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  (async () => {
    if (message.type === "GET_RUN_STATE") {
      const state = await loadRunState();
      sendResponse({ ok: true, state });
      return;
    }

    if (message.type === "START_RUN") {
      await ensureMainWorldHookRegistered();
      const prev = await loadRunState();
      await stopActiveTabScan(prev.activeTabId);

      const initial: PersistedRunState = {
        ...createInitialRunState(),
        runId: message.payload.runId,
        targets: message.payload.targets,
        targetIndex: 0,
        chunkSize: message.payload.chunkSize,
        resultsLimit: message.payload.resultsLimit,
        pacingMode: message.payload.pacingMode,
        scrollDelayMinMs: message.payload.scrollDelayMinMs,
        scrollDelayMaxMs: message.payload.scrollDelayMaxMs,
        restEveryRecords: message.payload.restEveryRecords,
        restDurationMs: message.payload.restDurationMs,
        interTargetDelayMs: message.payload.interTargetDelayMs,
        pacingNote: null,
        maxIdleScrolls: message.payload.maxIdleScrolls,
        offPanelQueuedCount: 0,
        startedAt: new Date().toISOString(),
        activeTabId: prev.activeTabId,
      };
      await navigateToTarget(initial);
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "PACING_STATUS") {
      const state = await loadRunState();
      if (state.runId === message.payload.runId) {
        const updated = await saveRunState({ ...state, pacingNote: message.payload.note });
        await broadcastState(updated);
      }
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "PAUSE_RUN") {
      const state = await loadRunState();
      await stopActiveTabScan(state.activeTabId);
      const paused = await saveRunState({ ...state, status: "paused", pacingNote: null });
      await chrome.alarms.clear(HEARTBEAT_ALARM);
      await broadcastState(paused);
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "STOP_RUN") {
      const state = await loadRunState();
      await stopActiveTabScan(state.activeTabId);
      const completed = await saveRunState({
        ...state,
        status: state.runId ? "completed" : "idle",
        pacingNote: null,
        offPanelQueuedCount: 0,
      });
      await chrome.alarms.clear(HEARTBEAT_ALARM);
      await broadcastState(completed);
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "RESUME_RUN") {
      const state = await loadRunState();
      const cleared = { ...state, pacingNote: null, offPanelQueuedCount: 0 };
      if (state.activeTabId !== null) {
        try {
          await injectAndBeginScan(state.activeTabId, cleared);
          sendResponse({ ok: true });
          return;
        } catch {
          // Fall back to opening the current target URL in a fresh tab
        }
      }
      await navigateToTarget(cleared);
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "GATE_DETECTED") {
      const state = await loadRunState();
      if (state.runId !== message.payload.runId) {
        sendResponse({ ok: false });
        return;
      }
      await stopActiveTabScan(state.activeTabId);
      const blocked = await saveRunState({
        ...state,
        status: "blocked",
        pacingNote: null,
        blockReason: message.payload.reason,
        blockDetail: scrubSensitiveText(message.payload.detail),
      });
      await chrome.alarms.clear(HEARTBEAT_ALARM);
      await broadcastState(blocked);
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "TARGET_EXHAUSTED") {
      const state = await loadRunState();
      if (state.runId !== message.payload.runId || state.status !== "running") {
        sendResponse({ ok: false });
        return;
      }
      const nextIndex = state.targetIndex + 1;
      if (nextIndex >= state.targets.length) {
        const done = await saveRunState({ ...state, status: "completed", pacingNote: null });
        await chrome.alarms.clear(HEARTBEAT_ALARM);
        await broadcastState(done);
      } else {
        if (state.interTargetDelayMs > 0) {
          const secs = Math.round(state.interTargetDelayMs / 1000);
          const cooling = await saveRunState({
            ...state,
            pacingNote: `Cooling down ${secs}s before opening next profile...`,
          });
          await broadcastState(cooling);

          const stepMs = 500;
          for (let elapsed = 0; elapsed < state.interTargetDelayMs; elapsed += stepMs) {
            await new Promise((resolve) => setTimeout(resolve, Math.min(stepMs, state.interTargetDelayMs - elapsed)));
            const current = await loadRunState();
            if (current.runId !== state.runId || current.status !== "running") {
              sendResponse({ ok: true });
              return;
            }
          }
        }
        const latest = await loadRunState();
        if (latest.runId === state.runId && latest.status === "running") {
          await navigateToTarget({ ...latest, targetIndex: nextIndex, pacingNote: null });
        }
      }
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "EXTRACTED_BATCH") {
      try {
        const contexts = await chrome.runtime.getContexts?.({});
        const hasOpenPanel = Array.isArray(contexts)
          ? contexts.some((c) => c.documentUrl?.includes("sidepanel"))
          : false;
        if (!hasOpenPanel) {
          offPanelQueueChain = offPanelQueueChain.then(async () => {
            await enqueuePendingBatch(message.payload.runId, message.payload.records);
            const state = await loadRunState();
            if (state.runId !== message.payload.runId) return;

            const nextQueued = (state.offPanelQueuedCount ?? 0) + message.payload.records.length;
            const summary = await getRunSummary(state.runId);
            const estimatedTotal = (summary?.totalRecords ?? 0) + nextQueued;

            if (
              state.resultsLimit > 0 &&
              state.status === "running" &&
              estimatedTotal >= state.resultsLimit
            ) {
              await stopActiveTabScan(state.activeTabId);
              const pausedAtLimit = await saveRunState({
                ...state,
                status: "paused",
                offPanelQueuedCount: nextQueued,
                pacingNote: `Reached ${state.resultsLimit.toLocaleString()} limit while panel closed. Reopen panel to finalize chunks.`,
              });
              await chrome.alarms.clear(HEARTBEAT_ALARM);
              await broadcastState(pausedAtLimit);
            } else {
              await saveRunState({
                ...state,
                offPanelQueuedCount: nextQueued,
              });
            }
          });
          await offPanelQueueChain;
        }
      } catch {
        // Ignore context check errors
      }
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "DOWNLOAD_FILE") {
      const dataUrl = `data:${message.payload.mimeType};charset=utf-8,${encodeURIComponent(
        message.payload.content
      )}`;
      const downloadId = await chrome.downloads.download({
        url: dataUrl,
        filename: message.payload.filename,
        saveAs: false,
      });
      sendResponse({ ok: true, downloadId });
      return;
    }

    sendResponse({ ok: true });
  })();

  return true;
});
