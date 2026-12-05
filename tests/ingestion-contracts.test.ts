import { describe, expect, it } from "vitest";
import {
  assertPromotionReady,
  buildPromotionPlan,
  importManifestSchema,
  type ImportManifest,
  type StagedImportRecord,
} from "@opentrade-registry/core";

const sourceId = "us.fl.dbpr.construction";
const baseManifest: ImportManifest = {
  schemaVersion: "2.0",
  id: "import-1",
  sourceId,
  sourceSnapshotId: "snapshot-1",
  adapterPackage: "@opentrade-registry/adapter-fl-dbpr",
  adapterVersion: "1.0.1",
  status: "validated",
  rawRecordCount: 3,
  normalizedRecordCount: 3,
  duplicateRecordCount: 0,
  warningCount: 1,
  errorCount: 0,
  startedAt: "2026-07-10T00:00:00.000Z",
  finishedAt: "2026-07-10T00:01:00.000Z",
  schemaDrift: [],
  strictMode: false,
};

const previous: StagedImportRecord[] = [
  { sourceId, sourceRecordKey: "a", fingerprint: "a".repeat(64) },
  { sourceId, sourceRecordKey: "b", fingerprint: "b".repeat(64) },
];

describe("v2 ingestion contracts", () => {
  it("parses manifests and requires validated, error-free, drift-free promotion", () => {
    expect(importManifestSchema.parse(baseManifest)).toMatchObject({ id: "import-1", status: "validated" });
    expect(() => assertPromotionReady({ ...baseManifest, status: "processing" }, previous)).toThrow(/validated/);
    expect(() => assertPromotionReady({ ...baseManifest, errorCount: 1 }, previous)).toThrow(/error/);
    expect(() => assertPromotionReady({ ...baseManifest, schemaDrift: ["new column"] }, previous)).toThrow(/schema drift/);
  });

  it("builds a deterministic atomic promotion plan", () => {
    const next: StagedImportRecord[] = [
      { sourceId, sourceRecordKey: "a", fingerprint: "a".repeat(64) },
      { sourceId, sourceRecordKey: "b", fingerprint: "c".repeat(64) },
      { sourceId, sourceRecordKey: "c", fingerprint: "d".repeat(64) },
    ];
    const plan = buildPromotionPlan(baseManifest, previous, next);
    expect(plan).toMatchObject({ sourceId, addedCount: 1, changedCount: 1, removedCount: 0, unchangedCount: 1 });
    expect(plan.actions.map((action) => [action.sourceRecordKey, action.changeType])).toEqual([
      ["b", "changed"],
      ["c", "added"],
    ]);
  });

  it("blocks an unreviewed empty import before planning removals", () => {
    const empty = { ...baseManifest, rawRecordCount: 0, normalizedRecordCount: 0 };
    expect(() => assertPromotionReady(empty, [])).toThrow(/empty-snapshot review/);
    expect(() => buildPromotionPlan(empty, previous, [])).toThrow(/empty-snapshot review/);
    const review = { kind: "empty" as const, reason: "Agency confirmed the extract is empty.", reviewedBy: "operator", reviewedAt: empty.startedAt };
    expect(() => buildPromotionPlan(empty, previous, [], { ...review, reason: " " })).toThrow();
    expect(buildPromotionPlan(empty, previous, [], review)).toMatchObject({
      removedCount: 2,
      actions: [
        { sourceRecordKey: "a", changeType: "removed" },
        { sourceRecordKey: "b", changeType: "removed" },
      ],
    });
  });

  it("rejects a truncated refresh with valid rows against the last accepted count", () => {
    const accepted = Array.from({ length: 12 }, (_, i) => ({ ...previous[0]!, sourceRecordKey: String(i) }));
    const truncated = accepted.slice(0, 5);
    const manifest = { ...baseManifest, rawRecordCount: 5, normalizedRecordCount: 5 };
    expect(() => buildPromotionPlan(manifest, accepted, truncated)).toThrow(/below half.*12/);
    const review = { kind: "below_baseline" as const, reason: "Agency confirmed revised coverage.", reviewedBy: "operator", reviewedAt: baseManifest.startedAt };
    expect(() => buildPromotionPlan(manifest, accepted, truncated, { ...review, kind: "empty" })).toThrow(/volume review/);
    expect(buildPromotionPlan(manifest, accepted, truncated, review)).toMatchObject({ removedCount: 7 });
    expect(buildPromotionPlan({ ...manifest, rawRecordCount: 6, normalizedRecordCount: 6 }, accepted, accepted.slice(0, 6)))
      .toMatchObject({ removedCount: 6 });
  });

  it("rejects duplicate keys, cross-source rows, and count mismatches", () => {
    const duplicate = [{ ...previous[0]!, ...{ sourceRecordKey: "a" } }, { ...previous[0]!, ...{ sourceRecordKey: "a" } }, previous[1]!];
    expect(() => assertPromotionReady(baseManifest, duplicate)).toThrow(/duplicate/i);
    expect(() => assertPromotionReady(baseManifest, [...previous, { sourceId: "us.tx.tdlr.all_licenses", sourceRecordKey: "c", fingerprint: "c".repeat(64) }])).toThrow(/belongs/);
    expect(() => assertPromotionReady({ ...baseManifest, normalizedRecordCount: 1 }, previous)).toThrow(/count/);
  });
});
