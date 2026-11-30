import type {
  BlockReason,
  FollowerChunk,
  FollowerRecord,
  FollowSelection,
  NormalizedTarget,
  RunStatus,
  TargetLedgerEntry,
} from "@fb-extractor/core";

export interface ImportedMetaSourceMeta {
  sourceLabel: string;
  authorizingAccount: string;
  targetUrl: string;
  collectedAt: string;
}

export interface StoredRunSummary {
  runId: string;
  createdAt: string;
  updatedAt: string;
  status: RunStatus;
  followSelection: FollowSelection;
  targets: NormalizedTarget[];
  chunkSize: number;
  resultsLimit: number;
  totalRecords: number;
  totalChunks: number;
  blockReason: BlockReason | null;
  blockDetail: string | null;
  authorizingAccount?: string;
  targetLedger?: TargetLedgerEntry[];
  importedSourcesCount?: number;
  importedMetaSources?: ImportedMetaSourceMeta[];
}

export interface StoredChunkRecord {
  id: string;
  runId: string;
  chunkIndex: number;
  sourceUrl: string;
  createdAt: string;
  byteEstimate: number;
  records: FollowerRecord[];
}

export interface StoredChunkMeta {
  id: string;
  runId: string;
  chunkIndex: number;
  sourceUrl: string;
  createdAt: string;
  byteEstimate: number;
  recordCount: number;
}

interface PendingBatchRecord {
  id?: number;
  runId: string;
  records: FollowerRecord[];
}

const DB_NAME = "fb_followers_extractor_db";
const DB_VERSION = 2;
const RUNS_STORE = "runs";
const CHUNKS_STORE = "chunks";
const PENDING_BATCHES_STORE = "pending_batches";

export function toChunkMeta(chunk: StoredChunkRecord): StoredChunkMeta {
  return {
    id: chunk.id,
    runId: chunk.runId,
    chunkIndex: chunk.chunkIndex,
    sourceUrl: chunk.sourceUrl,
    createdAt: chunk.createdAt,
    byteEstimate: chunk.byteEstimate,
    recordCount: chunk.records.length,
  };
}

function parseChunkIndexFromKey(key: IDBValidKey): number {
  const str = String(key);
  const idx = str.lastIndexOf(":");
  if (idx < 0) return Number.MAX_SAFE_INTEGER;
  const parsed = Number.parseInt(str.slice(idx + 1), 10);
  return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RUNS_STORE)) {
        db.createObjectStore(RUNS_STORE, { keyPath: "runId" });
      }
      if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
        const chunkStore = db.createObjectStore(CHUNKS_STORE, { keyPath: "id" });
        chunkStore.createIndex("by_runId", "runId", { unique: false });
      }
      if (!db.objectStoreNames.contains(PENDING_BATCHES_STORE)) {
        const pendingStore = db.createObjectStore(PENDING_BATCHES_STORE, {
          keyPath: "id",
          autoIncrement: true,
        });
        pendingStore.createIndex("by_runId", "runId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Failed to open IndexedDB"));
  });
}

function wrapRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function waitTransaction(tx: IDBTransaction, fallbackMessage: string): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(fallbackMessage));
    tx.onabort = () => reject(tx.error ?? new Error(fallbackMessage));
  });
}

export async function upsertRunSummary(run: StoredRunSummary): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(RUNS_STORE, "readwrite");
    tx.objectStore(RUNS_STORE).put(run);
    await waitTransaction(tx, "Failed to save run summary");
  } finally {
    db.close();
  }
}

export async function getRunSummary(runId: string): Promise<StoredRunSummary | null> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(RUNS_STORE, "readonly");
    const result = await wrapRequest(tx.objectStore(RUNS_STORE).get(runId));
    return (result as StoredRunSummary | undefined) ?? null;
  } finally {
    db.close();
  }
}

export async function listRunSummaries(): Promise<StoredRunSummary[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(RUNS_STORE, "readonly");
    const all = (await wrapRequest(tx.objectStore(RUNS_STORE).getAll())) as StoredRunSummary[];
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } finally {
    db.close();
  }
}

export async function saveChunkForRun(
  runId: string,
  chunk: FollowerChunk,
  sourceUrl: string
): Promise<StoredChunkRecord> {
  const record: StoredChunkRecord = {
    id: `${runId}:${chunk.chunkIndex}`,
    runId,
    chunkIndex: chunk.chunkIndex,
    sourceUrl,
    createdAt: chunk.createdAt,
    byteEstimate: chunk.byteEstimate,
    records: chunk.records,
  };
  const db = await openDatabase();
  try {
    const tx = db.transaction(CHUNKS_STORE, "readwrite");
    tx.objectStore(CHUNKS_STORE).put(record);
    await waitTransaction(tx, "Failed to save extracted chunk to IndexedDB");
    return record;
  } finally {
    db.close();
  }
}

