import { useMemo, useState } from "react";
import { ArrowUpRight, MagnifyingGlass, SealCheck, X } from "@phosphor-icons/react";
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
      className="fixed inset-0 z-50 flex flex-col bg-[#161614]/35 p-2.5"
    >
      <div className="flex max-h-full flex-1 flex-col overflow-hidden rounded-md border border-[#D0CEC5] bg-white">
        <header className="flex items-center justify-between border-b border-[#E5E4DE] px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <h2 id="preview-modal-title" className="text-sm font-bold text-[#161614]">
              Chunk #{String(chunk.chunkIndex).padStart(3, "0")}
            </h2>
            <span className="font-mono text-xs text-[#575650] tabular-nums">
              {chunk.records.length} rows
            </span>
          </div>
          <button
            type="button"
            aria-label="Close preview"
            onClick={onClose}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-[#575650] hover:bg-[#F7F6F3] hover:text-[#161614]"
          >
            <X weight="bold" className="size-4" />
          </button>
        </header>

        <div className="border-b border-[#E5E4DE] bg-[#FBFBFA] px-3.5 py-2">
          <div className="relative flex items-center">
            <MagnifyingGlass
              weight="bold"
              className="pointer-events-none absolute left-2.5 size-3.5 text-[#787770]"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter name, @username, bio, city, work..."
              className="w-full rounded-md border border-[#D0CEC5] bg-white py-1.5 pr-3 pl-8 text-xs text-[#161614] placeholder:text-[#8E8C84] focus:border-[#18181B] focus:outline-none"
            />
          </div>
        </div>

        <ul className="flex-1 divide-y divide-[#E5E4DE] overflow-y-auto px-3.5">
          {filtered.map((row) => (
            <li key={`${row.profileId}-${row.url}`} className="flex items-start gap-2.5 py-3">
              {row.image ? (
                <img
                  src={row.image}
                  alt={row.title}
                  className="size-9 shrink-0 rounded-full border border-[#E5E4DE] object-cover"
                />
              ) : (
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#E5E4DE] bg-[#F1F0EA] text-xs font-bold text-[#575650]">
                  {getInitials(row.title)}
                </div>
              )}

              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1">
                    <span className="truncate text-xs font-semibold text-[#161614]">
                      {row.title}
                    </span>
                    {row.isVerified && (
                      <SealCheck weight="fill" className="size-3.5 shrink-0 text-[#1F6C9F]" />
                    )}
                  </div>
                  <a
                    href={row.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open ${row.title} profile`}
                    className="shrink-0 text-[#787770] hover:text-[#161614]"
                  >
                    <ArrowUpRight weight="bold" className="size-3.5" />
                  </a>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#575650]">
                  <span>id:{row.profileId}</span>
                  {row.username && <span>@{row.username}</span>}
                  {row.friendshipStatus && (
                    <span className="rounded bg-[#F1F0EA] px-1.5 py-0.5 text-[#161614]">
                      {row.friendshipStatus}
                    </span>
                  )}
                </div>

                {(row.subtitle || row.bio) && (
                  <p className="text-[11px] leading-snug text-[#575650]">
                    {row.bio ?? row.subtitle}
                  </p>
                )}

                {(row.location || row.workOrEducation || row.mutualFriendsCount !== null) && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {row.mutualFriendsCount !== null && (
                      <span className="rounded bg-[#E1F3FE] px-1.5 py-0.5 text-[10px] font-medium text-[#1F6C9F]">
                        {row.mutualFriendsCount} mutual
                      </span>
                    )}
                    {row.location && (
                      <span className="rounded bg-[#F1F0EA] px-1.5 py-0.5 text-[10px] text-[#575650]">
                        {row.location}
                      </span>
                    )}
                    {row.workOrEducation && (
                      <span className="rounded bg-[#F1F0EA] px-1.5 py-0.5 text-[10px] text-[#575650]">
                        {row.workOrEducation}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="py-8 text-center text-xs text-[#575650]">
              No matching records in this chunk.
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
