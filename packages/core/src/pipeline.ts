import { scrubSensitiveText } from "./sanitizer";
import type {
  AccountStatus,
  CanonicalAudienceRecord,
  FollowerRecord,
  ProvenanceEntry,
} from "./types";
import { canonicalizeProfileUrl, extractUsernameFromUrl } from "./url";

/** Options controlling URL normalization inside AudiencePipeline. */
export interface AudiencePipelineOptions {
  allowLocalhost?: boolean;
}

/** Per-ingest options overriding pipeline URL normalization behavior. */
export interface IngestOptions {
  allowLocalhost?: boolean;
}

/** Result returned for each ingested record. */
export interface IngestResult {
  entity: CanonicalAudienceRecord;
  isNew: boolean;
  renamed: boolean;
}

/** Aggregate counts returned by `ingestMany`. */
export interface IngestBatchResult {
  added: number;
  merged: number;
  renamed: number;
}

/** Options controlling conservative baseline reconciliation. */
export interface ReconcileBaselineOptions {
  targetUrl?: string;
  pullWasCapped: boolean;
  reconciledAt: string;
  allowLocalhost?: boolean;
}

/** Summary returned by `reconcileBaseline`. */
export interface ReconcileBaselineResult {
  matched: number;
  markedMissing: number;
}

/** Aggregate lifecycle breakdown across all deduplicated entities in the pipeline. */
export interface AudiencePipelineStats {
  totalUnique: number;
  activeCount: number;
  renamedCount: number;
  missingOrDeletedCount: number;
}

/**
 * Returns true when `profileId` is an immutable numeric Facebook ID (`/^\d+$/`).
 */
export function isImmutableNumericId(profileId: string | null | undefined): boolean {
  if (!profileId) return false;
  return /^\d+$/.test(profileId.trim());
}

/**
 * Returns true when `profileId` is missing, matches the vanity handle, or is a non-numeric slug.
 */
export function isSlugFallbackProfileId(
  profileId: string | null | undefined,
  handle?: string | null
): boolean {
  const trimmed = profileId?.trim() ?? "";
  if (!trimmed) return true;
  if (isImmutableNumericId(trimmed)) return false;
  // Any non-numeric ID (whether equal to `handle` or another slug) is treated as a mutable fallback.
  void handle;
  return true;
}

function safeCanonicalizeUrl(rawUrl: string, allowLocalhost: boolean): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    return canonicalizeProfileUrl(trimmed, { allowLocalhost });
  } catch {
    return trimmed;
  }
}

function cleanUsername(username: string | null | undefined): string | null {
  const cleaned = (username ?? "").trim().replace(/^@+/, "");
  return cleaned || null;
}

/**
 * Extracts a lowercase normalized handle from a Facebook profile URL, or null for ID/system paths.
 */
export function extractNormalizedHandleFromUrl(rawOrCanonicalUrl: string): string | null {
  return cleanUsername(extractUsernameFromUrl(rawOrCanonicalUrl))?.toLowerCase() ?? null;
}

function normalizeHandle(
  username: string | null | undefined,
  canonicalUrl: string
): string | null {
  const cleaned = cleanUsername(username);
  if (cleaned) return cleaned.toLowerCase();
  return extractNormalizedHandleFromUrl(canonicalUrl);
}

function compactCanonicalUrlKey(canonicalUrl: string): string | null {
  const trimmed = canonicalUrl.trim();
  if (!trimmed) return null;
  const fbPrefix = "https://www.facebook.com";
  if (trimmed.toLowerCase().startsWith(fbPrefix)) {
    const rest = trimmed.slice(fbPrefix.length) || "/";
    return `u:${rest.toLowerCase()}`;
  }
  return `url:${trimmed.toLowerCase()}`;
}

function handleIndexKey(handle: string): string {
  return `h:${handle.toLowerCase()}`;
}

function computeEntityKey(
  profileId: string,
  handle: string | null,
  urlKey: string | null
): string {
  const trimmedId = profileId.trim();
  if (isImmutableNumericId(trimmedId)) {
    return `fb:id:${trimmedId}`;
  }
  if (handle) {
    return `fb:handle:${handle}`;
  }
  if (urlKey) {
    return `fb:${urlKey}`;
  }
  return `fb:raw:${trimmedId || "unknown"}`;
}

function parseIsoTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

function pickValidIso(primary: string | null | undefined, fallback: string): string {
  if (parseIsoTime(primary) !== null) return primary!.trim();
  if (parseIsoTime(fallback) !== null) return fallback.trim();
  return primary?.trim() || fallback.trim() || new Date().toISOString();
}

function minIso(a: string, b: string): string {
  const msA = parseIsoTime(a);
  const msB = parseIsoTime(b);
  if (msA !== null && msB !== null) {
    return msA <= msB ? a : b;
  }
  if (msA !== null) return a;
  if (msB !== null) return b;
  return a <= b ? a : b;
}

function maxIso(a: string, b: string): string {
  const msA = parseIsoTime(a);
  const msB = parseIsoTime(b);
  if (msA !== null && msB !== null) {
    return msA >= msB ? a : b;
  }
  if (msA !== null) return a;
  if (msB !== null) return b;
  return a >= b ? a : b;
}

function mergeNonEmptyString(
  existing: string | null,
  incoming: string | null
): string | null {
  if (existing && existing.trim().length > 0) return existing;
  if (incoming && incoming.trim().length > 0) return incoming.trim();
  return null;
}

function sanitizeProvenanceEntry(entry: ProvenanceEntry): ProvenanceEntry {
  return {
    sourceKind: entry.sourceKind,
    sourceAdapter: scrubSensitiveText(entry.sourceAdapter),
    sourceLabel: scrubSensitiveText(entry.sourceLabel),
    authorizingAccount: scrubSensitiveText(entry.authorizingAccount),
    targetUrl: scrubSensitiveText(entry.targetUrl),
    collectedAt: entry.collectedAt,
  };
}

function provenanceDedupeKey(entry: ProvenanceEntry): string {
  return `${entry.sourceKind}|${entry.sourceLabel}|${entry.targetUrl}|${entry.authorizingAccount}`;
}

function appendUniqueProvenance(
  target: ProvenanceEntry[],
  incoming: ProvenanceEntry
): void {
  const sanitized = sanitizeProvenanceEntry(incoming);
  const key = provenanceDedupeKey(sanitized);
  const existing = target.find((entry) => provenanceDedupeKey(entry) === key);
  if (existing) {
    existing.collectedAt = maxIso(existing.collectedAt, sanitized.collectedAt);
    return;
  }
  target.push(sanitized);
}

function pushPreviousHandle(
  previousHandles: string[],
  candidate: string | null | undefined
): void {
  const cleaned = cleanUsername(candidate);
  if (!cleaned) return;
  const lower = cleaned.toLowerCase();
  if (!previousHandles.some((h) => h.toLowerCase() === lower)) {
    previousHandles.push(cleaned);
  }
}

function mergeRecordMetadata(entity: CanonicalAudienceRecord, source: FollowerRecord): void {
  if (!entity.title.trim() && source.title.trim()) {
    entity.title = source.title.trim();
  }
  entity.image = mergeNonEmptyString(entity.image, source.image);
  entity.subtitle = mergeNonEmptyString(entity.subtitle, source.subtitle);
  entity.bio = mergeNonEmptyString(entity.bio, source.bio);
  entity.category = mergeNonEmptyString(entity.category, source.category);
  entity.location = mergeNonEmptyString(entity.location, source.location);
  entity.workOrEducation = mergeNonEmptyString(entity.workOrEducation, source.workOrEducation);
  entity.friendshipStatus = mergeNonEmptyString(entity.friendshipStatus, source.friendshipStatus);

  if (entity.mutualFriendsCount === null && source.mutualFriendsCount !== null) {
    entity.mutualFriendsCount = source.mutualFriendsCount;
  }
  if (entity.entityType === "Unknown" && source.entityType !== "Unknown") {
    entity.entityType = source.entityType;
  }
  entity.isVerified = entity.isVerified || Boolean(source.isVerified);
}

