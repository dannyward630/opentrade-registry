import { copyFile, mkdir, mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  DBPR_UNINDEXABLE_CONSTRUCTION_BUSINESS,
  FL_DBPR_CONSTRUCTION_CONTRACTOR_OCCUPATIONS,
  FL_DBPR_CONSTRUCTION_PARSER_VERSION,
  FL_DBPR_ELECTRICAL_CONTRACTOR_OCCUPATIONS,
  FL_DBPR_ELECTRICAL_PARSER_VERSION,
  FL_DBPR_NORMALIZER_VERSION,
  floridaDbprConstructionAdapter,
  floridaDbprElectricalAdapter,
  normalizeDbprStatus,
} from "@opentrade-registry/adapter-fl-dbpr";
import {
  assertSnapshotVolume,
  normalizeLicenseNumber,
  OPENTRADE_CANONICAL_SCHEMA_VERSION,
  streamCsvFileRows,
  utcDateTimeSchema,
  type CanonicalTradeLicenseRecord,
  type TradeLicenseSourceAdapter,
} from "@opentrade-registry/core";
import { OpenTradeRegistry } from "@opentrade-registry/registry";
import { OPENTRADE_CLI_EXIT_CODES } from "../exit-codes.js";

const STALE_AFTER_DAYS = 14;
const DAY_MS = 86_400_000;
const DBPR_PUBLICATION_TIME_ZONE = "America/New_York";
const dbprDateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: DBPR_PUBLICATION_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

type RosterSource = {
  adapter: TradeLicenseSourceAdapter;
  boardNumber: string;
  parserVersion: string;
  contractorOccupations: ReadonlySet<string>;
  otherOccupations: ReadonlySet<string>;
};
const constructionSource: RosterSource = {
  adapter: floridaDbprConstructionAdapter,
  boardNumber: "06",
  parserVersion: FL_DBPR_CONSTRUCTION_PARSER_VERSION,
  contractorOccupations: new Set(FL_DBPR_CONSTRUCTION_CONTRACTOR_OCCUPATIONS),
  otherOccupations: new Set(["QB", "FRO", "PVDR", "CRS1"]),
};
const electricalSource: RosterSource = {
  adapter: floridaDbprElectricalAdapter,
  boardNumber: "08",
  parserVersion: FL_DBPR_ELECTRICAL_PARSER_VERSION,
  contractorOccupations: new Set(FL_DBPR_ELECTRICAL_CONTRACTOR_OCCUPATIONS),
  otherOccupations: new Set(["QC", "PVDR", "CRS1", "CRS2", "CRS3"]),
};
const rosterSources = [constructionSource, electricalSource];

type LocalFileOptions = { path: string; publishedAt?: string; acquiredAt?: string };
type RosterOptions = { roster: string; source?: string; file: LocalFileOptions; previous?: LocalFileOptions; out: string; asOf?: string };
type RosterEntry = { row: number; source: string; license: string; businessLabel: string | null; matchKey: string | null };
type SnapshotEvidence = {
  inputFile: string;
  publishedAt: string | null;
  acquiredAt: string | null;
  freshness: "fresh" | "stale" | "unknown";
  sha256: string | null;
  recordCount: number | null;
  contractorRecordCount: number | null;
  unindexableRecordCount: number | null;
  warnings: string[];
};
type Candidate = ReturnType<typeof candidateEvidence>;
type Snapshot = { evidence: SnapshotEvidence } & (
  | { accepted: true; records: Map<string, Candidate[]>; count: number }
  | { accepted: false }
);

