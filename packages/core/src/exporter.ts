import { scrubSensitiveText } from "./sanitizer";
import type { CanonicalAudienceRecord, ChunkMetadata, FollowerRecord } from "./types";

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

/** Extended 24-column audited CSV schema appending lifecycle and provenance fields. */
export const AUDITED_CSV_COLUMNS = [
  ...CSV_COLUMNS,
  "accountStatus",
  "previousHandles",
  "firstSeenAt",
  "lastSeenAt",
  "missingSince",
  "authorizingAccount",
] as const;

export type AuditedCsvColumn = (typeof AUDITED_CSV_COLUMNS)[number];

export type CsvCellValue = string | number | boolean | null | undefined;

/**
 * Escapes a single CSV cell value according to RFC 4180 rules.
 */
export function escapeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Returns a UTF-8 BOM + CSV header row for the provided column list.
 */
export function serializeCsvHeaderRow(columns: readonly string[]): string {
  return `\uFEFF${columns.join(",")}\r\n`;
}

/**
 * Serializes tabular records into RFC 4180 CSV data rows without a BOM or header.
 */
export function serializeCsvDataRows<TRecord, TColumn extends string>(
  records: readonly TRecord[],
  columns: readonly TColumn[],
  getCell: (record: TRecord, column: TColumn) => CsvCellValue
): string {
  if (records.length === 0) return "";
  const rows = records.map((record) =>
    columns.map((col) => escapeCsvCell(getCell(record, col))).join(",")
  );
  return `${rows.join("\r\n")}\r\n`;
}

/**
 * Serializes tabular records into a complete UTF-8 BOM + RFC 4180 CSV document.
 */
export function serializeTableToCsv<TRecord, TColumn extends string>(
  records: readonly TRecord[],
  columns: readonly TColumn[],
  getCell: (record: TRecord, column: TColumn) => CsvCellValue
): string {
  return serializeCsvHeaderRow(columns) + serializeCsvDataRows(records, columns, getCell);
}

function serializeJsonStreamChunkItems<TRecord>(
  records: readonly TRecord[],
  hasPriorItems: boolean,
  options: { flat?: boolean } = {}
): string {
  if (records.length === 0) return "";
  const indent = options.flat ? "  " : "    ";
  const prefix = hasPriorItems ? ",\n" : "";
  return `${prefix}${records.map((r) => `${indent}${JSON.stringify(r)}`).join(",\n")}`;
}

function formatAuthorizingAccounts(record: CanonicalAudienceRecord): string {
  const unique = new Set<string>();
  for (const entry of record.provenance) {
    const cleaned = scrubSensitiveText(entry.authorizingAccount).trim();
    if (cleaned) {
      unique.add(cleaned);
    }
  }
  return Array.from(unique).join(" | ");
}

function getAuditedCsvCell(
  record: CanonicalAudienceRecord,
  column: AuditedCsvColumn
): CsvCellValue {
  switch (column) {
    case "accountStatus":
      return record.accountStatus;
    case "previousHandles":
      return record.previousHandles.join(" | ");
    case "firstSeenAt":
      return record.firstSeenAt;
    case "lastSeenAt":
      return record.lastSeenAt;
    case "missingSince":
      return record.missingSince;
    case "authorizingAccount":
      return formatAuthorizingAccounts(record);
    default:
      return record[column];
  }
}

/**
 * Returns the UTF-8 BOM + CSV header row so multi-chunk exports can stream safely
 * without concatenating hundreds of megabytes into a single JS string.
 */
export function serializeCsvHeader(): string {
  return serializeCsvHeaderRow(CSV_COLUMNS);
}

/**
 * Serializes a chunk of follower records into RFC 4180 CSV rows without BOM/header.
 */
export function serializeCsvRows(records: readonly FollowerRecord[]): string {
  return serializeCsvDataRows(records, CSV_COLUMNS, (record, col) => record[col]);
}

/**
 * Serializes follower records into pretty-printed JSON using either a structured
 * `{ metadata, data }` envelope (default) or a flat Apify-compatible array.
 */
export function serializeRecordsToJson(
  records: readonly FollowerRecord[],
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
  records: readonly FollowerRecord[],
  hasPriorItems: boolean,
  options: { flat?: boolean } = {}
): string {
  return serializeJsonStreamChunkItems(records, hasPriorItems, options);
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
export function serializeRecordsToCsv(records: readonly FollowerRecord[]): string {
  return serializeTableToCsv(records, CSV_COLUMNS, (record, col) => record[col]);
}

/**
 * Returns the UTF-8 BOM + 24-column audited CSV header row for streaming canonical exports.
 */
export function serializeAuditedCsvHeader(): string {
  return serializeCsvHeaderRow(AUDITED_CSV_COLUMNS);
}

/**
 * Serializes canonical audience records into 24-column RFC 4180 CSV rows without BOM/header.
 */
export function serializeAuditedCsvRows(records: readonly CanonicalAudienceRecord[]): string {
  return serializeCsvDataRows(records, AUDITED_CSV_COLUMNS, getAuditedCsvCell);
}

/**
 * Serializes canonical audience records into a complete 24-column UTF-8 BOM RFC 4180 CSV document.
 */
export function serializeAuditedRecordsToCsv(records: readonly CanonicalAudienceRecord[]): string {
  return serializeTableToCsv(records, AUDITED_CSV_COLUMNS, getAuditedCsvCell);
}

/**
 * Streaming JSON head matching `serializeCanonicalJsonStreamChunk` and `serializeCanonicalJsonStreamTail`.
 */
export function serializeCanonicalJsonStreamHead(
  metadata: ChunkMetadata,
  options: { flat?: boolean } = {}
): string {
  return serializeJsonStreamHead(metadata, options);
}

/**
 * Serializes a chunk of canonical audience records for streaming JSON Blob downloads.
 */
export function serializeCanonicalJsonStreamChunk(
  records: readonly CanonicalAudienceRecord[],
  hasPriorItems: boolean,
  options: { flat?: boolean } = {}
): string {
  return serializeJsonStreamChunkItems(records, hasPriorItems, options);
}

/**
 * Closing delimiter matching `serializeCanonicalJsonStreamHead`.
 */
export function serializeCanonicalJsonStreamTail(options: { flat?: boolean } = {}): string {
  return serializeJsonStreamTail(options);
}
