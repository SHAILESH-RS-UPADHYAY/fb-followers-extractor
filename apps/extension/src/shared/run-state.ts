import { getPacingConfig } from "@fb-extractor/core";
import type { PersistedRunState } from "./messages";

const STORAGE_KEY = "fb_ext_active_run";

export function createInitialRunState(): PersistedRunState {
  const gentle = getPacingConfig("gentle");
  return {
    runId: null,
    status: "idle",
    blockReason: null,
    blockDetail: null,
    activeTabId: null,
    targets: [],
    targetIndex: 0,
    chunkSize: 500,
    resultsLimit: 0,
    pacingMode: gentle.mode,
    scrollDelayMinMs: gentle.scrollDelayMinMs,
    scrollDelayMaxMs: gentle.scrollDelayMaxMs,
    restEveryRecords: gentle.restEveryRecords,
    restDurationMs: gentle.restDurationMs,
    interTargetDelayMs: gentle.interTargetDelayMs,
    pacingNote: null,
    maxIdleScrolls: 8,
    offPanelQueuedCount: 0,
    authorizingAccount: "",
    autoSkipPrivacy: true,
    targetLedger: [],
    currentTargetExtracted: 0,
    cooldownToken: null,
    startedAt: null,
    updatedAt: new Date().toISOString(),
    lastError: null,
  };
}

export async function loadRunState(): Promise<PersistedRunState> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const saved = result[STORAGE_KEY] as PersistedRunState | undefined;
  return saved ? { ...createInitialRunState(), ...saved } : createInitialRunState();
}

export async function saveRunState(state: PersistedRunState): Promise<PersistedRunState> {
  const next: PersistedRunState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}
