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
