import type { PersistedRunState } from "./messages";

const STORAGE_KEY = "fb_ext_active_run";

export function createInitialRunState(): PersistedRunState {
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
    scrollDelayMinMs: 1200,
    scrollDelayMaxMs: 2500,
    maxIdleScrolls: 4,
    startedAt: null,
    updatedAt: new Date().toISOString(),
    lastError: null,
  };
}

export async function loadRunState(): Promise<PersistedRunState> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const saved = result[STORAGE_KEY] as PersistedRunState | undefined;
  return saved ?? createInitialRunState();
}

export async function saveRunState(state: PersistedRunState): Promise<PersistedRunState> {
  const next: PersistedRunState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}