export async function checkRoster(options: RosterOptions): Promise<void> {
  const selected = rosterSources.find((source) => sourceMatches(options.source ?? "06", source));
  if (!selected) invalidInput("Select Florida DBPR construction board 06 or electrical board 08 using --source.");
  const checkedAt = new Date().toISOString();
  const evaluatedAt = timestamp(options.asOf, "--as-of") ?? checkedAt;
  const current = snapshotEvidence(options.file, checkedAt);
  const prior = options.previous ? snapshotEvidence(options.previous, checkedAt) : undefined;
  if (prior?.publishedAt && current.publishedAt && isLaterRosterEvidence(prior.publishedAt, current.publishedAt)) {
    invalidInput("The previous file's publication time is later than the current file's publication time.");
  }

  const roster = await readRoster(options.roster, selected);
  const wanted = new Set(roster.flatMap((entry) => entry.matchKey ? [entry.matchKey] : []));
  const source = await selected.adapter.getSourceMetadata();
  const before = prior ? await loadSnapshot(selected, prior, wanted, checkedAt, evaluatedAt) : undefined;
  const after = await loadSnapshot(selected, current, wanted, checkedAt, evaluatedAt, before?.accepted ? before.count : undefined);

  const results = roster.map(({ matchKey, ...entry }) => {
    const currentMatch = match(entry, matchKey, after, selected);
    const previousMatch = before ? match(entry, matchKey, before, selected) : null;
    return { ...entry, current: currentMatch, previous: previousMatch, change: compare(previousMatch, currentMatch) };
  });
  const complete = after.accepted && (!before || before.accepted);
  const evidence = {
    schemaVersion: "1.0",
    checkedAt,
    evaluatedAt,
    status: complete ? "completed" : "source_unavailable",
    source: {
      id: source.id,
      boardNumber: selected.boardNumber,
      agency: source.agency,
      officialFileUrl: source.sourceUrl,
      documentationUrl: source.documentationUrl,
      redistributionStatus: source.redistributionStatus,
      updateFrequency: source.updateFrequency,
      coverageLimitations: [
        ...source.knownExclusions,
        "The roster checks documented contractor occupations for the selected DBPR board.",
        ...(selected === constructionSource ? ["Construction business-information rows without identifiers cannot be searched."] : []),
      ],
    },
    versions: {
      parser: selected.parserVersion,
      normalizer: FL_DBPR_NORMALIZER_VERSION,
      canonicalSchema: OPENTRADE_CANONICAL_SCHEMA_VERSION,
    },
    freshnessPolicy: {
      staleAfterDays: STALE_AFTER_DAYS,
      basis: "caller_supplied_agency_publication_date_or_time",
      dateOnlyTimeZone: DBPR_PUBLICATION_TIME_ZONE,
    },
    current: { ...after.evidence, accepted: after.accepted },
    previous: before ? { ...before.evidence, accepted: before.accepted } : null,
    results,
  } as const;
  const out = resolve(options.out);
  const evidenceText = JSON.stringify(evidence, null, 2) + "\n";
  const reportText = renderReport(evidence);
  await mkdir(out, { mode: 0o700 });
  const evidencePath = join(out, "evidence.json");
  const reportPath = join(out, "report.md");
  const writes = await Promise.allSettled([
    writeFile(evidencePath, evidenceText, { flag: "wx", mode: 0o600 }),
    writeFile(reportPath, reportText, { flag: "wx", mode: 0o600 }),
  ]);
  const failedWrite = writes.find((result) => result.status === "rejected");
  if (failedWrite) {
    await Promise.allSettled([rm(evidencePath, { force: true }), rm(reportPath, { force: true })]);
    await rmdir(out).catch(() => {});
    throw failedWrite.reason;
  }
  console.log(out);
  if (!complete) process.exitCode = OPENTRADE_CLI_EXIT_CODES.sourceUnavailable;
}

function snapshotEvidence(input: LocalFileOptions, checkedAt: string): SnapshotEvidence {
  const publishedAt = publicationDate(input.publishedAt);
  const acquiredAt = timestamp(input.acquiredAt, "acquisition time");
  if (publishedAt && acquiredAt && isLaterRosterEvidence(publishedAt, acquiredAt)) {
    invalidInput("The agency publication time must be on or before the supplied acquisition time.");
  }
  if ([publishedAt, acquiredAt].some((value) => value && isLaterRosterEvidence(value, checkedAt))) {
    invalidInput("Publication and acquisition times must be on or before the query time.");
  }
  return {
    inputFile: resolve(input.path),
    publishedAt,
    acquiredAt,
    freshness: rosterFreshness(publishedAt, checkedAt),
    sha256: null,
    recordCount: null,
    contractorRecordCount: null,
    unindexableRecordCount: null,
    warnings: [],
  };
}

