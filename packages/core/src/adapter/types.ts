import type {
  CanonicalTradeLicenseRecord,
  CanonicalTradeLicenseRecordV2,
  SourceAutomationMode,
  SourceRegistryEntry,
  SourceRegistryEntryV2,
} from "../schema/index.js";

export type SourceAvailability = {
  ok: boolean;
  checkedAt: string;
  statusCode?: number;
  message?: string;
  warnings?: AdapterWarning[];
};

export type RemoteSnapshotMetadata = {
  fetchedAt: string;
  sourceUrl: string;
  originalSourceUrl?: string | null;
  lastModifiedAt?: string | null;
  etag?: string | null;
  contentLength?: number | null;
  contentType?: string | null;
  sha256?: string | null;
};

export type StreamRecordsOptions = {
  filePath?: string;
  sourceUrl?: string;
  sourceLastModifiedAt?: string | null;
  fetchedAt?: string;
  limit?: number;
  signal?: AbortSignal;
  strict?: boolean;
  startAfterRow?: number;
  onError?: (error: AdapterError) => void;
};

export type RawSourceRecord = {
  sourceId: string;
  sourceUrl?: string;
  record: unknown;
  rowNumber?: number;
  fetchedAt: string;
  sourceLastModifiedAt?: string | null;
  fingerprint: string;
  warnings?: AdapterWarning[];
  /** Structural issue detected before normalization by a snapshot-aware parser. */
  schemaDrift?: string;
};

export type LicenseLookupQuery = {
  licenseNumber?: string;
  state?: string;
  businessName?: string;
  ownerFirstName?: string;
  ownerLastName?: string;
};

export type LicenseLookupResult = {
  sourceId: string;
  query: LicenseLookupQuery;
  result: "not_found" | "matched" | "ambiguous" | "source_unavailable" | "invalid_input";
  records: CanonicalTradeLicenseRecord[];
  warnings: AdapterWarning[];
  errors: AdapterError[];
  checkedAt: string;
};

export type AdapterWarning = {
  code: string;
  message: string;
  recordFingerprint?: string;
};

export type AdapterError = {
  code: string;
  message: string;
  cause?: unknown;
  rowNumber?: number;
  recordFingerprint?: string;
  schemaDrift?: true;
};

export type ImportStats = {
  sourceId: string;
  startedAt: string;
  finishedAt?: string;
  rawRecordCount: number;
  normalizedRecordCount: number;
  duplicateRecordCount: number;
  warningCount: number;
  errorCount: number;
};

export type NormalizeRecordOptions = {
  /** UTC evaluation time. Adapters with time-dependent status default to the raw record's fetchedAt. */
  evaluatedAt?: string;
};

export interface TradeLicenseSourceAdapter {
  sourceId: string;
  getSourceMetadata(): Promise<SourceRegistryEntry>;
  checkAvailability(): Promise<SourceAvailability>;
  getRemoteSnapshotMetadata?(): Promise<RemoteSnapshotMetadata>;
  streamRawRecords(options: StreamRecordsOptions): AsyncIterable<RawSourceRecord>;
  normalize(raw: RawSourceRecord, options?: NormalizeRecordOptions): Promise<CanonicalTradeLicenseRecord>;
  lookupLicense?(query: LicenseLookupQuery): Promise<LicenseLookupResult>;
}

export type AdapterCapabilitiesV2 = {
  automationMode: SourceAutomationMode;
  supportsLocalFile: boolean;
  supportsNetworkSync: boolean;
  supportsLiveLookup: boolean;
  supportedSourceTypes: SourceRegistryEntryV2["sourceType"][];
};

export type ResolveSnapshotOptions = {
  allowNetwork: boolean;
  signal?: AbortSignal;
};

export type ResolvedSourceSnapshot = RemoteSnapshotMetadata & {
  downloadUrl: string;
  allowedHost: string;
};

export interface TradeLicenseSourceAdapterV2 {
  sourceId: string;
  capabilities: AdapterCapabilitiesV2;
  getSourceMetadata(): Promise<SourceRegistryEntryV2>;
  checkAvailability(options?: { signal?: AbortSignal }): Promise<SourceAvailability>;
  resolveSnapshot(options: ResolveSnapshotOptions): Promise<ResolvedSourceSnapshot>;
  streamRawRecords(options: StreamRecordsOptions): AsyncIterable<RawSourceRecord>;
  normalize(raw: RawSourceRecord, options?: NormalizeRecordOptions): Promise<CanonicalTradeLicenseRecordV2>;
  lookupLicense?(query: LicenseLookupQuery): Promise<LicenseLookupResult>;
}
