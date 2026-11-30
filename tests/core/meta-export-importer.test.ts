import { describe, expect, it } from "vitest";
import {
  decodeMetaMojibake,
  parseMetaDyiExport,
} from "../../packages/core/src/meta-export-importer";
import { AudiencePipeline } from "../../packages/core/src/pipeline";

describe("decodeMetaMojibake", () => {
  it("repairs Meta Latin-1 byte-escaped UTF-8 accents, punctuation, and 4-byte emojis", () => {
    expect(decodeMetaMojibake("Jos\u00c3\u00a9 Silva")).toBe("José Silva");
    expect(decodeMetaMojibake("Fran\u00c3\u00a7ois M\u00c3\u00bcller")).toBe("François Müller");
    expect(decodeMetaMojibake("Ana \u00e2\u0080\u0094 Dev \u00f0\u009f\u009a\u0080")).toBe(
      "Ana — Dev 🚀"
    );
    expect(decodeMetaMojibake("Ren\u00c3\u00a9e \u00f0\u009f\u0092\u0099")).toBe("Renée 💙");
  });

  it("leaves ASCII, valid multi-byte UTF-8, and legitimate Latin-1 strings untouched", () => {
    expect(decodeMetaMojibake("")).toBe("");
    expect(decodeMetaMojibake("John Doe")).toBe("John Doe");
    expect(decodeMetaMojibake("Maria 🚀 — Čech")).toBe("Maria 🚀 — Čech");
    expect(decodeMetaMojibake("Café © 2026")).toBe("Café © 2026");
    expect(decodeMetaMojibake("São Paulo")).toBe("São Paulo");
  });
});

