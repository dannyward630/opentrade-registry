import { parseCsvLine, streamMappedCsvRecords, type AdapterError, type RawSourceRecord } from "@opentrade-registry/core";
import {
  FL_DBPR_ASBESTOS_SOURCE_ID,
  FL_DBPR_CONSTRUCTION_SOURCE_ID,
  FL_DBPR_ELECTRICAL_SOURCE_ID,
} from "./constants.js";
import { mapConstructionCsvFields, type DbprConstructionRow } from "./map.js";
import { buildDbprRecordWarnings } from "./normalize.js";

const boardBySource = new Map([
  [FL_DBPR_CONSTRUCTION_SOURCE_ID, "06"],
  [FL_DBPR_ELECTRICAL_SOURCE_ID, "08"],
  [FL_DBPR_ASBESTOS_SOURCE_ID, "59"],
]);

export function parseConstructionCsvLine(line: string): string[] {
  return parseCsvLine(line);
}

export function parseConstructionCsvRow(line: string): DbprConstructionRow {
  return mapConstructionCsvFields(parseConstructionCsvLine(line));
}

export async function* streamConstructionCsvFile(input: {
  filePath: string;
  sourceUrl?: string;
  fetchedAt?: string;
  sourceLastModifiedAt?: string | null;
  limit?: number;
  signal?: AbortSignal;
  startAfterRow?: number;
  onError?: (error: AdapterError) => void;
}): AsyncIterable<RawSourceRecord> {
  yield* streamDbprCsvFile({ ...input, sourceId: FL_DBPR_CONSTRUCTION_SOURCE_ID });
}

export async function* streamDbprCsvFile(input: {
  sourceId: string;
  filePath: string;
  sourceUrl?: string;
  fetchedAt?: string;
  sourceLastModifiedAt?: string | null;
  limit?: number;
  signal?: AbortSignal;
  startAfterRow?: number;
  onError?: (error: AdapterError) => void;
}): AsyncIterable<RawSourceRecord> {
  const expectedBoard = boardBySource.get(input.sourceId);
  yield* streamMappedCsvRecords({
    ...input,
    header: "none",
    defaultHeader: [],
    inspectFields(fields) {
      if (fields.length !== 21 && (fields.length !== 22 || fields[21]?.trim() !== "")) {
        return "Unexpected Florida DBPR layout. Expected 21 documented columns, optionally followed by one empty column.";
      }
      if (expectedBoard && fields[0]?.trim() !== expectedBoard) {
        return `Expected Florida DBPR board ${expectedBoard} in the first column for ${input.sourceId}.`;
      }
    },
    mapFields: (fields) => mapConstructionCsvFields(fields),
    rawRecord: (record) => record.raw,
    warnings: buildDbprRecordWarnings,
  });
}
