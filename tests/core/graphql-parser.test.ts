import { describe, expect, it } from "vitest";
import {
  extractRecordsFromGraphqlPayload,
  parseSubtitleDetails,
} from "../../packages/core/src/graphql-parser";

const ctx = {
  followType: "followers" as const,
  sourceInput: "TestPage",
  sourceUrl: "https://www.facebook.com/TestPage/followers",
  extractedAt: "2026-11-27T07:30:00.000Z",
};

describe("parseSubtitleDetails", () => {
  it("extracts mutual friends count, location, and work/education from compound subtitle", () => {
    const parsed = parseSubtitleDetails(
      "14 mutual friends · Lives in London, UK · Works at Analytical Engine"
    );
    expect(parsed.mutualFriendsCount).toBe(14);
    expect(parsed.location).toBe("London, UK");
    expect(parsed.workOrEducation).toBe("Works at Analytical Engine");
  });

  it("handles singular mutual friend and Studies at snippets", () => {
    const parsed = parseSubtitleDetails("1 mutual friend · Studies at MIT · From Boston");
    expect(parsed.mutualFriendsCount).toBe(1);
    expect(parsed.workOrEducation).toBe("Studies at MIT");
    expect(parsed.location).toBe("Boston");
  });

  it("returns nulls cleanly when subtitle is empty or unrecognized", () => {
    expect(parseSubtitleDetails(null)).toEqual({
      location: null,
      workOrEducation: null,
      mutualFriendsCount: null,
    });
  });
});

describe("extractRecordsFromGraphqlPayload", () => {
  it("strips for (;;); prefix, skips error lines in NDJSON, and extracts rich profile nodes", () => {
    const line1 = JSON.stringify({ errors: [{ message: "minor warning" }] });
    const line2 = JSON.stringify({
      data: {
        node: {
          pageItems: {
            edges: [
              {
                node: {
                  __typename: "User",
                  id: "100001234567",
                  name: "Ada Lovelace",
                  url: "https://www.facebook.com/ada.lovelace?ref=followers",
                  profile_picture: { uri: "https://scontent.fbcdn.net/ada.jpg" },
                  subtitle_text: {
                    text: "14 mutual friends · Lives in London, UK · Works at Analytical Engine",
                  },
                  bio_text: { text: "Mathematician & computing pioneer" },
                  category_type: "Digital creator",
                  is_verified: true,
                  friendship_status: "CAN_REQUEST",
                },
              },
              {
                node: {
                  __typename: "Page",
                  id: "20000999",
                  name: "Science Lab",
                  profile_url: "https://www.facebook.com/profile.php?id=20000999",
                  image: { uri: "https://scontent.fbcdn.net/lab.jpg" },
                  social_context: { text: "Science & Tech · 50K followers" },
                  is_verified: false,
                },
              },
            ],
          },
        },
      },
    });

    const payload = `for (;;);\n${line1}\n${line2}`;
    const records = extractRecordsFromGraphqlPayload(payload, ctx);

    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({
      followType: "followers",
      profileId: "100001234567",
      username: "ada.lovelace",
      title: "Ada Lovelace",
      url: "https://www.facebook.com/ada.lovelace",
      image: "https://scontent.fbcdn.net/ada.jpg",
      subtitle: "14 mutual friends · Lives in London, UK · Works at Analytical Engine",
      bio: "Mathematician & computing pioneer",
      category: "Digital creator",
      location: "London, UK",
      workOrEducation: "Works at Analytical Engine",
      mutualFriendsCount: 14,
      isVerified: true,
      entityType: "User",
      friendshipStatus: "CAN_REQUEST",
      sourceInput: "TestPage",
      sourceUrl: "https://www.facebook.com/TestPage/followers",
      extractedAt: "2026-11-27T07:30:00.000Z",
    });

    expect(records[1]?.profileId).toBe("20000999");
    expect(records[1]?.username).toBeNull();
    expect(records[1]?.entityType).toBe("Page");
    expect(records[1]?.isVerified).toBe(false);
  });

  it("ignores non-profile objects and returns empty array for malformed payloads", () => {
    expect(extractRecordsFromGraphqlPayload("not-json-at-all", ctx)).toEqual([]);
    const nonProfile = JSON.stringify({
      data: { viewer: { actor: { id: "1" } }, feedback: { id: "fb1", text: "ok" } },
    });
    expect(extractRecordsFromGraphqlPayload(nonProfile, ctx)).toEqual([]);
  });
});
