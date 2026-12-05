import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { streamTabularFileRows, type TabularFileLimits } from "../src/index.js";

const filePath = fileURLToPath(new URL("./fixtures/tabular-synthetic.xlsx", import.meta.url));

async function readRows(limits?: TabularFileLimits): Promise<string[][]> {
  const rows: string[][] = [];
  for await (const row of streamTabularFileRows(filePath, limits)) rows.push(row);
  return rows;
}

describe("tabular file reader", () => {
  it("reads string-valued rows from the first XLSX worksheet", async () => {
    await expect(readRows()).resolves.toEqual([
      ["License Number", "Business Name", "Expires", "Flag"],
      ["CSL-001", "Example Builders", "2027-01-31", "true"],
      ["", "", "", ""],
      ["CSL-002", " Trailing Blank ", "", ""],
      ["CSL-003", "2", "#N/A", ""],
    ]);
  });

  it.each([
    [{ maxCompressedBytes: 10 }, "compressed byte limit"],
    [{ maxEntries: 1 }, "entry limit"],
    [{ maxRows: 4 }, "row limit"],
    [{ maxColumns: 3 }, "column limit"],
  ])("rejects an XLSX file beyond configured limits %j", async (limits, message) => {
    await expect(readRows(limits)).rejects.toThrow(message);
  });
});
