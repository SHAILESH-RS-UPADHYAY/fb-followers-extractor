import fs from "node:fs";
import path from "node:path";
import {
  serializeRecordsToCsv,
  serializeRecordsToJson,
  type BlockReason,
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

  writeManifest(manifest: DatasetManifest): void {
    fs.writeFileSync(
      path.join(this.outputDir, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8"
    );
  }
}
