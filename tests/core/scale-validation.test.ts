import { describe, expect, it } from "vitest";
import {
  ChunkManager,
  CSV_COLUMNS,
  extractRecordsFromGraphqlPayload,
  serializeRecordsToCsv,
  serializeRecordsToJson,
  type FollowerChunk,
} from "../../packages/core/src/index";

function makeBatchPayload(startIdx: number, count: number, includeDuplicateId?: string): string {
  const edges = [];
  for (let i = 0; i < count; i++) {
    const idx = startIdx + i;
    edges.push({
      node: {
        __typename: "User",
        id: `100000${idx}`,
        name: `Follower User ${idx}`,
        url: `https://www.facebook.com/follower.user.${idx}`,
        profile_picture: { uri: `https://scontent.fbcdn.net/u_${idx}.jpg` },
        subtitle_text: {
          text: `${(idx % 25) + 1} mutual friends · Lives in Bengaluru · Works at Tech Corp`,
        },
        bio_text: { text: `Bio snippet for user ${idx}` },
        category_type: idx % 5 === 0 ? "Creator" : null,
        is_verified: idx % 20 === 0,
        friendship_status: "CAN_REQUEST",
      },
    });
  }
  if (includeDuplicateId) {
    edges.push({
      node: {
        __typename: "User",
        id: includeDuplicateId,
        name: "Duplicate User",
        url: `https://www.facebook.com/follower.user.1`,
      },
    });
  }
  return `for (;;);\n${JSON.stringify({ data: { node: { pageItems: { edges } } } })}`;
}

describe("1K to 10K Scale Extraction & Export Validation", () => {
  it("extracts, deduplicates, chunks, and validates 10,000 followers into 10x1K JSON & CSV files", async () => {
    const chunks: FollowerChunk[] = [];
    const manager = new ChunkManager({
      chunkSize: 1000,
      resultsLimit: 10000,
      onChunkReady: (chunk) => {
        chunks.push(chunk);
      },
    });

    const ctx = {
      followType: "followers" as const,
      sourceInput: "DKShivakumar.official",
      sourceUrl: "https://www.facebook.com/DKShivakumar.official/followers",
      extractedAt: "2026-11-27T08:30:00.000Z",
    };

    for (let batch = 0; batch < 100; batch++) {
      const payload = makeBatchPayload(batch * 100 + 1, 100, batch > 0 ? "1000001" : undefined);
      const records = extractRecordsFromGraphqlPayload(payload, ctx);
      await manager.addBatch(records);
    }
    await manager.flush();

    expect(manager.getStats().totalAccepted).toBe(10000);
    expect(chunks).toHaveLength(10);

    const seenIds = new Set<string>();
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!;
      expect(chunk.chunkIndex).toBe(i + 1);
      expect(chunk.records).toHaveLength(1000);

      for (const rec of chunk.records) {
        expect(seenIds.has(rec.profileId)).toBe(false);
        seenIds.add(rec.profileId);
      }

      const jsonParsed = JSON.parse(
        serializeRecordsToJson(chunk.records, {
          runId: "scale_10k",
          source: ctx.sourceUrl,
          followType: "followers",
          chunkIndex: chunk.chunkIndex,
          itemCount: chunk.records.length,
          extractedAt: chunk.createdAt,
        })
      );
      expect(jsonParsed.metadata.itemCount).toBe(1000);
      expect(jsonParsed.data).toHaveLength(1000);

      const csv = serializeRecordsToCsv(chunk.records);
      expect(csv.startsWith("\uFEFF")).toBe(true);
      const lines = csv.slice(1).trimEnd().split("\r\n");
      expect(lines).toHaveLength(1001); // 1 header + 1000 records
      expect(lines[0]).toBe(CSV_COLUMNS.join(","));
    }

    expect(seenIds.size).toBe(10000);
  });

  it("caps accurately at custom user limits like 1,500 out of a 10,000 stream", async () => {
    const chunks: FollowerChunk[] = [];
    const manager = new ChunkManager({
      chunkSize: 1000,
      resultsLimit: 1500,
      onChunkReady: (chunk) => {
        chunks.push(chunk);
      },
    });

    const ctx = {
      followType: "followers" as const,
      sourceInput: "DKShivakumar.official",
      sourceUrl: "https://www.facebook.com/DKShivakumar.official/followers",
      extractedAt: "2026-11-27T08:30:00.000Z",
    };

    for (let batch = 0; batch < 100; batch++) {
      const payload = makeBatchPayload(batch * 100 + 1, 100);
      const records = extractRecordsFromGraphqlPayload(payload, ctx);
      const res = await manager.addBatch(records);
      if (res.limitReached) break;
    }
    await manager.flush();

    expect(manager.getStats().totalAccepted).toBe(1500);
    expect(chunks.map((c) => c.records.length)).toEqual([1000, 500]);
  });
});
