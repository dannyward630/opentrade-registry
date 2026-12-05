import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { isLaterRosterEvidence, rosterFreshness } from "../packages/cli/src/commands/roster.js";
import { createCliInvocation } from "./helpers/cli-process.js";

const example = resolve("examples/florida-roster");
const previousFile = join(example, "previous.synthetic.csv");
const currentFile = join(example, "current.synthetic.csv");
const electricalFixture = resolve("packages/adapter-fl-dbpr/fixtures/electrical-license-sample.csv");
const evaluatedAt = "2026-09-01T00:00:00.000Z";
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("Florida roster publication evidence", () => {
  it("uses Florida calendar days for freshness when the publication time is unknown", () => {
    expect(rosterFreshness("2026-11-21", "2026-12-05T18:00:00.000Z")).toBe("fresh");
    expect(rosterFreshness("2026-11-21", "2026-12-06T04:59:59.999Z")).toBe("fresh");
    expect(rosterFreshness("2026-11-21", "2026-12-06T05:00:00.000Z")).toBe("stale");
  });

  it("uses elapsed time at the freshness cutoff for an exact UTC publication", () => {
    expect(rosterFreshness("2026-11-21T08:00:00.000Z", "2026-12-05T08:00:00.000Z")).toBe("fresh");
    expect(rosterFreshness("2026-11-21T08:00:00.000Z", "2026-12-05T08:00:00.001Z")).toBe("stale");
  });

  it("orders mixed-precision evidence by Florida calendar day on both sides of a UTC date change", () => {
    expect(isLaterRosterEvidence("2026-12-05T01:00:00.000Z", "2026-12-04")).toBe(false);
    expect(isLaterRosterEvidence("2026-12-05T05:00:00.000Z", "2026-12-04")).toBe(true);
    expect(isLaterRosterEvidence("2026-12-05", "2026-12-05T04:59:59.999Z")).toBe(true);
    expect(isLaterRosterEvidence("2026-07-05T04:00:00.000Z", "2026-07-04")).toBe(true);
    expect(isLaterRosterEvidence("2026-12-05T01:00:00.000Z", "2026-12-05T00:00:00.000Z")).toBe(true);
  });
});

