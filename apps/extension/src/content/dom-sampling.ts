/** Minimal structural DOM interface so sampling helpers remain unit-testable without jsdom. */
export interface TextElementLike {
  textContent: string | null;
  childElementCount: number;
  firstElementChild: TextElementLike | null;
  children: ArrayLike<TextElementLike>;
}

/** Minimal `document.body` surface used only when `[role="main"]` is absent. */
export interface BodyTextFallbackLike {
  innerText?: string | null;
  textContent?: string | null;
}

const HEADER_PART_CAP = 1500;
const GATE_SNIPPET_CAP = 3000;

function unwrapSingleChildContainers(root: TextElementLike, maxDepth = 4): TextElementLike {
  let current: TextElementLike = root;
  for (let depth = 0; depth < maxDepth && current.childElementCount === 1; depth++) {
    const child = current.firstElementChild;
    if (!child) break;
    current = child;
  }
  return current;
}

function readBoundedEdgeBlock(el: TextElementLike, edgeCount: number, maxChars: number): string {
  if (el.childElementCount > edgeCount * 2) {
    const children = Array.from(el.children);
    const head = children
      .slice(0, edgeCount)
      .map((child) => (child.textContent ?? "").slice(0, maxChars))
      .join(" ");
    const tail = children
      .slice(-edgeCount)
      .map((child) => (child.textContent ?? "").slice(-maxChars))
      .join(" ");
    return `${head} ${tail}`.trim();
  }
  return (el.textContent ?? "").slice(0, maxChars);
}

/**
 * Samples header follower/following counters and banner/alert/dialog notices from `[role="main"]`
 * without triggering synchronous `.innerText` layout reflow or allowing long header text to
 * truncate alerts, dialogs, or bottom cap notices.
 */
export function sampleHeaderAndBannerTextFromElements(input: {
  main: TextElementLike | null;
  alerts: readonly TextElementLike[];
  dialog: TextElementLike | null;
  bodyTextFallback: string;
}): { headerText: string; bannerText: string } {
  const dialogText = (input.dialog?.textContent ?? "").slice(0, HEADER_PART_CAP);
  const alertText = input.alerts
    .slice(0, 5)
    .map((el) => (el.textContent ?? "").slice(0, 500))
    .join(" ")
    .slice(0, HEADER_PART_CAP);

  if (!input.main) {
    const fallback = input.bodyTextFallback.slice(0, HEADER_PART_CAP);
    return {
      headerText: fallback,
      bannerText: [fallback, alertText, dialogText].filter(Boolean).join(" "),
    };
  }

  const container = unwrapSingleChildContainers(input.main);
  const children = Array.from(container.children);
  if (children.length === 0) {
    const text = (container.textContent ?? "").slice(0, HEADER_PART_CAP);
    return {
      headerText: text,
      bannerText: [text, alertText, dialogText].filter(Boolean).join(" "),
    };
  }

  const topSlice = children
    .slice(0, 6)
    .map((el) => readBoundedEdgeBlock(el, 5, HEADER_PART_CAP))
    .join(" ")
    .slice(0, HEADER_PART_CAP);

  const tailElements =
    children.length > 6 ? children.slice(-4) : [children[children.length - 1]!];
  const bottomSlice = tailElements
    .map((el) => {
      if (el.childElementCount > 10) {
        return readBoundedEdgeBlock(el, 5, HEADER_PART_CAP);
      }
      return (el.textContent ?? "").slice(-HEADER_PART_CAP);
    })
    .join(" ")
    .slice(-HEADER_PART_CAP);

  return {
    headerText: topSlice,
    bannerText: [alertText, bottomSlice, dialogText].filter(Boolean).join(" "),
  };
}

/**
 * Samples bounded gate-detection text using `[role="dialog"]`, `[role="alert"]`, and the
 * first/last blocks of `[role="main"]` with zero `.innerText` reflow whenever `[role="main"]`
 * is present. Falls back to `body.innerText` only on standalone pages lacking `[role="main"]`.
 */
export function sampleGateTextFromDom(input: {
  main: TextElementLike | null;
  dialogs: readonly TextElementLike[];
  alerts: readonly TextElementLike[];
  body: BodyTextFallbackLike | null;
}): string {
  const dialogText = input.dialogs
    .slice(0, 3)
    .map((el) => (el.textContent ?? "").slice(0, 600))
    .join(" ")
    .slice(0, 1000);

  const alertText = input.alerts
    .slice(0, 5)
    .map((el) => (el.textContent ?? "").slice(0, 400))
    .join(" ")
    .slice(0, 1000);

  if (!input.main) {
    const bodyText = (input.body?.innerText ?? input.body?.textContent ?? "").slice(0, 2500);
    return [dialogText, alertText, bodyText]
      .filter(Boolean)
      .join(" ")
      .slice(0, GATE_SNIPPET_CAP);
  }

  const container = unwrapSingleChildContainers(input.main);
  const children = Array.from(container.children);
  const mainEdgeText =
    children.length === 0
      ? (container.textContent ?? "").slice(0, 2000)
      : [
          ...children
            .slice(0, 5)
            .map((el) => readBoundedEdgeBlock(el, 5, 800)),
          ...(children.length > 5
            ? children.slice(-5).map((el) => readBoundedEdgeBlock(el, 5, 800))
            : []),
        ]
          .join(" ")
          .slice(0, 2000);

  return [dialogText, alertText, mainEdgeText]
    .filter(Boolean)
    .join(" ")
    .slice(0, GATE_SNIPPET_CAP);
}
