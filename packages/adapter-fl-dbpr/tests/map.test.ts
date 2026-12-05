import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildFingerprint,
  buildPromotionPlan,
  normalizeLicenseDigits,
  normalizeLicenseNumber,
  type ImportManifest,
} from "@opentrade-registry/core";
import { FL_DBPR_ELECTRICAL_CONTRACTOR_OCCUPATIONS } from "../src/constants.js";
import { mapConstructionCsvFields } from "../src/map.js";
import { buildDbprRecordWarnings } from "../src/normalize.js";
import { parseConstructionCsvLine, parseConstructionCsvRow } from "../src/parse.js";
import {
  floridaDbprAsbestosAdapter,
  floridaDbprConstructionAdapter,
  floridaDbprElectricalAdapter,
} from "../src/source.js";

const fixturePath = join(process.cwd(), "packages", "adapter-fl-dbpr", "fixtures", "construction-license-sample.csv");
const edgeFixturePath = join(process.cwd(), "packages", "adapter-fl-dbpr", "fixtures", "construction-license-edge-cases.csv");
const electricalFixturePath = join(process.cwd(), "packages", "adapter-fl-dbpr", "fixtures", "electrical-license-sample.csv");
const asbestosFixturePath = join(process.cwd(), "packages", "adapter-fl-dbpr", "fixtures", "asbestos-license-sample.csv");

