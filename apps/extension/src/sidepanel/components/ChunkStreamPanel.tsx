import { useMemo, useState } from "react";
import {
  CaretLeft,
  CaretRight,
  DownloadSimple,
  Eye,
  FileCode,
  FileCsv,
  FileJs,
  Rows,
} from "@phosphor-icons/react";
import type { StoredChunkMeta } from "../db/chunk-store";

export type MergedExportKind = "csv" | "json" | "audited_csv" | "audited_json";

interface ChunkStreamPanelProps {
  chunks: StoredChunkMeta[];
  bufferedCount: number;
  isExportingMerged?: MergedExportKind | null;
  onDownloadChunkJson: (chunk: StoredChunkMeta) => void;
  onDownloadChunkCsv: (chunk: StoredChunkMeta) => void;
  onPreviewChunk: (chunk: StoredChunkMeta) => void;
  onDownloadMergedJson: () => void;
  onDownloadMergedCsv: () => void;
  onDownloadAuditedJson: () => void;
  onDownloadAuditedCsv: () => void;
  onFlushBuffer: () => void;
}

const PAGE_SIZE = 25;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${kb.toFixed(1)} KB` : `${(kb / 1024).toFixed(2)} MB`;
}

export function ChunkStreamPanel({
  chunks,
  bufferedCount,
  isExportingMerged = null,
  onDownloadChunkJson,
  onDownloadChunkCsv,
  onPreviewChunk,
  onDownloadMergedJson,
  onDownloadMergedCsv,
  onDownloadAuditedJson,
  onDownloadAuditedCsv,
  onFlushBuffer,
}: ChunkStreamPanelProps) {
  const [page, setPage] = useState(0);
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");

  const totalRows = useMemo(
    () => chunks.reduce((sum, chunk) => sum + chunk.recordCount, 0),
    [chunks]
  );

  const orderedChunks = useMemo(
    () => (sortOrder === "asc" ? chunks : [...chunks].reverse()),
    [chunks, sortOrder]
  );

  const totalPages = Math.max(1, Math.ceil(orderedChunks.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleChunks = orderedChunks.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  if (chunks.length === 0 && bufferedCount === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-[#D0CEC5] bg-white px-6 py-12 text-center">
        <Rows weight="regular" className="size-7 text-[#787770]" />
        <h3 className="text-sm font-semibold text-[#161614]">No chunks extracted yet</h3>
        <p className="max-w-[260px] text-xs leading-relaxed text-[#575650]">
          Paste a Facebook link, @handle, or ID in the Extract tab to stream followers into
          downloadable JSON and CSV chunks.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {(chunks.length > 0 || bufferedCount > 0) && (
        <div className="flex flex-col gap-2.5 rounded-md border border-[#E5E4DE] bg-white p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#161614]">Merged Dataset Export</span>
            <span className="font-mono text-xs text-[#575650] tabular-nums">
              {totalRows.toLocaleString()} {totalRows === 1 ? "row" : "rows"} · {chunks.length}{" "}
              {chunks.length === 1 ? "chunk" : "chunks"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isExportingMerged !== null}
              onClick={onDownloadMergedCsv}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[#18181B] px-3 text-xs font-semibold text-white hover:bg-[#27272A] disabled:cursor-wait disabled:opacity-60"
            >
              <FileCsv weight="bold" className="size-4" />
              {isExportingMerged === "csv" ? "Building CSV..." : "All CSV"}
            </button>
            <button
              type="button"
              disabled={isExportingMerged !== null}
              onClick={onDownloadMergedJson}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#D0CEC5] bg-white px-3 text-xs font-semibold text-[#161614] hover:bg-[#F7F6F3] disabled:cursor-wait disabled:opacity-60"
            >
              <FileJs weight="bold" className="size-4" />
              {isExportingMerged === "json" ? "Building JSON..." : "All JSON"}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isExportingMerged !== null}
              onClick={onDownloadAuditedCsv}
              className="inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#D0CEC5] bg-[#F7F6F3] px-3 text-xs font-semibold text-[#161614] hover:bg-[#EFECE6] disabled:cursor-wait disabled:opacity-60"
            >
              <FileCsv weight="bold" className="size-4 text-[#2E5E33]" />
              {isExportingMerged === "audited_csv" ? "Auditing CSV..." : "Audited CSV"}
            </button>
            <button
              type="button"
              disabled={isExportingMerged !== null}
              onClick={onDownloadAuditedJson}
              className="inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#D0CEC5] bg-[#F7F6F3] px-3 text-xs font-semibold text-[#161614] hover:bg-[#EFECE6] disabled:cursor-wait disabled:opacity-60"
            >
              <FileCode weight="bold" className="size-4 text-[#575650]" />
              {isExportingMerged === "audited_json" ? "Auditing JSON..." : "Audited JSON"}
            </button>
          </div>
        </div>
      )}

      {bufferedCount > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-[#E5E4DE] bg-[#F1F0EA] px-3.5 py-2.5">
          <div className="flex flex-col">
            <span className="text-xs font-semibold text-[#161614]">Active Buffer</span>
            <span className="font-mono text-[11px] text-[#575650] tabular-nums">
              {bufferedCount} rows pending chunk flush
            </span>
          </div>
          <button
            type="button"
            onClick={onFlushBuffer}
            className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border border-[#D0CEC5] bg-white px-2.5 text-xs font-semibold text-[#161614] hover:bg-[#F7F6F3]"
          >
            <DownloadSimple weight="bold" className="size-3.5" />
            Flush
          </button>
        </div>
      )}

      {chunks.length > PAGE_SIZE && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-[#E5E4DE] bg-white px-3 py-2">
          <button
            type="button"
            onClick={() => {
              setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
              setPage(0);
            }}
            className="cursor-pointer rounded border border-[#E5E4DE] bg-[#F7F6F3] px-2 py-1 font-mono text-[11px] font-medium text-[#161614] hover:bg-[#EFECE6]"
          >
            {sortOrder === "asc" ? "Order: #001 ↑" : "Order: Latest ↓"}
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Previous chunk page"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded border border-[#D0CEC5] bg-white text-[#161614] hover:bg-[#F7F6F3] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <CaretLeft weight="bold" className="size-3.5" />
            </button>
            <span className="font-mono text-[11px] text-[#575650] tabular-nums">
              {safePage + 1}/{totalPages}
            </span>
            <button
              type="button"
              aria-label="Next chunk page"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded border border-[#D0CEC5] bg-white text-[#161614] hover:bg-[#F7F6F3] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <CaretRight weight="bold" className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      <ul
        className="divide-y divide-[#E5E4DE] rounded-md border border-[#E5E4DE] bg-white"
        aria-label="Finalized chunks"
      >
        {visibleChunks.map((chunk) => (
          <li key={chunk.id} className="flex flex-col gap-2.5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded bg-[#F1F0EA] px-2 py-0.5 font-mono text-xs font-bold text-[#161614] tabular-nums">
                  #{String(chunk.chunkIndex).padStart(3, "0")}
                </span>
                <span className="font-mono text-xs font-semibold text-[#161614] tabular-nums">
                  {chunk.recordCount.toLocaleString()} rows
                </span>
              </div>
              <span className="font-mono text-[11px] text-[#575650] tabular-nums">
                {formatBytes(chunk.byteEstimate)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => onPreviewChunk(chunk)}
                className="inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1 rounded-md border border-[#E5E4DE] bg-[#F7F6F3] px-2 text-xs font-semibold text-[#161614] hover:bg-[#EFECE6]"
              >
                <Eye weight="bold" className="size-3.5 text-[#575650]" />
                Preview
              </button>
              <button
                type="button"
                onClick={() => onDownloadChunkCsv(chunk)}
                className="inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1 rounded-md border border-[#D0CEC5] bg-white px-2 text-xs font-semibold text-[#161614] hover:bg-[#F7F6F3]"
              >
                <FileCsv weight="bold" className="size-3.5 text-[#2E5E33]" />
                CSV
              </button>
              <button
                type="button"
                onClick={() => onDownloadChunkJson(chunk)}
                className="inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1 rounded-md border border-[#D0CEC5] bg-white px-2 text-xs font-semibold text-[#161614] hover:bg-[#F7F6F3]"
              >
                <FileJs weight="bold" className="size-3.5 text-[#575650]" />
                JSON
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
