import { describe, expect, it } from "vitest";
import {
  AudiencePipeline,
  extractNormalizedHandleFromUrl,
} from "../../packages/core/src/pipeline";
import type {
  CanonicalAudienceRecord,
  FollowerRecord,
  ProvenanceEntry,
} from "../../packages/core/src/types";

function makeFollowerRecord(overrides: Partial<FollowerRecord> = {}): FollowerRecord {
  return {
    followType: "followers",
    profileId: "1000888",
    username: "john.doe",
    title: "John Doe",
    url: "https://www.facebook.com/john.doe",
    image: null,
    subtitle: null,
    bio: null,
    category: null,
    location: null,
    workOrEducation: null,
    mutualFriendsCount: null,
    isVerified: false,
    entityType: "Unknown",
    friendshipStatus: null,
    sourceInput: "TargetPage",
    sourceUrl: "https://www.facebook.com/TargetPage/followers",
    extractedAt: "2026-11-28T08:00:00.000Z",
    ...overrides,
  };
}

function makeProvenance(overrides: Partial<ProvenanceEntry> = {}): ProvenanceEntry {
  return {
    sourceKind: "consented_browser_session",
    sourceAdapter: "graphql-parser",
    sourceLabel: "Chrome Extension",
    authorizingAccount: "operator@example.com",
    targetUrl: "https://www.facebook.com/TargetPage/followers",
    collectedAt: "2026-11-28T08:00:00.000Z",
    ...overrides,
  };
}