async function loadSnapshot(
  selected: RosterSource,
  evidence: SnapshotEvidence,
  wanted: ReadonlySet<string>,
  checkedAt: string,
  evaluatedAt: string,
  previousAcceptedRecordCount?: number,
): Promise<Snapshot> {
  const { adapter } = selected;
  const sourceId = adapter.sourceId;
  const records = new Map<string, Candidate[]>();
  let unindexableRecordCount = 0;
  let contractorRecordCount = 0;
  const registry = new OpenTradeRegistry([{
    ...adapter,
    async *streamRawRecords(options) {
      for await (const raw of adapter.streamRawRecords(options)) {
        if (selected === constructionSource && !raw.schemaDrift
          && raw.warnings?.some(({ code }) => code === DBPR_UNINDEXABLE_CONSTRUCTION_BUSINESS)) {
          unindexableRecordCount++;
          continue;
        }
        yield raw;
      }
    },
  }]);
  let temp: string | undefined;
  try {
    temp = await mkdtemp(join(tmpdir(), "opentrade-roster-"));
    const filePath = join(temp, "snapshot.csv");
    // Keep the bytes being hashed and parsed isolated from concurrent local edits.
    await copyFile(evidence.inputFile, filePath);
    const result = await registry.sync({
      sourceId,
      input: { mode: "file", filePath, fetchedAt: evidence.acquiredAt ?? checkedAt },
      strict: true,
      rejectSchemaDrift: true,
      onRecord(record) {
        const row = record.raw.record as Record<string, unknown>;
        const occupationCode = rawText(row.occupationCode)?.trim().toUpperCase() ?? null;
        const credentialScope = occupationScope(occupationCode, selected);
        if (credentialScope === "contractor") contractorRecordCount++;
        const identifiers = new Set([
          record.license.licenseNumberNormalized,
          normalizeLicenseNumber(record.license.licenseNumber),
          ...(record.license.alternateLicenseNumbers ?? []).map(normalizeLicenseNumber),
        ]);
        const keys = [...identifiers].filter((key): key is string => !!key && wanted.has(key));
        if (!keys.length) return;
        const candidate = candidateEvidence(record, { occupationCode, credentialScope, evaluatedAt });
        for (const key of keys) {
          const matches = records.get(key) ?? [];
          matches.push(candidate);
          records.set(key, matches);
        }
      },
    });
    evidence.sha256 = result.sourceSha256 ?? null;
    const counts = new Map<string, number>();
    for (const warning of result.warnings) counts.set(warning.code, (counts.get(warning.code) ?? 0) + 1);
    for (const [code, count] of counts) evidence.warnings.push(code + " (" + count + ")");
    if (result.status !== "completed") {
      throw new Error(result.errors.at(-1)?.message ?? "Snapshot could not be read.");
    }
    evidence.recordCount = result.stats.normalizedRecordCount;
    evidence.contractorRecordCount = contractorRecordCount;
    evidence.unindexableRecordCount = unindexableRecordCount;
    if (unindexableRecordCount) {
      evidence.warnings.push("DBPR construction business-information rows without license identifiers (" + unindexableRecordCount + ")");
    }
    assertSnapshotVolume({ sourceId, normalizedRecordCount: contractorRecordCount, previousAcceptedRecordCount });
    return { accepted: true, count: contractorRecordCount, evidence, records };
  } catch (error) {
    evidence.warnings.push(error instanceof Error ? error.message : String(error));
    return { accepted: false, evidence };
  } finally {
    if (temp) {
      await rm(join(temp, "snapshot.csv"), { force: true });
      await rmdir(temp);
    }
  }
}

