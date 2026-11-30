import type { BlockReason, FollowerRecord, FollowType } from "./types";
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
  const bodyLower = normalizeTextForMatching(signals.bodyTextSnippet);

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

  if (classifyPrivacySignal(signals) !== null) {
    return "privacy_restricted";
  }

  return null;
}

type PrivacySignalKind = "explicit_private" | "soft_unavailable";

interface CapNoticeRule {
  phrase: string;
  notice: string;
  privacyKind?: PrivacySignalKind;
}

const CAP_NOTICE_RULES: readonly CapNoticeRule[] = [
  {
    phrase: "friends and other pages",
    notice: "Facebook displays friends and other Pages only for this Page.",
  },
  {
    phrase: "only friends can see",
    notice: "Only friends can see this profile's follower or following list.",
    privacyKind: "explicit_private",
  },
  {
    phrase: "no followers to show",
    notice: "Facebook reported no followers to show for this profile.",
    privacyKind: "explicit_private",
  },
  {
    phrase: "no following to show",
    notice: "Facebook reported no following to show for this profile.",
    privacyKind: "explicit_private",
  },
  {
    phrase: "this content isn't available",
    notice: "Facebook reported this content isn't available right now.",
    privacyKind: "soft_unavailable",
  },
  {
    phrase: "this page isn't available",
    notice: "Facebook reported this page isn't available right now.",
    privacyKind: "soft_unavailable",
  },
];

const COMPACT_COUNT_REGEX =
  /^\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*([KMB])?(?:\s+(?:followers?|following|friends?|likes?|posts?))?\s*$/i;

const COMPACT_MULTIPLIERS: Record<string, number> = {
  K: 1_000,
  M: 1_000_000,
  B: 1_000_000_000,
};

const HEADER_COUNT_PATTERNS: Record<FollowType, RegExp> = {
  followers: /(?<![-\d.,])([\d.,]+\s*[KMB]?)\s+followers?\b/i,
  following: /(?<![-\d.,])([\d.,]+\s*[KMB]?)\s+following\b/i,
};

function normalizeTextForMatching(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "'").toLowerCase();
}

/**
 * Parses compact or comma-formatted Facebook counter strings (e.g. "1.6M",
 * "842K followers", "12,340", "5 following") into non-negative integers.
 */
export function parseCompactCount(text: string): number | null {
  if (!text) return null;
  const match = text.match(COMPACT_COUNT_REGEX);
  if (!match?.[1]) return null;

  const base = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(base) || base < 0) return null;

  const suffix = match[2]?.toUpperCase();
  const multiplier = suffix ? (COMPACT_MULTIPLIERS[suffix] ?? 1) : 1;
  const scaled = Math.round(base * multiplier);
  return Number.isFinite(scaled) && scaled >= 0 ? scaled : null;
}

/**
 * Extracts the header reported follower/following total matching `followType`
 * and any official Facebook visibility cap or availability banner notice.
 */
export function detectFacebookHeaderSignals(signals: {
  headerText: string;
  bannerText: string;
  followType: FollowType;
}): { reportedTotal: number | null; capNotice: string | null } {
  const countMatch = signals.headerText.match(HEADER_COUNT_PATTERNS[signals.followType]);
  const reportedTotal = countMatch?.[1] ? parseCompactCount(countMatch[1]) : null;

  const bannerLower = normalizeTextForMatching(signals.bannerText);
  const headerLower = normalizeTextForMatching(signals.headerText);
  const matchedRule =
    CAP_NOTICE_RULES.find((rule) => bannerLower.includes(rule.phrase)) ??
    CAP_NOTICE_RULES.find((rule) => headerLower.includes(rule.phrase));

  return {
    reportedTotal,
    capNotice: matchedRule ? matchedRule.notice : null,
  };
}

/**
 * Distinguishes explicit profile privacy/empty-list notices from soft page
 * unavailability messages so multi-target queues only auto-skip explicit locks.
 */
export function classifyPrivacySignal(
  signals: DomGateSignals
): "explicit_private" | "soft_unavailable" | null {
  const bodyLower = normalizeTextForMatching(signals.bodyTextSnippet);
  for (const rule of CAP_NOTICE_RULES) {
    if (rule.privacyKind && bodyLower.includes(rule.phrase)) {
      return rule.privacyKind;
    }
  }
  return null;
}
