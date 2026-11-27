import type {
  BlockReason,
  FollowerChunk,
  FollowerRecord,
  FollowSelection,
  NormalizedTarget,
  RunStatus,
} from "@fb-extractor/core";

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

const DB_NAME = "fb_followers_extractor_db";
const DB_VERSION = 1;
const RUNS_STORE = "runs";
const CHUNKS_STORE = "chunks";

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

export async function upsertRunSummary(run: StoredRunSummary): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(RUNS_STORE, "readwrite");
    await wrapRequest(tx.objectStore(RUNS_STORE).put(run));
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
    await wrapRequest(tx.objectStore(CHUNKS_STORE).put(record));
    return record;
  } finally {
    db.close();
  }
}

export async function listChunksForRun(runId: string): Promise<StoredChunkRecord[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(CHUNKS_STORE, "readonly");
    const index = tx.objectStore(CHUNKS_STORE).index("by_runId");
    const rows = (await wrapRequest(index.getAll(runId))) as StoredChunkRecord[];
    return rows.sort((a, b) => a.chunkIndex - b.chunkIndex);
  } finally {
    db.close();
  }
}

export async function deleteRunAndChunks(runId: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([RUNS_STORE, CHUNKS_STORE], "readwrite");
    tx.objectStore(RUNS_STORE).delete(runId);
    const index = tx.objectStore(CHUNKS_STORE).index("by_runId");
    const keys = await wrapRequest(index.getAllKeys(runId));
    const chunksStore = tx.objectStore(CHUNKS_STORE);
    for (const key of keys) {
      chunksStore.delete(key);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed deleting run"));
    });
  } finally {
    db.close();
  }
}