function cloneCanonicalRecord(record: CanonicalAudienceRecord): CanonicalAudienceRecord {
  return {
    ...record,
    previousHandles: [...record.previousHandles],
    provenance: record.provenance.map((entry) => ({ ...entry })),
  };
}

/**
 * O(1)-indexed canonical audience reconciliation pipeline.
 * Deduplicates Facebook records across browser sessions and Meta DYI exports,
 * upgrades slug fallback IDs to immutable numeric IDs, tracks handle renames,
 * and performs conservative baseline deletion reconciliation.
 */
export class AudiencePipeline {
  private readonly allowLocalhost: boolean;
  private readonly entities: CanonicalAudienceRecord[] = [];
  private readonly byProfileId = new Map<string, number>();
  private readonly byHandle = new Map<string, number>();

  constructor(options: AudiencePipelineOptions = {}) {
    this.allowLocalhost = Boolean(options.allowLocalhost);
  }

  private canMatchHandleCandidate(incomingId: string, candidateIndex: number): boolean {
    const existing = this.entities[candidateIndex];
    if (!existing) return false;
    if (isImmutableNumericId(incomingId) && isImmutableNumericId(existing.profileId)) {
      return existing.profileId.trim() === incomingId;
    }
    return true;
  }

  private lookupEntityIndex(
    profileId: string,
    handle: string | null,
    urlHandle: string | null,
    urlKey: string | null
  ): { index: number; matchedBy: "profileId" | "handle" } | null {
    const trimmedId = profileId.trim();
    if (trimmedId) {
      const byId = this.byProfileId.get(trimmedId);
      if (byId !== undefined) {
        return { index: byId, matchedBy: "profileId" };
      }
    }

    const candidateKeys: string[] = [];
    if (handle) candidateKeys.push(handleIndexKey(handle));
    if (urlHandle && urlHandle !== handle) candidateKeys.push(handleIndexKey(urlHandle));
    if (urlKey) candidateKeys.push(urlKey);

    for (const key of candidateKeys) {
      const candidateIndex = this.byHandle.get(key);
      if (candidateIndex !== undefined && this.canMatchHandleCandidate(trimmedId, candidateIndex)) {
        return { index: candidateIndex, matchedBy: "handle" };
      }
    }

    return null;
  }

  private bindHandleKey(key: string | null, index: number, uncontestedOnly: boolean): void {
    if (!key) return;
    if (uncontestedOnly && this.byHandle.has(key)) {
      return;
    }
    this.byHandle.set(key, index);
  }

  private bindEntityIndices(
    index: number,
    entity: CanonicalAudienceRecord,
    allowLocalhost: boolean,
    extraHandles: ReadonlyArray<string | null | undefined> = [],
    extraUrls: ReadonlyArray<string | null | undefined> = [],
    options: { uncontestedHandlesOnly?: boolean } = {}
  ): void {
    const trimmedId = entity.profileId.trim();
    const canonicalUrl = safeCanonicalizeUrl(entity.url, allowLocalhost);
    const primaryHandle = normalizeHandle(entity.username, canonicalUrl);
    const urlHandle = extractNormalizedHandleFromUrl(canonicalUrl);
    const urlKey = compactCanonicalUrlKey(canonicalUrl);
    const uncontestedHandlesOnly = Boolean(options.uncontestedHandlesOnly);

    // Only index immutable numeric IDs in byProfileId unless no handle/URL exists at all.
    if (trimmedId && (isImmutableNumericId(trimmedId) || (!primaryHandle && !urlKey))) {
      this.byProfileId.set(trimmedId, index);
    }

    // Current active handles & canonical URL bind unconditionally unless explicitly uncontested-only (e.g. absent baseline rows).
    for (const h of [primaryHandle, urlHandle]) {
      const normalized = cleanUsername(h)?.toLowerCase();
      if (normalized) {
        this.bindHandleKey(handleIndexKey(normalized), index, uncontestedHandlesOnly);
      }
    }
    this.bindHandleKey(urlKey, index, uncontestedHandlesOnly);

    // Historical aliases bind only when uncontested so reclaimed handles keep their active owner.
    for (const h of [...entity.previousHandles, ...extraHandles]) {
      const normalized = cleanUsername(h)?.toLowerCase();
      if (normalized) {
        this.bindHandleKey(handleIndexKey(normalized), index, true);
      }
    }

    for (const rawUrl of extraUrls) {
      if (!rawUrl) continue;
      const canon = safeCanonicalizeUrl(rawUrl, allowLocalhost);
      this.bindHandleKey(compactCanonicalUrlKey(canon), index, true);
      const extracted = extractNormalizedHandleFromUrl(canon);
      if (extracted) {
        this.bindHandleKey(handleIndexKey(extracted), index, true);
      }
    }
  }

