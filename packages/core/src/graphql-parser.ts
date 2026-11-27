import type { EntityType, FollowerRecord, FollowType } from "./types";
import {
  canonicalizeProfileUrl,
  extractProfileIdFromUrl,
  extractUsernameFromUrl,
  type NormalizeOptions,
} from "./url";

export interface ParseContext extends NormalizeOptions {
  followType: FollowType;
  sourceInput: string;
  sourceUrl: string;
  extractedAt: string;
}

export interface SubtitleDetails {
  location: string | null;
  workOrEducation: string | null;
  mutualFriendsCount: number | null;
}

const SKIP_TYPENAMES = new Set([
  "Story",
  "Feedback",
  "Image",
  "Photo",
  "Video",
  "TextWithEntities",
  "Comment",
  "Group",
  "Notification",
  "Viewer",
]);

/**
 * Extracts structured mutual-friend counts, locations, and work/education lines
 * from compound Facebook subtitle strings separated by dots or newlines.
 */
export function parseSubtitleDetails(subtitle: string | null): SubtitleDetails {
  if (!subtitle || !subtitle.trim()) {
    return { location: null, workOrEducation: null, mutualFriendsCount: null };
  }

  const segments = subtitle
    .split(/[·•|\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  let mutualFriendsCount: number | null = null;
  let location: string | null = null;
  let workOrEducation: string | null = null;

  for (const segment of segments) {
    if (mutualFriendsCount === null) {
      const mutualMatch = segment.match(/^(\d[\d,]*)\s+mutual\s+friends?\b/i);
      if (mutualMatch?.[1]) {
        const parsed = Number.parseInt(mutualMatch[1].replace(/,/g, ""), 10);
        if (!Number.isNaN(parsed)) {
          mutualFriendsCount = parsed;
          continue;
        }
      }
    }

    if (location === null) {
      const locationMatch = segment.match(/^(?:Lives in|From)\s+(.+)$/i);
      if (locationMatch?.[1]) {
        location = locationMatch[1].trim();
        continue;
      }
    }

    if (workOrEducation === null) {
      const workMatch = segment.match(
        /^(?:Works at|Worked at|Studies at|Studied at|Attended|Goes to)\s+(.+)$/i
      );
      if (workMatch) {
        workOrEducation = segment;
      }
    }
  }

  return { location, workOrEducation, mutualFriendsCount };
}

function readNestedText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    if (typeof rec.text === "string" && rec.text.trim()) return rec.text.trim();
    if (typeof rec.uri === "string" && rec.uri.trim()) return rec.uri.trim();
  }
  return null;
}

function toEntityType(typename: unknown): EntityType {
  if (typename === "User" || typename === "Page" || typename === "Profile") {
    return typename;
  }
  return "Unknown";
}

function parseJsonBlocks(payloadText: string): unknown[] {
  const stripped = payloadText.trim().replace(/^for\s*\(\s*;\s*;\s*\)\s*;?\s*/i, "");
  if (!stripped) return [];

  try {
    return [JSON.parse(stripped)];
  } catch {
    // Fallback for Facebook NDJSON multi-block responses
  }

  const blocks: unknown[] = [];
  for (const line of stripped.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      blocks.push(JSON.parse(trimmed));
    } catch {
      // Ignore malformed lines cleanly
    }
  }
  return blocks;
}

function isCandidateProfileNode(obj: Record<string, unknown>): boolean {
  const typename = typeof obj.__typename === "string" ? obj.__typename : null;
  if (typename && SKIP_TYPENAMES.has(typename)) return false;

  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!name) return false;

  const rawUrl = readNestedText(obj.url) ?? readNestedText(obj.profile_url) ?? readNestedText(obj.uri);
  const hasProfileId = typeof obj.id === "string" || typeof obj.id === "number";
  if (!rawUrl && !hasProfileId) return false;

  const hasProfileMarkers =
    typename === "User" ||
    typename === "Page" ||
    typename === "Profile" ||
    Boolean(obj.profile_picture || obj.profile_url || obj.subtitle_text || obj.social_context || obj.friendship_status);

  return hasProfileMarkers;
}

function normalizeNodeToRecord(
  obj: Record<string, unknown>,
  ctx: ParseContext
): FollowerRecord | null {
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!name) return null;

  const rawUrl =
    readNestedText(obj.url) ??
    readNestedText(obj.profile_url) ??
    readNestedText(obj.uri) ??
    (obj.id ? `https://www.facebook.com/profile.php?id=${String(obj.id)}` : null);

  if (!rawUrl) return null;

  let canonicalUrl: string;
  try {
    canonicalUrl = canonicalizeProfileUrl(rawUrl, { allowLocalhost: ctx.allowLocalhost });
  } catch {
    return null;
  }

  const pathLower = new URL(canonicalUrl).pathname.toLowerCase();
  if (
    pathLower.startsWith("/groups/") ||
    pathLower.startsWith("/events/") ||
    pathLower.startsWith("/photo") ||
    pathLower.startsWith("/login")
  ) {
    return null;
  }

  const profileId =
    obj.id !== undefined && obj.id !== null && String(obj.id).trim()
      ? String(obj.id).trim()
      : extractProfileIdFromUrl(canonicalUrl);

  const image =
    readNestedText(obj.profile_picture) ??
    readNestedText(obj.image) ??
    readNestedText(obj.avatar) ??
    null;

  const subtitle =
    readNestedText(obj.subtitle_text) ??
    readNestedText(obj.social_context) ??
    readNestedText(obj.subtitle) ??
    null;

  const bio =
    readNestedText(obj.bio_text) ??
    readNestedText(obj.bio) ??
    readNestedText(obj.contextual_info) ??
    null;

  const category =
    readNestedText(obj.category_type) ??
    readNestedText(obj.category_name) ??
    readNestedText(obj.category) ??
    null;

  const details = parseSubtitleDetails(subtitle);

  return {
    followType: ctx.followType,
    profileId,
    username: extractUsernameFromUrl(canonicalUrl),
    title: name,
    url: canonicalUrl,
    image,
    subtitle,
    bio,
    category,
    location: details.location,
    workOrEducation: details.workOrEducation,
    mutualFriendsCount: details.mutualFriendsCount,
    isVerified: Boolean(obj.is_verified),
    entityType: toEntityType(obj.__typename),
    friendshipStatus:
      typeof obj.friendship_status === "string"
        ? obj.friendship_status
        : typeof obj.subscribe_status === "string"
          ? obj.subscribe_status
          : null,
    sourceInput: ctx.sourceInput,
    sourceUrl: ctx.sourceUrl,
    extractedAt: ctx.extractedAt,
  };
}

/**
 * Parses Facebook `/api/graphql/` payloads (including `for (;;);` XSSI prefixes and NDJSON blocks)
 * and extracts normalized FollowerRecord entries recursively.
 */
export function extractRecordsFromGraphqlPayload(
  payloadText: string,
  ctx: ParseContext
): FollowerRecord[] {
  const roots = parseJsonBlocks(payloadText);
  if (roots.length === 0) return [];

  const results: FollowerRecord[] = [];
  const visited = new WeakSet<object>();

  function walk(node: unknown): void {
    if (!node || typeof node !== "object") return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const recordObj = node as Record<string, unknown>;
    if (isCandidateProfileNode(recordObj)) {
      const normalized = normalizeNodeToRecord(recordObj, ctx);
      if (normalized) {
        results.push(normalized);
      }
    }

    for (const value of Object.values(recordObj)) {
      if (value && typeof value === "object") {
        walk(value);
      }
    }
  }

  for (const root of roots) {
    walk(root);
  }

  return results;
}
