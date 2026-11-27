import { DownloadSimple, Eye, FileCsv, FileJs, Rows } from "@phosphor-icons/react";
import type { StoredChunkRecord } from "../db/chunk-store";

interface ChunkStreamPanelProps {
  chunks: StoredChunkRecord[];
  bufferedCount: number;
  onDownloadChunkJson: (chunk: StoredChunkRecord) => void;
  onDownloadChunkCsv: (chunk: StoredChunkRecord) => void;
  onPreviewChunk: (chunk: StoredChunkRecord) => void;
  onDownloadMergedJson: () => void;
  onDownloadMergedCsv: () => void;
  onFlushBuffer: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${kb.toFixed(1)} KB` : `${(kb / 1024).toFixed(2)} MB`;
}

export function ChunkStreamPanel({
  chunks,
  bufferedCount,
  onDownloadChunkJson,
  onDownloadChunkCsv,
  onPreviewChunk,
  onDownloadMergedJson,
  onDownloadMergedCsv,
  onFlushBuffer,
}: ChunkStreamPanelProps) {
  const totalRows = chunks.reduce((sum, chunk) => sum + chunk.records.length, 0);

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
      {chunks.length > 0 && (
        <div className="flex flex-col gap-2.5 rounded-md border border-[#E5E4DE] bg-white p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#161614]">Merged Dataset Export</span>
            <span className="font-mono text-xs text-[#575650] tabular-nums">
              {totalRows.toLocaleString()} {totalRows === 1 ? "row" : "rows"} · {chunks.length}{" "}
              {chunks.length === 1 ? "chunk" : "chunks"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onDownloadMergedCsv}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-md bg-[#18181B] px-3 text-xs font-semibold text-white hover:bg-[#27272A]"
            >
              <FileCsv weight="bold" className="size-4" />
              All CSV
            </button>
            <button
              type="button"
              onClick={onDownloadMergedJson}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[#D0CEC5] bg-white px-3 text-xs font-semibold text-[#161614] hover:bg-[#F7F6F3]"
            >
              <FileJs weight="bold" className="size-4" />
              All JSON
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

      <ul
        className="divide-y divide-[#E5E4DE] rounded-md border border-[#E5E4DE] bg-white"
        aria-label="Finalized chunks"
      >
        {chunks.map((chunk) => (
          <li key={chunk.id} className="flex flex-col gap-2.5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded bg-[#F1F0EA] px-2 py-0.5 font-mono text-xs font-bold text-[#161614] tabular-nums">
                  #{String(chunk.chunkIndex).padStart(3, "0")}
                </span>
                <span className="font-mono text-xs font-semibold text-[#161614] tabular-nums">
                  {chunk.records.length.toLocaleString()} rows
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