async function readRoster(filePath: string, selected: RosterSource): Promise<RosterEntry[]> {
  const roster: RosterEntry[] = [];
  let columns: string[] | undefined;
  try {
    for await (const { fields, rowNumber } of streamCsvFileRows(resolve(filePath))) {
      if (!columns) {
        columns = fields.map((field) => field.trim().toLowerCase());
        if (new Set(columns).size !== columns.length || !columns.includes("source") || !columns.includes("license")
          || columns.some((column) => !["source", "license", "business_label"].includes(column))) {
          invalidInput("Roster CSV requires unique source and license columns, with an optional business_label column.");
        }
        continue;
      }
      if (fields.length !== columns.length) invalidInput("Unexpected number of CSV columns on roster row " + rowNumber + ".");
      const source = fields[columns.indexOf("source")]?.trim() ?? "";
      const license = fields[columns.indexOf("license")]?.trim() ?? "";
      const normalized = /^[A-Z0-9][A-Z0-9 -]*$/i.test(license) && /\d/.test(license) ? normalizeLicenseNumber(license) : null;
      const occupationPrefix = normalized?.match(/^[A-Z]+(?=\d)/)?.[0];
      const otherBoard = occupationPrefix === "CJC" || (occupationPrefix
        && rosterSources.some((candidate) => candidate !== selected && candidate.contractorOccupations.has(occupationPrefix)));
      const matchKey = sourceMatches(source, selected) && normalized && !otherBoard ? normalized : null;
      roster.push({ row: rowNumber, source, license, businessLabel: fields[columns.indexOf("business_label")]?.trim() || null, matchKey });
    }
  } catch (error) {
    invalidInput(error instanceof Error ? error.message : String(error));
  }
  if (!roster.length) invalidInput("Roster CSV must contain at least one license row.");
  return roster;
}

function candidateEvidence(
  record: CanonicalTradeLicenseRecord,
  { occupationCode, credentialScope, evaluatedAt }: { occupationCode: string | null; credentialScope: CredentialScope; evaluatedAt: string },
) {
  const agencyStatus = {
    primaryCode: record.status.rawStatusCode ?? null,
    primaryLabel: record.status.rawStatusLabel ?? null,
    secondaryCode: record.status.secondaryRawStatusCode ?? null,
    secondaryLabel: record.status.secondaryRawStatusLabel ?? null,
  };
  const raw = record.raw.record as Record<string, unknown>;
  const sourceLicenseNumber = rawText(raw.licenseNumber);
  const alternateLicenseNumber = rawText(raw.alternateLicenseNumber);
  const expirationDate = record.dates.expirationDate ?? null;
  return {
    sourceLicenseNumber,
    alternateLicenseNumber,
    typeCode: record.license.typeCode ?? null,
    occupationCode,
    credentialScope,
    agencyStatus,
    derivedStatus: {
      ...normalizeDbprStatus({
        primaryStatusCode: agencyStatus.primaryCode,
        secondaryStatusCode: agencyStatus.secondaryCode,
        expirationDate,
        evaluatedAt,
      }),
      evaluatedAt,
    },
    originalLicensureDate: record.dates.originalLicensureDate ?? null,
    effectiveDate: record.dates.effectiveDate ?? null,
    expirationDate,
    rowFingerprint: record.raw.fingerprint,
  };
}

type Match = {
  result: "match" | "ambiguous_match" | "absent_from_source" | "unsupported_source" | "unsupported_credential" | "source_unavailable";
  freshness: SnapshotEvidence["freshness"];
  candidates: Candidate[];
};

function sourceMatches(value: string, selected: RosterSource): boolean {
  return value.toLowerCase() === selected.adapter.sourceId || value === selected.boardNumber;
}

function match(entry: Omit<RosterEntry, "matchKey">, key: string | null, snapshot: Snapshot, selected: RosterSource): Match {
  if (!sourceMatches(entry.source, selected)) {
    return { result: "unsupported_source", freshness: "unknown", candidates: [] };
  }
  if (!key) return { result: "unsupported_credential", freshness: "unknown", candidates: [] };
  if (!snapshot.accepted) return { result: "source_unavailable", freshness: "unknown", candidates: [] };
  const records = snapshot.records.get(key) ?? [];
  if (records.length && !records.some((record) => record.credentialScope === "contractor")) {
    return { result: "unsupported_credential", freshness: snapshot.evidence.freshness, candidates: records };
  }
  const candidates = records.filter((record) => record.credentialScope !== "other");
  const result = candidates.length === 1 ? "match" : candidates.length > 1 ? "ambiguous_match" : "absent_from_source";
  return { result, freshness: snapshot.evidence.freshness, candidates };
}

type CredentialScope = "contractor" | "other" | "unknown";

function occupationScope(code: string | null, selected: RosterSource): CredentialScope {
  if (code && selected.contractorOccupations.has(code)) return "contractor";
  if (code && selected.otherOccupations.has(code)) return "other";
  return "unknown";
}

