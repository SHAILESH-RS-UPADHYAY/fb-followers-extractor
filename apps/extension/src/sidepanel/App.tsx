import {
  AudiencePipeline,
  buildBatchCoverageReport,
  ChunkManager,
  expandBulkInputs,
  formatCoverageReportMarkdown,
  getPacingConfig,
  parseMetaDyiExport,
  scrubSensitiveText,
  serializeAuditedCsvHeader,
  serializeAuditedCsvRows,
  serializeCanonicalJsonStreamChunk,
  serializeCanonicalJsonStreamHead,
  serializeCanonicalJsonStreamTail,
  serializeCoverageReportCsv,
  serializeCsvHeader,
  serializeCsvRows,
  serializeJsonStreamChunk,
  serializeJsonStreamHead,
  serializeJsonStreamTail,
  serializeRecordsToCsv,
  serializeRecordsToJson,
  type BatchCoverageReport,
  type FollowerChunk,
  type FollowerRecord,
  type FollowSelection,
  type FollowType,
  type PacingMode,
  type ProvenanceEntry,
  type TargetLedgerEntry,
} from "@fb-extractor/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClockCounterClockwise, Play, Rows, Warning } from "@phosphor-icons/react";
import type { ExtensionMessage, PersistedRunState } from "../shared/messages";
import { createInitialRunState } from "../shared/run-state";
import { initTargetLedger } from "../shared/target-ledger";
import {
  deleteRunAndChunks,
  drainPendingBatches,
  getChunkById,
  getRunSummary,
  listRunSummaries,
  saveChunkForRun,
  streamChunksForRun,
  toChunkMeta,
  upsertRunSummary,
  type ImportedMetaSourceMeta,
  type StoredChunkMeta,
  type StoredChunkRecord,
  type StoredRunSummary,
} from "./db/chunk-store";
import { ChunkStreamPanel, type MergedExportKind } from "./components/ChunkStreamPanel";
import { CoverageSummaryCard } from "./components/CoverageSummaryCard";
import { GateAlertBanner } from "./components/GateAlertBanner";
import { LiveProgressPanel } from "./components/LiveProgressPanel";
import { RowPreviewModal } from "./components/RowPreviewModal";
import { RunHistoryPanel } from "./components/RunHistoryPanel";
import { UrlInputPanel } from "./components/UrlInputPanel";

type ActiveTab = "extract" | "chunks" | "runs";

const LEGACY_PENDING_BATCHES_KEY = "fb_ext_pending_batches";
const STREAM_SLICE_SIZE = 2000;

function normalizeUrlKey(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

function mergeTargetLedgers(
  primary: ReadonlyArray<TargetLedgerEntry>,
  extra: ReadonlyArray<TargetLedgerEntry>,
  uniqueCountsByUrl: Readonly<Record<string, number>>
): TargetLedgerEntry[] {
  const combined: TargetLedgerEntry[] = [];
  const seenUrls = new Set<string>();

  for (const entry of [...primary, ...extra]) {
    const key = normalizeUrlKey(entry.targetUrl);
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);

    const uniqueCount = uniqueCountsByUrl[key];
    const nextNewUnique = uniqueCount !== undefined ? uniqueCount : entry.newUniqueContributed;
    const nextExtracted = Math.max(entry.extractedUnique, nextNewUnique);
    const nextCoverage =
      entry.reportedTotal !== null && entry.reportedTotal > 0
        ? Math.min(100, Number(((nextExtracted / entry.reportedTotal) * 100).toFixed(2)))
        : entry.coveragePercent;

    combined.push({
      ...entry,
      extractedUnique: nextExtracted,
      newUniqueContributed: nextNewUnique,
      coveragePercent: nextCoverage,
    });
  }

  return combined;
}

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

