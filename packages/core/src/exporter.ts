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
 * Serializes follower records into UTF-8 BOM + RFC 4180 CSV so Excel and spreadsheet tools
 * open Unicode/emoji names and multiline bios cleanly.
 */
export function serializeRecordsToCsv(records: FollowerRecord[]): string {
  const header = CSV_COLUMNS.join(",");
  const rows = records.map((record) =>
    CSV_COLUMNS.map((col) => escapeCsvCell(record[col])).join(",")
  );
  return `\uFEFF${[header, ...rows].join("\r\n")}\r\n`;
}