type Change = { summary: string; fields: { field: string; previous: string | null; current: string | null }[] };

function compare(before: Match | null, after: Match): Change | null {
  if (!before || [before.result, after.result].some((result) => result.startsWith("unsupported"))) return null;
  const result = (summary: string): Change => ({ summary, fields: [] });
  if (before.result === "source_unavailable" || after.result === "source_unavailable") return result("Comparison unavailable");
  if (before.result === "ambiguous_match" || after.result === "ambiguous_match") return result("Comparison inconclusive because at least one observation is ambiguous");
  if (before.result === "absent_from_source" && after.result === "absent_from_source") return result("Absent from both selected files");
  if (before.result === "absent_from_source") return result("Appeared in the current file");
  if (after.result === "absent_from_source") return result("No longer present in the current file");
  const [previous] = before.candidates;
  const [current] = after.candidates;
  if (!previous || !current) return result("Comparison unavailable");
  const previousSourceKey = normalizeLicenseNumber(previous.sourceLicenseNumber);
  const currentSourceKey = normalizeLicenseNumber(current.sourceLicenseNumber);
  if (!previousSourceKey || !currentSourceKey) return result("Comparison inconclusive because a DBPR source identifier is unknown");
  if (previousSourceKey !== currentSourceKey) {
    return result("The query matched a different DBPR source identifier");
  }

  const changes: Array<[string, string | null, string | null]> = [
    ["Agency primary status code", previous.agencyStatus.primaryCode, current.agencyStatus.primaryCode],
    ["Agency secondary status code", previous.agencyStatus.secondaryCode, current.agencyStatus.secondaryCode],
    ["Alternate license number", previous.alternateLicenseNumber, current.alternateLicenseNumber],
    ["Credential type code", previous.typeCode, current.typeCode],
    ["Original licensure date", previous.originalLicensureDate, current.originalLicensureDate],
    ["Effective date", previous.effectiveDate, current.effectiveDate],
    ["Expiration date", previous.expirationDate, current.expirationDate],
  ];
  const fields = changes.filter(([, prior, next]) => prior !== next).map(([field, previous, current]) => ({ field, previous, current }));
  if (fields.length) return { summary: "Agency fields changed", fields };
  if (previous.rowFingerprint !== current.rowFingerprint) return result("Other source row fields changed");
  return result("No source row change");
}

function rawText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function publicationDate(value: string | undefined): string | null {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    if (!utcDateTimeSchema.safeParse(value + "T00:00:00Z").success) invalidInput("Provide a valid agency publication date.");
    return value;
  }
  return timestamp(value, "publication time");
}

export function isLaterRosterEvidence(left: string, right: string): boolean {
  // Posted dates have day precision. Exact times within the same Florida day have unknown order relative to a posted date.
  if (isDateOnly(left) || isDateOnly(right)) return dbprCalendarDay(left) > dbprCalendarDay(right);
  return left > right;
}

export function rosterFreshness(publishedAt: string | null, checkedAt: string): SnapshotEvidence["freshness"] {
  if (!publishedAt) return "unknown";
  // Subtract calendar day ordinals for date-only evidence, independent of the length of a local day.
  const observed = isDateOnly(publishedAt) ? dbprCalendarDay(checkedAt) : checkedAt;
  return Date.parse(observed) - Date.parse(publishedAt) > STALE_AFTER_DAYS * DAY_MS ? "stale" : "fresh";
}

function isDateOnly(value: string): boolean {
  return value.length === 10;
}

function dbprCalendarDay(value: string): string {
  if (isDateOnly(value)) return value;
  const [month, day, year] = dbprDateFormat.format(new Date(value)).split("/");
  if (!year || !month || !day) throw new Error("Unable to format the Florida publication day.");
  return `${year.padStart(4, "0")}-${month}-${day}`;
}

function timestamp(value: string | undefined, label: string): string | null {
  if (value === undefined) return null;
  const parsed = utcDateTimeSchema.safeParse(value);
  if (!parsed.success) invalidInput("Provide " + label + " as an ISO 8601 UTC timestamp, for example 2026-07-01T12:00:00Z.");
  return new Date(parsed.data).toISOString();
}

