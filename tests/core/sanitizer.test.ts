import { describe, expect, it } from "vitest";
import { scrubSensitiveText } from "../../packages/core/src/sanitizer";

describe("scrubSensitiveText", () => {
  it("redacts Facebook cookies, fb_dtsg, lsd, and bearer authorization tokens", () => {
    const raw =
      'Request failed: cookie="c_user=1000012345678; xs=42%3AabcDef123%3A2; wd=1280x720" ' +
      'fb_dtsg=NAc123_secretToken&lsd=AVo999_secretLsd Authorization: Bearer sk_live_secret999';
    const scrubbed = scrubSensitiveText(raw);

    expect(scrubbed).not.toContain("1000012345678");
    expect(scrubbed).not.toContain("42%3AabcDef123%3A2");
    expect(scrubbed).not.toContain("NAc123_secretToken");
    expect(scrubbed).not.toContain("AVo999_secretLsd");
    expect(scrubbed).not.toContain("sk_live_secret999");
    expect(scrubbed).toContain("[REDACTED]");
  });

  it("redacts JSON-encoded credential keys while preserving regular messages", () => {
    const raw = JSON.stringify({
      message: "Paused on login wall for https://www.facebook.com/nasa/followers",
      cookies: "c_user=999; xs=secret;",
      fb_dtsg: "token-value-123",
    });
    const scrubbed = scrubSensitiveText(raw);

    expect(scrubbed).toContain("Paused on login wall");
    expect(scrubbed).not.toContain("token-value-123");
    expect(scrubbed).not.toContain("c_user=999");
  });
});
