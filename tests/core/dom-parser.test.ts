import { describe, expect, it } from "vitest";
import {
  detectAccessGate,
  extractRecordsFromDomCandidates,
} from "../../packages/core/src/dom-parser";

const ctx = {
  followType: "following" as const,
  sourceInput: "@brand",
  sourceUrl: "https://www.facebook.com/brand/following",
  extractedAt: "2026-11-27T07:45:00.000Z",
};

describe("extractRecordsFromDomCandidates", () => {
  it("normalizes valid profile cards and filters Facebook chrome/navigation and self-header links", () => {
    const records = extractRecordsFromDomCandidates(
      [
        {
          href: "https://www.facebook.com/groups/123456/",
          title: "Random Group",
          image: null,
          subtitleLines: [],
          isVerified: false,
          actionLabel: null,
        },
        {
          href: "https://www.facebook.com/l.php?u=https%3A%2F%2Fexample.com",
          title: "Learn more",
          image: null,
          subtitleLines: [],
          isVerified: false,
          actionLabel: null,
        },
        {
          href: "https://www.facebook.com/brand",
          title: "1.6M followers",
          image: null,
          subtitleLines: ["1.6M followers · 2 following"],
          isVerified: false,
          actionLabel: null,
        },
        {
          href: "https://www.facebook.com/login.php",
          title: "Log in",
          image: null,
          subtitleLines: [],
          isVerified: false,
          actionLabel: null,
        },
        {
          href: "https://m.facebook.com/grace.hopper/?fbclid=999",
          title: "Grace Hopper",
          image: "https://scontent.fbcdn.net/grace.jpg",
          subtitleLines: ["8 mutual friends", "Works at Compiler Lab · Lives in Arlington"],
          isVerified: true,
          actionLabel: "Following",
        },
        {
          href: "https://www.facebook.com/profile.php?id=1000555444333",
          title: "Alan Turing",
          image: null,
          subtitleLines: ["Computer Scientist"],
          isVerified: false,
          actionLabel: "Add friend",
        },
      ],
      ctx
    );

    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      followType: "following",
      profileId: "grace.hopper",
      username: "grace.hopper",
      title: "Grace Hopper",
      url: "https://www.facebook.com/grace.hopper",
      image: "https://scontent.fbcdn.net/grace.jpg",
      location: "Arlington",
      workOrEducation: "Works at Compiler Lab",
      mutualFriendsCount: 8,
      isVerified: true,
      friendshipStatus: "Following",
    });
    expect(records[1]).toMatchObject({
      profileId: "1000555444333",
      username: null,
      title: "Alan Turing",
      bio: "Computer Scientist",
      friendshipStatus: "Add friend",
    });
  });
});

describe("detectAccessGate", () => {
  it("detects login walls, checkpoints, privacy restrictions, and rate limits", () => {
    expect(
      detectAccessGate({
        url: "https://www.facebook.com/login/?next=...",
        hasLoginForm: true,
        bodyTextSnippet: "Log in to Facebook",
      })
    ).toBe("login_wall");

    expect(
      detectAccessGate({
        url: "https://www.facebook.com/checkpoint/828281/",
        hasLoginForm: false,
        bodyTextSnippet: "Confirm your identity to continue",
      })
    ).toBe("checkpoint");

    expect(
      detectAccessGate({
        url: "https://www.facebook.com/user/followers",
        hasLoginForm: false,
        bodyTextSnippet: "This content isn't available right now",
      })
    ).toBe("privacy_restricted");

    expect(
      detectAccessGate({
        url: "https://www.facebook.com/user/followers",
        hasLoginForm: false,
        bodyTextSnippet: "You're Temporarily Blocked from using this feature",
      })
    ).toBe("rate_limited");

    expect(
      detectAccessGate({
        url: "https://www.facebook.com/user/followers",
        hasLoginForm: false,
        bodyTextSnippet: "Followers · Ada Lovelace · Grace Hopper",
      })
    ).toBeNull();
  });
});
