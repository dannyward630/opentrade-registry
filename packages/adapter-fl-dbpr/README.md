# @opentrade-registry/adapter-fl-dbpr

This package reads Florida DBPR construction, electrical, and asbestos license CSV records and maps them into the OpenTrade canonical schema while preserving each board as a separate source.

It reads local files, and the CLI can fetch each registered official bulk CSV for sync or verification only when users explicitly pass `--allow-network`.

## Public Imports

```ts
import {
  FL_DBPR_CONSTRUCTION_SOURCE_ID,
  FL_DBPR_NORMALIZER_VERSION,
  FL_DBPR_ELECTRICAL_SOURCE_ID,
  FL_DBPR_ELECTRICAL_CONTRACTOR_OCCUPATIONS,
  FL_DBPR_ELECTRICAL_PARSER_VERSION,
  FL_DBPR_ASBESTOS_SOURCE_ID,
  floridaDbprConstructionAdapter,
  floridaDbprElectricalAdapter,
  floridaDbprAsbestosAdapter,
  normalizeFloridaDbprConstructionRecord,
} from "@opentrade-registry/adapter-fl-dbpr";
```

## What It Does

- Reads the documented DBPR quote/comma-delimited public-record layout.
- Keeps construction board 06, electrical board 08, and asbestos board 59 source identities distinct.
- Parses source rows into source-specific records.
- Maps known DBPR status, occupation, and trade-category codes.
- Preserves source URL, caveats, raw row data, and fingerprint.
- Emits warnings for unknown occupation or status codes when a record can still be normalized.
- Preserves invalid date text in the source row and leaves the canonical date unknown with a warning.
- Carries Level 4 verification-quality metadata for neutral local-file verification semantics.

The adapter itself reads file streams. The CLI owns opt-in URL download and passes the downloaded file to the adapter.

## Electrical board coverage

DBPR's board 08 licensee download uses the shared quote/comma-delimited layout and covers active, inactive, and voluntarily inactive licensees. DBPR excludes null-and-void, delinquent, and involuntarily inactive records. Local permits, other registrations, complaints, and discipline require other sources. [Electrical public records](https://www2.myfloridalicense.com/electrical-contractors/public-records/)

The adapter maps DBPR's electrical, alarm system, and specialty contractor occupations to the electrical trade category. Qualified business organizations, course providers, and training courses have distinct occupation labels. [DBPR code dictionary](https://www2.myfloridalicense.com/about-us/understanding-dbpr-codes/)

DBPR refreshes these files weekly, with possible maintenance delays. Use the posted date to assess freshness and record acquisition time separately. The source's redistribution status remains unknown. [DBPR download guidance](https://www2.myfloridalicense.com/public-records-read-medisclaimer/) · [Electrical file size and posted date](https://www2.myfloridalicense.com/sto/file_download/stats/lic08el.html)

## Historical status

The canonical record preserves DBPR's primary and secondary status codes and labels. The normalized status reflects the UTC evaluation time, which defaults to the raw record's acquisition time and is emitted as `status.evaluatedAt`.

```ts
const record = await floridaDbprConstructionAdapter.normalize(rawRecord, {
  evaluatedAt: "2026-07-01T12:00:00.000Z",
});
```

If evaluating the same agency values at different times changes the derived status, the raw source fingerprint stays the same. For stand-alone use, `normalizeDbprStatus` retains its current-time default. Pass `evaluatedAt` to replay an interpretation explicitly.
