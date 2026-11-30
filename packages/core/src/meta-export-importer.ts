import { scrubSensitiveText } from "./sanitizer";
import type { FollowerRecord, FollowType, ProvenanceEntry } from "./types";
import {
  canonicalizeProfileUrl,
  extractProfileIdFromUrl,
  extractUsernameFromUrl,
} from "./url";

/** Options controlling consented Meta Download Your Information (DYI) JSON ingestion. */
export interface MetaDyiImportOptions {
  followType?: FollowType;
  authorizingAccount: string;
  sourceLabel: string;
  targetUrl?: string;
  collectedAt?: string;
  allowLocalhost?: boolean;
}

/** Normalized follower records and scrubbed provenance emitted from a Meta DYI export. */
export interface MetaDyiImportResult {
  records: FollowerRecord[];
  provenance: ProvenanceEntry;
}

const KNOWN_META_ARRAY_KEYS = [
  "followers_v2",
  "following_v2",
  "friends_v2",
  "relationships_followers",
  "relationships_following",
] as const;

const CLEAN_HANDLE_REGEX = /^[a-zA-Z0-9._-]{2,}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMetaEntryCandidate(
  value: unknown
): value is Record<string, unknown> & { string_list_data: unknown[] } {
  return isPlainObject(value) && Array.isArray(value.string_list_data);
}

function readMetaTextField(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const decoded = decodeMetaMojibake(value).trim();
  return decoded.length > 0 ? decoded : null;
}

function extractCleanHandle(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const withoutAt = trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
  if (!CLEAN_HANDLE_REGEX.test(withoutAt)) {
    return null;
  }
  return withoutAt;
}

function resolveMetaEntries(parsed: unknown): {
  entries: unknown[];
  matchedKey: string | null;
} {
  if (Array.isArray(parsed)) {
    if (parsed.length > 0 && !parsed.some(isMetaEntryCandidate)) {
      throw new Error(
        "Invalid Meta DYI export: top-level array entries must contain string_list_data."
      );
    }
    return { entries: parsed, matchedKey: null };
  }

  if (!isPlainObject(parsed)) {
    throw new Error(
      "Invalid Meta DYI export: expected a JSON array or object containing Meta entries."
    );
  }

  for (const key of KNOWN_META_ARRAY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(parsed, key)) {
      continue;
    }
    const candidate = parsed[key];
    if (!Array.isArray(candidate)) {
      throw new Error(`Invalid Meta DYI export: property "${key}" must be an array.`);
    }
    if (candidate.length > 0 && !candidate.some(isMetaEntryCandidate)) {
      throw new Error(
        `Invalid Meta DYI export: entries under "${key}" must contain string_list_data.`
      );
    }
    return { entries: candidate, matchedKey: key };
  }

  for (const [key, value] of Object.entries(parsed)) {
    if (Array.isArray(value) && value.length > 0 && value.some(isMetaEntryCandidate)) {
      return { entries: value, matchedKey: key };
    }
  }

  throw new Error(
    "Invalid Meta DYI export: payload does not contain recognized Meta audience arrays or string_list_data entries."
  );
}

function inferFollowType(matchedKey: string | null, explicit?: FollowType): FollowType {
  if (explicit) return explicit;
  if (matchedKey && matchedKey.toLowerCase().includes("following")) {
    return "following";
  }
  return "followers";
}

function resolveMetaTimestamp(rawTimestamp: unknown, fallbackIso: string): string {
  if (typeof rawTimestamp === "number" && Number.isFinite(rawTimestamp) && rawTimestamp > 0) {
    const ms = rawTimestamp >= 1_000_000_000_000 ? rawTimestamp : rawTimestamp * 1000;
    const date = new Date(ms);
    if (!Number.isNaN(date.getTime())) {
      return date.toISOString();
    }
  }
  return fallbackIso;
}

function buildUrlFromHandle(handle: string, allowLocalhost: boolean): string {
  const candidate = /^\d{5,}$/.test(handle)
    ? `https://www.facebook.com/profile.php?id=${handle}`
    : `https://www.facebook.com/${handle}`;
  return canonicalizeProfileUrl(candidate, { allowLocalhost });
}

