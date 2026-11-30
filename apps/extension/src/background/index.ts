import {
  scrubSensitiveText,
  type TargetLedgerEntry,
  type TargetOutcomeStatus,
} from "@fb-extractor/core";
import mainWorldHookPath from "../content/main-world-hook?script&module";
import contentExtractorPath from "../content/content-extractor?script";
import { enqueuePendingBatch, getRunSummary } from "../shared/chunk-store";
import type { ExtensionMessage, PersistedRunState } from "../shared/messages";
import { createInitialRunState, loadRunState, saveRunState } from "../shared/run-state";
import {
  applyTargetExtractedCount,
  applyTargetHeaderSignals,
  applyTargetStatus,
  initTargetLedger,
  resolveGateTransition,
} from "../shared/target-ledger";

const HEARTBEAT_ALARM = "fb-ext-run-heartbeat";

interface LiveBatchTracker {
  runId: string;
  targetIndex: number;
  targetUrl: string;
  count: number;
}

interface AdvancePlan {
  done: boolean;
  runId: string;
  nextIndex: number;
  delayMs: number;
}

let stateMutationChain: Promise<void> = Promise.resolve();
let liveBatchTracking: LiveBatchTracker | null = null;

/**
 * Serializes atomic `loadRunState` -> `saveRunState` transitions across runtime,
 * tab, and alarm listeners without holding the queue across long cooldown sleeps.
 */
function enqueueStateTask<T>(task: () => Promise<T>): Promise<T> {
  const run = stateMutationChain.then(task, task);
  stateMutationChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function resetLiveBatchTracking(
  runId: string | null,
  targetIndex = 0,
  targetUrl = "",
  initialCount = 0
): void {
  liveBatchTracking = runId
    ? { runId, targetIndex, targetUrl, count: Math.max(0, initialCount) }
    : null;
}

function addLiveBatchCount(
  runId: string,
  targetIndex: number,
  targetUrl: string,
  delta: number,
  persistedCount: number
): number {
  if (
    !liveBatchTracking ||
    liveBatchTracking.runId !== runId ||
    liveBatchTracking.targetIndex !== targetIndex
  ) {
    liveBatchTracking = {
      runId,
      targetIndex,
      targetUrl,
      count: Math.max(0, persistedCount),
    };
  }
  liveBatchTracking.count += Math.max(0, delta);
  return liveBatchTracking.count;
}

function getLiveBatchCount(runId: string, targetIndex: number): number {
  if (
    liveBatchTracking &&
    liveBatchTracking.runId === runId &&
    liveBatchTracking.targetIndex === targetIndex
  ) {
    return liveBatchTracking.count;
  }
  return 0;
}

function ensureTargetLedger(state: PersistedRunState): TargetLedgerEntry[] {
  if (state.targetLedger && state.targetLedger.length === state.targets.length) {
    return state.targetLedger;
  }
  return initTargetLedger(state.targets, state.startedAt ?? undefined);
}

function resolveTargetExtractedCount(
  state: PersistedRunState,
  ledger: readonly TargetLedgerEntry[],
  targetIndex: number,
  reportedOnTarget?: number
): number {
  const entry = ledger[targetIndex];
  const liveCount = state.runId ? getLiveBatchCount(state.runId, targetIndex) : 0;
  return Math.max(
    entry?.extractedUnique ?? 0,
    state.currentTargetExtracted ?? 0,
    liveCount,
    reportedOnTarget ?? 0
  );
}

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

  const runningState = await enqueueStateTask(async () => {
    const now = new Date().toISOString();
    const ledger = ensureTargetLedger(state);
    const updatedLedger = applyTargetStatus(ledger, state.targetIndex, {
      status: "running",
      blockReason: null,
      errorMessage: null,
      startedAt: ledger[state.targetIndex]?.startedAt ?? now,
      finishedAt: null,
    });

    if (
      !liveBatchTracking ||
      liveBatchTracking.runId !== state.runId ||
      liveBatchTracking.targetIndex !== state.targetIndex
    ) {
      resetLiveBatchTracking(
        state.runId,
        state.targetIndex,
        target.targetUrl,
        state.currentTargetExtracted ?? 0
      );
    }

    const saved = await saveRunState({
      ...state,
      status: "running",
      blockReason: null,
      blockDetail: null,
      lastError: null,
      targetLedger: updatedLedger,
    });
    await broadcastState(saved);
    return saved;
  });

  await injectMainWorldHook(tabId);

  await chrome.scripting.executeScript({
    target: { tabId },
    files: [contentExtractorPath],
  });

  await sendTabMessageWithRetry(tabId, {
    type: "BEGIN_TARGET_SCAN",
    payload: {
      runId: runningState.runId!,
      target,
      targetIndex: runningState.targetIndex,
      scrollDelayMinMs: runningState.scrollDelayMinMs,
      scrollDelayMaxMs: runningState.scrollDelayMaxMs,
      restEveryRecords: runningState.restEveryRecords,
      restDurationMs: runningState.restDurationMs,
      maxIdleScrolls: runningState.maxIdleScrolls,
    },
  });
}