  private upgradeProfileIdIfNeeded(
    index: number,
    entity: CanonicalAudienceRecord,
    incomingProfileId: string,
    handle: string | null,
    urlKey: string | null
  ): void {
    const trimmedIncoming = incomingProfileId.trim();
    if (!trimmedIncoming) return;

    const existingTrimmed = entity.profileId.trim();
    const existingIsMissing = existingTrimmed.length === 0;
    const incomingIsImmutable = isImmutableNumericId(trimmedIncoming);
    const existingIsSlug = isSlugFallbackProfileId(existingTrimmed, handle);

    if ((existingIsMissing && trimmedIncoming.length > 0) || (existingIsSlug && incomingIsImmutable)) {
      if (existingTrimmed && !isImmutableNumericId(existingTrimmed)) {
        this.byProfileId.delete(existingTrimmed);
      }
      entity.profileId = trimmedIncoming;
      entity.entityKey = computeEntityKey(trimmedIncoming, handle, urlKey);
      if (incomingIsImmutable || (!handle && !urlKey)) {
        this.byProfileId.set(trimmedIncoming, index);
      }
    }
  }

  /**
   * Ingests a single `FollowerRecord` with its `ProvenanceEntry`, performing O(1) deduplication,
   * slug-to-numeric ID upgrades, rename detection, and metadata/provenance merging.
   */
  ingest(
    record: FollowerRecord,
    provenance: ProvenanceEntry,
    options: IngestOptions = {}
  ): IngestResult {
    const allowLocalhost = options.allowLocalhost ?? this.allowLocalhost;
    const canonicalUrl = safeCanonicalizeUrl(record.url, allowLocalhost) || record.url.trim();
    const incomingHandle = normalizeHandle(record.username, canonicalUrl);
    const urlHandle = extractNormalizedHandleFromUrl(canonicalUrl);
    const urlKey = compactCanonicalUrlKey(canonicalUrl);
    const trimmedId = record.profileId.trim();

    const recordTs = pickValidIso(record.extractedAt, provenance.collectedAt);
    const provTs = pickValidIso(provenance.collectedAt, recordTs);
    const earliestTs = minIso(recordTs, provTs);
    const latestTs = maxIso(recordTs, provTs);

    const match = this.lookupEntityIndex(trimmedId, incomingHandle, urlHandle, urlKey);
    if (match === null) {
      const entity: CanonicalAudienceRecord = {
        ...record,
        profileId: trimmedId,
        username: cleanUsername(record.username),
        url: canonicalUrl,
        entityKey: computeEntityKey(trimmedId, incomingHandle, urlKey),
        platform: "facebook",
        previousHandles: [],
        accountStatus: "active",
        firstSeenAt: earliestTs,
        lastSeenAt: latestTs,
        missingSince: null,
        provenance: [],
      };
      appendUniqueProvenance(entity.provenance, provenance);
      const index = this.entities.length;
      this.entities.push(entity);
      this.bindEntityIndices(index, entity, allowLocalhost);

      return {
        entity: cloneCanonicalRecord(entity),
        isNew: true,
        renamed: false,
      };
    }

    const entity = this.entities[match.index]!;
    const existingCanonicalUrl = safeCanonicalizeUrl(entity.url, allowLocalhost) || entity.url;
    const existingUsername = cleanUsername(entity.username);
    const existingHandle = normalizeHandle(existingUsername, "");
    let renamed = false;

    if (match.matchedBy === "handle") {
      this.upgradeProfileIdIfNeeded(match.index, entity, trimmedId, incomingHandle, urlKey);
    }

    // Rename detection only when matched via immutable numeric profileId.
    const matchedByImmutableId =
      match.matchedBy === "profileId" &&
      isImmutableNumericId(trimmedId) &&
      isImmutableNumericId(entity.profileId);

    if (
      matchedByImmutableId &&
      incomingHandle !== null &&
      existingUsername !== null &&
      existingHandle !== null &&
      incomingHandle !== existingHandle
    ) {
      pushPreviousHandle(entity.previousHandles, existingUsername);
      entity.username =
        cleanUsername(record.username) ??
        cleanUsername(extractUsernameFromUrl(canonicalUrl)) ??
        existingUsername;
      entity.url = canonicalUrl;
      entity.accountStatus = "renamed";
      renamed = true;
    } else if (existingUsername === null && incomingHandle !== null) {
      // Handle enrichment (e.g., profile.php?id=... enriched with vanity handle) without false rename.
      entity.username =
        cleanUsername(record.username) ?? cleanUsername(extractUsernameFromUrl(canonicalUrl));
      if (canonicalUrl && (!existingCanonicalUrl || existingCanonicalUrl.includes("/profile.php"))) {
        entity.url = canonicalUrl;
      }
    } else if (entity.username !== existingUsername) {
      entity.username = existingUsername;
    }

    if (entity.accountStatus === "missing_or_deleted") {
      entity.missingSince = null;
      entity.accountStatus = entity.previousHandles.length > 0 ? "renamed" : "active";
    }

    mergeRecordMetadata(entity, record);
    entity.firstSeenAt = minIso(entity.firstSeenAt, earliestTs);
    entity.lastSeenAt = maxIso(entity.lastSeenAt, latestTs);
    appendUniqueProvenance(entity.provenance, provenance);

    this.bindEntityIndices(
      match.index,
      entity,
      allowLocalhost,
      [existingUsername, incomingHandle],
      [existingCanonicalUrl, canonicalUrl]
    );

    return {
      entity: cloneCanonicalRecord(entity),
      isNew: false,
      renamed,
    };
  }

