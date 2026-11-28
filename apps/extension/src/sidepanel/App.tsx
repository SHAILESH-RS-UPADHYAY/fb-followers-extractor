import {
  ChunkManager,
  expandBulkInputs,
  getPacingConfig,
  serializeRecordsToCsv,
  serializeRecordsToJson,
  type FollowerChunk,
  type FollowerRecord,
  type FollowSelection,
  type PacingMode,
} from "@fb-extractor/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClockCounterClockwise, Play, Rows } from "@phosphor-icons/react";
import type { ExtensionMessage, PersistedRunState } from "../shared/messages";
import { createInitialRunState } from "../shared/run-state";
import {
  deleteRunAndChunks,
  listChunksForRun,
  listRunSummaries,
  saveChunkForRun,
  upsertRunSummary,
  type StoredChunkRecord,
  type StoredRunSummary,
} from "./db/chunk-store";
import { ChunkStreamPanel } from "./components/ChunkStreamPanel";
import { GateAlertBanner } from "./components/GateAlertBanner";
import { LiveProgressPanel } from "./components/LiveProgressPanel";
import { RowPreviewModal } from "./components/RowPreviewModal";
import { RunHistoryPanel } from "./components/RunHistoryPanel";
import { UrlInputPanel } from "./components/UrlInputPanel";

type ActiveTab = "extract" | "chunks" | "runs";

const PENDING_BATCHES_KEY = "fb_ext_pending_batches";

function BrandLedgerMark() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="24" height="24" rx="5" fill="#18181B" />
      <rect x="5" y="6.5" width="14" height="2.4" rx="1.2" fill="#F7F6F3" />
      <rect x="5" y="10.8" width="11" height="2.4" rx="1.2" fill="#F7F6F3" />
      <rect x="5" y="15.1" width="8" height="2.4" rx="1.2" fill="#F7F6F3" />
      <circle cx="17.2" cy="16.3" r="1.8" fill="#C2410C" />
    </svg>
  );
}

function triggerBrowserDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const blobUrl = URL.createObjectURL(blob);

  if (typeof chrome !== "undefined" && chrome.downloads?.download) {
    void chrome.downloads
      .download({
        url: blobUrl,
        filename,
        saveAs: false,
      })
      .catch(() => {
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = filename;
        a.click();
      })
      .finally(() => {
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      });
    return;
  }

  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("extract");
  const [rawInput, setRawInput] = useState("");
  const [followSelection, setFollowSelection] = useState<FollowSelection>("followers");
  const [pacingMode, setPacingMode] = useState<PacingMode>("gentle");
  const [chunkSize, setChunkSize] = useState(500);
  const [resultsLimit, setResultsLimit] = useState(0);
  const [flatJson, setFlatJson] = useState(false);

  const [runState, setRunState] = useState<PersistedRunState>(() => createInitialRunState());
  const [viewedRunId, setViewedRunId] = useState<string | null>(null);
  const [chunks, setChunks] = useState<StoredChunkRecord[]>([]);
  const [runs, setRuns] = useState<StoredRunSummary[]>([]);
  const [previewChunk, setPreviewChunk] = useState<StoredChunkRecord | null>(null);
  const [totalExtracted, setTotalExtracted] = useState(0);
  const [bufferedCount, setBufferedCount] = useState(0);

  const chunkManagerRef = useRef<ChunkManager | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const runMetaRef = useRef<StoredRunSummary | null>(null);
  const ingestQueueRef = useRef<Promise<void>>(Promise.resolve());

  const parsed = useMemo(
    () => expandBulkInputs(rawInput, followSelection),
    [rawInput, followSelection]
  );

  const refreshHistory = useCallback(async () => {
    try {
      const list = await listRunSummaries();
      setRuns(list);
    } catch {
      // Ignore IndexedDB availability issues in constrained preview sandboxes
    }
  }, []);

  const syncRunSummaryCounts = useCallback(
    async (extra?: Partial<StoredRunSummary>) => {
      const base = runMetaRef.current;
      const manager = chunkManagerRef.current;
      if (!base || !manager) return;

      const stats = manager.getStats();
      const updated: StoredRunSummary = {
        ...base,
        ...extra,
        updatedAt: new Date().toISOString(),
        totalRecords: stats.totalAccepted,
        totalChunks: stats.chunksEmitted,
      };
      runMetaRef.current = updated;
      await upsertRunSummary(updated);
      await refreshHistory();
    },
    [refreshHistory]
  );

  const attachChunkManager = useCallback(
    async (
      runId: string,
      opts: {
        chunkSize: number;
        resultsLimit: number;
        seedKeys?: string[];
        initialChunkIndex?: number;
        sourceUrl: string;
      }
    ) => {
      activeRunIdRef.current = runId;
      const manager = new ChunkManager({
        chunkSize: opts.chunkSize,
        resultsLimit: opts.resultsLimit,
        seedKeys: opts.seedKeys,
        initialChunkIndex: opts.initialChunkIndex,
        onChunkReady: async (chunk: FollowerChunk) => {
          const saved = await saveChunkForRun(runId, chunk, opts.sourceUrl);
          setChunks((prev) => {
            const exists = prev.some((c) => c.id === saved.id);
            return exists ? prev.map((c) => (c.id === saved.id ? saved : c)) : [...prev, saved];
          });
          await syncRunSummaryCounts();
        },
      });
      chunkManagerRef.current = manager;
      setTotalExtracted(opts.seedKeys ? Math.floor(opts.seedKeys.length / 2) : 0);
      setBufferedCount(0);
      return manager;
    },
    [syncRunSummaryCounts]
  );

  const flushActiveBuffer = useCallback(async () => {
    const manager = chunkManagerRef.current;
    if (!manager) return;
    await manager.flush();
    const stats = manager.getStats();
    setTotalExtracted(stats.totalAccepted);
    setBufferedCount(stats.bufferedCount);
    await syncRunSummaryCounts();
  }, [syncRunSummaryCounts]);

  const ingestRecords = useCallback(
    (runId: string, records: FollowerRecord[]) => {
      ingestQueueRef.current = ingestQueueRef.current.then(async () => {
        if (!activeRunIdRef.current || activeRunIdRef.current !== runId) return;
        const manager = chunkManagerRef.current;
        if (!manager) return;

        const res = await manager.addBatch(records);
        const stats = manager.getStats();
        setTotalExtracted(stats.totalAccepted);
        setBufferedCount(stats.bufferedCount);

        if (res.limitReached) {
          await manager.flush();
          const postFlush = manager.getStats();
          setBufferedCount(postFlush.bufferedCount);
          await syncRunSummaryCounts({ status: "completed" });
          if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
            void chrome.runtime.sendMessage({ type: "STOP_RUN" } satisfies ExtensionMessage);
          }
        }
      });
      return ingestQueueRef.current;
    },
    [syncRunSummaryCounts]
  );

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      await refreshHistory();
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;

      const res = (await chrome.runtime.sendMessage({
        type: "GET_RUN_STATE",
      } satisfies ExtensionMessage)) as { ok?: boolean; state?: PersistedRunState } | undefined;

      if (cancelled || !res?.state) return;
      const persisted = res.state;
      setRunState(persisted);

      if (persisted.runId) {
        setViewedRunId(persisted.runId);
        const storedChunks = await listChunksForRun(persisted.runId);
        if (cancelled) return;
        setChunks(storedChunks);

        const seedKeys = storedChunks.flatMap((c) =>
          c.records.flatMap((r) => [r.profileId, r.url])
        );
        const maxIdx = storedChunks.reduce((m, c) => Math.max(m, c.chunkIndex), 0);
        const savedRun: StoredRunSummary = {
          runId: persisted.runId,
          createdAt: persisted.startedAt ?? persisted.updatedAt,
          updatedAt: persisted.updatedAt,
          status: persisted.status,
          followSelection: persisted.targets[0]?.followType ?? "followers",
          targets: persisted.targets,
          chunkSize: persisted.chunkSize,
          resultsLimit: persisted.resultsLimit,
          totalRecords: storedChunks.reduce((s, c) => s + c.records.length, 0),
          totalChunks: storedChunks.length,
          blockReason: persisted.blockReason,
          blockDetail: persisted.blockDetail,
        };
        runMetaRef.current = savedRun;

        const manager = await attachChunkManager(persisted.runId, {
          chunkSize: persisted.chunkSize,
          resultsLimit: persisted.resultsLimit,
          seedKeys,
          initialChunkIndex: maxIdx + 1,
          sourceUrl: persisted.targets[0]?.targetUrl ?? "",
        });
        setTotalExtracted(savedRun.totalRecords);

        const pendingRes = await chrome.storage.local.get(PENDING_BATCHES_KEY);
        const pending = pendingRes[PENDING_BATCHES_KEY] as
          | Array<{ runId: string; records: FollowerRecord[] }>
          | undefined;
        if (Array.isArray(pending) && pending.length > 0) {
          await chrome.storage.local.remove(PENDING_BATCHES_KEY);
          for (const item of pending) {
            if (item.runId === persisted.runId) {
              await manager.addBatch(item.records);
            }
          }
          const stats = manager.getStats();
          setTotalExtracted(savedRun.totalRecords + stats.totalAccepted);
          setBufferedCount(stats.bufferedCount);
        }
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [attachChunkManager, refreshHistory]);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return;

    const listener = (message: ExtensionMessage) => {
      if (message.type === "EXTRACTED_BATCH") {
        void ingestRecords(message.payload.runId, message.payload.records);
      } else if (message.type === "RUN_STATE_UPDATED") {
        const next = message.payload;
        setRunState(next);
        if (
          next.status === "paused" ||
          next.status === "blocked" ||
          next.status === "completed" ||
          next.status === "failed"
        ) {
          void flushActiveBuffer().then(() =>
            syncRunSummaryCounts({
              status: next.status,
              blockReason: next.blockReason,
              blockDetail: next.blockDetail,
            })
          );
        }
      }
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [flushActiveBuffer, ingestRecords, syncRunSummaryCounts]);

  const handleUseCurrentTab = async () => {
    if (typeof chrome === "undefined" || !chrome.tabs?.query) return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) {
      setRawInput(tab.url);
    }
  };

  const handleStartRun = async () => {
    if (parsed.valid.length === 0) return;

    const runId = `run_${Date.now()}`;
    const now = new Date().toISOString();
    const summary: StoredRunSummary = {
      runId,
      createdAt: now,
      updatedAt: now,
      status: "navigating",
      followSelection,
      targets: parsed.valid,
      chunkSize,
      resultsLimit,
      totalRecords: 0,
      totalChunks: 0,
      blockReason: null,
      blockDetail: null,
    };

    runMetaRef.current = summary;
    setViewedRunId(runId);
    setChunks([]);
    await upsertRunSummary(summary);
    await refreshHistory();

    await attachChunkManager(runId, {
      chunkSize,
      resultsLimit,
      sourceUrl: parsed.valid[0]?.targetUrl ?? "",
    });

    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      const pacing = getPacingConfig(pacingMode);
      await chrome.runtime.sendMessage({
        type: "START_RUN",
        payload: {
          runId,
          targets: parsed.valid,
          chunkSize,
          resultsLimit,
          pacingMode: pacing.mode,
          scrollDelayMinMs: pacing.scrollDelayMinMs,
          scrollDelayMaxMs: pacing.scrollDelayMaxMs,
          restEveryRecords: pacing.restEveryRecords,
          restDurationMs: pacing.restDurationMs,
          interTargetDelayMs: pacing.interTargetDelayMs,
          maxIdleScrolls: 8,
        },
      } satisfies ExtensionMessage);
    }
  };

  const sendControl = (type: "PAUSE_RUN" | "RESUME_RUN" | "STOP_RUN") => {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      void chrome.runtime.sendMessage({ type } satisfies ExtensionMessage);
    }
  };

  const handleDownloadChunkJson = (chunk: StoredChunkRecord) => {
    const json = serializeRecordsToJson(
      chunk.records,
      {
        runId: chunk.runId,
        source: chunk.sourceUrl,
        followType: chunk.records[0]?.followType ?? "followers",
        chunkIndex: chunk.chunkIndex,
        itemCount: chunk.records.length,
        extractedAt: chunk.createdAt,
      },
      { flat: flatJson }
    );
    triggerBrowserDownload(
      `fb_chunk_${String(chunk.chunkIndex).padStart(3, "0")}.json`,
      json,
      "application/json"
    );
  };

  const handleDownloadChunkCsv = (chunk: StoredChunkRecord) => {
    const csv = serializeRecordsToCsv(chunk.records);
    triggerBrowserDownload(
      `fb_chunk_${String(chunk.chunkIndex).padStart(3, "0")}.csv`,
      csv,
      "text/csv"
    );
  };

  const handleDownloadMergedJson = () => {
    const allRecords = chunks.flatMap((c) => c.records);
    const json = serializeRecordsToJson(
      allRecords,
      {
        runId: viewedRunId ?? "run",
        source: chunks[0]?.sourceUrl ?? "",
        followType: allRecords[0]?.followType ?? "followers",
        chunkIndex: 0,
        itemCount: allRecords.length,
        extractedAt: new Date().toISOString(),
      },
      { flat: flatJson }
    );
    triggerBrowserDownload(`fb_followers_merged_${allRecords.length}.json`, json, "application/json");
  };

  const handleDownloadMergedCsv = () => {
    const allRecords = chunks.flatMap((c) => c.records);
    const csv = serializeRecordsToCsv(allRecords);
    triggerBrowserDownload(`fb_followers_merged_${allRecords.length}.csv`, csv, "text/csv");
  };

  const handleSelectHistoricalRun = async (run: StoredRunSummary) => {
    setViewedRunId(run.runId);
    const loaded = await listChunksForRun(run.runId);
    setChunks(loaded);
    setActiveTab("chunks");
  };

  const handleDeleteHistoricalRun = async (runId: string) => {
    await deleteRunAndChunks(runId);
    if (viewedRunId === runId) {
      setViewedRunId(null);
      setChunks([]);
    }
    await refreshHistory();
  };

  const isBusy = runState.status === "navigating" || runState.status === "running";

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col bg-[#F7F6F3] text-[#161614]">
      <header className="sticky top-0 z-20 border-b border-[#E5E4DE] bg-white px-4 pt-3">
        <div className="flex items-center justify-between gap-2 pb-2.5">
          <div className="flex items-center gap-2.5">
            <BrandLedgerMark />
            <div className="flex flex-col">
              <h1 className="text-sm font-bold tracking-tight text-[#161614]">
                Audience Ledger
              </h1>
              <span className="font-mono text-[10px] font-medium text-[#787770]">
                LOCAL EXTRACTOR · ZERO TOKENS
              </span>
            </div>
          </div>

          {chunks.length > 0 && (
            <span className="rounded-md border border-[#E5E4DE] bg-[#F7F6F3] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#161614] tabular-nums">
              {chunks.length} {chunks.length === 1 ? "chunk" : "chunks"}
            </span>
          )}
        </div>

        <nav aria-label="Workspace tabs" className="grid grid-cols-3 gap-2">
          {(
            [
              { id: "extract", label: "Extract", Icon: Play },
              { id: "chunks", label: `Chunks (${chunks.length})`, Icon: Rows },
              { id: "runs", label: `History (${runs.length})`, Icon: ClockCounterClockwise },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 border-b-2 px-2 text-xs font-semibold transition-colors ${
                  active
                    ? "border-[#18181B] text-[#161614]"
                    : "border-transparent text-[#787770] hover:text-[#161614]"
                }`}
              >
                <Icon weight={active ? "fill" : "regular"} className="size-3.5" />
                {label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex flex-1 flex-col gap-3 p-3.5">
        {activeTab === "extract" && (
          <>
            {runState.status === "blocked" && runState.blockReason && (
              <GateAlertBanner
                reason={runState.blockReason}
                detail={runState.blockDetail}
                onResume={() => sendControl("RESUME_RUN")}
              />
            )}

            {runState.runId && (
              <LiveProgressPanel
                runState={runState}
                totalExtracted={totalExtracted}
                bufferedCount={bufferedCount}
                chunksReady={chunks.length}
                onPause={() => sendControl("PAUSE_RUN")}
                onResume={() => sendControl("RESUME_RUN")}
                onStop={() => sendControl("STOP_RUN")}
                onOpenChunks={() => setActiveTab("chunks")}
              />
            )}

            <UrlInputPanel
              rawInput={rawInput}
              onRawInputChange={setRawInput}
              followSelection={followSelection}
              onFollowSelectionChange={setFollowSelection}
              pacingMode={pacingMode}
              onPacingModeChange={setPacingMode}
              chunkSize={chunkSize}
              onChunkSizeChange={setChunkSize}
              resultsLimit={resultsLimit}
              onResultsLimitChange={setResultsLimit}
              flatJson={flatJson}
              onFlatJsonChange={setFlatJson}
              parsedValid={parsed.valid}
              parsedInvalid={parsed.invalid}
              isBusy={isBusy}
              onUseCurrentTab={() => void handleUseCurrentTab()}
              onStartRun={() => void handleStartRun()}
            />
          </>
        )}

        {activeTab === "chunks" && (
          <ChunkStreamPanel
            chunks={chunks}
            bufferedCount={bufferedCount}
            onDownloadChunkJson={handleDownloadChunkJson}
            onDownloadChunkCsv={handleDownloadChunkCsv}
            onPreviewChunk={setPreviewChunk}
            onDownloadMergedJson={handleDownloadMergedJson}
            onDownloadMergedCsv={handleDownloadMergedCsv}
            onFlushBuffer={() => void flushActiveBuffer()}
          />
        )}

        {activeTab === "runs" && (
          <RunHistoryPanel
            runs={runs}
            activeRunId={viewedRunId}
            onSelectRun={(run) => void handleSelectHistoricalRun(run)}
            onDeleteRun={(id) => void handleDeleteHistoricalRun(id)}
          />
        )}
      </main>

      <RowPreviewModal chunk={previewChunk} onClose={() => setPreviewChunk(null)} />
    </div>
  );
}
