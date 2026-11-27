import type { BlockReason, FollowerRecord } from "./types";
import { parseSubtitleDetails, type ParseContext } from "./graphql-parser";
import { canonicalizeProfileUrl, extractProfileIdFromUrl, extractUsernameFromUrl } from "./url";

export interface RawDomCandidate {
  href: string;
  title: string;
  image: string | null;
  subtitleLines: string[];
  isVerified: boolean;
  actionLabel: string | null;
}

export interface DomGateSignals {
  url: string;
  hasLoginForm: boolean;
  bodyTextSnippet: string;
}

const IGNORED_PATH_PREFIXES = [
  "/l.php",
  "/groups",
  "/events",
  "/photo",
  "/photos",
  "/videos",
  "/watch",
  "/marketplace",
  "/settings",
  "/help",
  "/policies",
  "/privacy",
  "/login",
  "/checkpoint",
  "/hashtag",
  "/share",
  "/sharer",
  "/ads",
  "/notifications",
  "/messages",
];

const COUNT_LABEL_REGEX = /^\d[\d.,]*\s*[KMB]?\s+(?:followers?|following|friends?|posts?|likes?)$/i;

function isIgnoredFacebookPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  if (lower === "/" || lower === "") return true;
  return IGNORED_PATH_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`) || lower.startsWith(`${prefix}.php`)
  );
}

function extractFallbackBio(subtitleLines: string[], parsed: ReturnType<typeof parseSubtitleDetails>): string | null {
  for (const line of subtitleLines) {
    const parts = line
      .split(/[·•|\n]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      if (/^\d[\d,]*\s+mutual\s+friends?\b/i.test(part)) continue;
      if (/^(?:Lives in|From)\s+/i.test(part)) continue;
      if (/^(?:Works at|Worked at|Studies at|Studied at|Attended|Goes to)\s+/i.test(part)) continue;
      if (parsed.location && part.includes(parsed.location)) continue;
      if (parsed.workOrEducation && part === parsed.workOrEducation) continue;
      return part;
    }
  }
  return null;
}

/**
 * Converts DOM card candidates captured inside `[role="main"]` into normalized FollowerRecords,
 * filtering out Facebook navigation/chrome links.
 */
export function extractRecordsFromDomCandidates(
  candidates: RawDomCandidate[],
  ctx: ParseContext
): FollowerRecord[] {
  const records: FollowerRecord[] = [];
  let canonicalSource: string | null = null;
  try {
    canonicalSource = canonicalizeProfileUrl(ctx.sourceUrl, {
      allowLocalhost: ctx.allowLocalhost,
    });
  } catch {
    canonicalSource = null;
  }

  for (const candidate of candidates) {
    const title = candidate.title.trim();
    if (!title || !candidate.href || candidate.href.startsWith("#")) continue;
    if (COUNT_LABEL_REGEX.test(title)) continue;

    let canonicalUrl: string;
    try {
      canonicalUrl = canonicalizeProfileUrl(candidate.href, {
        allowLocalhost: ctx.allowLocalhost,
      });
    } catch {
      continue;
    }

    if (canonicalSource && canonicalUrl === canonicalSource) continue;

    const parsedUrl = new URL(canonicalUrl);
    if (isIgnoredFacebookPath(parsedUrl.pathname)) continue;

    const cleanLines = candidate.subtitleLines.map((line) => line.trim()).filter(Boolean);
    const subtitle = cleanLines.length > 0 ? cleanLines.join(" · ") : null;
    const details = parseSubtitleDetails(subtitle);
    const bio = extractFallbackBio(cleanLines, details);

    records.push({
      followType: ctx.followType,
      profileId: extractProfileIdFromUrl(canonicalUrl),
      username: extractUsernameFromUrl(canonicalUrl),
      title,
      url: canonicalUrl,
      image: candidate.image?.trim() || null,
      subtitle,
      bio,
      category: null,
      location: details.location,
      workOrEducation: details.workOrEducation,
      mutualFriendsCount: details.mutualFriendsCount,
      isVerified: Boolean(candidate.isVerified),
      entityType: "Unknown",
      friendshipStatus: candidate.actionLabel?.trim() || null,
      sourceInput: ctx.sourceInput,
      sourceUrl: ctx.sourceUrl,
      extractedAt: ctx.extractedAt,
    });
  }

  return records;
}

/**
 * Inspects URL and visible DOM markers for login walls, security checkpoints,
 * privacy restrictions, or rate limits so extraction stops respectfully.
 */
export function detectAccessGate(signals: DomGateSignals): BlockReason | null {
  const urlLower = signals.url.toLowerCase();
  const bodyLower = signals.bodyTextSnippet.toLowerCase();

  if (
    urlLower.includes("/checkpoint") ||
    bodyLower.includes("confirm your identity") ||
    bodyLower.includes("security check") ||
    bodyLower.includes("enter the characters")
  ) {
    return "checkpoint";
  }

  if (
    signals.hasLoginForm ||
    urlLower.includes("/login") ||
    bodyLower.includes("log in to facebook") ||
    bodyLower.includes("you must log in to continue")
  ) {
    return "login_wall";
  }

  if (
    bodyLower.includes("you're temporarily blocked") ||
    bodyLower.includes("temporarily blocked from using") ||
    bodyLower.includes("too many requests") ||
    bodyLower.includes("try again later")
  ) {
    return "rate_limited";
  }

  if (
    bodyLower.includes("this content isn't available") ||
    bodyLower.includes("this page isn't available") ||
    bodyLower.includes("only friends can see") ||
    bodyLower.includes("no followers to show")
  ) {
    return "privacy_restricted";
  }

  return null;
}
