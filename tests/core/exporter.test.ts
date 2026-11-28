import { describe, expect, it } from "vitest";
import {
  CSV_COLUMNS,
  serializeCsvHeader,
  serializeCsvRows,
  serializeJsonStreamChunk,
  serializeJsonStreamHead,
  serializeJsonStreamTail,
  serializeRecordsToCsv,
  serializeRecordsToJson,
} from "../../packages/core/src/exporter";
import type { ChunkMetadata, FollowerRecord } from "../../packages/core/src/types";

const sampleRecords: FollowerRecord[] = [
  {
    followType: "followers",
    profileId: "10000123",
    username: "maria.silva",
    title: 'Maria "Dev", Silva 🚀',
    url: "https://www.facebook.com/maria.silva",
    image: "https://scontent.fbcdn.net/maria.jpg",
    subtitle: "5 mutual friends · Lives in São Paulo",
    bio: "Builder\nLine 2 bio",
    category: "Software",
    location: "São Paulo",
    workOrEducation: "Works at Labs",
    mutualFriendsCount: 5,
    isVerified: true,
    entityType: "User",
    friendshipStatus: "CAN_REQUEST",
    sourceInput: "TestPage",
    sourceUrl: "https://www.facebook.com/TestPage/followers",
    extractedAt: "2026-11-27T08:10:00.000Z",
  },
];

const meta: ChunkMetadata = {
  runId: "run_1",
  source: "https://www.facebook.com/TestPage/followers",
  followType: "followers",
  chunkIndex: 1,
  itemCount: 1,
  extractedAt: "2026-11-27T08:10:00.000Z",
};

describe("exporter", () => {
  it("serializes JSON in envelope mode and flat Apify mode", () => {
    const envelope = JSON.parse(serializeRecordsToJson(sampleRecords, meta));
    expect(envelope.metadata.chunkIndex).toBe(1);
    expect(envelope.data).toHaveLength(1);
    expect(envelope.data[0].title).toBe('Maria "Dev", Silva 🚀');

    const flat = JSON.parse(serializeRecordsToJson(sampleRecords, meta, { flat: true }));
    expect(Array.isArray(flat)).toBe(true);
    expect(flat[0].profileId).toBe("10000123");
  });

  it("serializes UTF-8 BOM RFC 4180 CSV with all 18 columns and safe quoting", () => {
    const csv = serializeRecordsToCsv(sampleRecords);
    expect(csv.startsWith("\uFEFF")).toBe(true);

    const withoutBom = csv.slice(1);
    const firstNewline = withoutBom.indexOf("\r\n");
    const header = withoutBom.slice(0, firstNewline);
    expect(header).toBe(CSV_COLUMNS.join(","));
    expect(CSV_COLUMNS).toHaveLength(18);

    expect(withoutBom).toContain('"Maria ""Dev"", Silva 🚀"');
    expect(withoutBom).toContain('"Builder\nLine 2 bio"');
  });

  it("streams CSV and JSON parts across chunks without single-string concatenation", () => {
    const secondRecord: FollowerRecord = {
      ...sampleRecords[0]!,
      profileId: "10000456",
      username: "arjun.mehta",
      title: "Arjun Mehta",
      url: "https://www.facebook.com/arjun.mehta",
      bio: null,
    };

    const streamedCsv =
      serializeCsvHeader() +
      serializeCsvRows([sampleRecords[0]!]) +
      serializeCsvRows([secondRecord]);
    expect(streamedCsv).toBe(serializeRecordsToCsv([sampleRecords[0]!, secondRecord]));

    const envJson =
      serializeJsonStreamHead({ ...meta, chunkIndex: 0, itemCount: 2 }) +
      serializeJsonStreamChunk([sampleRecords[0]!], false) +
      serializeJsonStreamChunk([secondRecord], true) +
      serializeJsonStreamTail();
    const parsedEnv = JSON.parse(envJson);
    expect(parsedEnv.metadata.itemCount).toBe(2);
    expect(parsedEnv.data.map((r: FollowerRecord) => r.profileId)).toEqual(["10000123", "10000456"]);

    const flatJson =
      serializeJsonStreamHead({ ...meta, chunkIndex: 0, itemCount: 2 }, { flat: true }) +
      serializeJsonStreamChunk([sampleRecords[0]!], false, { flat: true }) +
      serializeJsonStreamChunk([secondRecord], true, { flat: true }) +
      serializeJsonStreamTail({ flat: true });
    const parsedFlat = JSON.parse(flatJson);
    expect(parsedFlat).toHaveLength(2);
    expect(parsedFlat[1].username).toBe("arjun.mehta");
  });
});