function triggerBrowserBlobDownload(filename: string, blob: Blob): void {
  const blobUrl = URL.createObjectURL(blob);

  if (typeof chrome !== "undefined" && chrome.downloads?.download) {
    let trackedId: number | undefined;
    let revoked = false;
    const cleanup = () => {
      if (revoked) return;
      revoked = true;
      URL.revokeObjectURL(blobUrl);
    };

    const fallbackTimer = setTimeout(cleanup, 10 * 60_000);
    const hasChangedApi = Boolean(chrome.downloads.onChanged?.addListener);
    const handleChanged = (delta: chrome.downloads.DownloadDelta) => {
      if (trackedId === undefined || delta.id !== trackedId) return;
      if (delta.state?.current === "complete" || delta.state?.current === "interrupted") {
        clearTimeout(fallbackTimer);
        chrome.downloads.onChanged.removeListener(handleChanged);
        cleanup();
      }
    };

    if (hasChangedApi) {
      chrome.downloads.onChanged.addListener(handleChanged);
    }

    void chrome.downloads
      .download({
        url: blobUrl,
        filename,
        saveAs: false,
      })
      .then((downloadId) => {
        trackedId = downloadId;
        if (!hasChangedApi) {
          clearTimeout(fallbackTimer);
          setTimeout(cleanup, 60_000);
        }
      })
      .catch(() => {
        if (hasChangedApi) {
          chrome.downloads.onChanged.removeListener(handleChanged);
        }
        clearTimeout(fallbackTimer);
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = filename;
        a.click();
        setTimeout(cleanup, 60_000);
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
  const [authorizingAccount, setAuthorizingAccount] = useState("");
  const [autoSkipPrivacy, setAutoSkipPrivacy] = useState(true);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const [runState, setRunState] = useState<PersistedRunState>(() => createInitialRunState());
  const [viewedRunId, setViewedRunId] = useState<string | null>(null);
  const [chunkMetas, setChunkMetas] = useState<StoredChunkMeta[]>([]);
  const [runs, setRuns] = useState<StoredRunSummary[]>([]);
  const [previewChunk, setPreviewChunk] = useState<StoredChunkRecord | null>(null);
  const [totalExtracted, setTotalExtracted] = useState(0);
  const [bufferedCount, setBufferedCount] = useState(0);
  const [sourceCountsByUrl, setSourceCountsByUrl] = useState<Record<string, number>>({});
  const [extraLedgerByRun, setExtraLedgerByRun] = useState<Record<string, TargetLedgerEntry[]>>({});
  const [isExportingMerged, setIsExportingMerged] = useState<MergedExportKind | null>(null);
  const [isExportingCoverage, setIsExportingCoverage] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);

  const chunkManagerRef = useRef<ChunkManager | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const viewedRunIdRef = useRef<string | null>(null);
  const runMetaRef = useRef<StoredRunSummary | null>(null);
  const sourceCountsRef = useRef<Record<string, number>>({});
  const ingestQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    viewedRunIdRef.current = viewedRunId;
  }, [viewedRunId]);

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

  const bumpSourceCountsForRecords = useCallback((records: ReadonlyArray<FollowerRecord>) => {
    if (records.length === 0) return;
    const next = { ...sourceCountsRef.current };
    for (const rec of records) {
      if (!rec.sourceUrl) continue;
      const key = normalizeUrlKey(rec.sourceUrl);
      next[key] = (next[key] ?? 0) + 1;
    }
    sourceCountsRef.current = next;
    setSourceCountsByUrl(next);
  }, []);

  const attachChunkManager = useCallback(
    (
      runId: string,
      opts: {
        chunkSize: number;
        resultsLimit: number;
        sourceUrl: string;
      }
    ) => {
      activeRunIdRef.current = runId;
      sourceCountsRef.current = {};
      setSourceCountsByUrl({});
      const manager = new ChunkManager({
        chunkSize: opts.chunkSize,
        resultsLimit: opts.resultsLimit,
        onChunkReady: async (chunk: FollowerChunk) => {
          const saved = await saveChunkForRun(runId, chunk, opts.sourceUrl);
          bumpSourceCountsForRecords(chunk.records);
          const meta = toChunkMeta(saved);
          if (viewedRunIdRef.current === runId || viewedRunIdRef.current === null) {
            setChunkMetas((prev) => {
              const exists = prev.some((c) => c.id === meta.id);
              return exists ? prev.map((c) => (c.id === meta.id ? meta : c)) : [...prev, meta];
            });
          }
          await syncRunSummaryCounts();
        },
      });
      chunkManagerRef.current = manager;
      setTotalExtracted(0);
      setBufferedCount(0);
      return manager;
    },
    [bumpSourceCountsForRecords, syncRunSummaryCounts]
  );

  const flushActiveBuffer = useCallback(async () => {
    await ingestQueueRef.current;
    const manager = chunkManagerRef.current;
    if (!manager) return;
    try {
      await manager.flush();
      const stats = manager.getStats();
      setTotalExtracted(stats.totalAccepted);
      setBufferedCount(stats.bufferedCount);
      await syncRunSummaryCounts();
    } catch (err) {
      setStorageError(err instanceof Error ? err.message : "Failed to flush buffer to IndexedDB.");
    }
  }, [syncRunSummaryCounts]);

  const ingestRecords = useCallback(
    (runId: string, records: FollowerRecord[]) => {
      ingestQueueRef.current = ingestQueueRef.current.then(async () => {
        if (!activeRunIdRef.current || activeRunIdRef.current !== runId) return;
        const manager = chunkManagerRef.current;
        if (!manager) return;

        try {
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
        } catch (err) {
          setStorageError(
            err instanceof Error ? err.message : "IndexedDB write failed while saving records."
          );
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
      if (persisted.authorizingAccount) {
        setAuthorizingAccount(persisted.authorizingAccount);
      }
      if (persisted.autoSkipPrivacy !== undefined) {
        setAutoSkipPrivacy(persisted.autoSkipPrivacy);
      }

      if (persisted.runId) {
        viewedRunIdRef.current = persisted.runId;
        setViewedRunId(persisted.runId);

        const existingSummary = await getRunSummary(persisted.runId);
        const manager = attachChunkManager(persisted.runId, {
          chunkSize: persisted.chunkSize,
          resultsLimit: persisted.resultsLimit,
          sourceUrl: persisted.targets[0]?.targetUrl ?? "",
        });

        const metas: StoredChunkMeta[] = [];
        const seededSourceCounts: Record<string, number> = {};
        await streamChunksForRun(persisted.runId, (chunk) => {
          metas.push(toChunkMeta(chunk));
          manager.seedChunkFromDb(chunk.records, chunk.chunkIndex);
          for (const rec of chunk.records) {
            if (!rec.sourceUrl) continue;
            const key = normalizeUrlKey(rec.sourceUrl);
            seededSourceCounts[key] = (seededSourceCounts[key] ?? 0) + 1;
          }
        });
        if (cancelled) return;
        sourceCountsRef.current = seededSourceCounts;
        setSourceCountsByUrl(seededSourceCounts);
        setChunkMetas(metas);

        const seededStats = manager.getStats();
        const savedRun: StoredRunSummary = {
          ...existingSummary,
          runId: persisted.runId,
          createdAt: existingSummary?.createdAt ?? persisted.startedAt ?? persisted.updatedAt,
          updatedAt: persisted.updatedAt,
          status: persisted.status,
          followSelection:
            existingSummary?.followSelection ?? persisted.targets[0]?.followType ?? "followers",
          targets: persisted.targets,
          chunkSize: persisted.chunkSize,
          resultsLimit: persisted.resultsLimit,
          totalRecords: seededStats.totalAccepted,
          totalChunks: seededStats.chunksEmitted,
          blockReason: persisted.blockReason,
          blockDetail: persisted.blockDetail,
          authorizingAccount:
            persisted.authorizingAccount ?? existingSummary?.authorizingAccount ?? "",
          targetLedger:
            persisted.targetLedger?.length
              ? persisted.targetLedger
              : existingSummary?.targetLedger,
        };
        runMetaRef.current = savedRun;
        setTotalExtracted(seededStats.totalAccepted);

        let drainedLimitReached = false;
        await drainPendingBatches(persisted.runId, async (batch) => {
          const batchRes = await manager.addBatch(batch);
          if (batchRes.limitReached) drainedLimitReached = true;
        });

        // Also drain any legacy chrome.storage.local pending batches cleanly
        const pendingRes = await chrome.storage.local.get(LEGACY_PENDING_BATCHES_KEY);
        const legacyPending = pendingRes[LEGACY_PENDING_BATCHES_KEY] as
          | Array<{ runId: string; records: FollowerRecord[] }>
          | undefined;
        if (Array.isArray(legacyPending) && legacyPending.length > 0) {
          await chrome.storage.local.remove(LEGACY_PENDING_BATCHES_KEY);
          for (const item of legacyPending) {
            if (item.runId === persisted.runId) {
              const legRes = await manager.addBatch(item.records);
              if (legRes.limitReached) drainedLimitReached = true;
            }
          }
        }

        if (drainedLimitReached) {
          await manager.flush();
          await syncRunSummaryCounts({ status: "completed" });
          void chrome.runtime.sendMessage({ type: "STOP_RUN" } satisfies ExtensionMessage);
        } else if (
          persisted.status === "paused" ||
          persisted.status === "blocked" ||
          persisted.status === "completed"
        ) {
          await manager.flush();
          await syncRunSummaryCounts();
        }

        const postDrain = manager.getStats();
        setTotalExtracted(postDrain.totalAccepted);
        setBufferedCount(postDrain.bufferedCount);
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [attachChunkManager, refreshHistory, syncRunSummaryCounts]);

  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return;

    const listener = (message: ExtensionMessage) => {
      if (message.type === "EXTRACTED_BATCH") {
        void ingestRecords(message.payload.runId, message.payload.records);
      } else if (message.type === "RUN_STATE_UPDATED") {
        const next = message.payload;
        setRunState(next);
        if (next.runId && runMetaRef.current?.runId === next.runId && next.targetLedger) {
          runMetaRef.current = {
            ...runMetaRef.current,
            authorizingAccount: next.authorizingAccount ?? runMetaRef.current.authorizingAccount,
            targetLedger: mergeTargetLedgers(
              next.targetLedger,
              runMetaRef.current.targetLedger ?? [],
              sourceCountsRef.current
            ),
          };
        }

        if (
          next.status === "paused" ||
          next.status === "blocked" ||
          next.status === "completed" ||
          next.status === "failed"
        ) {
          void (async () => {
            if (next.runId && (next.offPanelQueuedCount ?? 0) > 0 && chunkManagerRef.current) {
              await drainPendingBatches(next.runId, async (batch) => {
                await ingestRecords(next.runId!, batch);
              });
            }
            await flushActiveBuffer();
            await syncRunSummaryCounts({
              status: next.status,
              blockReason: next.blockReason,
              blockDetail: next.blockDetail,
              authorizingAccount: next.authorizingAccount,
              ...(next.targetLedger ? { targetLedger: runMetaRef.current?.targetLedger ?? next.targetLedger } : {}),
            });
          })();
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
    const cleanAuth = scrubSensitiveText(authorizingAccount).trim();
    const initialLedger = initTargetLedger(parsed.valid, now);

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
      authorizingAccount: cleanAuth,
      targetLedger: initialLedger,
    };

    setStorageError(null);
    setImportStatus(null);
    runMetaRef.current = summary;
    viewedRunIdRef.current = runId;
    setViewedRunId(runId);
    setChunkMetas([]);
    await upsertRunSummary(summary);
    await refreshHistory();

    attachChunkManager(runId, {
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
          maxIdleScrolls: pacing.mode === "gentle" ? 10 : 8,
          authorizingAccount: cleanAuth,
          autoSkipPrivacy,
        },
      } satisfies ExtensionMessage);
    }
  };

  const handleImportMetaJson = async (file: File) => {
    setStorageError(null);
    setImportStatus(null);
    try {
      const text = await file.text();
      const cleanAuth = scrubSensitiveText(authorizingAccount).trim();
      const imported = parseMetaDyiExport(text, {
        authorizingAccount: cleanAuth,
        sourceLabel: file.name,
      });

      const now = new Date().toISOString();
      const targetRunId = viewedRunIdRef.current ?? `meta_${Date.now()}`;
      let manager =
        activeRunIdRef.current === targetRunId ? chunkManagerRef.current : null;

      if (!manager) {
        const existing = await getRunSummary(targetRunId);
        const seededSummary: StoredRunSummary = existing ?? {
          runId: targetRunId,
          createdAt: now,
          updatedAt: now,
          status: "completed",
          followSelection: imported.records[0]?.followType ?? followSelection,
          targets: [],
          chunkSize,
          resultsLimit,
          totalRecords: 0,
          totalChunks: 0,
          blockReason: null,
          blockDetail: null,
          authorizingAccount: cleanAuth,
          targetLedger: [],
          importedSourcesCount: 0,
          importedMetaSources: [],
        };
        runMetaRef.current = seededSummary;
        viewedRunIdRef.current = targetRunId;
        setViewedRunId(targetRunId);

        manager = attachChunkManager(targetRunId, {
          chunkSize: seededSummary.chunkSize,
          resultsLimit: seededSummary.resultsLimit,
          sourceUrl: imported.provenance.targetUrl,
        });

        const metas: StoredChunkMeta[] = [];
        const counts: Record<string, number> = {};
        await streamChunksForRun(targetRunId, (chunk) => {
          metas.push(toChunkMeta(chunk));
          manager!.seedChunkFromDb(chunk.records, chunk.chunkIndex);
          for (const rec of chunk.records) {
            if (!rec.sourceUrl) continue;
            const key = normalizeUrlKey(rec.sourceUrl);
            counts[key] = (counts[key] ?? 0) + 1;
          }
        });
        sourceCountsRef.current = counts;
        setSourceCountsByUrl(counts);
        setChunkMetas(metas);
      }

      await ingestQueueRef.current;
      const addRes = await manager.addBatch(imported.records);
      await manager.flush();
      const postStats = manager.getStats();
      setTotalExtracted(postStats.totalAccepted);
      setBufferedCount(postStats.bufferedCount);

      const metaEntry: TargetLedgerEntry = {
        targetUrl: imported.provenance.targetUrl,
        sourceInput: file.name,
        slugOrId: file.name,
        followType: imported.records[0]?.followType ?? "followers",
        status: "completed",
        reportedTotal: imported.records.length,
        extractedUnique: imported.records.length,
        newUniqueContributed: addRes.added,
        coveragePercent: imported.records.length > 0 ? 100 : null,
        capNotice: null,
        blockReason: null,
        errorMessage: null,
        startedAt: now,
        finishedAt: now,
      };

      setExtraLedgerByRun((prev) => ({
        ...prev,
        [targetRunId]: [
          ...(prev[targetRunId] ?? []).filter(
            (e) => normalizeUrlKey(e.targetUrl) !== normalizeUrlKey(metaEntry.targetUrl)
          ),
          metaEntry,
        ],
      }));

      const currentSummary = runMetaRef.current ?? (await getRunSummary(targetRunId));
      if (currentSummary) {
        const existingSources = currentSummary.importedMetaSources ?? [];
        const metaSource: ImportedMetaSourceMeta = {
          sourceLabel: file.name,
          authorizingAccount: cleanAuth,
          targetUrl: imported.provenance.targetUrl,
          collectedAt: imported.provenance.collectedAt,
        };
        const updatedLedger = mergeTargetLedgers(
          currentSummary.targetLedger ?? [],
          [metaEntry],
          sourceCountsRef.current
        );
        await syncRunSummaryCounts({
          status: currentSummary.status === "idle" ? "completed" : currentSummary.status,
          authorizingAccount: cleanAuth || currentSummary.authorizingAccount,
          targetLedger: updatedLedger,
          importedSourcesCount: (currentSummary.importedSourcesCount ?? 0) + 1,
          importedMetaSources: [
            ...existingSources.filter(
              (s) => normalizeUrlKey(s.targetUrl) !== normalizeUrlKey(metaSource.targetUrl)
            ),
            metaSource,
          ],
        });
      }

      setImportStatus(
        `Imported ${imported.records.length.toLocaleString()} records (${addRes.added.toLocaleString()} unique) from ${file.name}.`
      );
    } catch (err) {
      setStorageError(
        err instanceof Error ? err.message : "Failed to parse Meta DYI JSON export."
      );
    }
  };

  const sendControl = (type: "PAUSE_RUN" | "RESUME_RUN" | "STOP_RUN" | "SKIP_TARGET") => {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      void chrome.runtime.sendMessage({ type } satisfies ExtensionMessage);
    }
  };

  const handlePreviewChunk = async (meta: StoredChunkMeta) => {
    const full = await getChunkById(meta.id);
    if (full) {
      setPreviewChunk(full);
    }
  };

  const handleDownloadChunkJson = async (meta: StoredChunkMeta) => {
    const chunk = await getChunkById(meta.id);
    if (!chunk) return;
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
    triggerBrowserBlobDownload(
      `fb_chunk_${String(chunk.chunkIndex).padStart(3, "0")}.json`,
      new Blob([json], { type: "application/json;charset=utf-8" })
    );
  };

  const handleDownloadChunkCsv = async (meta: StoredChunkMeta) => {
    const chunk = await getChunkById(meta.id);
    if (!chunk) return;
    const csv = serializeRecordsToCsv(chunk.records);
    triggerBrowserBlobDownload(
      `fb_chunk_${String(chunk.chunkIndex).padStart(3, "0")}.csv`,
      new Blob([csv], { type: "text/csv;charset=utf-8" })
    );
  };

  const buildPipelineAndCoverageForRun = async (
    targetRunId: string
  ): Promise<{
    pipeline: AudiencePipeline;
    report: BatchCoverageReport;
    firstSource: string;
    firstFollowType: FollowType;
  }> => {
    if (targetRunId === activeRunIdRef.current && bufferedCount > 0) {
      await flushActiveBuffer();
    }

    const summary = await getRunSummary(targetRunId);
    const matchingLive = runState.runId === targetRunId ? runState : null;
    const cleanAuth = scrubSensitiveText(
      summary?.authorizingAccount || matchingLive?.authorizingAccount || authorizingAccount || ""
    ).trim();

    const metaSourcesMap = new Map<string, ImportedMetaSourceMeta>();
    for (const meta of summary?.importedMetaSources ?? []) {
      metaSourcesMap.set(normalizeUrlKey(meta.targetUrl), meta);
    }

    const pipeline = new AudiencePipeline();
    const uniqueByUrl: Record<string, number> = {};
    let firstSource = "";
    let firstFollowType: FollowType = "followers";

    await streamChunksForRun(targetRunId, (chunk) => {
      if (!firstSource) firstSource = chunk.sourceUrl;
      for (const rec of chunk.records) {
        if (rec.followType && firstSource === chunk.sourceUrl) {
          firstFollowType = rec.followType;
        }
        const srcKey = rec.sourceUrl ? normalizeUrlKey(rec.sourceUrl) : "";
        if (srcKey) {
          uniqueByUrl[srcKey] = (uniqueByUrl[srcKey] ?? 0) + 1;
        }
        const metaMatch = srcKey ? metaSourcesMap.get(srcKey) : undefined;
        const isMetaExport = Boolean(metaMatch) || rec.sourceUrl.startsWith("meta-dyi://");

        const provenance: ProvenanceEntry = {
          sourceKind: isMetaExport ? "consented_meta_export" : "consented_browser_session",
          sourceAdapter: isMetaExport ? "meta-dyi-json" : "extension-session",
          sourceLabel: metaMatch?.sourceLabel ?? (rec.sourceInput || rec.sourceUrl || chunk.sourceUrl),
          authorizingAccount: metaMatch?.authorizingAccount ?? cleanAuth,
          targetUrl: rec.sourceUrl || chunk.sourceUrl,
          collectedAt: metaMatch?.collectedAt ?? rec.extractedAt,
        };
        pipeline.ingest(rec, provenance);
      }
    });

    const baseLedger = matchingLive?.targetLedger?.length
      ? matchingLive.targetLedger
      : summary?.targetLedger ?? [];
    const extraMeta = extraLedgerByRun[targetRunId] ?? [];
    const mergedLedger = mergeTargetLedgers(baseLedger, extraMeta, uniqueByUrl);

    const report = buildBatchCoverageReport({
      runId: targetRunId,
      authorizingAccount: cleanAuth,
      targets: mergedLedger,
      pipelineStats: pipeline.getStats(),
    });

    return { pipeline, report, firstSource, firstFollowType };
  };

  const handleDownloadMergedJson = async () => {
    const targetRunId = viewedRunId;
    if (!targetRunId || isExportingMerged) return;
    setIsExportingMerged("json");
    try {
      if (targetRunId === activeRunIdRef.current && bufferedCount > 0) {
        await flushActiveBuffer();
      }
      const bodyParts: BlobPart[] = [];
      let totalItems = 0;
      let firstSource = "";
      let firstFollowType: FollowType = "followers";

      await streamChunksForRun(targetRunId, (chunk) => {
        if (!firstSource) firstSource = chunk.sourceUrl;
        if (chunk.records[0]?.followType) firstFollowType = chunk.records[0].followType;
        const part = serializeJsonStreamChunk(chunk.records, totalItems > 0, { flat: flatJson });
        if (part) bodyParts.push(part);
        totalItems += chunk.records.length;
      });

      const head = serializeJsonStreamHead(
        {
          runId: targetRunId,
          source: firstSource,
          followType: firstFollowType,
          chunkIndex: 0,
          itemCount: totalItems,
          extractedAt: new Date().toISOString(),
        },
        { flat: flatJson }
      );
      const tail = serializeJsonStreamTail({ flat: flatJson });
      const blob = new Blob([head, ...bodyParts, tail], {
        type: "application/json;charset=utf-8",
      });
      triggerBrowserBlobDownload(`fb_followers_merged_${totalItems}.json`, blob);
    } catch (err) {
      setStorageError(err instanceof Error ? err.message : "Failed to build merged JSON export.");
    } finally {
      setIsExportingMerged(null);
    }
  };

  const handleDownloadMergedCsv = async () => {
    const targetRunId = viewedRunId;
    if (!targetRunId || isExportingMerged) return;
    setIsExportingMerged("csv");
    try {
      if (targetRunId === activeRunIdRef.current && bufferedCount > 0) {
        await flushActiveBuffer();
      }
      const parts: BlobPart[] = [serializeCsvHeader()];
      let totalItems = 0;
      await streamChunksForRun(targetRunId, (chunk) => {
        const rows = serializeCsvRows(chunk.records);
        if (rows) parts.push(rows);
        totalItems += chunk.records.length;
      });
      const blob = new Blob(parts, { type: "text/csv;charset=utf-8" });
      triggerBrowserBlobDownload(`fb_followers_merged_${totalItems}.csv`, blob);
    } catch (err) {
      setStorageError(err instanceof Error ? err.message : "Failed to build merged CSV export.");
    } finally {
      setIsExportingMerged(null);
    }
  };

  const handleDownloadAuditedCsv = async () => {
    const targetRunId = viewedRunId;
    if (!targetRunId || isExportingMerged) return;
    setIsExportingMerged("audited_csv");
    try {
      const { pipeline } = await buildPipelineAndCoverageForRun(targetRunId);
      const canonical = pipeline.getRecords();
      const parts: BlobPart[] = [serializeAuditedCsvHeader()];
      for (let i = 0; i < canonical.length; i += STREAM_SLICE_SIZE) {
        const rows = serializeAuditedCsvRows(canonical.slice(i, i + STREAM_SLICE_SIZE));
        if (rows) parts.push(rows);
      }
      const blob = new Blob(parts, { type: "text/csv;charset=utf-8" });
      triggerBrowserBlobDownload(`fb_followers_audited_${canonical.length}.csv`, blob);
    } catch (err) {
      setStorageError(err instanceof Error ? err.message : "Failed to build audited CSV export.");
    } finally {
      setIsExportingMerged(null);
    }
  };

  const handleDownloadAuditedJson = async () => {
    const targetRunId = viewedRunId;
    if (!targetRunId || isExportingMerged) return;
    setIsExportingMerged("audited_json");
    try {
      const { pipeline, firstSource, firstFollowType } =
        await buildPipelineAndCoverageForRun(targetRunId);
      const canonical = pipeline.getRecords();
      const head = serializeCanonicalJsonStreamHead(
        {
          runId: targetRunId,
          source: firstSource,
          followType: firstFollowType,
          chunkIndex: 0,
          itemCount: canonical.length,
          extractedAt: new Date().toISOString(),
        },
        { flat: flatJson }
      );
      const bodyParts: BlobPart[] = [];
      for (let i = 0; i < canonical.length; i += STREAM_SLICE_SIZE) {
        const part = serializeCanonicalJsonStreamChunk(
          canonical.slice(i, i + STREAM_SLICE_SIZE),
          i > 0,
          { flat: flatJson }
        );
        if (part) bodyParts.push(part);
      }
      const tail = serializeCanonicalJsonStreamTail({ flat: flatJson });
      const blob = new Blob([head, ...bodyParts, tail], {
        type: "application/json;charset=utf-8",
      });
      triggerBrowserBlobDownload(`fb_followers_audited_${canonical.length}.json`, blob);
    } catch (err) {
      setStorageError(err instanceof Error ? err.message : "Failed to build audited JSON export.");
    } finally {
      setIsExportingMerged(null);
    }
  };

  const handleDownloadCoverage = async (format: "csv" | "json" | "md") => {
    const targetRunId = viewedRunId;
    if (!targetRunId || isExportingCoverage) return;
    setIsExportingCoverage(true);
    try {
      const { report } = await buildPipelineAndCoverageForRun(targetRunId);
      if (format === "csv") {
        const csv = serializeCoverageReportCsv(report);
        triggerBrowserBlobDownload(
          `fb_coverage_report_${targetRunId}.csv`,
          new Blob([csv], { type: "text/csv;charset=utf-8" })
        );
      } else if (format === "json") {
        const json = JSON.stringify(report, null, 2);
        triggerBrowserBlobDownload(
          `fb_coverage_report_${targetRunId}.json`,
          new Blob([json], { type: "application/json;charset=utf-8" })
        );
      } else {
        const md = formatCoverageReportMarkdown(report);
        triggerBrowserBlobDownload(
          `fb_coverage_report_${targetRunId}.md`,
          new Blob([md], { type: "text/markdown;charset=utf-8" })
        );
      }
    } catch (err) {
      setStorageError(err instanceof Error ? err.message : "Failed to export coverage report.");
    } finally {
      setIsExportingCoverage(false);
    }
  };

  const handleSelectHistoricalRun = async (run: StoredRunSummary) => {
    viewedRunIdRef.current = run.runId;
    setViewedRunId(run.runId);
    const metas: StoredChunkMeta[] = [];
    const counts: Record<string, number> = {};
    await streamChunksForRun(run.runId, (chunk) => {
      metas.push(toChunkMeta(chunk));
      for (const rec of chunk.records) {
        if (!rec.sourceUrl) continue;
        const key = normalizeUrlKey(rec.sourceUrl);
        counts[key] = (counts[key] ?? 0) + 1;
      }
    });
    if (run.runId === activeRunIdRef.current) {
      sourceCountsRef.current = counts;
      setSourceCountsByUrl(counts);
    }
    setChunkMetas(metas);
    setActiveTab("chunks");
  };

  const handleDeleteHistoricalRun = async (runId: string) => {
    await deleteRunAndChunks(runId);
    if (viewedRunId === runId) {
      viewedRunIdRef.current = null;
      setViewedRunId(null);
      setChunkMetas([]);
    }
    await refreshHistory();
  };

  const isBusy = runState.status === "navigating" || runState.status === "running";

  const viewedSummary = useMemo(
    () => (viewedRunId ? runs.find((r) => r.runId === viewedRunId) ?? null : null),
    [runs, viewedRunId]
  );

  const liveCoverageReport = useMemo<BatchCoverageReport | null>(() => {
    const targetRunId = viewedRunId ?? runState.runId;
    if (!targetRunId) return null;

    const baseLedger =
      runState.runId === targetRunId && runState.targetLedger?.length
        ? runState.targetLedger
        : viewedSummary?.targetLedger ?? [];
    const extraMeta = extraLedgerByRun[targetRunId] ?? [];
    const activeUniqueCounts =
      targetRunId === activeRunIdRef.current ? sourceCountsByUrl : {};
    const mergedLedger = mergeTargetLedgers(baseLedger, extraMeta, activeUniqueCounts);

    if (mergedLedger.length === 0) return null;

    const uniqueCount =
      targetRunId === activeRunIdRef.current
        ? totalExtracted
        : viewedSummary?.totalRecords ??
          chunkMetas.reduce((sum, c) => sum + c.recordCount, 0);
    const cleanAuth = scrubSensitiveText(
      (runState.runId === targetRunId ? runState.authorizingAccount : undefined) ??
        viewedSummary?.authorizingAccount ??
        authorizingAccount
    ).trim();

    return buildBatchCoverageReport({
      runId: targetRunId,
      authorizingAccount: cleanAuth,
      targets: mergedLedger,
      pipelineStats: {
        totalUnique: uniqueCount,
        activeCount: uniqueCount,
        renamedCount: 0,
        missingOrDeletedCount: 0,
      },
    });
  }, [
    authorizingAccount,
    chunkMetas,
    extraLedgerByRun,
    runState,
    sourceCountsByUrl,
    totalExtracted,
    viewedRunId,
    viewedSummary,
  ]);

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

          {chunkMetas.length > 0 && (
            <span className="rounded-md border border-[#E5E4DE] bg-[#F7F6F3] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#161614] tabular-nums">
              {chunkMetas.length} {chunkMetas.length === 1 ? "chunk" : "chunks"}
            </span>
          )}
        </div>

        <nav aria-label="Workspace tabs" className="grid grid-cols-3 gap-2">
          {(
            [
              { id: "extract", label: "Extract", Icon: Play },
              { id: "chunks", label: `Chunks (${chunkMetas.length})`, Icon: Rows },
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
        {storageError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-[#F5C6C7] bg-[#FDEBEC] px-3 py-2 text-xs text-[#992B29]"
          >
            <Warning weight="bold" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 break-words">{storageError}</span>
          </div>
        )}

        {activeTab === "extract" && (
          <>
            {runState.status === "blocked" && runState.blockReason && (
              <GateAlertBanner
                reason={runState.blockReason}
                detail={runState.blockDetail}
                onResume={() => sendControl("RESUME_RUN")}
                onSkipTarget={() => sendControl("SKIP_TARGET")}
                targetLabel={runState.targets[runState.targetIndex]?.slugOrId}
                hasMoreTargets={runState.targetIndex + 1 < runState.targets.length}
              />
            )}

            {runState.runId && (
              <LiveProgressPanel
                runState={runState}
                totalExtracted={totalExtracted}
                bufferedCount={bufferedCount}
                chunksReady={chunkMetas.length}
                onPause={() => sendControl("PAUSE_RUN")}
                onResume={() => sendControl("RESUME_RUN")}
                onStop={() => sendControl("STOP_RUN")}
                onOpenChunks={() => setActiveTab("chunks")}
              />
            )}

            {liveCoverageReport && (!viewedRunId || viewedRunId === runState.runId) && (
              <CoverageSummaryCard
                report={liveCoverageReport}
                isActive={isBusy}
                isExportingCoverage={isExportingCoverage}
                onDownloadCoverageCsv={() => void handleDownloadCoverage("csv")}
                onDownloadCoverageJson={() => void handleDownloadCoverage("json")}
                onDownloadCoverageMarkdown={() => void handleDownloadCoverage("md")}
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
              authorizingAccount={authorizingAccount}
              onAuthorizingAccountChange={setAuthorizingAccount}
              autoSkipPrivacy={autoSkipPrivacy}
              onAutoSkipPrivacyChange={setAutoSkipPrivacy}
              importStatus={importStatus}
              onImportMetaJson={(file) => void handleImportMetaJson(file)}
              parsedValid={parsed.valid}
              parsedInvalid={parsed.invalid}
              isBusy={isBusy}
              onUseCurrentTab={() => void handleUseCurrentTab()}
              onStartRun={() => void handleStartRun()}
            />
          </>
        )}

        {activeTab === "chunks" && (
          <>
            {liveCoverageReport && (
              <CoverageSummaryCard
                report={liveCoverageReport}
                isActive={viewedRunId === activeRunIdRef.current && isBusy}
                isExportingCoverage={isExportingCoverage}
                onDownloadCoverageCsv={() => void handleDownloadCoverage("csv")}
                onDownloadCoverageJson={() => void handleDownloadCoverage("json")}
                onDownloadCoverageMarkdown={() => void handleDownloadCoverage("md")}
              />
            )}

            <ChunkStreamPanel
              chunks={chunkMetas}
              bufferedCount={viewedRunId === activeRunIdRef.current ? bufferedCount : 0}
              isExportingMerged={isExportingMerged}
              onDownloadChunkJson={(chunk) => void handleDownloadChunkJson(chunk)}
              onDownloadChunkCsv={(chunk) => void handleDownloadChunkCsv(chunk)}
              onPreviewChunk={(chunk) => void handlePreviewChunk(chunk)}
              onDownloadMergedJson={() => void handleDownloadMergedJson()}
              onDownloadMergedCsv={() => void handleDownloadMergedCsv()}
              onDownloadAuditedJson={() => void handleDownloadAuditedJson()}
              onDownloadAuditedCsv={() => void handleDownloadAuditedCsv()}
              onFlushBuffer={() => void flushActiveBuffer()}
            />
          </>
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
