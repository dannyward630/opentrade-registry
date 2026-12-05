import { describe, expect, it, vi } from "vitest";
import { createPostgresRecordRepository, type SqlClient } from "../services/record-api/src/postgres.js";

describe("Postgres record repository", () => {
  it("parameterizes search values and filters to publication-approved records", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const repository = createPostgresRecordRepository({ query } as SqlClient);
    await repository.searchLicenses({
      licenseNumber: "CGC1234567",
      businessName: "Example Builders",
      state: "FL",
      sourceId: "us.fl.dbpr.construction",
      status: "active",
      trade: "general_contracting",
      limit: 25,
    });

    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toContain("publication_disposition = 'allowed'");
    expect(sql).toContain("license_number_normalized = $1");
    expect(sql).not.toContain("CGC1234567");
    expect(values).toContain("CGC1234567");
    expect(values).toContain("%Example Builders%");
  });

  it("enqueues verification jobs without interpolating user input", async () => {
    const query = vi.fn(async () => ({ rows: [{ id: "job-1", status: "pending" }] }));
    const repository = createPostgresRecordRepository({ query } as SqlClient);
    await expect(repository.enqueueVerification({ sourceId: "us.example.lookup", licenseNumber: "ABC123" })).resolves.toEqual({ id: "job-1", status: "pending" });
    const [sql, values] = query.mock.calls[0]!;
    expect(sql).not.toContain("ABC123");
    expect(values).toEqual(["us.example.lookup", JSON.stringify({ sourceId: "us.example.lookup", licenseNumber: "ABC123" })]);
  });

  it("uses a single escape character for literal business-name search and excludes redacted search fields", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const repository = createPostgresRecordRepository({ query } as SqlClient);
    await repository.searchLicenses({ businessName: "Example 50%_!", trade: "general_contracting", limit: 25 });
    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toContain("ilike $1 escape '!'");
    expect(sql).toContain("array['identity', 'identity.businessName']");
    expect(sql).toContain("array['license', 'license.tradeCategories']");
    expect(values).toEqual(["%Example 50!%!_!!%", "general_contracting", 26]);
  });

  it("applies the current source allowlist before the page limit", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const repository = createPostgresRecordRepository({ query } as SqlClient);
    await repository.searchLicenses({ licenseNumber: "ABC123", publishedSourceIds: ["us.example.approved"], limit: 1 });
    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toMatch(/current\.source_id = any\(\$2::text\[\]\)\s+order by current\.id\s+limit \$3/);
    expect(values).toEqual(["ABC123", ["us.example.approved"], 2]);
  });
});
