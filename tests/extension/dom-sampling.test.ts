import { describe, expect, it } from "vitest";
import { detectFacebookHeaderSignals } from "../../packages/core/src/dom-parser";
import {
  sampleGateTextFromDom,
  sampleHeaderAndBannerTextFromElements,
  type TextElementLike,
} from "../../apps/extension/src/content/dom-sampling";

function makeEl(textContent: string, children: TextElementLike[] = []): TextElementLike {
  return {
    textContent,
    childElementCount: children.length,
    firstElementChild: children[0] ?? null,
    children,
  };
}

describe("dom-sampling", () => {
  it("caps topSlice, alertText, bottomSlice, and dialogText individually so long top text never truncates dialogs or bottom banners", () => {
    const hugeTop = `Page Header · 1.6M followers ${"x".repeat(4000)}`;
    const children = [
      makeEl(hugeTop),
      makeEl("Card 1"),
      makeEl("Card 2"),
      makeEl("Card 3"),
      makeEl("Card 4"),
      makeEl("Card 5"),
      makeEl("Card 6"),
      makeEl("Footer banner: You'll see names for friends and other Pages."),
    ];
    const main = makeEl("", children);

    const sampled = sampleHeaderAndBannerTextFromElements({
      main,
      alerts: [makeEl("Alert: rate check")],
      dialog: makeEl("Dialog: temporary notice"),
      bodyTextFallback: "",
    });

    expect(sampled.headerText.length).toBeLessThanOrEqual(1500);
    expect(sampled.headerText).toContain("1.6M followers");
    expect(sampled.bannerText).toContain("friends and other Pages");
    expect(sampled.bannerText).toContain("Alert: rate check");
    expect(sampled.bannerText).toContain("Dialog: temporary notice");

    const signals = detectFacebookHeaderSignals({
      headerText: sampled.headerText,
      bannerText: sampled.bannerText,
      followType: "followers",
    });
    expect(signals.reportedTotal).toBe(1_600_000);
    expect(signals.capNotice).toBe(
      "Facebook displays friends and other Pages only for this Page."
    );
  });

  it("never triggers body.innerText reflow when [role='main'] exists even with fewer than 300 wrapper children", () => {
    const wrapper = makeEl("", [
      makeEl("Header block"),
      makeEl("Nested thousands of cards ..."),
      makeEl("This content isn't available right now"),
    ]);
    const main = makeEl("", [wrapper]);

    let innerTextAccessed = false;
    const bodyWithReflowTrap = {
      textContent: "Should not rely on full innerText",
      get innerText(): string {
        innerTextAccessed = true;
        throw new Error("Reflow forbidden when [role='main'] exists");
      },
    };

    const gateText = sampleGateTextFromDom({
      main,
      dialogs: [makeEl("Notice dialog")],
      alerts: [makeEl("Alert banner")],
      body: bodyWithReflowTrap,
    });

    expect(innerTextAccessed).toBe(false);
    expect(gateText).toContain("Header block");
    expect(gateText).toContain("This content isn't available right now");
    expect(gateText).toContain("Notice dialog");
    expect(gateText).toContain("Alert banner");
  });

  it("falls back to bounded body.innerText only when [role='main'] is absent", () => {
    const gateText = sampleGateTextFromDom({
      main: null,
      dialogs: [],
      alerts: [],
      body: {
        innerText: `Log in to Facebook ${"z".repeat(4000)}`,
        textContent: "fallback",
      },
    });

    expect(gateText).toContain("Log in to Facebook");
    expect(gateText.length).toBeLessThanOrEqual(3000);
  });
});
