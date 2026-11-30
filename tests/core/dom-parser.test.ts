import { describe, expect, it } from "vitest";
import {
  classifyPrivacySignal,
  detectAccessGate,
  detectFacebookHeaderSignals,
  extractRecordsFromDomCandidates,
  parseCompactCount,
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

    expect(
      detectAccessGate({
        url: "https://www.facebook.com/acme/followers",
        hasLoginForm: false,
        bodyTextSnippet: "You'll see names and profile pictures displayed for friends and other Pages.",
      })
    ).toBeNull();

    expect(
      detectAccessGate({
        url: "https://www.facebook.com/user/following",
        hasLoginForm: false,
        bodyTextSnippet: "No following to show",
      })
    ).toBe("privacy_restricted");
  });
});

describe("parseCompactCount", () => {
  it("parses compact suffixes, comma-formatted integers, plain integers, and Facebook counter labels", () => {
    expect(parseCompactCount("1.6M")).toBe(1_600_000);
    expect(parseCompactCount("1.6M followers")).toBe(1_600_000);
    expect(parseCompactCount("842K")).toBe(842_000);
    expect(parseCompactCount("842K followers")).toBe(842_000);
    expect(parseCompactCount("12,340")).toBe(12_340);
    expect(parseCompactCount("12,340 followers")).toBe(12_340);
    expect(parseCompactCount("5")).toBe(5);
    expect(parseCompactCount("5 following")).toBe(5);
    expect(parseCompactCount("1.25B")).toBe(1_250_000_000);
    expect(parseCompactCount(" 4.1 m ")).toBe(4_100_000);
    expect(parseCompactCount("0 followers")).toBe(0);
  });

  it("returns null for invalid, empty, negative, or non-numeric strings", () => {
    expect(parseCompactCount("")).toBeNull();
    expect(parseCompactCount("   ")).toBeNull();
    expect(parseCompactCount("-5")).toBeNull();
    expect(parseCompactCount("-1.6M")).toBeNull();
    expect(parseCompactCount("NaN")).toBeNull();
    expect(parseCompactCount("Infinity")).toBeNull();
    expect(parseCompactCount("abc")).toBeNull();
    expect(parseCompactCount("1.2.3M")).toBeNull();
    expect(parseCompactCount("12,34")).toBeNull();
    expect(parseCompactCount("10X")).toBeNull();
    expect(parseCompactCount("No followers to show")).toBeNull();
  });
});

describe("detectFacebookHeaderSignals", () => {
  it("extracts reportedTotal matching the requested followType from headerText", () => {
    expect(
      detectFacebookHeaderSignals({
        headerText: "Acme Brand · 1.6M followers · 12 following",
        bannerText: "",
        followType: "followers",
      })
    ).toEqual({
      reportedTotal: 1_600_000,
      capNotice: null,
    });

    expect(
      detectFacebookHeaderSignals({
        headerText: "Acme Brand · 1.6M followers · 12 following",
        bannerText: "",
        followType: "following",
      })
    ).toEqual({
      reportedTotal: 12,
      capNotice: null,
    });

    expect(
      detectFacebookHeaderSignals({
        headerText: "Jane Doe · 842K followers",
        bannerText: "",
        followType: "following",
      })
    ).toEqual({
      reportedTotal: null,
      capNotice: null,
    });

    expect(
      detectFacebookHeaderSignals({
        headerText: "Broken Counter · -5 followers",
        bannerText: "",
        followType: "followers",
      })
    ).toEqual({
      reportedTotal: null,
      capNotice: null,
    });
  });

  it("detects Facebook visibility cap and restriction banners in bannerText or headerText", () => {
    const friendsAndPages = detectFacebookHeaderSignals({
      headerText: "Acme Brand · 1.6M followers",
      bannerText: "You'll see names and profile pictures displayed for friends and other Pages.",
      followType: "followers",
    });
    expect(friendsAndPages.reportedTotal).toBe(1_600_000);
    expect(friendsAndPages.capNotice).toBe("Facebook displays friends and other Pages only for this Page.");

    const onlyFriends = detectFacebookHeaderSignals({
      headerText: "Private User · Only friends can see who follows this profile",
      bannerText: "",
      followType: "followers",
    });
    expect(onlyFriends.reportedTotal).toBeNull();
    expect(onlyFriends.capNotice).toMatch(/only friends/i);

    expect(
      detectFacebookHeaderSignals({
        headerText: "Empty Profile",
        bannerText: "No followers to show",
        followType: "followers",
      }).capNotice
    ).toMatch(/no followers/i);

    expect(
      detectFacebookHeaderSignals({
        headerText: "Empty Profile",
        bannerText: "No following to show",
        followType: "following",
      }).capNotice
    ).toMatch(/no following/i);

    expect(
      detectFacebookHeaderSignals({
        headerText: "Profile",
        bannerText: "This content isn't available right now",
        followType: "followers",
      }).capNotice
    ).toMatch(/content isn't available/i);

    expect(
      detectFacebookHeaderSignals({
        headerText: "Profile",
        bannerText: "This page isn’t available",
        followType: "followers",
      }).capNotice
    ).toMatch(/page isn't available/i);
  });
});

describe("classifyPrivacySignal", () => {
  it("distinguishes explicit_private from soft_unavailable and returns null otherwise", () => {
    expect(
      classifyPrivacySignal({
        url: "https://www.facebook.com/private.user/followers",
        hasLoginForm: false,
        bodyTextSnippet: "Only friends can see who follows this profile",
      })
    ).toBe("explicit_private");

    expect(
      classifyPrivacySignal({
        url: "https://www.facebook.com/empty.user/followers",
        hasLoginForm: false,
        bodyTextSnippet: "No followers to show",
      })
    ).toBe("explicit_private");

    expect(
      classifyPrivacySignal({
        url: "https://www.facebook.com/empty.user/following",
        hasLoginForm: false,
        bodyTextSnippet: "No following to show",
      })
    ).toBe("explicit_private");

    expect(
      classifyPrivacySignal({
        url: "https://www.facebook.com/cooldown.user/followers",
        hasLoginForm: false,
        bodyTextSnippet: "This content isn't available right now",
      })
    ).toBe("soft_unavailable");

    expect(
      classifyPrivacySignal({
        url: "https://www.facebook.com/cooldown.user/followers",
        hasLoginForm: false,
        bodyTextSnippet: "This page isn't available",
      })
    ).toBe("soft_unavailable");

    expect(
      classifyPrivacySignal({
        url: "https://www.facebook.com/acme/followers",
        hasLoginForm: false,
        bodyTextSnippet: "You'll see names and profile pictures displayed for friends and other Pages.",
      })
    ).toBeNull();

    expect(
      classifyPrivacySignal({
        url: "https://www.facebook.com/login/",
        hasLoginForm: true,
        bodyTextSnippet: "Log in to Facebook",
      })
    ).toBeNull();
  });
});