function invalidInput(message: string): never {
  throw Object.assign(new Error(message), { exitCode: OPENTRADE_CLI_EXIT_CODES.invalidInput });
}

type ReportEvidence = {
  checkedAt: string;
  evaluatedAt: string;
  source: { id: string; boardNumber: string; agency: { name: string }; officialFileUrl: string; coverageLimitations: readonly string[] };
  versions: { parser: string; normalizer: string; canonicalSchema: string };
  current: SnapshotEvidence & { accepted: boolean };
  previous: (SnapshotEvidence & { accepted: boolean }) | null;
  results: {
    row: number;
    license: string;
    source: string;
    businessLabel: string | null;
    current: Match;
    previous: Match | null;
    change: Change | null;
  }[];
};

function renderReport(evidence: ReportEvidence): string {
  const lines = [
    "# Florida contractor roster",
    "",
    "Checked on " + evidence.checkedAt + ". Status evaluated as of " + evidence.evaluatedAt + ".",
    "",
    evidence.source.agency.name + " ([official file](" + evidence.source.officialFileUrl + ")).",
    "Source " + evidence.source.id + " (board " + evidence.source.boardNumber + "). Parser " + evidence.versions.parser + ". Normalizer " + evidence.versions.normalizer
      + ". Canonical schema " + evidence.versions.canonicalSchema + ".",
    "",
    ...evidence.source.coverageLimitations.map((text) => "- " + text),
    "- Absence describes coverage of a selected file. It cannot establish revocation or unlicensed activity.",
  ];
  for (const [label, snapshot] of [["Current file", evidence.current], ["Previous file", evidence.previous]] as const) {
    if (!snapshot) continue;
    lines.push(
      "", "## " + label, "",
      "- " + (snapshot.accepted ? "Accepted for this report" : "Unavailable") + " (" + markdown(snapshot.inputFile) + ")",
      "- Agency publication " + (snapshot.publishedAt ? snapshot.publishedAt + " (" + snapshot.freshness + ")" : "unknown"),
      "- Acquisition " + (snapshot.acquiredAt ?? "unknown"),
      "- SHA-256 " + (snapshot.sha256 ?? "unknown"),
      "- Parsed distinct records " + (snapshot.recordCount ?? "unknown"),
      "- Records within contractor roster scope " + (snapshot.contractorRecordCount ?? "unknown"),
      ...snapshot.warnings.map((warning) => "- " + markdown(warning)),
    );
  }
  lines.push("", "## Results", "");
  for (const entry of evidence.results) {
    const label = entry.businessLabel ? " (" + markdown(entry.businessLabel) + ")" : "";
    lines.push("- Row " + entry.row + " · " + markdown(entry.source || "unknown") + " · " + markdown(entry.license || "blank") + label);
    for (const [snapshotLabel, match] of [["Current", entry.current], ["Previous", entry.previous]] as const) {
      if (!match) continue;
      lines.push("  - " + snapshotLabel + " · **" + match.result.replaceAll("_", " ") + "**"
        + (match.freshness === "stale" ? " · stale observation" : ""));
      for (const candidate of match.candidates) {
        const { primaryCode, primaryLabel, secondaryCode, secondaryLabel } = candidate.agencyStatus;
        const status = [primaryLabel ?? primaryCode, secondaryLabel ?? secondaryCode]
          .filter((value) => value !== null).map(markdown).join(" / ") || "unknown";
        lines.push("    - DBPR " + markdown(candidate.alternateLicenseNumber ?? candidate.sourceLicenseNumber ?? "unknown")
          + " · occupation " + markdown(candidate.occupationCode ?? "unknown")
          + " · agency status " + status + " · derived status " + candidate.derivedStatus.normalized);
      }
    }
    if (entry.change) {
      lines.push("  - " + entry.change.summary);
      for (const { field, previous, current } of entry.change.fields) {
        lines.push("    - " + field + " changed from " + markdown(previous ?? "unknown") + " to " + markdown(current ?? "unknown"));
      }
    }
  }
  return lines.join("\n") + "\n";
}

function markdown(text: string): string {
  return text.replace(/[\\\x60*_[\]<>!&|]/g, "\\$&").replace(/[\u0000-\u001f\u007f]/g, " ");
}