function urlsMatchSameTarget(currentUrl: string | undefined, targetUrl: string): boolean {
  if (!currentUrl) return false;
  return currentUrl.replace(/\/+$/, "") === targetUrl.replace(/\/+$/, "");
}

async function navigateToTarget(
  state: PersistedRunState,
  options: { forceReload?: boolean } = {}
): Promise<void> {
  const target = state.targets[state.targetIndex];
  if (!target) {
    await enqueueStateTask(async () => {
      const doneState = await saveRunState({
        ...state,
        status: "completed",
        pacingNote: null,
      });
      await chrome.alarms.clear(HEARTBEAT_ALARM);
      await broadcastState(doneState);
    });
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

  const next = await enqueueStateTask(async () => {
    const saved = await saveRunState({
      ...state,
      activeTabId: tabId,
      status: "navigating",
      blockReason: null,
      blockDetail: null,
      lastError: null,
    });
    await chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 1 });
    await broadcastState(saved);
    return saved;
  });

  if (tabId !== null) {
    if (
      !options.forceReload &&
      urlsMatchSameTarget(currentTabUrl, target.targetUrl) &&
      currentTabStatus === "complete"
    ) {
      try {
        await injectAndBeginScan(tabId, next);
      } catch (err) {
        await enqueueStateTask(async () => {
          const failed = await saveRunState({
            ...next,
            status: "failed",
            lastError: scrubSensitiveText(
              err instanceof Error ? err.message : "Failed to inject extractor scripts"
            ),
          });
          await broadcastState(failed);
        });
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

async function persistNextTargetOrComplete(options: {
  state: PersistedRunState;
  updatedLedger: TargetLedgerEntry[];
  finalExtracted: number;
  cooldownPrefix?: string;
}): Promise<AdvancePlan> {
  const { state, updatedLedger, finalExtracted, cooldownPrefix } = options;
  const runId = state.runId!;
  const nextIndex = state.targetIndex + 1;

  if (nextIndex >= state.targets.length) {
    const done = await saveRunState({
      ...state,
      status: "completed",
      blockReason: null,
      blockDetail: null,
      lastError: null,
      pacingNote: null,
      currentTargetExtracted: finalExtracted,
      targetLedger: updatedLedger,
    });
    await chrome.alarms.clear(HEARTBEAT_ALARM);
    await broadcastState(done);
    return { done: true, runId, nextIndex, delayMs: 0 };
  }

  const secs = Math.round(state.interTargetDelayMs / 1000);
  const note =
    state.interTargetDelayMs > 0
      ? `${cooldownPrefix ?? "Cooling down"} ${secs}s before next profile...`
      : null;

  const cooling = await saveRunState({
    ...state,
    status: "running",
    blockReason: null,
    blockDetail: null,
    lastError: null,
    currentTargetExtracted: finalExtracted,
    targetLedger: updatedLedger,
    pacingNote: note,
  });
  if (note !== null || state.status !== "running") {
    await broadcastState(cooling);
  }

  return {
    done: false,
    runId,
    nextIndex,
    delayMs: state.interTargetDelayMs,
  };
}

async function runCooldownAndAdvance(plan: AdvancePlan): Promise<void> {
  if (plan.done) return;

  if (plan.delayMs > 0) {
    const stepMs = 500;
    for (let elapsed = 0; elapsed < plan.delayMs; elapsed += stepMs) {
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(stepMs, plan.delayMs - elapsed))
      );
      const current = await loadRunState();
      if (current.runId !== plan.runId || current.status !== "running") {
        return;
      }
    }
  }

  let nextStateToNavigate: PersistedRunState | null = null;
  await enqueueStateTask(async () => {
    const latest = await loadRunState();
    if (latest.runId !== plan.runId || latest.status !== "running") return;

    const now = new Date().toISOString();
    const ledger = ensureTargetLedger(latest);
    const nextLedger = applyTargetStatus(ledger, plan.nextIndex, {
      status: "running",
      blockReason: null,
      errorMessage: null,
      startedAt: ledger[plan.nextIndex]?.startedAt ?? now,
      finishedAt: null,
    });

    const nextTargetUrl = latest.targets[plan.nextIndex]?.targetUrl ?? "";
    resetLiveBatchTracking(plan.runId, plan.nextIndex, nextTargetUrl, 0);
    nextStateToNavigate = {
      ...latest,
      targetIndex: plan.nextIndex,
      currentTargetExtracted: 0,
      targetLedger: nextLedger,
      pacingNote: null,
    };
  });

  if (nextStateToNavigate) {
    await navigateToTarget(nextStateToNavigate);
  }
}

async function handleTabClosedBlock(closedTabId: number, detail: string): Promise<void> {
  await enqueueStateTask(async () => {
    const state = await loadRunState();
    if (
      state.activeTabId !== closedTabId ||
      (state.status !== "running" && state.status !== "navigating")
    ) {
      return;
    }
    const ledger = ensureTargetLedger(state);
    const finalExtracted = resolveTargetExtractedCount(state, ledger, state.targetIndex);
    const updatedLedger = applyTargetStatus(ledger, state.targetIndex, {
      status: "paused",
      extractedUnique: finalExtracted,
      blockReason: "tab_closed",
      errorMessage: detail,
    });
    const blocked = await saveRunState({
      ...state,
      activeTabId: null,
      status: "blocked",
      blockReason: "tab_closed",
      blockDetail: detail,
      currentTargetExtracted: finalExtracted,
      targetLedger: updatedLedger,
    });
    await chrome.alarms.clear(HEARTBEAT_ALARM);
    await broadcastState(blocked);
  });
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== "loading" && changeInfo.status !== "complete") return;
  void (async () => {
    const state = await enqueueStateTask(async () => loadRunState());
    if (state.status !== "navigating" || state.activeTabId !== tabId) return;
    if (!tab.url || tab.url === "about:blank") return;

    if (changeInfo.status === "loading") {
      await injectMainWorldHook(tabId);
      return;
    }

    try {
      await injectAndBeginScan(tabId, state);
    } catch (err) {
      await enqueueStateTask(async () => {
        const current = await loadRunState();
        if (current.runId !== state.runId) return;
        const failed = await saveRunState({
          ...current,
          status: "failed",
          lastError: scrubSensitiveText(
            err instanceof Error ? err.message : "Failed to inject scripts"
          ),
        });
        await broadcastState(failed);
      });
    }
  })();
});

