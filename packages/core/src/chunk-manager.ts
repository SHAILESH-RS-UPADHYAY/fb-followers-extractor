import type { FollowerChunk, FollowerRecord } from "./types";
import { canonicalizeProfileUrl } from "./url";

export interface ChunkManagerOptions {
  chunkSize: number;
  resultsLimit: number;
  seedKeys?: string[];
  initialChunkIndex?: number;
  allowLocalhost?: boolean;
  onChunkReady: (chunk: FollowerChunk) => void | Promise<void>;
}

/**
 * Deduplicates extracted records by profileId and canonical profile URL, enforces resultsLimit,
 * and flushes immutable fixed-size FollowerChunk batches.
 */
export class ChunkManager {
  private readonly chunkSize: number;
  private readonly resultsLimit: number;
  private readonly allowLocalhost: boolean;
  private readonly onChunkReady: (chunk: FollowerChunk) => void | Promise<void>;
  private readonly seenKeys = new Set<string>();
  private buffer: FollowerRecord[] = [];
  private nextChunkIndex: number;
  private totalAccepted = 0;
  private chunksEmitted = 0;

  private compactUrlKey(canonicalUrl: string): string {
    const fbPrefix = "https://www.facebook.com";
    if (canonicalUrl.startsWith(fbPrefix)) {
      return `u:${canonicalUrl.slice(fbPrefix.length) || "/"}`;
    }
    return `url:${canonicalUrl}`;
  }

  private addRawSeedKey(rawKey: string): void {
    const key = rawKey.trim();
    if (!key) return;
    if (key.startsWith("http://") || key.startsWith("https://")) {
      try {
        const canonical = canonicalizeProfileUrl(key, {
          allowLocalhost: this.allowLocalhost,
        });
        this.seenKeys.add(this.compactUrlKey(canonical));
        return;
      } catch {
        this.seenKeys.add(`url:${key}`);
        return;
      }
    }
    this.seenKeys.add(key);
    this.seenKeys.add(`id:${key}`);
  }

  constructor(options: ChunkManagerOptions) {
    this.chunkSize = Math.max(1, options.chunkSize);
    this.resultsLimit = Math.max(0, options.resultsLimit);
    this.allowLocalhost = Boolean(options.allowLocalhost);
    this.onChunkReady = options.onChunkReady;
    this.nextChunkIndex = Math.max(1, options.initialChunkIndex ?? 1);

    if (options.seedKeys) {
      for (const key of options.seedKeys) {
        this.addRawSeedKey(key);
      }
    }
  }

  /**
   * Registers previously saved records into the deduplication set using compact keys
   * so resume flows can stream chunks from IndexedDB without holding a massive key array.
   */
  seedRecords(records: ReadonlyArray<{ profileId?: string; url?: string }>): number {
    let seeded = 0;
    for (const rec of records) {
      let keys = this.computeKeys(rec as FollowerRecord);
      if (keys.length === 0 && rec.profileId) {
        keys = [`id:${rec.profileId}`];
      }
      if (keys.length === 0) continue;
      for (const k of keys) {
        this.seenKeys.add(k);
      }
      seeded++;
    }
    return seeded;
  }

  /**
   * Registers an already-persisted IndexedDB chunk during resume so dedupe keys,
   * totalAccepted, chunksEmitted, and nextChunkIndex stay exact without buffering full records.
   */
  seedChunkFromDb(
    records: ReadonlyArray<{ profileId?: string; url?: string }>,
    chunkIndex: number
  ): number {
    this.seedRecords(records);
    this.totalAccepted += records.length;
    this.chunksEmitted++;
    this.nextChunkIndex = Math.max(this.nextChunkIndex, chunkIndex + 1);
    return records.length;
  }

  private computeKeys(record: FollowerRecord): string[] {
    const keys: string[] = [];
    if (record.profileId) {
      keys.push(`id:${record.profileId}`);
    }
    if (record.url) {
      try {
        const canonical = canonicalizeProfileUrl(record.url, {
          allowLocalhost: this.allowLocalhost,
        });
        keys.push(this.compactUrlKey(canonical));
      } catch {
        keys.push(`url:${record.url}`);
      }
    }
    return keys;
  }

  private isLimitReached(): boolean {
    return this.resultsLimit > 0 && this.totalAccepted >= this.resultsLimit;
  }

  private async emitChunk(records: FollowerRecord[]): Promise<FollowerChunk> {
    const chunk: FollowerChunk = {
      chunkIndex: this.nextChunkIndex++,
      records,
      byteEstimate: JSON.stringify(records).length,
      createdAt: new Date().toISOString(),
    };
    this.chunksEmitted++;
    await this.onChunkReady(chunk);
    return chunk;
  }

  async addBatch(records: FollowerRecord[]): Promise<{ added: number; limitReached: boolean }> {
    let added = 0;

    for (const record of records) {
      if (this.isLimitReached()) {
        return { added, limitReached: true };
      }

      const keys = this.computeKeys(record);
      if (keys.some((k) => this.seenKeys.has(k))) {
        continue;
      }

      for (const k of keys) {
        this.seenKeys.add(k);
      }

      this.buffer.push(record);
      this.totalAccepted++;
      added++;

      if (this.buffer.length >= this.chunkSize) {
        const chunkRecords = this.buffer.splice(0, this.chunkSize);
        await this.emitChunk(chunkRecords);
      }

      if (this.isLimitReached()) {
        return { added, limitReached: true };
      }
    }

    return { added, limitReached: this.isLimitReached() };
  }

  async flush(): Promise<FollowerChunk | null> {
    if (this.buffer.length === 0) return null;
    const chunkRecords = this.buffer.splice(0, this.buffer.length);
    return this.emitChunk(chunkRecords);
  }

  getStats(): {
    totalAccepted: number;
    bufferedCount: number;
    chunksEmitted: number;
    seenKeysCount: number;
  } {
    return {
      totalAccepted: this.totalAccepted,
      bufferedCount: this.buffer.length,
      chunksEmitted: this.chunksEmitted,
      seenKeysCount: this.seenKeys.size,
    };
  }
}
