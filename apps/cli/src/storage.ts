import fs from "node:fs";
import path from "node:path";
import {
  formatCoverageReportMarkdown,
  serializeAuditedCsvHeader,
  serializeAuditedCsvRows,
  serializeCanonicalJsonStreamChunk,
  serializeCanonicalJsonStreamHead,
  serializeCanonicalJsonStreamTail,
  serializeCoverageReportCsv,
  serializeRecordsToCsv,
  serializeRecordsToJson,
  type BatchCoverageReport,
  type BlockReason,
  type CanonicalAudienceRecord,
  type FollowerChunk,
  type FollowerRecord,
  type FollowType,
  type RunStatus,
} from "@fb-extractor/core";

export interface ManifestChunkEntry {
  chunkIndex: number;
  itemCount: number;
  jsonFile: string;
  csvFile: string;
  createdAt: string;
}

export interface DatasetManifest {
  runId: string;
  status: RunStatus;
  blockReason: BlockReason | null;
  blockDetail: string | null;
  totalRecords: number;
  totalChunks: number;
  chunks: ManifestChunkEntry[];
  startedAt: string;
  finishedAt: string;
}

const STREAM_WRITE_SLICE = 2000;

export class DatasetStorage {
  readonly outputDir: string;
  readonly runId: string;
  readonly flatJson: boolean;
  readonly chunks: ManifestChunkEntry[] = [];
  readonly allRecords: FollowerRecord[] = [];

  constructor(outputDir: string, runId: string, flatJson = false) {
    this.outputDir = outputDir;
    this.runId = runId;
    this.flatJson = flatJson;
    fs.mkdirSync(this.outputDir, { recursive: true });
  }

  writeChunk(chunk: FollowerChunk, sourceUrl: string): ManifestChunkEntry {
    const num = String(chunk.chunkIndex).padStart(3, "0");
    const jsonFile = `chunk_${num}.json`;
    const csvFile = `chunk_${num}.csv`;

    const jsonContent = serializeRecordsToJson(
      chunk.records,
      {
        runId: this.runId,
        source: sourceUrl,
        followType: chunk.records[0]?.followType ?? "followers",
        chunkIndex: chunk.chunkIndex,
        itemCount: chunk.records.length,
        extractedAt: chunk.createdAt,
      },
      { flat: this.flatJson }
    );
    const csvContent = serializeRecordsToCsv(chunk.records);

    fs.writeFileSync(path.join(this.outputDir, jsonFile), jsonContent, "utf8");
    fs.writeFileSync(path.join(this.outputDir, csvFile), csvContent, "utf8");

    this.allRecords.push(...chunk.records);

    const entry: ManifestChunkEntry = {
      chunkIndex: chunk.chunkIndex,
      itemCount: chunk.records.length,
      jsonFile,
      csvFile,
      createdAt: chunk.createdAt,
    };
    this.chunks.push(entry);
    return entry;
  }

  writeMerged(sourceUrl: string, followType: FollowType): void {
    const jsonContent = serializeRecordsToJson(
      this.allRecords,
      {
        runId: this.runId,
        source: sourceUrl,
        followType,
        chunkIndex: 0,
        itemCount: this.allRecords.length,
        extractedAt: new Date().toISOString(),
      },
      { flat: this.flatJson }
    );
    const csvContent = serializeRecordsToCsv(this.allRecords);

    fs.writeFileSync(path.join(this.outputDir, "merged.json"), jsonContent, "utf8");
    fs.writeFileSync(path.join(this.outputDir, "merged.csv"), csvContent, "utf8");
  }

  /**
   * Streams canonical audience records to `canonical.json` as a clean JSON array so large
   * datasets avoid single-string allocation spikes and remain directly usable as `--baseline`.
   */
  writeCanonicalJson(
    records: ReadonlyArray<CanonicalAudienceRecord>,
    sourceUrl: string,
    followType: FollowType
  ): string {
    const outPath = path.join(this.outputDir, "canonical.json");
    const head = serializeCanonicalJsonStreamHead(
      {
        runId: this.runId,
        source: sourceUrl,
        followType,
        chunkIndex: 0,
        itemCount: records.length,
        extractedAt: new Date().toISOString(),
      },
      { flat: true }
    );
    fs.writeFileSync(outPath, head, "utf8");
    for (let i = 0; i < records.length; i += STREAM_WRITE_SLICE) {
      const part = serializeCanonicalJsonStreamChunk(
        records.slice(i, i + STREAM_WRITE_SLICE),
        i > 0,
        { flat: true }
      );
      if (part) {
        fs.appendFileSync(outPath, part, "utf8");
      }
    }
    fs.appendFileSync(outPath, serializeCanonicalJsonStreamTail({ flat: true }), "utf8");
    return outPath;
  }

  /**
   * Streams canonical audience records to 24-column UTF-8 BOM `audited.csv`.
   */
  writeAuditedCsv(records: ReadonlyArray<CanonicalAudienceRecord>): string {
    const outPath = path.join(this.outputDir, "audited.csv");
    fs.writeFileSync(outPath, serializeAuditedCsvHeader(), "utf8");
    for (let i = 0; i < records.length; i += STREAM_WRITE_SLICE) {
      const rows = serializeAuditedCsvRows(records.slice(i, i + STREAM_WRITE_SLICE));
      if (rows) {
        fs.appendFileSync(outPath, rows, "utf8");
      }
    }
    return outPath;
  }

  /**
   * Writes `coverage-report.json`, `coverage-report.csv`, and `coverage-report.md` into either
   * `this.outputDir` (default), a custom directory, or sibling stem paths when given a filename.
   */
  writeCoverageOutputs(
    report: BatchCoverageReport,
    coverageOut?: string
  ): { jsonPath: string; csvPath: string; mdPath: string } {
    let jsonPath: string;
    let csvPath: string;
    let mdPath: string;

    if (coverageOut && coverageOut.trim().length > 0) {
      const target = coverageOut.trim();
      const ext = path.extname(target).toLowerCase();
      if (ext === ".json" || ext === ".csv" || ext === ".md") {
        const stem = target.slice(0, -ext.length);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        jsonPath = ext === ".json" ? target : `${stem}.json`;
        csvPath = ext === ".csv" ? target : `${stem}.csv`;
        mdPath = ext === ".md" ? target : `${stem}.md`;
      } else {
        fs.mkdirSync(target, { recursive: true });
        jsonPath = path.join(target, "coverage-report.json");
        csvPath = path.join(target, "coverage-report.csv");
        mdPath = path.join(target, "coverage-report.md");
      }
    } else {
      jsonPath = path.join(this.outputDir, "coverage-report.json");
      csvPath = path.join(this.outputDir, "coverage-report.csv");
      mdPath = path.join(this.outputDir, "coverage-report.md");
    }

    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
    fs.writeFileSync(csvPath, serializeCoverageReportCsv(report), "utf8");
    fs.writeFileSync(mdPath, formatCoverageReportMarkdown(report), "utf8");

    return { jsonPath, csvPath, mdPath };
  }

  writeManifest(manifest: DatasetManifest): void {
    fs.writeFileSync(
      path.join(this.outputDir, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8"
    );
  }
}
