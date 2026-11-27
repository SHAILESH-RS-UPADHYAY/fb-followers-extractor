import { useMemo, useState } from "react";
import { BadgeCheck, ExternalLink, Search, X } from "lucide-react";
import type { StoredChunkRecord } from "../db/chunk-store";

interface RowPreviewModalProps {
  chunk: StoredChunkRecord | null;
  onClose: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function RowPreviewModal({ chunk, onClose }: RowPreviewModalProps) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    if (!chunk) return [];
    const q = query.trim().toLowerCase();
    const list = q
      ? chunk.records.filter((r) =>
          [r.title, r.username, r.profileId, r.subtitle, r.bio, r.location, r.workOrEducation]
            .filter(Boolean)
            .some((field) => field!.toLowerCase().includes(q))
        )
      : chunk.records;
    return list.slice(0, 100);
  }, [chunk, query]);

  if (!chunk) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/40 p-2 backdrop-blur-[2px]"
    >
      <div className="flex max-h-full flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
        <header className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <h2 id="preview-modal-title" className="text-sm font-bold text-slate-900">
              Chunk #{String(chunk.chunkIndex).padStart(3, "0")}
            </h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {chunk.records.length} rows
            </span>
          </div>
          <button
            type="button"
            aria-label="Close preview"
            onClick={onClose}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="border-b border-slate-100 px-3.5 py-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 size-3.5 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter name, @username, bio, city, work..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto px-3.5">
          {filtered.map((row) => (
            <li key={`${row.profileId}-${row.url}`} className="flex items-start gap-2.5 py-3">
              {row.image ? (
                <img
                  src={row.image}
                  alt={row.title}
                  className="size-9 shrink-0 rounded-full border border-slate-200 object-cover"
                />
              ) : (
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-xs font-bold text-slate-600">
                  {getInitials(row.title)}
                </div>
              )}

              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1">
                    <span className="truncate text-xs font-semibold text-slate-900">
                      {row.title}
                    </span>
                    {row.isVerified && (
                      <BadgeCheck className="size-3.5 shrink-0 text-blue-600" />
                    )}
                  </div>
                  <a
                    href={row.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open ${row.title} profile`}
                    className="shrink-0 text-slate-400 hover:text-blue-600"
                  >
                    <ExternalLink className="size-3.5" />
                  </a>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500">
                  <span>id:{row.profileId}</span>
                  {row.username && <span>@{row.username}</span>}
                  {row.friendshipStatus && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                      {row.friendshipStatus}
                    </span>
                  )}
                </div>

                {(row.subtitle || row.bio) && (
                  <p className="text-[11px] leading-snug text-slate-600">
                    {row.bio ?? row.subtitle}
                  </p>
                )}

                {(row.location || row.workOrEducation || row.mutualFriendsCount !== null) && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {row.mutualFriendsCount !== null && (
                      <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-800">
                        {row.mutualFriendsCount} mutual
                      </span>
                    )}
                    {row.location && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700">
                        {row.location}
                      </span>
                    )}
                    {row.workOrEducation && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700">
                        {row.workOrEducation}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="py-8 text-center text-xs text-slate-500">
              No matching records in this chunk.
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
