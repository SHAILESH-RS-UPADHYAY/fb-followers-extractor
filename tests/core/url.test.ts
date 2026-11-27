import { describe, expect, it } from "vitest";
import {
  canonicalizeProfileUrl,
  expandBulkInputs,
  extractUsernameFromUrl,
  normalizeTargetInput,
  parseBulkInputs,
} from "../../packages/core/src/url";

describe("normalizeTargetInput", () => {
  it("normalizes vanity URLs, mobile subdomains, and tracking params", () => {
    const res = normalizeTargetInput(
      "https://m.facebook.com/Cristiano/?fbclid=abc123&mibextid=xyz",
      "followers"
    );
    expect(res.kind).toBe("direct");
    expect(res.targetUrl).toBe("https://www.facebook.com/Cristiano/followers");
    expect(res.slugOrId).toBe("Cristiano");
  });

  it("normalizes profile.php?id= URLs and preserves sk parameter", () => {
    const res = normalizeTargetInput(
      "https://web.facebook.com/profile.php?id=100001234567890&ref=bookmarks",
      "following"
    );
    expect(res.kind).toBe("direct");
    expect(res.targetUrl).toBe(
      "https://www.facebook.com/profile.php?id=100001234567890&sk=following"
    );
    expect(res.slugOrId).toBe("100001234567890");
  });

  it("preserves non-facebook local fixture URLs when allowLocalhost is true", () => {
    const res = normalizeTargetInput(
      "http://127.0.0.1:4123/TestBrand/followers",
      "followers",
      { allowLocalhost: true }
    );
    expect(res.kind).toBe("direct");
    expect(res.targetUrl).toBe("http://127.0.0.1:4123/TestBrand/followers");
    expect(res.slugOrId).toBe("TestBrand");
  });

  it("normalizes bare @handles, usernames, and numeric IDs", () => {
    expect(normalizeTargetInput("@zuck", "followers").targetUrl).toBe(
      "https://www.facebook.com/zuck/followers"
    );
    expect(normalizeTargetInput("nasa.earth", "following").targetUrl).toBe(
      "https://www.facebook.com/nasa.earth/following"
    );
    expect(normalizeTargetInput("10000987654321", "followers").targetUrl).toBe(
      "https://www.facebook.com/profile.php?id=10000987654321&sk=followers"
    );
  });

  it("resolves multi-word display names as search targets", () => {
    const res = normalizeTargetInput("Virat Kohli", "followers");
    expect(res.kind).toBe("search");
    expect(res.targetUrl).toBe("https://www.facebook.com/search/people/?q=Virat%20Kohli");
  });

  it("rejects non-Facebook URLs and empty input", () => {
    expect(() => normalizeTargetInput("https://instagram.com/user", "followers")).toThrow();
    expect(() => normalizeTargetInput("   ", "followers")).toThrow();
  });
});

describe("parseBulkInputs & profile helpers", () => {
  it("parses mixed newline/comma inputs and separates invalid entries", () => {
    const parsed = parseBulkInputs("zuck\nhttps://example.com/bad, 10000123456", "followers");
    expect(parsed.valid).toHaveLength(2);
    expect(parsed.invalid).toHaveLength(1);
  });

  it("canonicalizes profile URLs and extracts username", () => {
    const url = canonicalizeProfileUrl("https://m.facebook.com/john.doe/?fref=nf");
    expect(url).toBe("https://www.facebook.com/john.doe");
    expect(extractUsernameFromUrl(url)).toBe("john.doe");
    expect(extractUsernameFromUrl("https://www.facebook.com/profile.php?id=12345")).toBeNull();
  });

  it("expands followSelection 'both' into followers and following targets", () => {
    const expanded = expandBulkInputs("@nasa\n10000123456", "both");
    expect(expanded.invalid).toHaveLength(0);
    expect(expanded.valid.map((t) => t.targetUrl)).toEqual([
      "https://www.facebook.com/nasa/followers",
      "https://www.facebook.com/nasa/following",
      "https://www.facebook.com/profile.php?id=10000123456&sk=followers",
      "https://www.facebook.com/profile.php?id=10000123456&sk=following",
    ]);
  });
});