/**
 * Repairs Meta Download Your Information UTF-8 strings that were double-encoded as
 * Latin-1 code points (`\u0080..\u00ff`) while leaving ASCII, valid multi-byte UTF-8,
 * and valid Latin-1 text untouched.
 */
export function decodeMetaMojibake(input: string): string {
  if (!input) return input;

  let hasLatin1Supplement = false;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code > 0xff) {
      return input;
    }
    if (code >= 0x80) {
      hasLatin1Supplement = true;
    }
  }

  if (!hasLatin1Supplement) {
    return input;
  }

  const bytes = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i++) {
    bytes[i] = input.charCodeAt(i);
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return input;
  }
}

/**
 * Parses a consented Meta Download Your Information (DYI) JSON export into normalized
 * `FollowerRecord[]` and a scrubbed `ProvenanceEntry` ready for `AudiencePipeline`.
 */
export function parseMetaDyiExport(
  jsonText: string,
  options: MetaDyiImportOptions
): MetaDyiImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "malformed JSON";
    throw new Error(`Invalid Meta DYI JSON payload: ${detail}`);
  }

  const { entries, matchedKey } = resolveMetaEntries(parsed);
  const followType = inferFollowType(matchedKey, options.followType);
  const allowLocalhost = Boolean(options.allowLocalhost);

  const collectedAt = options.collectedAt?.trim() || new Date().toISOString();
  const cleanAuthorizingAccount = scrubSensitiveText(options.authorizingAccount).trim();
  const cleanSourceLabel = scrubSensitiveText(options.sourceLabel).trim();
  const resolvedTargetUrl = scrubSensitiveText(
    options.targetUrl?.trim() || `meta-dyi://${cleanSourceLabel || "export"}`
  );

  const provenance: ProvenanceEntry = {
    sourceKind: "consented_meta_export",
    sourceAdapter: "meta-dyi-json",
    sourceLabel: cleanSourceLabel,
    authorizingAccount: cleanAuthorizingAccount,
    targetUrl: resolvedTargetUrl,
    collectedAt,
  };

  const records: FollowerRecord[] = [];
  const sourceInput = cleanSourceLabel || resolvedTargetUrl;

  for (const rawEntry of entries) {
    if (!isMetaEntryCandidate(rawEntry)) {
      continue;
    }

    const stringList = rawEntry.string_list_data;
    const rawEntryTitle =
      readMetaTextField(rawEntry.title) ?? readMetaTextField(rawEntry.name) ?? "";

    for (const rawItem of stringList) {
      if (!isPlainObject(rawItem)) {
        continue;
      }

      const rawHref = typeof rawItem.href === "string" ? rawItem.href.trim() : "";
      const rawValue = readMetaTextField(rawItem.value) ?? "";

      let canonicalUrl: string;
      if (rawHref) {
        try {
          canonicalUrl = canonicalizeProfileUrl(rawHref, { allowLocalhost });
        } catch {
          continue;
        }
      } else {
        const handle = extractCleanHandle(rawValue);
        if (!handle) {
          continue;
        }
        canonicalUrl = buildUrlFromHandle(handle, allowLocalhost);
      }

      const profileId = extractProfileIdFromUrl(canonicalUrl);
      const urlUsername = extractUsernameFromUrl(canonicalUrl);
      const valueHandle = extractCleanHandle(rawValue);
      const scopedEntryTitle = stringList.length === 1 ? rawEntryTitle : "";

      const username =
        urlUsername ??
        (scopedEntryTitle && valueHandle && !/^\d+$/.test(valueHandle) ? valueHandle : null);

      const title =
        scopedEntryTitle || rawValue || rawEntryTitle || username || profileId;

      records.push({
        followType,
        profileId,
        username,
        title,
        url: canonicalUrl,
        image: null,
        subtitle: null,
        bio: null,
        category: null,
        location: null,
        workOrEducation: null,
        mutualFriendsCount: null,
        isVerified: false,
        entityType: "Unknown",
        friendshipStatus: null,
        sourceInput,
        sourceUrl: resolvedTargetUrl,
        extractedAt: resolveMetaTimestamp(rawItem.timestamp, collectedAt),
      });
    }
  }

  return { records, provenance };
}