  /**
   * Ingests a batch of records sharing a single `ProvenanceEntry` and returns summary counters.
   */
  ingestMany(
    records: ReadonlyArray<FollowerRecord>,
    provenance: ProvenanceEntry,
    options: IngestOptions = {}
  ): IngestBatchResult {
    let added = 0;
    let merged = 0;
    let renamed = 0;

    for (const record of records) {
      const result = this.ingest(record, provenance, options);
      if (result.isNew) {
        added++;
      } else {
        merged++;
      }
      if (result.renamed) {
        renamed++;
      }
    }

    return { added, merged, renamed };
  }

  /**
   * Reconciles current pipeline records against a historical baseline.
   * Absent entities are marked `"missing_or_deleted"` strictly when `pullWasCapped === false`;
   * capped or partial pulls preserve absent entities untouched so no false deletions are recorded.
   */
  reconcileBaseline(
    baseline: ReadonlyArray<CanonicalAudienceRecord>,
    options: ReconcileBaselineOptions
  ): ReconcileBaselineResult {
    const allowLocalhost = options.allowLocalhost ?? this.allowLocalhost;
    let matched = 0;
    let markedMissing = 0;

    for (const baseRecord of baseline) {
      if (
        options.targetUrl &&
        !baseRecord.provenance.some((entry) => entry.targetUrl === options.targetUrl)
      ) {
        continue;
      }

      const baseCanonicalUrl =
        safeCanonicalizeUrl(baseRecord.url, allowLocalhost) || baseRecord.url.trim();
      const baseHandle = normalizeHandle(baseRecord.username, baseCanonicalUrl);
      const baseUrlHandle = extractNormalizedHandleFromUrl(baseCanonicalUrl);
      const baseUrlKey = compactCanonicalUrlKey(baseCanonicalUrl);
      const baseId = baseRecord.profileId.trim();

      const match = this.lookupEntityIndex(baseId, baseHandle, baseUrlHandle, baseUrlKey);
      if (match !== null) {
        matched++;
        const current = this.entities[match.index]!;
        const currentCanonicalUrl =
          safeCanonicalizeUrl(current.url, allowLocalhost) || current.url;
        const currentUsername = cleanUsername(current.username);
        const currentHandle = normalizeHandle(currentUsername, "");
        if (current.username !== currentUsername) {
          current.username = currentUsername;
        }

        if (match.matchedBy === "handle") {
          this.upgradeProfileIdIfNeeded(match.index, current, baseId, baseHandle, baseUrlKey);
        }

        const matchedByImmutableId =
          match.matchedBy === "profileId" &&
          isImmutableNumericId(baseId) &&
          isImmutableNumericId(current.profileId);

        const cleanedBaseUsername = cleanUsername(baseRecord.username);
        if (
          matchedByImmutableId &&
          cleanedBaseUsername !== null &&
          currentUsername !== null &&
          currentHandle !== null &&
          baseHandle !== null &&
          baseHandle !== currentHandle
        ) {
          pushPreviousHandle(current.previousHandles, cleanedBaseUsername);
        }

        for (const prev of baseRecord.previousHandles) {
          pushPreviousHandle(current.previousHandles, prev);
        }

        if (current.previousHandles.length > 0) {
          current.accountStatus = "renamed";
        } else if (current.accountStatus === "missing_or_deleted") {
          current.accountStatus = "active";
        }
        current.missingSince = null;

        current.firstSeenAt = minIso(current.firstSeenAt, baseRecord.firstSeenAt);
        current.lastSeenAt = maxIso(current.lastSeenAt, baseRecord.lastSeenAt);

        mergeRecordMetadata(current, baseRecord);
        for (const prov of baseRecord.provenance) {
          appendUniqueProvenance(current.provenance, prov);
        }

        this.bindEntityIndices(
          match.index,
          current,
          allowLocalhost,
          [cleanedBaseUsername, ...baseRecord.previousHandles],
          [baseCanonicalUrl, currentCanonicalUrl]
        );
        continue;
      }

      // Absent from current pipeline: preserve untouched on capped runs, mark missing only on uncapped runs.
      const cloned = cloneCanonicalRecord(baseRecord);
      cloned.username = cleanUsername(baseRecord.username);
      cloned.previousHandles = [];
      for (const prev of baseRecord.previousHandles) {
        pushPreviousHandle(cloned.previousHandles, prev);
      }
      cloned.url = baseCanonicalUrl;
      cloned.entityKey = computeEntityKey(cloned.profileId, baseHandle, baseUrlKey);
      cloned.provenance = [];
      for (const prov of baseRecord.provenance) {
        appendUniqueProvenance(cloned.provenance, prov);
      }

      if (!options.pullWasCapped) {
        cloned.accountStatus = "missing_or_deleted";
        cloned.missingSince = baseRecord.missingSince ?? options.reconciledAt;
        markedMissing++;
      }

      const index = this.entities.length;
      this.entities.push(cloned);
      this.bindEntityIndices(index, cloned, allowLocalhost, [], [], {
        uncontestedHandlesOnly: true,
      });
    }

    return { matched, markedMissing };
  }

  /**
   * Returns a cloned snapshot of all canonical entities tracked by the pipeline.
   */
  getRecords(): CanonicalAudienceRecord[] {
    return this.entities.map(cloneCanonicalRecord);
  }

  /**
   * Returns aggregate unique and lifecycle-status counts across tracked entities.
   */
  getStats(): AudiencePipelineStats {
    let activeCount = 0;
    let renamedCount = 0;
    let missingOrDeletedCount = 0;

    for (const entity of this.entities) {
      const status: AccountStatus = entity.accountStatus;
      if (status === "active") {
        activeCount++;
      } else if (status === "renamed") {
        renamedCount++;
      } else {
        missingOrDeletedCount++;
      }
    }

    return {
      totalUnique: this.entities.length,
      activeCount,
      renamedCount,
      missingOrDeletedCount,
    };
  }
}