describe("Florida roster CLI", () => {
  it("removes partial report output after a write fails so the same destination can be retried", () => {
    const folder = tempDirectory();
    const preload = join(folder, "fail-report-write.mjs");
    const out = join(folder, "report");
    writeFileSync(preload, [
      'import fs from "node:fs/promises";',
      'import { syncBuiltinESMExports } from "node:module";',
      'const writeFile = fs.writeFile;',
      'fs.writeFile = async (file, body, options) => {',
      '  if (String(file).endsWith("report.md")) {',
      '    await writeFile(file, "Incomplete report", options);',
      '    throw new Error("Simulated report write failure.");',
      '  }',
      '  return writeFile(file, body, options);',
      '};',
      'syncBuiltinESMExports();',
    ].join("\n"));
    const invocation = createCliInvocation([
      "roster", "check", "--roster", join(example, "roster.csv"), "--file", currentFile, "--out", out,
    ]);
    const failed = spawnSync(invocation.command, ["--import", pathToFileURL(preload).href, ...invocation.args], { encoding: "utf8", timeout: 25_000 });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("Simulated report write failure.");
    expect(existsSync(out)).toBe(false);

    const retried = spawnSync(invocation.command, invocation.args, { encoding: "utf8", timeout: 25_000 });
    expect(retried.status).toBe(0);
    expect(existsSync(join(out, "report.md"))).toBe(true);
    expect(existsSync(join(out, "evidence.json"))).toBe(true);
  }, 60_000);

  it("checks the roster once per snapshot and compares agency facts with checksummed evidence", () => {
    const { exitCode, evidence, report } = runRoster(currentFile, previousFile, [
      "--published-at", "2020-01-08T00:00:00Z", "--acquired-at", "2020-01-09T00:00:00Z",
    ]);
    expect(exitCode).toBe(0);
    expect(evidence.current).toMatchObject({
      accepted: true,
      freshness: "stale",
      sha256: createHash("sha256").update(readFileSync(currentFile)).digest("hex"),
      publishedAt: "2020-01-08T00:00:00.000Z",
      acquiredAt: "2020-01-09T00:00:00.000Z",
      recordCount: 4,
    });
    expect(evidence.previous).toMatchObject({ accepted: true, freshness: "unknown", publishedAt: null, acquiredAt: null });
    expect(evidence.results.map((row: { current: { result: string } }) => row.current.result)).toEqual([
      "match", "absent_from_source", "ambiguous_match", "absent_from_source",
      "unsupported_source", "unsupported_credential", "match",
    ]);
    expect(evidence.results[0]).toMatchObject({
      businessLabel: "Example Building, LLC",
      current: {
        freshness: "stale",
        candidates: [{
          sourceLicenseNumber: "9000001",
          alternateLicenseNumber: "CGC9000001",
          agencyStatus: { primaryCode: "C", secondaryCode: "A" },
          derivedStatus: { normalized: "active", evaluatedAt },
        }],
      },
      change: {
        summary: "Agency fields changed",
        fields: expect.arrayContaining([
          { field: "Expiration date", previous: "2026-08-31T00:00:00.000Z", current: "2028-08-31T00:00:00.000Z" },
        ]),
      },
    });
    expect(evidence.results[1].change.summary).toBe("No longer present in the current file");
    expect(evidence.results[2].change.summary).toContain("ambiguous");
    expect(evidence.results[6]).toMatchObject({
      current: { candidates: [{ agencyStatus: { secondaryCode: "A" }, derivedStatus: { normalized: "expired", evaluatedAt } }] },
      change: { summary: "No source row change", fields: [] },
    });
    expect(report).toContain("stale observation");
    expect(report).toContain("Expiration date changed");
    expect(report).toContain("cannot establish revocation");
    expect(JSON.stringify(evidence)).not.toContain("SYNTHETIC BUILDING");
  }, 30_000);

  it("checks an explicitly selected electrical source and preserves date-only publication evidence", () => {
    const folder = tempDirectory();
    const file = join(folder, "electrical.csv");
    const roster = join(folder, "roster.csv");
    const [row, ...laterRows] = readFileSync(electricalFixture, "utf8").trim().split(/\r?\n/);
    if (!row) throw new Error("The electrical fixture has no rows.");
    const alarm = row.replace('"EC"', '"EF"').replace("EC13000001", "EF13000001");
    const ambiguous = alarm.replace('"13000001"', '"13000003"');
    writeFileSync(file, [alarm, ambiguous, ...laterRows].join("\n"));
    writeFileSync(roster, "source,license\n08,EF13000001\nus.fl.dbpr.electrical_contractors,ER0000002\n06,EC13000001\n08,CGC9000001\n");
    const { exitCode, evidence } = runRoster(file, electricalFixture, [
      "--source", "08", "--published-at", "2020-01-08", "--previous-published-at", "2020-01-09T03:00:00Z",
    ], roster);
    expect(exitCode).toBe(0);
    expect(evidence.source).toMatchObject({ id: "us.fl.dbpr.electrical_contractors", boardNumber: "08", redistributionStatus: "unknown" });
    expect(evidence.versions.parser).toBe("fl-dbpr-electrical-csv/1");
    expect(evidence.current.publishedAt).toBe("2020-01-08");
    expect(evidence.freshnessPolicy.dateOnlyTimeZone).toBe("America/New_York");
    expect(evidence.results.map((row: { current: { result: string } }) => row.current.result)).toEqual([
      "ambiguous_match", "match", "unsupported_source", "unsupported_credential",
    ]);
    expect(evidence.results[0].current.candidates).toEqual([
      expect.objectContaining({ occupationCode: "EF", credentialScope: "contractor" }),
      expect.objectContaining({ occupationCode: "EF", credentialScope: "contractor" }),
    ]);
  }, 30_000);

  it("reports unindexable DBPR business-information rows and distinguishes non-contractor identifiers", () => {
    const file = join(tempDirectory(), "with-unindexable.csv");
    const rows = readFileSync(currentFile, "utf8").trim().split(/\r?\n/);
    const first = rows[0];
    if (!first) throw new Error("The current fixture has no rows.");
    const business = withoutDbprIdentifier(first).replace('"CGC"', '"QB"').replace('"08/31/2028"', '""');
    const officer = first.replace('"CGC"', '"FRO"').replaceAll("9000001", "9000088").replace("CGC9000088", "FRO9000088");
    const unknown = first.replace('"CGC"', '"ZZZ"').replace('"9000001"', '"9000089"');
    writeFileSync(file, [...rows, business, officer, unknown].join("\n"));
    const roster = join(tempDirectory(), "subset.csv");
    writeFileSync(roster, "source,license\n06,9000088\n06,CGC9000001\n06,9000089\n");
    const { exitCode, evidence } = runRoster(file, previousFile, [], roster);
    expect(exitCode).toBe(0);
    expect(evidence.current).toMatchObject({
      accepted: true, recordCount: 6, contractorRecordCount: 4, unindexableRecordCount: 1,
      warnings: expect.arrayContaining([expect.stringContaining("business-information rows without license identifiers (1)")]),
    });
    expect(evidence.results[0].current).toMatchObject({
      result: "unsupported_credential",
      candidates: [expect.objectContaining({ occupationCode: "FRO" })],
    });
    expect(evidence.results[1].current).toMatchObject({
      result: "ambiguous_match",
      candidates: [expect.objectContaining({ credentialScope: "contractor" }), expect.objectContaining({ credentialScope: "unknown" })],
    });
    expect(evidence.results[2].current.result).toBe("unsupported_credential");
  }, 30_000);

  it.each(["empty", "missing", "wrong board", "unexpected width", "volume drop", "missing identifiers", "non-contractor only"] as const)(
    "marks a %s snapshot unavailable and suppresses disappearance changes",
    (failure) => {
      const directory = tempDirectory();
      const candidate = join(directory, "candidate.csv");
      const baseline = join(directory, "baseline.csv");
      const previousRows = readFileSync(previousFile, "utf8").trim().split(/\r?\n/);
      const currentRows = readFileSync(currentFile, "utf8").trim().split(/\r?\n/);
      if (failure !== "missing") {
        const contents = {
          empty: "",
          "wrong board": currentRows[0].replace('"06"', '"08"'),
          "unexpected width": '"06","CGC","TRUNCATED"',
          "volume drop": currentRows.join("\n"),
          "missing identifiers": [...currentRows, ...currentRows.map(withoutDbprIdentifier)].join("\n"),
          "non-contractor only": currentRows[0]?.replace('"CGC"', '"FRO"'),
        }[failure];
        if (contents === undefined) throw new Error("Unknown fixture type");
        writeFileSync(candidate, contents);
      }
      const wideBaseline = Array.from({ length: 12 }, (_, index) => previousRows[0].replaceAll("9000001", String(9000001 + index)));
      writeFileSync(baseline, wideBaseline.join("\n"));
      const { exitCode, evidence } = runRoster(candidate, baseline);
      expect(exitCode).toBe(3);
      expect(evidence.current.accepted).toBe(false);
      expect(evidence.current.warnings).not.toHaveLength(0);
      expect(evidence.previous.accepted).toBe(true);
      expect(evidence.results[0].current).toMatchObject({ result: "source_unavailable", candidates: [] });
      expect(evidence.results[0].previous.result).toBe("match");
      expect(evidence.results[0].change).toEqual({ summary: "Comparison unavailable", fields: [] });
    },
    30_000,
  );
});

function withoutDbprIdentifier(row: string): string {
  return row.replace(/"(?:[A-Z]+)?9\d{6}"/g, '""');
}

function runRoster(file: string, previous: string, metadata: string[] = [], roster = join(example, "roster.csv")) {
  const out = join(tempDirectory(), "report");
  const invocation = createCliInvocation([
    "roster", "check",
    "--roster", roster,
    "--file", file,
    "--previous-file", previous,
    "--as-of", evaluatedAt,
    "--out", out,
    ...metadata,
  ]);
  const process = spawnSync(invocation.command, invocation.args, { encoding: "utf8", timeout: 25_000 });
  expect(process.error).toBeUndefined();
  expect(process.stderr).toBe("");
  return {
    exitCode: process.status,
    evidence: JSON.parse(readFileSync(join(out, "evidence.json"), "utf8")),
    report: readFileSync(join(out, "report.md"), "utf8"),
  };
}

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "opentrade-roster-test-"));
  directories.push(directory);
  return directory;
}
