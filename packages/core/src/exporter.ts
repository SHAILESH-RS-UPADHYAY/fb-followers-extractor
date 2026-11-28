import type { ChunkMetadata, FollowerRecord } from "./types";

export const CSV_COLUMNS = [
  "followType",
  "profileId",
  "username",
  "title",
  "url",
  "image",
  "subtitle",
  "bio",
  "category",
  "location",
  "workOrEducation",
  "mutualFriendsCount",
  "isVerified",
  "entityType",
  "friendshipStatus",
  "sourceInput",
  "sourceUrl",
  "extractedAt",
] as const satisfies readonly (keyof FollowerRecord)[];

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Returns the UTF-8 BOM + CSV header row so multi-chunk exports can stream safely
 * without concatenating hundreds of megabytes into a single JS string.
 */
export function serializeCsvHeader(): string {
  return `\uFEFF${CSV_COLUMNS.join(",")}\r\n`;
}

/**
 * Serializes a chunk of follower records into RFC 4180 CSV rows without BOM/header.
 */
export function serializeCsvRows(records: FollowerRecord[]): string {
  if (records.length === 0) return "";
  const rows = records.map((record) =>
    CSV_COLUMNS.map((col) => escapeCsvCell(record[col])).join(",")
  );
  return `${rows.join("\r\n")}\r\n`;
}

/**
 * Serializes follower records into pretty-printed JSON using either a structured
 * `{ metadata, data }` envelope (default) or a flat Apify-compatible array.
 */
export function serializeRecordsToJson(
  records: FollowerRecord[],
  metadata: ChunkMetadata,
  options: { flat?: boolean } = {}
): string {
  if (options.flat) {
    return JSON.stringify(records, null, 2);
  }
  return JSON.stringify({ metadata, data: records }, null, 2);
}

/**
 * Streaming JSON envelope/array head for large multi-chunk Blob downloads (100K-1M+ rows).
 */
export function serializeJsonStreamHead(
  metadata: ChunkMetadata,
  options: { flat?: boolean } = {}
): string {
  if (options.flat) {
    return "[\n";
  }
  const metaIndented = JSON.stringify(metadata, null, 2).replace(/\n/g, "\n  ");
  return `{\n  "metadata": ${metaIndented},\n  "data": [\n`;
}

/**
 * Serializes a single chunk of records for appending inside a streamed JSON `Blob`.
 */
export function serializeJsonStreamChunk(
  records: FollowerRecord[],
  hasPriorItems: boolean,
  options: { flat?: boolean } = {}
): string {
  if (records.length === 0) return "";
  const indent = options.flat ? "  " : "    ";
  const prefix = hasPriorItems ? ",\n" : "";
  return `${prefix}${records.map((r) => `${indent}${JSON.stringify(r)}`).join(",\n")}`;
}

/**
 * Closing delimiter matching `serializeJsonStreamHead`.
 */
export function serializeJsonStreamTail(options: { flat?: boolean } = {}): string {
  return options.flat ? "\n]\n" : "\n  ]\n}\n";
}

/**
 * Serializes follower records into UTF-8 BOM + RFC 4180 CSV so Excel and spreadsheet tools
 * open Unicode/emoji names and multiline bios cleanly.
 */
export function serializeRecordsToCsv(records: FollowerRecord[]): string {
  return serializeCsvHeader() + serializeCsvRows(records);
}
