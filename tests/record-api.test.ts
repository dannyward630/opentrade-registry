import { describe, expect, it, vi } from "vitest";
import { createRecordApi, type RecordRepository, type StoredLicenseRecord } from "../services/record-api/src/index.js";
import {
  canonicalTradeLicenseRecordV2Schema,
  recordApiLicenseResponseV2Schema,
  recordApiSearchResponseV2Schema,
  recordApiSourceListResponseV2Schema,
  recordApiVerificationJobResponseV2Schema,
  recordApiVerificationResponseV2Schema,
} from "@opentrade-registry/core";

const observedAt = "2026-06-29T00:00:00.000Z";
const canonicalRecord = canonicalTradeLicenseRecordV2Schema.parse({
  schemaVersion: "2.0",
  id: "record-fixture",
  sourceId: "us.fl.dbpr.construction",
  sourceSnapshotId: "snapshot-1",
  recordVersion: "version-1",
  observedAt,
  jurisdiction: { country: "US", state: "FL" },
  agency: { name: "Example licensing board" },
  source: {
    sourceType: "bulk_csv",
    sourceUrl: "https://example.gov/licenses.csv",
    fetchedAt: observedAt,
    redistributionStatus: "allowed",
    caveats: ["private-record-caveat"],
    sourceRecordUrl: "https://example.gov/private-record-url",
    importRunId: "private-import",
  },
  license: { licenseNumber: "CGC1234567", licenseNumberNormalized: "CGC1234567", tradeCategories: ["general_contracting"] },
  identity: {
    businessName: "EXAMPLE BUILDERS LLC",
    licenseeName: "EXAMPLE OWNER",
    personnel: [{ name: "private-personnel", role: "qualifier", raw: { note: "private-personnel-evidence" } }],
  },
  status: { normalized: "active", rawStatusCode: "C", isCurrent: true },
  dates: { expirationDate: "2027-08-31T00:00:00.000Z" },
  contact: {
    addresses: [
      { type: "business", line1: "100 EXAMPLE WAY", city: "EXAMPLE CITY", raw: { note: "private-address-evidence" } },
      { type: "mailing", line1: "private-mailing-address" },
    ],
    phone: "555-0100",
    email: "private-email@example.test",
  },
  compliance: { discipline: { internalNote: "private-discipline-evidence" } },
  raw: { record: { license: "CGC1234567", note: "private-source-row" }, fingerprint: "version-1" },
  publication: { disposition: "allowed", rawRecordDisposition: "withheld", reviewedAt: observedAt, notes: ["private-review-notes"] },
  sensitivity: { level: "business_only", containsHomeAddress: false, containsPersonalEmail: false, containsPersonalPhone: false },
});

const record: StoredLicenseRecord = {
  id: "record-1",
  sourceId: "us.fl.dbpr.construction",
  sourceSnapshotId: "snapshot-1",
  recordVersion: "version-1",
  jurisdictionState: "FL",
  licenseNumber: "CGC1234567",
  licenseNumberNormalized: "CGC1234567",
  businessName: "EXAMPLE BUILDERS LLC",
  licenseeName: "EXAMPLE OWNER",
  normalizedStatus: "active",
  tradeCategories: ["general_contracting"],
  observedAt,
  publicationDisposition: "allowed",
  sensitivityLevel: "business_only",
  sourceUrl: "https://example.gov/licenses.csv",
  caveats: ["Coverage is limited to the named source."],
  canonicalRecord,
};

