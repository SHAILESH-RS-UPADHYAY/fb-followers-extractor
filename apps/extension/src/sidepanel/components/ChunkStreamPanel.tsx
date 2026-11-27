import { Download, Eye, FileJson, FileSpreadsheet, Layers } from "lucide-react";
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
      <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <Layers className="size-7 text-slate-400" />
        <h3 className="text-sm font-semibold text-slate-800">No chunks extracted yet</h3>
        <p className="max-w-[260px] text-xs leading-relaxed text-slate-500">
          Paste a Facebook profile link, @handle, or ID in the Extract tab to stream followers into
          downloadable JSON and CSV chunks.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {chunks.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">Merged Export</span>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {totalRows.toLocaleString()} rows · {chunks.length} chunks
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onDownloadMergedJson}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
            >
              <FileJson className="size-3.5" />
              All JSON
            </button>
            <button
              type="button"
              onClick={onDownloadMergedCsv}
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <FileSpreadsheet className="size-3.5" />
              All CSV
            </button>
          </div>
        </div>
      )}

      {bufferedCount > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5">
          <div className="flex flex-col">
            <span className="text-xs font-semibold text-blue-950">Active Buffer</span>
            <span className="font-mono text-[11px] text-blue-700 tabular-nums">
              {bufferedCount} rows waiting for chunk boundary
            </span>
          </div>
          <button
            type="button"
            onClick={onFlushBuffer}
            className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
          >
            <Download className="size-3.5" />
            Flush Now
          </button>
        </div>
      )}

      <ul className="flex flex-col gap-2" aria-label="Finalized chunks">
        {chunks.map((chunk) => (
          <li
            key={chunk.id}
            className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-800 tabular-nums">
                  #{String(chunk.chunkIndex).padStart(3, "0")}
                </span>
                <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                  {chunk.records.length.toLocaleString()} rows
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {formatBytes(chunk.byteEstimate)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => onPreviewChunk(chunk)}
                className="inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <Eye className="size-3.5" />
                Preview
              </button>
              <button
                type="button"
                onClick={() => onDownloadChunkJson(chunk)}
                className="inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <FileJson className="size-3.5 text-slate-600" />
                JSON
              </button>
              <button
                type="button"
                onClick={() => onDownloadChunkCsv(chunk)}
                className="inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <FileSpreadsheet className="size-3.5 text-blue-700" />
                CSV
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