chrome.tabs.onRemoved.addListener((closedTabId) => {
  void handleTabClosedBlock(
    closedTabId,
    "The active Facebook tab was closed while extraction was running."
  );
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== HEARTBEAT_ALARM) return;
  void (async () => {
    const state = await enqueueStateTask(async () => loadRunState());
    if (state.status !== "running" && state.status !== "navigating") {
      await chrome.alarms.clear(HEARTBEAT_ALARM);
      return;
    }
    if (state.activeTabId !== null) {
      try {
        await chrome.tabs.get(state.activeTabId);
      } catch {
        await handleTabClosedBlock(state.activeTabId, "Target tab is no longer open.");
      }
    }
  })();
});

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  (async () => {
    if (message.type === "GET_RUN_STATE") {
      const state = await enqueueStateTask(async () => loadRunState());
      sendResponse({ ok: true, state });
      return;
    }

    if (message.type === "START_RUN") {
      await ensureMainWorldHookRegistered();
      const initial = await enqueueStateTask(async () => {
        const prev = await loadRunState();
        await stopActiveTabScan(prev.activeTabId);

        const now = new Date().toISOString();
        const authorizingAccount = scrubSensitiveText(
          message.payload.authorizingAccount ?? ""
        ).trim();
        const autoSkipPrivacy = message.payload.autoSkipPrivacy ?? true;
        const targetLedger = initTargetLedger(message.payload.targets, now);
        resetLiveBatchTracking(
          message.payload.runId,
          0,
          message.payload.targets[0]?.targetUrl ?? "",
          0
        );

        const nextState: PersistedRunState = {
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
          authorizingAccount,
          autoSkipPrivacy,
          targetLedger,
          currentTargetExtracted: 0,
          startedAt: now,
          activeTabId: prev.activeTabId,
        };
        // Persist runId cleanly before navigateToTarget checks tab URL so cooldowns stop without premature tabs.onUpdated triggers
        return saveRunState({
          ...nextState,
          status: nextState.targets.length > 0 ? "idle" : "completed",
        });
      });

      await navigateToTarget(initial);
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "TARGET_HEADER_SIGNALS") {
      await enqueueStateTask(async () => {
        const state = await loadRunState();
        if (state.runId !== message.payload.runId) return;
        const ledger = ensureTargetLedger(state);
        const updatedLedger = applyTargetHeaderSignals(ledger, message.payload.targetIndex, {
          reportedTotal: message.payload.reportedTotal,
          capNotice: message.payload.capNotice,
        });
        const updated = await saveRunState({ ...state, targetLedger: updatedLedger });
        await broadcastState(updated);
      });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "PACING_STATUS") {
      await enqueueStateTask(async () => {
        const state = await loadRunState();
        if (state.runId === message.payload.runId) {
          const updated = await saveRunState({ ...state, pacingNote: message.payload.note });
          await broadcastState(updated);
        }
      });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "PAUSE_RUN") {
      await enqueueStateTask(async () => {
        const state = await loadRunState();
        await stopActiveTabScan(state.activeTabId);
        const ledger = ensureTargetLedger(state);
        const finalExtracted = resolveTargetExtractedCount(state, ledger, state.targetIndex);
        const updatedLedger =
          state.runId && state.targets[state.targetIndex]
            ? applyTargetStatus(ledger, state.targetIndex, {
                status: "paused",
                extractedUnique: finalExtracted,
              })
            : ledger;
        const paused = await saveRunState({
          ...state,
          status: "paused",
          pacingNote: null,
          currentTargetExtracted: finalExtracted,
          targetLedger: updatedLedger,
        });
        await chrome.alarms.clear(HEARTBEAT_ALARM);
        await broadcastState(paused);
      });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "STOP_RUN") {
      await enqueueStateTask(async () => {
        const state = await loadRunState();
        await stopActiveTabScan(state.activeTabId);
        const ledger = ensureTargetLedger(state);
        const finalExtracted = resolveTargetExtractedCount(state, ledger, state.targetIndex);
        const currentEntry = ledger[state.targetIndex];
        const terminalStatus: TargetOutcomeStatus =
          currentEntry?.status === "running" ||
          currentEntry?.status === "paused" ||
          currentEntry?.status === "pending"
            ? "completed"
            : (currentEntry?.status ?? "completed");
        const updatedLedger =
          state.runId && currentEntry
            ? applyTargetStatus(ledger, state.targetIndex, {
                status: terminalStatus,
                extractedUnique: finalExtracted,
                finishedAt: currentEntry.finishedAt ?? new Date().toISOString(),
              })
            : ledger;
        const completed = await saveRunState({
          ...state,
          status: state.runId ? "completed" : "idle",
          pacingNote: null,
          offPanelQueuedCount: 0,
          blockReason: null,
          blockDetail: null,
          currentTargetExtracted: finalExtracted,
          targetLedger: updatedLedger,
        });
        await chrome.alarms.clear(HEARTBEAT_ALARM);
        await broadcastState(completed);
      });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "RESUME_RUN") {
      const resumeInfo = await enqueueStateTask(async () => {
        const state = await loadRunState();
        const shouldForceReload =
          state.blockReason === "privacy_restricted" || state.blockReason === "rate_limited";
        const cleared: PersistedRunState = {
          ...state,
          pacingNote: null,
          offPanelQueuedCount: 0,
        };
        return { state, shouldForceReload, cleared };
      });

      if (!resumeInfo.shouldForceReload && resumeInfo.state.activeTabId !== null) {
        try {
          await injectAndBeginScan(resumeInfo.state.activeTabId, resumeInfo.cleared);
          sendResponse({ ok: true });
          return;
        } catch {
          // Fall back to opening or reloading the current target URL
        }
      }
      await navigateToTarget(resumeInfo.cleared, { forceReload: resumeInfo.shouldForceReload });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "GATE_DETECTED") {
      const outcome = await enqueueStateTask(
        async (): Promise<{ ok: boolean; plan?: AdvancePlan }> => {
          const state = await loadRunState();
          if (state.runId !== message.payload.runId) {
            return { ok: false };
          }
          await stopActiveTabScan(state.activeTabId);

          const ledger = ensureTargetLedger(state);
          const finalExtracted = resolveTargetExtractedCount(
            state,
            ledger,
            state.targetIndex,
            message.payload.extractedOnTarget
          );
          const transition = resolveGateTransition({
            reason: message.payload.reason,
            privacyKind: message.payload.privacyKind ?? null,
            autoSkipPrivacy: state.autoSkipPrivacy ?? true,
            targetIndex: state.targetIndex,
            totalTargets: state.targets.length,
          });
          const now = new Date().toISOString();
          const cleanDetail = scrubSensitiveText(message.payload.detail);
          const updatedLedger = applyTargetStatus(ledger, state.targetIndex, {
            status: transition.targetStatus,
            extractedUnique: finalExtracted,
            blockReason: message.payload.reason,
            errorMessage: cleanDetail,
            finishedAt: transition.action === "skip_to_next" ? now : null,
          });

          if (transition.action === "skip_to_next") {
            return {
              ok: true,
              plan: await persistNextTargetOrComplete({
                state,
                updatedLedger,
                finalExtracted,
                cooldownPrefix: "Private profile skipped. Cooling down",
              }),
            };
          }

          const blocked = await saveRunState({
            ...state,
            status: "blocked",
            pacingNote: null,
            blockReason: message.payload.reason,
            blockDetail: cleanDetail,
            currentTargetExtracted: finalExtracted,
            targetLedger: updatedLedger,
          });
          await chrome.alarms.clear(HEARTBEAT_ALARM);
          await broadcastState(blocked);
          return { ok: true };
        }
      );

      if (outcome.plan && !outcome.plan.done) {
        await runCooldownAndAdvance(outcome.plan);
      }
      sendResponse({ ok: outcome.ok });
      return;
    }

    if (message.type === "SKIP_TARGET") {
      const plan = await enqueueStateTask(async (): Promise<AdvancePlan | null> => {
        const state = await loadRunState();
        if (!state.runId) return null;

        await stopActiveTabScan(state.activeTabId);
        const ledger = ensureTargetLedger(state);
        const finalExtracted = resolveTargetExtractedCount(state, ledger, state.targetIndex);
        const now = new Date().toISOString();
        const skipStatus: TargetOutcomeStatus =
          state.status === "failed" ||
          state.blockReason === "login_wall" ||
          state.blockReason === "checkpoint"
            ? "failed"
            : "skipped_privacy";
        const updatedLedger = applyTargetStatus(ledger, state.targetIndex, {
          status: skipStatus,
          extractedUnique: finalExtracted,
          finishedAt: now,
        });

        return persistNextTargetOrComplete({
          state,
          updatedLedger,
          finalExtracted,
          cooldownPrefix: "Skipped target. Cooling down",
        });
      });

      if (plan && !plan.done) {
        await runCooldownAndAdvance(plan);
      }
      sendResponse({ ok: Boolean(plan) });
      return;
    }

    if (message.type === "TARGET_EXHAUSTED") {
      const outcome = await enqueueStateTask(
        async (): Promise<{ ok: boolean; plan?: AdvancePlan }> => {
          const state = await loadRunState();
          if (state.runId !== message.payload.runId || state.status !== "running") {
            return { ok: false };
          }

          const ledger = ensureTargetLedger(state);
          const finalExtracted = resolveTargetExtractedCount(
            state,
            ledger,
            state.targetIndex,
            message.payload.extractedOnTarget
          );
          const now = new Date().toISOString();
          const updatedLedger = applyTargetStatus(ledger, state.targetIndex, {
            status: "completed",
            extractedUnique: finalExtracted,
            finishedAt: now,
          });

          return {
            ok: true,
            plan: await persistNextTargetOrComplete({
              state,
              updatedLedger,
              finalExtracted,
              cooldownPrefix: "Cooling down",
            }),
          };
        }
      );

      if (outcome.plan && !outcome.plan.done) {
        await runCooldownAndAdvance(outcome.plan);
      }
      sendResponse({ ok: outcome.ok });
      return;
    }

    if (message.type === "EXTRACTED_BATCH") {
      try {
        const contexts = await chrome.runtime.getContexts?.({});
        const hasOpenPanel = Array.isArray(contexts)
          ? contexts.some((c) => c.documentUrl?.includes("sidepanel"))
          : false;

        if (!hasOpenPanel) {
          await enqueueStateTask(async () => {
            await enqueuePendingBatch(message.payload.runId, message.payload.records);
            const state = await loadRunState();
            if (state.runId !== message.payload.runId) return;

            const nextQueued = (state.offPanelQueuedCount ?? 0) + message.payload.records.length;
            const matchedTargetIdx = state.targets.findIndex(
              (t) => t.targetUrl === message.payload.targetUrl
            );
            const targetIdx = matchedTargetIdx >= 0 ? matchedTargetIdx : state.targetIndex;
            const ledger = ensureTargetLedger(state);
            const currentEntry = ledger[targetIdx];
            const isCurrentTarget = targetIdx === state.targetIndex;
            const baseExtracted = isCurrentTarget
              ? Math.max(currentEntry?.extractedUnique ?? 0, state.currentTargetExtracted ?? 0)
              : (currentEntry?.extractedUnique ?? 0);
            const nextTargetExtracted = isCurrentTarget
              ? addLiveBatchCount(
                  state.runId,
                  targetIdx,
                  message.payload.targetUrl,
                  message.payload.records.length,
                  baseExtracted
                )
              : baseExtracted + message.payload.records.length;
            const updatedLedger = applyTargetExtractedCount(
              ledger,
              targetIdx,
              nextTargetExtracted
            );
            const nextCurrentTargetExtracted = isCurrentTarget
              ? nextTargetExtracted
              : (state.currentTargetExtracted ?? 0);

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
                currentTargetExtracted: nextCurrentTargetExtracted,
                targetLedger: applyTargetStatus(updatedLedger, state.targetIndex, {
                  status: "paused",
                  extractedUnique: nextCurrentTargetExtracted,
                  finishedAt: new Date().toISOString(),
                }),
                pacingNote: `Reached ${state.resultsLimit.toLocaleString()} limit while panel closed. Reopen panel to finalize chunks.`,
              });
              await chrome.alarms.clear(HEARTBEAT_ALARM);
              await broadcastState(pausedAtLimit);
            } else {
              await saveRunState({
                ...state,
                offPanelQueuedCount: nextQueued,
                currentTargetExtracted: nextCurrentTargetExtracted,
                targetLedger: updatedLedger,
              });
            }
          });
        } else if (liveBatchTracking && liveBatchTracking.runId === message.payload.runId) {
          if (liveBatchTracking.targetUrl === message.payload.targetUrl) {
            liveBatchTracking.count += message.payload.records.length;
          }
        } else {
          await enqueueStateTask(async () => {
            const state = await loadRunState();
            if (state.runId !== message.payload.runId) return;
            const targetUrl = state.targets[state.targetIndex]?.targetUrl ?? "";
            if (targetUrl === message.payload.targetUrl) {
              addLiveBatchCount(
                state.runId,
                state.targetIndex,
                targetUrl,
                message.payload.records.length,
                state.currentTargetExtracted ?? 0
              );
            }
          });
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