describe("v2 record API", () => {
  it("returns source metadata through the frozen response contract", async () => {
    const api = createRecordApi({ repository: fakeRepository(), sources: [source()], boardInventory: inventory() });
    const response = await api(new Request("https://api.example.test/api/v2/sources"));
    expect(response.status).toBe(200);
    expect(recordApiSourceListResponseV2Schema.parse(await response.json())).toMatchObject({
      apiVersion: "2.0",
      count: 1,
      sources: [{
        id: "us.fl.dbpr.construction",
        accessPath: "network_opt_in",
        board: {
          id: "us.fl.dbpr.construction",
          inventoryStatus: "board_verified",
          identityType: "agency_program",
        },
      }],
    });
  });

  it("searches indexed records with source context", async () => {
    const repository = fakeRepository({ records: [record] });
    const api = createRecordApi({ repository, sources: [source()], boardInventory: inventory() });
    const response = await api(new Request("https://api.example.test/api/v2/licenses/search?license=CGC1234567&state=FL"));
    const body = recordApiSearchResponseV2Schema.parse(await response.json());
    expect(response.status).toBe(200);
    expect(body.apiVersion).toBe("2.0");
    expect(body.records[0]).toMatchObject({ id: "record-1", sourceUrl: "https://example.gov/licenses.csv" });
    expect(repository.searchLicenses).toHaveBeenCalledWith(expect.objectContaining({ licenseNumber: "CGC1234567", state: "FL", limit: 25 }));
  });

  it("returns one published record by ID", async () => {
    const api = createRecordApi({ repository: fakeRepository({ record }), sources: [source()], boardInventory: inventory() });
    const response = await api(new Request("https://api.example.test/api/v2/licenses/record-1"));
    expect(response.status).toBe(200);
    expect(recordApiLicenseResponseV2Schema.parse(await response.json())).toMatchObject({ record: { id: "record-1", recordVersion: "version-1" } });
  });

  it("returns indexed, manual, pending, and unavailable verification semantics", async () => {
    const indexed = createRecordApi({ repository: fakeRepository({ records: [record] }), sources: [source()], boardInventory: inventory() });
    expect(await resultOf(indexed, "us.fl.dbpr.construction")).toBe("indexed_match");

    const manual = createRecordApi({ repository: fakeRepository(), sources: [source({ id: "us.nv.manual", officialLookupUrl: "https://example.gov/lookup" })], boardInventory: inventory("us.nv.manual", "manual_handoff") });
    const manualResponse = await resultBody(manual, "us.nv.manual");
    expect(manualResponse).toMatchObject({ result: "manual_required", manualHandoff: { url: "https://example.gov/lookup" } });

    const pending = createRecordApi({ repository: fakeRepository(), sources: [source({ id: "us.example.browser", redistributionStatus: "unknown" })], boardInventory: inventory("us.example.browser", "browser_lookup") });
    expect(await resultOf(pending, "us.example.browser")).toBe("pending");

    const unavailable = createRecordApi({ repository: fakeRepository(), sources: [source({ id: "us.example.blocked" })], boardInventory: inventory("us.example.blocked", "blocked") });
    expect(await resultOf(unavailable, "us.example.blocked")).toBe("source_unavailable");
  });

  it("uses the same publication projection for search, detail, and single or ambiguous verification", async () => {
    const reviewed = {
      ...record,
      canonicalRecord: {
        ...canonicalRecord,
        sensitivity: {
          ...canonicalRecord.sensitivity,
          containsPersonalEmail: "unknown",
          redactedFields: ["identity.licenseeName", "contact.addresses.line1"],
        },
      },
    };
    const api = createRecordApi({
      repository: fakeRepository({ records: [reviewed], record: reviewed }), sources: [source()], boardInventory: inventory(),
    });
    const search = await (await api(new Request("https://api.example.test/api/v2/licenses/search?license=CGC1234567"))).json();
    const detail = await (await api(new Request("https://api.example.test/api/v2/licenses/record-1"))).json();
    const verification = await resultBody(api, record.sourceId);
    const ambiguousApi = createRecordApi({
      repository: fakeRepository({ records: [reviewed, { ...reviewed, id: "record-2" }], nextCursor: "more-candidates" }),
      sources: [source()], boardInventory: inventory(),
    });
    const ambiguous = await resultBody(ambiguousApi, record.sourceId);
    expect(ambiguous.result).toBe("ambiguous");
    for (const projected of [search.records[0], detail.record, verification.record, ...(ambiguous.records as unknown[])]) {
      expect(projected).toMatchObject({
        businessName: "EXAMPLE BUILDERS LLC",
        licenseeName: null,
        canonicalRecord: {
          status: { rawStatusCode: "C", normalized: "active" },
          source: { fetchedAt: observedAt, caveats: ["Coverage is limited."] },
          identity: { businessName: "EXAMPLE BUILDERS LLC" },
          contact: { addresses: [{ type: "business", city: "EXAMPLE CITY" }], phone: "555-0100" },
        },
      });
      const serialized = JSON.stringify(projected);
      expect(serialized).not.toMatch(/private-|EXAMPLE OWNER|100 EXAMPLE WAY/);
      expect(projected).not.toHaveProperty("canonicalRecord.raw");
    }
    expect(reviewed.canonicalRecord.identity.licenseeName).toBe("EXAMPLE OWNER");
    expect(reviewed.canonicalRecord.raw.record).toHaveProperty("note", "private-source-row");
  });

  it("only exposes opaque raw records when independently allowed and no sensitive field is identified", async () => {
    const separatelyApproved = { ...canonicalRecord.publication, rawRecordDisposition: "allowed" };
    for (const [publication, sensitivity, rawVisible] of [
      [canonicalRecord.publication, canonicalRecord.sensitivity, false],
      [separatelyApproved, canonicalRecord.sensitivity, true],
      [separatelyApproved, { ...canonicalRecord.sensitivity, redactedFields: ["contact.phone"] }, false],
      [separatelyApproved, { ...canonicalRecord.sensitivity, containsHomeAddress: true }, false],
      [separatelyApproved, { ...canonicalRecord.sensitivity, level: "personal_contact" }, false],
    ] as const) {
      const api = createRecordApi({
        repository: fakeRepository({
          record: { ...record, sensitivityLevel: sensitivity.level, canonicalRecord: { ...canonicalRecord, publication, sensitivity } },
        }),
        sources: [source()], boardInventory: inventory(),
      });
      const body = await (await api(new Request("https://api.example.test/api/v2/licenses/record-1"))).json();
      expect(body.record.canonicalRecord.raw !== undefined).toBe(rawVisible);
      if (sensitivity.level === "personal_contact") {
        expect(body.record.canonicalRecord.contact).toEqual({});
        expect(body.record.licenseeName).toBeNull();
      }
    }
  });

  it.each([
    { ...record, publicationDisposition: "restricted" as const },
    { ...record, canonicalRecord: { ...canonicalRecord, publication: { ...canonicalRecord.publication, disposition: "withheld" } } },
    { ...record, canonicalRecord: { ...canonicalRecord, source: { ...canonicalRecord.source, redistributionStatus: "unknown" } } },
    { ...record, canonicalRecord: { ...canonicalRecord, sensitivity: { ...canonicalRecord.sensitivity, redactedFields: ["license.licenseNumber"] } } },
    { ...record, canonicalRecord: { ...canonicalRecord, sensitivity: { ...canonicalRecord.sensitivity, redactedFields: ["raw"] } } },
    { ...record, canonicalRecord: { ...canonicalRecord, sensitivity: { ...canonicalRecord.sensitivity, redactedFields: ["raw.fingerprint"] } } },
    { ...record, canonicalRecord: { ...canonicalRecord, sensitivity: { ...canonicalRecord.sensitivity, redactedFields: ["contact.addresses.street"] } } },
    { ...record, canonicalRecord: { schemaVersion: "2.0" } },
  ])("keeps withheld, unapproved, or incomplete records out of public results (case %#)", async (privateRecord) => {
    const api = createRecordApi({
      repository: fakeRepository({ records: [privateRecord], record: privateRecord }), sources: [source()], boardInventory: inventory(),
    });
    const search = await api(new Request("https://api.example.test/api/v2/licenses/search?license=CGC1234567"));
    expect(await search.json()).toMatchObject({ records: [] });
    const detail = await api(new Request("https://api.example.test/api/v2/licenses/record-1"));
    expect(detail.status).toBe(404);
    expect(await resultOf(api, record.sourceId)).toBe("not_found");
  });

  it("withholds previously approved records when the current source policy disallows redistribution", async () => {
    const repository = fakeRepository({ records: [record], record, nextCursor: "past-approved-source" });
    const api = createRecordApi({
      repository,
      sources: [source({ redistributionStatus: "restricted" })],
      boardInventory: inventory(),
    });
    const search = await api(new Request("https://api.example.test/api/v2/licenses/search?license=CGC1234567"));
    expect(await search.json()).toMatchObject({ records: [], nextCursor: null });
    const detail = await api(new Request("https://api.example.test/api/v2/licenses/record-1"));
    expect(detail.status).toBe(404);
    expect(await resultOf(api, record.sourceId)).toBe("not_found");
    expect(repository.searchLicenses).not.toHaveBeenCalled();
  });

  it("pages general searches only over sources with current redistribution approval", async () => {
    const revokedId = "us.example.revoked";
    const repository = fakeRepository({ records: [record], nextCursor: "more-approved-records" });
    const api = createRecordApi({
      repository,
      sources: [source(), source({ id: revokedId, redistributionStatus: "restricted" })],
      boardInventory: inventory(),
    });
    const approved = await api(new Request("https://api.example.test/api/v2/licenses/search?license=CGC1234567"));
    expect(await approved.json()).toMatchObject({ records: [{ id: record.id }], nextCursor: "more-approved-records" });
    expect(repository.searchLicenses).toHaveBeenCalledWith(expect.objectContaining({ publishedSourceIds: [record.sourceId] }));
    const revoked = await api(new Request(`https://api.example.test/api/v2/licenses/search?license=CGC1234567&source=${revokedId}`));
    expect(await revoked.json()).toMatchObject({ records: [], nextCursor: null });
    expect(repository.searchLicenses).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("leaves an unfinished verification indeterminate when a public match has been seen=%s", async (hasPublicMatch) => {
    const withheld = { ...record, publicationDisposition: "withheld" as const };
    const repository = fakeRepository({ records: [withheld, hasPublicMatch ? record : withheld], nextCursor: "more-candidates" });
    const api = createRecordApi({ repository, sources: [source()], boardInventory: inventory(record.sourceId, "browser_lookup") });
    expect(await resultBody(api, record.sourceId)).toMatchObject({
      result: "source_unavailable",
      reasons: ["Public indexed matches could not be determined within the verification limit."],
    });
    expect(repository.searchLicenses).toHaveBeenCalledTimes(1);
    expect(repository.enqueueVerification).not.toHaveBeenCalled();
  });

  it("keeps business search from identifying a redacted business name", async () => {
    const reviewed = {
      ...record,
      canonicalRecord: {
        ...canonicalRecord,
        sensitivity: { ...canonicalRecord.sensitivity, redactedFields: ["identity"] },
      },
    };
    const api = createRecordApi({
      repository: fakeRepository({ records: [reviewed] }), sources: [source()], boardInventory: inventory(),
    });
    const business = await api(new Request("https://api.example.test/api/v2/licenses/search?business=EXAMPLE"));
    expect(await business.json()).toMatchObject({ records: [] });
    const license = await api(new Request("https://api.example.test/api/v2/licenses/search?license=CGC1234567"));
    expect(await license.json()).toMatchObject({ records: [{ id: record.id, businessName: null, licenseeName: null }] });
  });

  it("reports verification job state without publishing worker payloads", async () => {
    const repository = fakeRepository();
    repository.getVerificationJob = async () => {
      const job = { id: "job-1", status: "completed" as const, result: { record } };
      return job;
    };
    const api = createRecordApi({ repository, sources: [source()], boardInventory: inventory() });
    const response = await api(new Request("https://api.example.test/api/v2/verifications/job-1"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(recordApiVerificationJobResponseV2Schema.parse(body)).toEqual(body);
    expect(body.job).toEqual({ id: "job-1", status: "completed" });
  });

  it("rejects unbounded or missing search input", async () => {
    const api = createRecordApi({ repository: fakeRepository(), sources: [source()], boardInventory: inventory() });
    const response = await api(new Request("https://api.example.test/api/v2/licenses/search?limit=1000"));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_request" } });
  });
});

function fakeRepository(input: { records?: StoredLicenseRecord[]; record?: StoredLicenseRecord; nextCursor?: string } = {}): RecordRepository {
  return {
    searchLicenses: vi.fn(async () => ({ records: input.records ?? [], nextCursor: input.nextCursor ?? null })),
    getLicense: vi.fn(async () => input.record ?? null),
    enqueueVerification: vi.fn(async () => ({ id: "job-1", status: "pending" as const })),
    getVerificationJob: vi.fn(async () => null),
  };
}

function source(overrides: Record<string, unknown> = {}) {
  return {
    id: "us.fl.dbpr.construction",
    name: "Example source",
    officialLookupUrl: "https://example.gov/lookup",
    sourceUrl: "https://example.gov/licenses.csv",
    verificationCaveats: ["Coverage is limited."],
    redistributionStatus: "allowed",
    ...overrides,
  } as never;
}

function inventory(sourceId = "us.fl.dbpr.construction", accessPath = "network_opt_in") {
  return {
    schemaVersion: "2.0",
    completeness: "representative_source_baseline",
    scope: { jurisdictions: "states_dc_major_territories", municipalLicensing: "excluded", notes: ["Fixture."] },
    boards: [{
      id: sourceId,
      jurisdiction: { country: "US", state: "FL" },
      boardName: "Example board",
      agencyName: "Example agency",
      inventoryStatus: "board_verified",
      identity: { type: "agency_program", canonicalName: "Example board" },
      officialUrl: "https://example.gov/lookup",
      sourceIds: [sourceId],
      trades: ["general contracting"],
      accessPath,
      coverageLimitations: ["Municipal licenses."],
      evidence: { url: "https://example.gov/lookup", reviewedAt: "2026-06-29T00:00:00.000Z", note: "Fixture." },
    }],
  } as never;
}

async function resultOf(api: ReturnType<typeof createRecordApi>, sourceId: string): Promise<string> {
  return (await resultBody(api, sourceId)).result as string;
}

async function resultBody(api: ReturnType<typeof createRecordApi>, sourceId: string): Promise<Record<string, unknown>> {
  const response = await api(new Request("https://api.example.test/api/v2/verifications", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sourceId, licenseNumber: "CGC1234567" }),
  }));
  expect(response.status).toBe(200);
  return recordApiVerificationResponseV2Schema.parse(await response.json()) as unknown as Record<string, unknown>;
}
