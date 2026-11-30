export type FollowType = "followers" | "following";

export type FollowSelection = FollowType | "both";

export type PacingMode = "standard" | "gentle";

export interface PacingConfig {
  mode: PacingMode;
  scrollDelayMinMs: number;
  scrollDelayMaxMs: number;
  restEveryRecords: number;
  restDurationMs: number;
  interTargetDelayMs: number;
}

export type EntityType = "User" | "Page" | "Profile" | "Unknown";

export type RunStatus =
  | "idle"
  | "navigating"
  | "running"
  | "paused"
  | "blocked"
  | "completed"
  | "failed";

export type BlockReason =
  | "login_wall"
  | "checkpoint"
  | "privacy_restricted"
  | "rate_limited"
  | "tab_closed";

export interface StartUrlEntry {
  url: string;
}

export interface ExtractorInput {
  startUrls: StartUrlEntry[];
  followType: FollowType;
  resultsLimit: number;
  chunkSize: number;
  scrollDelayMinMs: number;
  scrollDelayMaxMs: number;
  maxIdleScrolls: number;
}

export interface NormalizedTarget {
  kind: "direct" | "search";
  sourceInput: string;
  targetUrl: string;
  slugOrId: string;
  followType: FollowType;
}

export interface FollowerRecord {
  followType: FollowType;
  profileId: string;
  username: string | null;
  title: string;
  url: string;
  image: string | null;
  subtitle: string | null;
  bio: string | null;
  category: string | null;
  location: string | null;
  workOrEducation: string | null;
  mutualFriendsCount: number | null;
  isVerified: boolean;
  entityType: EntityType;
  friendshipStatus: string | null;
  sourceInput: string;
  sourceUrl: string;
  extractedAt: string;
}

export interface ChunkMetadata {
  runId: string;
  source: string;
  followType: FollowType;
  chunkIndex: number;
  itemCount: number;
  extractedAt: string;
}

export interface FollowerChunk {
  chunkIndex: number;
  records: FollowerRecord[];
  byteEstimate: number;
  createdAt: string;
}

/** Origin channel from which audience records were authorized and collected. */
export type SourceKind = "consented_browser_session" | "consented_meta_export";

/** Lifecycle status of an audience entity tracked across reconciliation runs. */
export type AccountStatus = "active" | "renamed" | "missing_or_deleted";

/** Non-secret provenance record linking an extracted entity to an authorized source. */
export interface ProvenanceEntry {
  sourceKind: SourceKind;
  sourceAdapter: string;
  sourceLabel: string;
  authorizingAccount: string;
  targetUrl: string;
  collectedAt: string;
}

/** Deduplicated audience record enriched with lifecycle state and provenance history. */
export interface CanonicalAudienceRecord extends FollowerRecord {
  entityKey: string;
  platform: "facebook";
  previousHandles: string[];
  accountStatus: AccountStatus;
  firstSeenAt: string;
  lastSeenAt: string;
  missingSince: string | null;
  provenance: ProvenanceEntry[];
}

/** Per-target execution outcome recorded in a multi-target batch ledger. */
export type TargetOutcomeStatus =
  | "pending"
  | "running"
  | "completed"
  | "skipped_privacy"
  | "blocked_auth"
  | "blocked_rate_limit"
  | "paused"
  | "failed";

/** Auditable coverage and extraction outcome entry for a single target URL. */
export interface TargetLedgerEntry {
  targetUrl: string;
  sourceInput: string;
  slugOrId: string;
  followType: FollowType;
  status: TargetOutcomeStatus;
  reportedTotal: number | null;
  extractedUnique: number;
  newUniqueContributed: number;
  coveragePercent: number | null;
  capNotice: string | null;
  blockReason: BlockReason | null;
  errorMessage: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

/** Aggregate batch coverage, reconciliation, and platform-cap disclosure report. */
export interface BatchCoverageReport {
  runId: string;
  generatedAt: string;
  authorizingAccount: string;
  targetsTotal: number;
  targetsCompleted: number;
  targetsSkippedPrivacy: number;
  targetsRateLimited: number;
  targetsFailed: number;
  targetsPending: number;
  totalReportedSum: number | null;
  totalUniqueCaptured: number;
  aggregateCoveragePercent: number | null;
  activeCount: number;
  renamedCount: number;
  missingOrDeletedCount: number;
  capDisclosures: string[];
  targets: TargetLedgerEntry[];
}