describe("parseMetaDyiExport", () => {
  it("parses followers_v2 objects with mojibake repair, URL canonicalization, and epoch timestamps", () => {
    const payload = JSON.stringify({
      followers_v2: [
        {
          title: "",
          media_list_data: [],
          string_list_data: [
            {
              href: "https://m.facebook.com/jose.silva/followers?fbclid=IwAR123",
              value: "Jos\u00c3\u00a9 Silva \u00f0\u009f\u009a\u0080",
              timestamp: 1700000000,
            },
          ],
        },
        {
          string_list_data: [
            {
              href: "https://www.facebook.com/profile.php?id=1000888999&ref=bookmarks",
              value: "Maria Oliveira",
              timestamp: 1700003600,
            },
          ],
        },
      ],
    });

    const result = parseMetaDyiExport(payload, {
      followType: "followers",
      authorizingAccount: "operator@example.com c_user=10001 xs=secret_tok",
      sourceLabel: "followers_v2.json Bearer super_secret_token",
      targetUrl: "https://www.facebook.com/TargetPage/followers",
      collectedAt: "2026-11-30T08:00:00.000Z",
    });

    expect(result.provenance).toEqual({
      sourceKind: "consented_meta_export",
      sourceAdapter: "meta-dyi-json",
      sourceLabel: "followers_v2.json Bearer [REDACTED]",
      authorizingAccount: "operator@example.com c_user=[REDACTED] xs=[REDACTED]",
      targetUrl: "https://www.facebook.com/TargetPage/followers",
      collectedAt: "2026-11-30T08:00:00.000Z",
    });

    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toEqual({
      followType: "followers",
      profileId: "jose.silva",
      username: "jose.silva",
      title: "José Silva 🚀",
      url: "https://www.facebook.com/jose.silva",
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
      sourceInput: "followers_v2.json Bearer [REDACTED]",
      sourceUrl: "https://www.facebook.com/TargetPage/followers",
      extractedAt: "2023-11-14T22:13:20.000Z",
    });

    expect(result.records[1]).toMatchObject({
      followType: "followers",
      profileId: "1000888999",
      username: null,
      title: "Maria Oliveira",
      url: "https://www.facebook.com/profile.php?id=1000888999",
      extractedAt: "2023-11-14T23:13:20.000Z",
    });
  });

  it("supports relationships_followers / following_v2 / friends_v2 where entry.title holds display name and value holds handle", () => {
    const relPayload = JSON.stringify({
      relationships_followers: [
        {
          title: "Ren\u00c3\u00a9e \u00f0\u009f\u0092\u0099",
          string_list_data: [
            {
              href: "https://www.facebook.com/profile.php?id=1000777",
              value: "renee.dev",
              timestamp: 1710000000,
            },
          ],
        },
        {
          title: "Sam Handle Only",
          string_list_data: [
            {
              value: "@sam.handle",
            },
          ],
        },
      ],
    });

    const relResult = parseMetaDyiExport(relPayload, {
      authorizingAccount: "acct_main",
      sourceLabel: "relationships_followers.json",
      collectedAt: "2026-11-30T09:00:00.000Z",
    });

    expect(relResult.records).toHaveLength(2);
    expect(relResult.records[0]).toMatchObject({
      followType: "followers",
      profileId: "1000777",
      username: "renee.dev",
      title: "Renée 💙",
      url: "https://www.facebook.com/profile.php?id=1000777",
    });
    expect(relResult.records[1]).toMatchObject({
      followType: "followers",
      profileId: "sam.handle",
      username: "sam.handle",
      title: "Sam Handle Only",
      url: "https://www.facebook.com/sam.handle",
      extractedAt: "2026-11-30T09:00:00.000Z",
    });

    const followingPayload = JSON.stringify({
      following_v2: [
        {
          string_list_data: [
            {
              href: "https://www.facebook.com/tech.page",
              value: "Tech Page",
              timestamp: 1710000000,
            },
          ],
        },
      ],
    });
    const followingResult = parseMetaDyiExport(followingPayload, {
      authorizingAccount: "acct_main",
      sourceLabel: "following.json",
      collectedAt: "2026-11-30T09:00:00.000Z",
    });
    expect(followingResult.records[0]?.followType).toBe("following");

    const friendsPayload = JSON.stringify({
      friends_v2: [
        {
          name: "Legacy Friend",
          string_list_data: [
            {
              value: "legacy.friend",
            },
          ],
        },
        {
          name: "Ren\u00c3\u00a9e Friend",
          string_list_data: [
            {
              href: "https://www.facebook.com/renee.friend",
              value: "renee.friend",
            },
          ],
        },
      ],
    });
    const friendsResult = parseMetaDyiExport(friendsPayload, {
      followType: "followers",
      authorizingAccount: "acct_main",
      sourceLabel: "friends.json",
      collectedAt: "2026-11-30T09:00:00.000Z",
    });
    expect(friendsResult.records[0]).toMatchObject({
      profileId: "legacy.friend",
      username: "legacy.friend",
      title: "Legacy Friend",
      url: "https://www.facebook.com/legacy.friend",
    });
    expect(friendsResult.records[1]).toMatchObject({
      profileId: "renee.friend",
      username: "renee.friend",
      title: "Renée Friend",
      url: "https://www.facebook.com/renee.friend",
    });

    const relFollowingPayload = JSON.stringify({
      relationships_following: [
        {
          title: "Container Title",
          string_list_data: [
            {
              href: "https://www.facebook.com/first.account",
              value: "First Account",
              timestamp: 1710000000,
            },
            {
              href: "https://www.facebook.com/second.account",
              value: "Second Account",
              timestamp: 1710000100,
            },
          ],
        },
      ],
    });
    const relFollowingRes = parseMetaDyiExport(relFollowingPayload, {
      authorizingAccount: "acct_main",
      sourceLabel: "relationships_following.json",
      targetUrl: "https://www.facebook.com/me/following?c_user=12345&xs=secret_cookie",
      collectedAt: "2026-11-30T09:00:00.000Z",
    });
    expect(relFollowingRes.provenance.targetUrl).toBe(
      "https://www.facebook.com/me/following?c_user=[REDACTED]&xs=[REDACTED]"
    );
    expect(relFollowingRes.records).toHaveLength(2);
    expect(relFollowingRes.records[0]).toMatchObject({
      followType: "following",
      profileId: "first.account",
      title: "First Account",
      sourceUrl: "https://www.facebook.com/me/following?c_user=[REDACTED]&xs=[REDACTED]",
    });
    expect(relFollowingRes.records[1]).toMatchObject({
      followType: "following",
      profileId: "second.account",
      title: "Second Account",
    });
  });

  it("supports top-level array exports, custom first-array-property Meta objects, and empty valid exports", () => {
    const arrayPayload = JSON.stringify([
      {
        title: "Alex Rivera",
        string_list_data: [
          {
            href: "https://www.facebook.com/alex.rivera",
            value: "alex.rivera",
            timestamp: 1705000000,
          },
        ],
      },
    ]);
    const arrayRes = parseMetaDyiExport(arrayPayload, {
      followType: "followers",
      authorizingAccount: "acct_1",
      sourceLabel: "followers_1.json",
    });
    expect(arrayRes.records).toHaveLength(1);
    expect(arrayRes.records[0]?.username).toBe("alex.rivera");

    const customKeyPayload = JSON.stringify({
      metadata_note: "ignore me",
      custom_relationships_following: [
        {
          string_list_data: [
            {
              href: "https://www.facebook.com/custom.user",
              value: "Custom User",
            },
          ],
        },
      ],
    });
    const customRes = parseMetaDyiExport(customKeyPayload, {
      authorizingAccount: "acct_1",
      sourceLabel: "custom.json",
    });
    expect(customRes.records).toHaveLength(1);
    expect(customRes.records[0]?.followType).toBe("following");
    expect(customRes.records[0]?.profileId).toBe("custom.user");

    const emptyKnown = parseMetaDyiExport(JSON.stringify({ followers_v2: [] }), {
      authorizingAccount: "acct_1",
      sourceLabel: "empty.json",
    });
    expect(emptyKnown.records).toEqual([]);

    const emptyArray = parseMetaDyiExport("[]", {
      authorizingAccount: "acct_1",
      sourceLabel: "empty_arr.json",
    });
    expect(emptyArray.records).toEqual([]);
  });

  it("integrates seamlessly with AudiencePipeline for cross-source deduplication", () => {
    const parsed = parseMetaDyiExport(
      JSON.stringify({
        relationships_followers: [
          {
            title: "Jos\u00c3\u00a9 Silva",
            string_list_data: [
              {
                href: "https://www.facebook.com/jose.silva",
                value: "jose.silva",
                timestamp: 1700000000,
              },
            ],
          },
        ],
      }),
      {
        authorizingAccount: "operator@example.com",
        sourceLabel: "dyi_followers.json",
        collectedAt: "2026-11-30T10:00:00.000Z",
      }
    );

    const pipeline = new AudiencePipeline();
    const summary = pipeline.ingestMany(parsed.records, parsed.provenance);
    expect(summary).toEqual({ added: 1, merged: 0, renamed: 0 });
    expect(pipeline.getRecords()[0]?.provenance[0]?.sourceKind).toBe("consented_meta_export");
  });

  it("throws descriptive errors on malformed JSON or non-Meta payloads", () => {
    const opts = {
      authorizingAccount: "acct_1",
      sourceLabel: "bad.json",
    };

    expect(() => parseMetaDyiExport("{not valid json", opts)).toThrow(/invalid.*json/i);
    expect(() => parseMetaDyiExport("null", opts)).toThrow(/meta dyi/i);
    expect(() => parseMetaDyiExport("123", opts)).toThrow(/meta dyi/i);
    expect(() => parseMetaDyiExport("{}", opts)).toThrow(/meta dyi/i);
    expect(() => parseMetaDyiExport(JSON.stringify({ users: [{ name: "Alice" }] }), opts)).toThrow(
      /meta dyi/i
    );
    expect(() => parseMetaDyiExport(JSON.stringify({ followers_v2: "wrong" }), opts)).toThrow(
      /meta dyi/i
    );
    expect(() => parseMetaDyiExport(JSON.stringify([{ foo: "bar" }]), opts)).toThrow(/meta dyi/i);
  });
});