describe("Florida DBPR canonical mapping", () => {
  it("normalizes license numbers and fingerprints stably", () => {
    expect(normalizeLicenseNumber("cgc-012345")).toBe("CGC012345");
    expect(normalizeLicenseDigits("CGC0012345")).toBe("12345");
    expect(buildFingerprint({ b: 2, a: 1 })).toBe(buildFingerprint({ a: 1, b: 2 }));
  });

  it("maps fixture rows to canonical records", async () => {
    const records = [];
    for await (const raw of floridaDbprConstructionAdapter.streamRawRecords({
      filePath: fixturePath,
      fetchedAt: "2026-01-01T00:00:00.000Z",
      sourceLastModifiedAt: "2026-01-01T00:00:00.000Z",
    })) {
      records.push(await floridaDbprConstructionAdapter.normalize(raw));
    }

    expect(records).toHaveLength(5);
    expect(records[0]?.sourceId).toBe("us.fl.dbpr.construction");
    expect(records[0]?.license.licenseNumber).toBe("CGC012345");
    expect(records[0]?.license.tradeCategories).toEqual(["general_contracting"]);
    expect(records[0]?.status.normalized).toBe("active");
    expect(records[1]?.status.normalized).toBe("suspended");
    expect(records[2]?.status.normalized).toBe("inactive");
    expect(records[3]?.identity.dbaName).toBe("RIVERA, BUILDERS LLC");
    expect(records[4]?.license.tradeCategories).toEqual(["residential_contracting"]);
  });

  it("preserves impossible DBPR dates as raw values and warns about each affected field", async () => {
    const [line] = (await readFile(fixturePath, "utf8")).split("\n");
    if (!line) throw new Error("Missing fixture record.");
    const rawLine = line.replace("01/01/2018", "02/29/2023").replace("01/02/2018", "02/29/2024").replace("08/31/2030", "02/31/2030");
    const row = parseConstructionCsvRow(rawLine.trim());

    expect(row).toMatchObject({
      originalLicensureDate: null,
      effectiveDate: "2024-02-29T00:00:00.000Z",
      expirationDate: null,
      raw: { originalLicensureDate: "02/29/2023", effectiveDate: "02/29/2024", expirationDate: "02/31/2030" },
    });
    expect(buildDbprRecordWarnings(row)).toEqual([
      { code: "invalid_dbpr_date", message: "Florida DBPR original licensure date is invalid.", recordFingerprint: row.fingerprint },
      { code: "invalid_dbpr_date", message: "Florida DBPR expiration date is invalid.", recordFingerprint: row.fingerprint },
    ]);

    const blankDates = parseConstructionCsvRow(rawLine.replace("02/29/2023", "").replace("02/31/2030", "").trim());
    expect(blankDates.expirationDate).toBeNull();
    expect(buildDbprRecordWarnings(blankDates)).toEqual([]);
  });

  it("replays an observation across machine clocks and separates expiration from source change", async () => {
    const fetchedAt = "2030-07-01T12:00:00.000Z";
    const sourceLastModifiedAt = "2030-06-30T10:00:00.000Z";
    const evaluatedAfterExpiration = "2030-09-01T00:00:00.000Z";
    const adapter = floridaDbprConstructionAdapter;

    const stream = adapter.streamRawRecords({ filePath: fixturePath, fetchedAt, sourceLastModifiedAt, limit: 1 });
    let raw;
    for await (const record of stream) raw = record;
    if (!raw) throw new Error("Missing fixture record.");

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(fetchedAt));
      const observed = await adapter.normalize(raw);
      vi.setSystemTime(new Date(evaluatedAfterExpiration));
      expect(await adapter.normalize(raw)).toEqual(observed);

      const onExpirationDay = await adapter.normalize(raw, { evaluatedAt: "2030-08-31T23:59:59.999Z" });
      const reevaluated = await adapter.normalize(raw, { evaluatedAt: evaluatedAfterExpiration });

      expect(observed.status).toMatchObject({
        normalized: "active", isCurrent: true, rawStatusCode: "C", secondaryRawStatusCode: "A", evaluatedAt: fetchedAt,
      });
      expect(onExpirationDay.status.normalized).toBe("active");
      expect(reevaluated.status).toMatchObject({
        normalized: "expired", isCurrent: false, rawStatusCode: "C", secondaryRawStatusCode: "A", evaluatedAt: evaluatedAfterExpiration,
      });
      expect(reevaluated.source).toMatchObject({ fetchedAt, sourceLastModifiedAt });
      expect(reevaluated.raw).toEqual(observed.raw);

      const manifest: ImportManifest = {
        schemaVersion: "2.0",
        id: "evaluated-again",
        sourceId: adapter.sourceId,
        sourceSnapshotId: "fixture",
        adapterPackage: "@opentrade-registry/adapter-fl-dbpr",
        adapterVersion: "test",
        status: "validated",
        rawRecordCount: 1,
        normalizedRecordCount: 1,
        duplicateRecordCount: 0,
        warningCount: 0,
        errorCount: 0,
        startedAt: evaluatedAfterExpiration,
        schemaDrift: [],
        strictMode: true,
      };
      const staged = [observed, reevaluated].map((record) => ({
        sourceId: record.sourceId,
        sourceRecordKey: record.license.licenseNumberNormalized,
        fingerprint: record.raw.fingerprint,
      }));
      expect(buildPromotionPlan(manifest, [staged[0]!], [staged[1]!])).toMatchObject({ unchangedCount: 1, actions: [] });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps unknown source values as warnings while producing canonical records", async () => {
    const rawRecords = [];
    const records = [];
    for await (const raw of floridaDbprConstructionAdapter.streamRawRecords({
      filePath: edgeFixturePath,
      fetchedAt: "2026-01-01T00:00:00.000Z",
    })) {
      rawRecords.push(raw);
      records.push(await floridaDbprConstructionAdapter.normalize(raw));
    }

    expect(records).toHaveLength(5);
    expect(records[0]?.identity.licenseeName).toBe('QUOTE, ALEX "AJ"');
    expect(rawRecords[1]?.warnings?.map((warning) => warning.code)).toEqual([
      "unknown_occupation_code",
      "unknown_primary_status_code",
      "unknown_secondary_status_code",
    ]);
    expect(records[1]?.license.tradeCategories).toEqual(["unknown"]);
    expect(records[1]?.status.normalized).toBe("unknown");
    expect(records[2]?.status.normalized).toBe("expired");
  });

  it("maps the electrical bulk layout with electrical source provenance", async () => {
    const records = [];
    for await (const raw of floridaDbprElectricalAdapter.streamRawRecords({
      filePath: electricalFixturePath,
      fetchedAt: "2026-07-01T00:00:00.000Z",
    })) records.push(await floridaDbprElectricalAdapter.normalize(raw));

    expect(records).toHaveLength(2);
    expect(records[0]?.sourceId).toBe("us.fl.dbpr.electrical_contractors");
    expect(records[0]?.license.licenseNumber).toBe("EC13000001");
    expect(records[0]?.license.typeLabel).toBe("Electrical Contractor");
    expect(records[0]?.license.tradeCategories).toEqual(["electrical"]);
    expect(records[0]?.raw.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it("maps the documented board 08 electrical, alarm, and specialty credentials", async () => {
    const expectedLabels = {
      EC: "Electrical Contractor",
      EF: "Certified Alarm System Contractor I",
      EG: "Certified Alarm System Contractor II",
      ES: "Certified Specialty Contractor",
      ER: "Registered Electrical Contractor",
      EY: "Registered Alarm System Contractor I",
      EZ: "Registered Alarm System Contractor II",
      ET: "Registered Specialty Contractor",
      EH: "Registered Alarm System Contractor EH",
      EI: "Registered Alarm System Contractor EI",
      EJ: "Registered Residential Alarm System Contractor",
    };
    expect(FL_DBPR_ELECTRICAL_CONTRACTOR_OCCUPATIONS).toEqual(Object.keys(expectedLabels));

    const [line] = (await readFile(electricalFixturePath, "utf8")).split("\n");
    if (!line) throw new Error("Missing fixture record.");
    const fields = parseConstructionCsvLine(line.trim());
    for (const [occupation, typeLabel] of Object.entries(expectedLabels)) {
      fields[1] = occupation;
      fields[20] = "";
      const row = mapConstructionCsvFields(fields);
      const record = await floridaDbprElectricalAdapter.normalize({
        sourceId: floridaDbprElectricalAdapter.sourceId,
        record: row,
        fetchedAt: "2026-07-01T00:00:00.000Z",
        fingerprint: row.fingerprint,
      });
      expect(record.license).toMatchObject({
        licenseNumber: row.raw.licenseNumber,
        typeCode: occupation,
        typeLabel,
        tradeCategories: ["electrical"],
      });
      expect(row.raw.alternateLicenseNumber).toBe("");
      expect(buildDbprRecordWarnings(row)).toEqual([]);
    }
  });

  it("labels electrical supporting occupations separately from contractor credentials and preserves construction labels", async () => {
    const expectedLabels = {
      QC: "Qualified Business Organization",
      PVDR: "Course Provider",
      CRS1: "Fire Alarm System Agent Course",
      CRS2: "Alarm System Agent Course",
      CRS3: "Continuing Education Course",
    };
    const [line] = (await readFile(electricalFixturePath, "utf8")).split("\n");
    if (!line) throw new Error("Missing fixture record.");
    const fields = parseConstructionCsvLine(line.trim());
    for (const [occupation, typeLabel] of Object.entries(expectedLabels)) {
      expect(FL_DBPR_ELECTRICAL_CONTRACTOR_OCCUPATIONS).not.toContain(occupation);
      fields[1] = occupation;
      const row = mapConstructionCsvFields(fields);
      const record = await floridaDbprElectricalAdapter.normalize({
        sourceId: floridaDbprElectricalAdapter.sourceId,
        record: row,
        fetchedAt: "2026-07-01T00:00:00.000Z",
        fingerprint: row.fingerprint,
      });
      expect(record.license).toMatchObject({ typeCode: occupation, typeLabel, tradeCategories: ["unknown"] });
      expect(buildDbprRecordWarnings(row)).toEqual([]);
    }

    fields[0] = "06";
    fields[1] = "CRS1";
    expect(mapConstructionCsvFields(fields).occupationDescription).toBe("CILB Course");
  });

  it("maps the asbestos bulk layout with asbestos source provenance", async () => {
    const records = [];
    for await (const raw of floridaDbprAsbestosAdapter.streamRawRecords({
      filePath: asbestosFixturePath,
      fetchedAt: "2026-07-01T00:00:00.000Z",
    })) records.push(await floridaDbprAsbestosAdapter.normalize(raw));

    expect(records).toHaveLength(2);
    expect(records[0]?.sourceId).toBe("us.fl.dbpr.asbestos_contractors");
    expect(records[0]?.license.licenseNumber).toBe("CJC000001");
    expect(records[0]?.license.typeLabel).toBe("Asbestos Contractor");
    expect(records[0]?.license.tradeCategories).toEqual(["asbestos"]);
    expect(records[0]?.raw.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });
});