describe("AudiencePipeline", () => {
  it("deduplicates across sources, merges non-empty metadata, tracks min/max timestamps, and deduplicates provenance", () => {
    const pipeline = new AudiencePipeline();

    const first = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000888",
        username: "john.doe",
        title: "John Doe",
        url: "https://www.facebook.com/john.doe",
        image: null,
        bio: null,
        entityType: "Unknown",
        isVerified: false,
        extractedAt: "2026-11-28T10:00:00.000Z",
      }),
      makeProvenance({
        sourceKind: "consented_browser_session",
        sourceLabel: "Chrome Extension",
        authorizingAccount: "acct_1",
        collectedAt: "2026-11-28T10:00:00.000Z",
      })
    );

    expect(first.isNew).toBe(true);
    expect(first.renamed).toBe(false);
    expect(first.entity.accountStatus).toBe("active");
    expect(first.entity.platform).toBe("facebook");

    // Second ingest from Meta DYI export with richer fields, earlier extractedAt, and later collectedAt
    const second = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000888",
        username: "john.doe",
        url: "https://m.facebook.com/john.doe?ref=ts",
        image: "https://scontent.fbcdn.net/john.jpg",
        subtitle: "4 mutual friends",
        bio: "Systems Engineer",
        category: "Creator",
        location: "Bengaluru",
        workOrEducation: "Works at Acme",
        mutualFriendsCount: 4,
        isVerified: true,
        entityType: "User",
        friendshipStatus: "CAN_REQUEST",
        extractedAt: "2026-11-20T06:00:00.000Z",
      }),
      makeProvenance({
        sourceKind: "consented_meta_export",
        sourceAdapter: "meta-dyi-json",
        sourceLabel: "followers_v2.json",
        authorizingAccount: "acct_2",
        collectedAt: "2026-11-29T12:00:00.000Z",
      })
    );

    expect(second.isNew).toBe(false);
    expect(second.renamed).toBe(false);
    expect(second.entity.image).toBe("https://scontent.fbcdn.net/john.jpg");
    expect(second.entity.subtitle).toBe("4 mutual friends");
    expect(second.entity.bio).toBe("Systems Engineer");
    expect(second.entity.category).toBe("Creator");
    expect(second.entity.location).toBe("Bengaluru");
    expect(second.entity.workOrEducation).toBe("Works at Acme");
    expect(second.entity.mutualFriendsCount).toBe(4);
    expect(second.entity.isVerified).toBe(true);
    expect(second.entity.entityType).toBe("User");
    expect(second.entity.friendshipStatus).toBe("CAN_REQUEST");
    expect(second.entity.firstSeenAt).toBe("2026-11-20T06:00:00.000Z");
    expect(second.entity.lastSeenAt).toBe("2026-11-29T12:00:00.000Z");
    expect(second.entity.provenance).toHaveLength(2);

    // Repeat identical provenance key -> does not duplicate provenance entry
    const repeat = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000888",
        username: "john.doe",
        bio: null,
        isVerified: false,
        extractedAt: "2026-11-30T01:00:00.000Z",
      }),
      makeProvenance({
        sourceKind: "consented_browser_session",
        sourceLabel: "Chrome Extension",
        authorizingAccount: "acct_1",
        collectedAt: "2026-11-30T01:00:00.000Z",
      })
    );

    expect(repeat.isNew).toBe(false);
    expect(repeat.entity.bio).toBe("Systems Engineer");
    expect(repeat.entity.isVerified).toBe(true);
    expect(repeat.entity.provenance).toHaveLength(2);
    expect(repeat.entity.lastSeenAt).toBe("2026-11-30T01:00:00.000Z");
    expect(pipeline.getStats()).toEqual({
      totalUnique: 1,
      activeCount: 1,
      renamedCount: 0,
      missingOrDeletedCount: 0,
    });
  });

  it("upgrades slug-only profileId to immutable numeric profileId on handle match without splitting or false rename", () => {
    const pipeline = new AudiencePipeline();

    const slugFirst = pipeline.ingest(
      makeFollowerRecord({
        profileId: "john.doe",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ sourceLabel: "DOM Scrape" })
    );
    expect(slugFirst.isNew).toBe(true);
    expect(slugFirst.entity.profileId).toBe("john.doe");

    const numericMatch = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000888",
        username: "John.Doe",
        url: "https://m.facebook.com/john.doe?ref=share",
        isVerified: true,
      }),
      makeProvenance({ sourceLabel: "GraphQL Stream" })
    );

    expect(numericMatch.isNew).toBe(false);
    expect(numericMatch.renamed).toBe(false);
    expect(numericMatch.entity.profileId).toBe("1000888");
    expect(numericMatch.entity.accountStatus).toBe("active");
    expect(numericMatch.entity.previousHandles).toEqual([]);
    expect(numericMatch.entity.isVerified).toBe(true);
    expect(numericMatch.entity.provenance).toHaveLength(2);
    expect(pipeline.getRecords()).toHaveLength(1);

    // Reverse: subsequent slug-only record must not downgrade numeric profileId
    const slugLater = pipeline.ingest(
      makeFollowerRecord({
        profileId: "john.doe",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ sourceKind: "consented_meta_export", sourceLabel: "Meta DYI" })
    );
    expect(slugLater.isNew).toBe(false);
    expect(slugLater.renamed).toBe(false);
    expect(slugLater.entity.profileId).toBe("1000888");
    expect(slugLater.entity.provenance).toHaveLength(3);
  });

  it("upgrades missing profileId cleanly when matched by handle", () => {
    const pipeline = new AudiencePipeline();

    pipeline.ingest(
      makeFollowerRecord({
        profileId: "",
        username: "jane.smith",
        url: "https://www.facebook.com/jane.smith",
      }),
      makeProvenance({ sourceLabel: "Meta DYI" })
    );

    const upgraded = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000999",
        username: "jane.smith",
        url: "https://www.facebook.com/jane.smith",
      }),
      makeProvenance({ sourceLabel: "GraphQL" })
    );

    expect(upgraded.isNew).toBe(false);
    expect(upgraded.renamed).toBe(false);
    expect(upgraded.entity.profileId).toBe("1000999");
    expect(pipeline.getRecords()).toHaveLength(1);
  });

  it("detects handle renames via immutable numeric profileId and maps both old and new handles", () => {
    const pipeline = new AudiencePipeline();

    pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000888",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ collectedAt: "2026-11-01T00:00:00.000Z" })
    );

    const renamed = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000888",
        username: "john.new",
        url: "https://m.facebook.com/john.new?ref=ts",
        extractedAt: "2026-11-28T12:00:00.000Z",
      }),
      makeProvenance({ sourceLabel: "Run 2", collectedAt: "2026-11-28T12:00:00.000Z" })
    );

    expect(renamed.isNew).toBe(false);
    expect(renamed.renamed).toBe(true);
    expect(renamed.entity.username).toBe("john.new");
    expect(renamed.entity.url).toBe("https://www.facebook.com/john.new");
    expect(renamed.entity.previousHandles).toEqual(["john.doe"]);
    expect(renamed.entity.accountStatus).toBe("renamed");

    // Stale source referencing old handle still maps to the same canonical entity
    const staleOldHandle = pipeline.ingest(
      makeFollowerRecord({
        profileId: "john.doe",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ sourceKind: "consented_meta_export", sourceLabel: "Archive" })
    );

    expect(staleOldHandle.isNew).toBe(false);
    expect(staleOldHandle.renamed).toBe(false);
    expect(staleOldHandle.entity.profileId).toBe("1000888");
    expect(staleOldHandle.entity.username).toBe("john.new");
    expect(pipeline.getStats()).toEqual({
      totalUnique: 1,
      activeCount: 0,
      renamedCount: 1,
      missingOrDeletedCount: 0,
    });
  });

  it("enriches null username without triggering a false rename", () => {
    const pipeline = new AudiencePipeline();

    pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000777",
        username: null,
        url: "https://www.facebook.com/profile.php?id=1000777",
      }),
      makeProvenance()
    );

    const enriched = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000777",
        username: "alice.wonder",
        url: "https://www.facebook.com/alice.wonder",
      }),
      makeProvenance({ sourceLabel: "Run 2" })
    );

    expect(enriched.isNew).toBe(false);
    expect(enriched.renamed).toBe(false);
    expect(enriched.entity.username).toBe("alice.wonder");
    expect(enriched.entity.url).toBe("https://www.facebook.com/alice.wonder");
    expect(enriched.entity.previousHandles).toEqual([]);
    expect(enriched.entity.accountStatus).toBe("active");
  });

  it("reconciles baseline: marks absent entities missing_or_deleted only when uncapped and leaves absent entities untouched when capped", () => {
    const targetUrl = "https://www.facebook.com/TargetPage/followers";
    const otherTargetUrl = "https://www.facebook.com/OtherPage/followers";

    const baselinePipeline = new AudiencePipeline();
    baselinePipeline.ingestMany(
      [
        makeFollowerRecord({
          profileId: "1000111",
          username: "alice",
          url: "https://www.facebook.com/alice",
          extractedAt: "2026-11-01T00:00:00.000Z",
        }),
        makeFollowerRecord({
          profileId: "1000222",
          username: "bob",
          url: "https://www.facebook.com/bob",
          extractedAt: "2026-11-01T00:00:00.000Z",
        }),
      ],
      makeProvenance({ targetUrl, collectedAt: "2026-11-01T00:00:00.000Z" })
    );
    baselinePipeline.ingest(
      makeFollowerRecord({
        profileId: "1000333",
        username: "carol",
        url: "https://www.facebook.com/carol",
        sourceUrl: otherTargetUrl,
        extractedAt: "2026-11-01T00:00:00.000Z",
      }),
      makeProvenance({ targetUrl: otherTargetUrl, collectedAt: "2026-11-01T00:00:00.000Z" })
    );
    const baseline: CanonicalAudienceRecord[] = baselinePipeline.getRecords();

    // 1. Capped pull only saw Alice -> Bob must stay active (markedMissing: 0)
    const cappedPipeline = new AudiencePipeline();
    cappedPipeline.ingest(
      makeFollowerRecord({
        profileId: "1000111",
        username: "alice",
        url: "https://www.facebook.com/alice",
        extractedAt: "2026-11-29T00:00:00.000Z",
      }),
      makeProvenance({ targetUrl, sourceLabel: "Capped Run", collectedAt: "2026-11-29T00:00:00.000Z" })
    );
    const cappedResult = cappedPipeline.reconcileBaseline(baseline, {
      targetUrl,
      pullWasCapped: true,
      reconciledAt: "2026-11-29T01:00:00.000Z",
    });

    expect(cappedResult).toEqual({ matched: 1, markedMissing: 0 });
    expect(cappedPipeline.getStats()).toEqual({
      totalUnique: 2,
      activeCount: 2,
      renamedCount: 0,
      missingOrDeletedCount: 0,
    });
    const bobCapped = cappedPipeline.getRecords().find((r) => r.profileId === "1000222");
    expect(bobCapped?.accountStatus).toBe("active");
    expect(bobCapped?.missingSince).toBeNull();

    // 2. Uncapped pull saw Alice renamed to alice.v2 -> Alice marked renamed with history, Bob marked missing_or_deleted, Carol untouched by targetUrl scope
    const uncappedPipeline = new AudiencePipeline();
    uncappedPipeline.ingest(
      makeFollowerRecord({
        profileId: "1000111",
        username: "alice.v2",
        url: "https://www.facebook.com/alice.v2",
        extractedAt: "2026-11-30T00:00:00.000Z",
      }),
      makeProvenance({ targetUrl, sourceLabel: "Uncapped Run", collectedAt: "2026-11-30T00:00:00.000Z" })
    );
    const uncappedResult = uncappedPipeline.reconcileBaseline(baseline, {
      targetUrl,
      pullWasCapped: false,
      reconciledAt: "2026-11-30T01:00:00.000Z",
    });

    expect(uncappedResult).toEqual({ matched: 1, markedMissing: 1 });
    expect(uncappedPipeline.getStats()).toEqual({
      totalUnique: 2,
      activeCount: 0,
      renamedCount: 1,
      missingOrDeletedCount: 1,
    });

    const aliceReconciled = uncappedPipeline.getRecords().find((r) => r.profileId === "1000111");
    expect(aliceReconciled?.firstSeenAt).toBe("2026-11-01T00:00:00.000Z");
    expect(aliceReconciled?.previousHandles).toEqual(["alice"]);
    expect(aliceReconciled?.accountStatus).toBe("renamed");
    expect(aliceReconciled?.provenance).toHaveLength(2);

    const bobMissing = uncappedPipeline.getRecords().find((r) => r.profileId === "1000222");
    expect(bobMissing?.accountStatus).toBe("missing_or_deleted");
    expect(bobMissing?.missingSince).toBe("2026-11-30T01:00:00.000Z");

    // 3. If Bob later reappears, missingSince resets to null and status returns to active
    const bobRecovered = uncappedPipeline.ingest(
      makeFollowerRecord({
        profileId: "1000222",
        username: "bob",
        url: "https://www.facebook.com/bob",
        extractedAt: "2026-12-01T00:00:00.000Z",
      }),
      makeProvenance({ targetUrl, sourceLabel: "Recovery Run", collectedAt: "2026-12-01T00:00:00.000Z" })
    );
    expect(bobRecovered.isNew).toBe(false);
    expect(bobRecovered.entity.accountStatus).toBe("active");
    expect(bobRecovered.entity.missingSince).toBeNull();
  });

  it("computes batch summary counts in ingestMany and scrubs secret tokens from provenance", () => {
    const pipeline = new AudiencePipeline();
    const res = pipeline.ingestMany(
      [
        makeFollowerRecord({ profileId: "100001", username: "user.one", url: "https://www.facebook.com/user.one" }),
        makeFollowerRecord({ profileId: "100002", username: "user.two", url: "https://www.facebook.com/user.two" }),
        makeFollowerRecord({ profileId: "100001", username: "user.one", url: "https://www.facebook.com/user.one" }),
        makeFollowerRecord({ profileId: "100002", username: "user.two.renamed", url: "https://www.facebook.com/user.two.renamed" }),
      ],
      makeProvenance({
        authorizingAccount: "operator c_user=12345 xs=secret_token",
      })
    );

    expect(res).toEqual({ added: 2, merged: 2, renamed: 1 });
    const first = pipeline.getRecords()[0]!;
    expect(first.provenance[0]?.authorizingAccount).not.toContain("secret_token");
    expect(first.provenance[0]?.authorizingAccount).toContain("[REDACTED]");
  });

  it("keeps distinct immutable numeric profileIds separate even when they share a reclaimed handle", () => {
    const pipeline = new AudiencePipeline();

    pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000111",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ collectedAt: "2026-11-01T00:00:00.000Z" })
    );

    const renamed = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000111",
        username: "john.new",
        url: "https://www.facebook.com/john.new",
      }),
      makeProvenance({ sourceLabel: "Run 2", collectedAt: "2026-11-10T00:00:00.000Z" })
    );
    expect(renamed.renamed).toBe(true);

    // Different immutable numeric user claims the reclaimed @john.doe handle
    const newOwner = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000222",
        username: "@john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ sourceLabel: "Run 3", collectedAt: "2026-11-20T00:00:00.000Z" })
    );

    expect(newOwner.isNew).toBe(true);
    expect(newOwner.renamed).toBe(false);
    expect(newOwner.entity.profileId).toBe("1000222");
    expect(newOwner.entity.username).toBe("john.doe");

    const records = pipeline.getRecords();
    expect(records).toHaveLength(2);
    expect(records.map((r) => r.profileId)).toEqual(["1000111", "1000222"]);

    // Subsequent observation of 1000111 keeps both entities distinct and ownership accurate
    const subsequentFirst = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000111",
        username: "john.new",
        url: "https://www.facebook.com/john.new",
      }),
      makeProvenance({ sourceLabel: "Run 4", collectedAt: "2026-11-25T00:00:00.000Z" })
    );
    expect(subsequentFirst.isNew).toBe(false);
    expect(subsequentFirst.entity.profileId).toBe("1000111");

    // Slug-only lookup for john.doe resolves to current active owner 1000222, not 1000111
    const slugActiveOwner = pipeline.ingest(
      makeFollowerRecord({
        profileId: "john.doe",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ sourceLabel: "Run 5", collectedAt: "2026-11-26T00:00:00.000Z" })
    );
    expect(slugActiveOwner.isNew).toBe(false);
    expect(slugActiveOwner.entity.profileId).toBe("1000222");
  });

  it("normalizes @-prefixed usernames consistently without triggering false renames", () => {
    const pipeline = new AudiencePipeline();

    const first = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000111",
        username: "@john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ sourceLabel: "Run 1" })
    );
    expect(first.isNew).toBe(true);
    expect(first.entity.username).toBe("john.doe");

    const second = pipeline.ingest(
      makeFollowerRecord({
        profileId: "1000111",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ sourceLabel: "Run 2" })
    );
    expect(second.isNew).toBe(false);
    expect(second.renamed).toBe(false);
    expect(second.entity.username).toBe("john.doe");
    expect(second.entity.accountStatus).toBe("active");
    expect(second.entity.previousHandles).toEqual([]);

    // Also verify @-prefix handling during reconcileBaseline
    const baselineWithAt: CanonicalAudienceRecord[] = [
      {
        ...first.entity,
        username: "@john.doe",
      },
    ];
    const reconciled = pipeline.reconcileBaseline(baselineWithAt, {
      pullWasCapped: false,
      reconciledAt: "2026-11-30T12:00:00.000Z",
    });
    expect(reconciled).toEqual({ matched: 1, markedMissing: 0 });
    expect(pipeline.getRecords()[0]?.accountStatus).toBe("active");
    expect(pipeline.getRecords()[0]?.previousHandles).toEqual([]);
    expect(extractNormalizedHandleFromUrl("https://www.facebook.com/@john.doe")).toBe("john.doe");
  });

  it("preserves active handle ownership when reconcileBaseline inserts an absent former owner of the same handle", () => {
    const targetUrl = "https://www.facebook.com/TargetPage/followers";
    const baselinePipeline = new AudiencePipeline();
    baselinePipeline.ingest(
      makeFollowerRecord({
        profileId: "1000111",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
        extractedAt: "2026-11-01T00:00:00.000Z",
      }),
      makeProvenance({ targetUrl, collectedAt: "2026-11-01T00:00:00.000Z" })
    );
    const baseline = baselinePipeline.getRecords();

    // Current run sees new active owner 1000222 on john.doe (while former owner 1000111 is absent)
    const currentPipeline = new AudiencePipeline();
    currentPipeline.ingest(
      makeFollowerRecord({
        profileId: "1000222",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
        extractedAt: "2026-11-29T00:00:00.000Z",
      }),
      makeProvenance({ targetUrl, sourceLabel: "Current Run", collectedAt: "2026-11-29T00:00:00.000Z" })
    );

    const reconciled = currentPipeline.reconcileBaseline(baseline, {
      targetUrl,
      pullWasCapped: false,
      reconciledAt: "2026-11-30T00:00:00.000Z",
    });
    expect(reconciled).toEqual({ matched: 0, markedMissing: 1 });

    // Slug-only record for john.doe must still resolve to active owner 1000222 (not absent 1000111)
    const slugMatch = currentPipeline.ingest(
      makeFollowerRecord({
        profileId: "john.doe",
        username: "john.doe",
        url: "https://www.facebook.com/john.doe",
      }),
      makeProvenance({ targetUrl, sourceLabel: "DOM Followup" })
    );
    expect(slugMatch.isNew).toBe(false);
    expect(slugMatch.entity.profileId).toBe("1000222");
    expect(slugMatch.entity.accountStatus).toBe("active");
    expect(currentPipeline.getRecords()).toHaveLength(2);
  });
});
