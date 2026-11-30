import { describe, expect, it } from "vitest";
import {
  AUDITED_CSV_COLUMNS,
  CSV_COLUMNS,
  serializeAuditedCsvHeader,
  serializeAuditedCsvRows,
  serializeAuditedRecordsToCsv,
  serializeCanonicalJsonStreamChunk,
  serializeCanonicalJsonStreamHead,
  serializeCanonicalJsonStreamTail,
  serializeCsvHeader,
  serializeCsvRows,
  serializeJsonStreamChunk,
  serializeJsonStreamHead,
  serializeJsonStreamTail,
  serializeRecordsToCsv,
  serializeRecordsToJson,
} from "../../packages/core/src/exporter";
import type {
  CanonicalAudienceRecord,
  ChunkMetadata,
  FollowerRecord,
} from "../../packages/core/src/types";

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

  it("serializes 24-column audited UTF-8 BOM RFC 4180 CSV and streams canonical JSON cleanly", () => {
    expect(AUDITED_CSV_COLUMNS).toHaveLength(24);
    expect(AUDITED_CSV_COLUMNS).toEqual([
      ...CSV_COLUMNS,
      "accountStatus",
      "previousHandles",
      "firstSeenAt",
      "lastSeenAt",
      "missingSince",
      "authorizingAccount",
    ]);

    const canonicalRecords: CanonicalAudienceRecord[] = [
      {
        ...sampleRecords[0]!,
        entityKey: "fb:id:10000123",
        platform: "facebook",
        previousHandles: ["maria.old", "maria.v1"],
        accountStatus: "renamed",
        firstSeenAt: "2026-10-01T00:00:00.000Z",
        lastSeenAt: "2026-11-27T08:10:00.000Z",
        missingSince: null,
        provenance: [
          {
            sourceKind: "consented_browser_session",
            sourceAdapter: "graphql-parser",
            sourceLabel: "Chrome Extension",
            authorizingAccount: "acct_primary",
            targetUrl: "https://www.facebook.com/TestPage/followers",
            collectedAt: "2026-11-27T08:10:00.000Z",
          },
          {
            sourceKind: "consented_meta_export",
            sourceAdapter: "meta-dyi-json",
            sourceLabel: "followers_v2.json",
            authorizingAccount: "acct_secondary",
            targetUrl: "https://www.facebook.com/TestPage/followers",
            collectedAt: "2026-11-28T09:00:00.000Z",
          },
          {
            sourceKind: "consented_browser_session",
            sourceAdapter: "dom-parser",
            sourceLabel: "CLI",
            authorizingAccount: "acct_primary",
            targetUrl: "https://www.facebook.com/TestPage/followers",
            collectedAt: "2026-11-29T09:00:00.000Z",
          },
        ],
      },
      {
        ...sampleRecords[0]!,
        profileId: "10000456",
        username: "arjun.mehta",
        title: "Arjun Mehta",
        url: "https://www.facebook.com/arjun.mehta",
        bio: null,
        entityKey: "fb:id:10000456",
        platform: "facebook",
        previousHandles: [],
        accountStatus: "missing_or_deleted",
        firstSeenAt: "2026-10-15T00:00:00.000Z",
        lastSeenAt: "2026-11-15T00:00:00.000Z",
        missingSince: "2026-11-29T00:00:00.000Z",
        provenance: [
          {
            sourceKind: "consented_browser_session",
            sourceAdapter: "graphql-parser",
            sourceLabel: "CLI",
            authorizingAccount: "acct_primary",
            targetUrl: "https://www.facebook.com/TestPage/followers",
            collectedAt: "2026-11-15T00:00:00.000Z",
          },
        ],
      },
    ];

    const header = serializeAuditedCsvHeader();
    expect(header).toBe(`\uFEFF${AUDITED_CSV_COLUMNS.join(",")}\r\n`);

    const streamedAuditedCsv =
      header +
      serializeAuditedCsvRows([canonicalRecords[0]!]) +
      serializeAuditedCsvRows([canonicalRecords[1]!]);
    const fullAuditedCsv = serializeAuditedRecordsToCsv(canonicalRecords);
    expect(streamedAuditedCsv).toBe(fullAuditedCsv);
    expect(fullAuditedCsv.startsWith("\uFEFF")).toBe(true);

    const lines = fullAuditedCsv.slice(1).trimEnd().split("\r\n");
    expect(lines[0]).toBe(AUDITED_CSV_COLUMNS.join(","));
    expect(fullAuditedCsv).toContain("renamed,maria.old | maria.v1,2026-10-01T00:00:00.000Z,2026-11-27T08:10:00.000Z,,acct_primary | acct_secondary");
    expect(fullAuditedCsv).toContain("missing_or_deleted,,2026-10-15T00:00:00.000Z,2026-11-15T00:00:00.000Z,2026-11-29T00:00:00.000Z,acct_primary");

    // Empty rows return ""
    expect(serializeAuditedCsvRows([])).toBe("");
    expect(serializeCanonicalJsonStreamChunk([], false)).toBe("");

    // Canonical JSON streaming in envelope mode
    const canonicalEnvelopeJson =
      serializeCanonicalJsonStreamHead({ ...meta, chunkIndex: 0, itemCount: 2 }) +
      serializeCanonicalJsonStreamChunk([canonicalRecords[0]!], false) +
      serializeCanonicalJsonStreamChunk([canonicalRecords[1]!], true) +
      serializeCanonicalJsonStreamTail();
    const parsedEnvelope = JSON.parse(canonicalEnvelopeJson);
    expect(parsedEnvelope.metadata.itemCount).toBe(2);
    expect(parsedEnvelope.data).toHaveLength(2);
    expect(parsedEnvelope.data[0].accountStatus).toBe("renamed");
    expect(parsedEnvelope.data[0].previousHandles).toEqual(["maria.old", "maria.v1"]);
    expect(parsedEnvelope.data[1].missingSince).toBe("2026-11-29T00:00:00.000Z");

    // Canonical JSON streaming in flat mode
    const canonicalFlatJson =
      serializeCanonicalJsonStreamHead({ ...meta, chunkIndex: 0, itemCount: 2 }, { flat: true }) +
      serializeCanonicalJsonStreamChunk([canonicalRecords[0]!], false, { flat: true }) +
      serializeCanonicalJsonStreamChunk([canonicalRecords[1]!], true, { flat: true }) +
      serializeCanonicalJsonStreamTail({ flat: true });
    const parsedCanonicalFlat = JSON.parse(canonicalFlatJson);
    expect(Array.isArray(parsedCanonicalFlat)).toBe(true);
    expect(parsedCanonicalFlat).toHaveLength(2);
    expect(parsedCanonicalFlat[0].entityKey).toBe("fb:id:10000123");

    // Defense-in-depth: audited CSV redacts accidental leaked cookie/bearer secrets in authorizingAccount
    const dirtyCanonical: CanonicalAudienceRecord = {
      ...canonicalRecords[0]!,
      provenance: [
        {
          ...canonicalRecords[0]!.provenance[0]!,
          authorizingAccount: "operator xs=leaked_xs_val Bearer secret_bearer_token",
        },
      ],
    };
    const dirtyCsv = serializeAuditedRecordsToCsv([dirtyCanonical]);
    expect(dirtyCsv).not.toContain("leaked_xs_val");
    expect(dirtyCsv).not.toContain("secret_bearer_token");
    expect(dirtyCsv).toContain("operator xs=[REDACTED] Bearer [REDACTED]");
  });
});