export async function getChunkById(chunkId: string): Promise<StoredChunkRecord | null> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(CHUNKS_STORE, "readonly");
    const row = (await wrapRequest(tx.objectStore(CHUNKS_STORE).get(chunkId))) as
      | StoredChunkRecord
      | undefined;
    return row ?? null;
  } finally {
    db.close();
  }
}

/**
 * Streams persisted chunks for a run one-by-one in ascending `chunkIndex` order
 * so large multi-hundred-thousand-row runs never load all records into memory at once.
 */
export async function streamChunksForRun(
  runId: string,
  onChunk: (chunk: StoredChunkRecord) => void | Promise<void>
): Promise<void> {
  const db = await openDatabase();
  try {
    const keyTx = db.transaction(CHUNKS_STORE, "readonly");
    const keys = await wrapRequest(keyTx.objectStore(CHUNKS_STORE).index("by_runId").getAllKeys(runId));
    keys.sort((a, b) => parseChunkIndexFromKey(a) - parseChunkIndexFromKey(b));

    for (const key of keys) {
      const readTx = db.transaction(CHUNKS_STORE, "readonly");
      const chunk = (await wrapRequest(readTx.objectStore(CHUNKS_STORE).get(key))) as
        | StoredChunkRecord
        | undefined;
      if (chunk) {
        await onChunk(chunk);
      }
    }
  } finally {
    db.close();
  }
}

export async function listChunksForRun(runId: string): Promise<StoredChunkRecord[]> {
  const chunks: StoredChunkRecord[] = [];
  await streamChunksForRun(runId, (chunk) => {
    chunks.push(chunk);
  });
  return chunks;
}

export async function enqueuePendingBatch(
  runId: string,
  records: FollowerRecord[]
): Promise<void> {
  if (records.length === 0) return;
  const db = await openDatabase();
  try {
    const tx = db.transaction(PENDING_BATCHES_STORE, "readwrite");
    tx.objectStore(PENDING_BATCHES_STORE).add({ runId, records } satisfies PendingBatchRecord);
    await waitTransaction(tx, "Failed to persist off-panel batch");
  } finally {
    db.close();
  }
}

/**
 * Drains off-panel batches queued in IndexedDB one record entry at a time via primary keys
 * so reopening the Side Panel after background extraction never blows memory or storage quotas.
 */
export async function drainPendingBatches(
  runId: string,
  onBatch: (records: FollowerRecord[]) => void | Promise<void>
): Promise<number> {
  const db = await openDatabase();
  let drainedRecords = 0;
  try {
    const keyTx = db.transaction(PENDING_BATCHES_STORE, "readonly");
    const keys = await wrapRequest(
      keyTx.objectStore(PENDING_BATCHES_STORE).index("by_runId").getAllKeys(runId)
    );

    for (const key of keys) {
      const readTx = db.transaction(PENDING_BATCHES_STORE, "readonly");
      const entry = (await wrapRequest(readTx.objectStore(PENDING_BATCHES_STORE).get(key))) as
        | PendingBatchRecord
        | undefined;
      if (entry?.records?.length) {
        await onBatch(entry.records);
        drainedRecords += entry.records.length;
      }
      const delTx = db.transaction(PENDING_BATCHES_STORE, "readwrite");
      delTx.objectStore(PENDING_BATCHES_STORE).delete(key);
      await waitTransaction(delTx, "Failed clearing drained pending batch");
    }
  } finally {
    db.close();
  }
  return drainedRecords;
}

export async function deleteRunAndChunks(runId: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([RUNS_STORE, CHUNKS_STORE, PENDING_BATCHES_STORE], "readwrite");
    tx.objectStore(RUNS_STORE).delete(runId);

    const chunkKeys = await wrapRequest(
      tx.objectStore(CHUNKS_STORE).index("by_runId").getAllKeys(runId)
    );
    const chunksStore = tx.objectStore(CHUNKS_STORE);
    for (const key of chunkKeys) {
      chunksStore.delete(key);
    }

    const pendingKeys = await wrapRequest(
      tx.objectStore(PENDING_BATCHES_STORE).index("by_runId").getAllKeys(runId)
    );
    const pendingStore = tx.objectStore(PENDING_BATCHES_STORE);
    for (const key of pendingKeys) {
      pendingStore.delete(key);
    }

    await waitTransaction(tx, "Failed deleting run");
  } finally {
    db.close();
  }
}
