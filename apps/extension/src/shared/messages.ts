import type {
  BlockReason,
  FollowerRecord,
  FollowType,
  NormalizedTarget,
  PacingMode,
  RunStatus,
  TargetLedgerEntry,
} from "@fb-extractor/core";
import type { PrivacySignalKind } from "./target-ledger";

export interface PersistedRunState {
  runId: string | null;
  status: RunStatus;
  blockReason: BlockReason | null;
  blockDetail: string | null;
  activeTabId: number | null;
  targets: NormalizedTarget[];
  targetIndex: number;
  chunkSize: number;
  resultsLimit: number;
  pacingMode: PacingMode;
  scrollDelayMinMs: number;
  scrollDelayMaxMs: number;
  restEveryRecords: number;
  restDurationMs: number;
  interTargetDelayMs: number;
  pacingNote: string | null;
  maxIdleScrolls: number;
  offPanelQueuedCount?: number;
  authorizingAccount?: string;
  autoSkipPrivacy?: boolean;
  targetLedger?: TargetLedgerEntry[];
  currentTargetExtracted?: number;
  cooldownToken?: string | null;
  startedAt: string | null;
  updatedAt: string;
  lastError: string | null;
}

export type ExtensionMessage =
  | {
      type: "START_RUN";
      payload: {
        runId: string;
        targets: NormalizedTarget[];
        chunkSize: number;
        resultsLimit: number;
        pacingMode: PacingMode;
        scrollDelayMinMs: number;
        scrollDelayMaxMs: number;
        restEveryRecords: number;
        restDurationMs: number;
        interTargetDelayMs: number;
        maxIdleScrolls: number;
        authorizingAccount?: string;
        autoSkipPrivacy?: boolean;
      };
    }
  | { type: "PAUSE_RUN" }
  | { type: "RESUME_RUN" }
  | { type: "STOP_RUN" }
  | { type: "SKIP_TARGET" }
  | { type: "GET_RUN_STATE" }
  | {
      type: "EXTRACTED_BATCH";
      payload: {
        runId: string;
        targetUrl: string;
        sourceInput: string;
        followType: FollowType;
        records: FollowerRecord[];
      };
    }
  | {
      type: "TARGET_HEADER_SIGNALS";
      payload: {
        runId: string;
        targetIndex: number;
        reportedTotal: number | null;
        capNotice: string | null;
      };
    }
  | {
      type: "PACING_STATUS";
      payload: {
        runId: string;
        note: string | null;
      };
    }
  | {
      type: "GATE_DETECTED";
      payload: {
        runId: string;
        reason: BlockReason;
        detail: string;
        privacyKind?: PrivacySignalKind | null;
        extractedOnTarget?: number;
      };
    }
  | {
      type: "TARGET_EXHAUSTED";
      payload: {
        runId: string;
        targetUrl: string;
        extractedOnTarget?: number;
      };
    }
  | {
      type: "DOWNLOAD_FILE";
      payload: {
        filename: string;
        content: string;
        mimeType: string;
      };
    }
  | {
      type: "RUN_STATE_UPDATED";
      payload: PersistedRunState;
    }
  | {
      type: "BEGIN_TARGET_SCAN";
      payload: {
        runId: string;
        target: NormalizedTarget;
        targetIndex?: number;
        scrollDelayMinMs: number;
        scrollDelayMaxMs: number;
        restEveryRecords: number;
        restDurationMs: number;
        maxIdleScrolls: number;
      };
    }
  | { type: "STOP_SCAN" };
