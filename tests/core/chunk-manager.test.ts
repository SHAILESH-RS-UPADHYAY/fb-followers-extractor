import { describe, expect, it } from "vitest";
import { ChunkManager } from "../../packages/core/src/chunk-manager";
import type { FollowerChunk, FollowerRecord } from "../../packages/core/src/types";

function makeRecord(id: string, url?: string): FollowerRecord {
  return {
    followType: "followers",
    profileId: id,
    username: id.startsWith("1000") ? null : id,
    title: `User ${id}`,
    url: url ?? `https://www.facebook.com/${id}`,
    image: null,
    subtitle: null,
    bio: null,
    category: null,
    location: null,
    workOrEducation: null,
    mutualFriendsCount: null,
    isVerified: false,
    entityType: "User",
    friendshipStatus: null,
    sourceInput: "target",
    sourceUrl: "https://www.facebook.com/target/followers",
    extractedAt: "2026-11-27T08:00:00.000Z",
  };
}

describe("ChunkManager", () => {
  it("deduplicates by profileId and canonical URL, emits fixed chunks, and flushes partial tail", async () => {
    const emitted: FollowerChunk[] = [];
    const manager = new ChunkManager({
      chunkSize: 2,
      resultsLimit: 0,
      onChunkReady: (chunk) => {
        emitted.push(chunk);
      },
    });

    await manager.addBatch([
      makeRecord("alice"),
      makeRecord("alice"),
      makeRecord("u-alias", "https://m.facebook.com/alice/?ref=ts"),
      makeRecord("bob"),
    ]);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.chunkIndex).toBe(1);
    expect(emitted[0]?.records.map((r) => r.profileId)).toEqual(["alice", "bob"]);

    await manager.addBatch([makeRecord("carol"), makeRecord("dave"), makeRecord("eve")]);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.chunkIndex).toBe(2);
    expect(emitted[1]?.records.map((r) => r.profileId)).toEqual(["carol", "dave"]);

    const finalChunk = await manager.flush();
    expect(finalChunk?.chunkIndex).toBe(3);
    expect(finalChunk?.records.map((r) => r.profileId)).toEqual(["eve"]);
    expect(manager.getStats().totalAccepted).toBe(5);
  });

  it("enforces resultsLimit mid-batch and supports seedKeys on resume", async () => {
    const emitted: FollowerChunk[] = [];
    const manager = new ChunkManager({
      chunkSize: 3,
      resultsLimit: 2,
      seedKeys: ["existing_user"],
      initialChunkIndex: 5,
      onChunkReady: (chunk) => {
        emitted.push(chunk);
      },
    });

    const res = await manager.addBatch([
      makeRecord("existing_user"),
      makeRecord("fresh_1"),
      makeRecord("fresh_2"),
      makeRecord("fresh_3"),
    ]);

    expect(res.added).toBe(2);
    expect(res.limitReached).toBe(true);

    const flushed = await manager.flush();
    expect(flushed?.chunkIndex).toBe(5);
    expect(flushed?.records.map((r) => r.profileId)).toEqual(["fresh_1", "fresh_2"]);
  });

  it("deduplicates resumed URLs via seedKeys and streaming seedRecords", async () => {
    const emitted: FollowerChunk[] = [];
    const manager = new ChunkManager({
      chunkSize: 10,
      resultsLimit: 0,
      seedKeys: ["https://www.facebook.com/already.via.url"],
      onChunkReady: (chunk) => {
        emitted.push(chunk);
      },
    });

    const seeded = manager.seedRecords([
      { profileId: "1000999", url: "https://www.facebook.com/seeded.by.stream" },
    ]);
    expect(seeded).toBe(1);

    const res = await manager.addBatch([
      makeRecord("other_id", "https://m.facebook.com/already.via.url?ref=share"),
      makeRecord("other_id_2", "https://www.facebook.com/seeded.by.stream"),
      makeRecord("1000999", "https://www.facebook.com/renamed.slug"),
      makeRecord("fresh_unique"),
    ]);

    expect(res.added).toBe(1);
    const flushed = await manager.flush();
    expect(flushed?.records.map((r) => r.profileId)).toEqual(["fresh_unique"]);
  });
});
