# Florida construction roster example

The files in this directory contain hand-written synthetic records. Their identifiers, business labels, and timestamps are for demonstration.

Install the workspace and build it. Run these commands from the repository root.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm build
node packages/cli/dist/index.js roster check --roster examples/florida-roster/roster.csv --file examples/florida-roster/current.synthetic.csv --previous-file examples/florida-roster/previous.synthetic.csv --as-of 2026-09-01T00:00:00Z --out florida-roster-demo
```

The command creates `florida-roster-demo/report.md` and `florida-roster-demo/evidence.json`. Use a fresh output directory when you repeat the run.
The CLI attempts to remove partial output after a write failure so you can retry the same destination.

- `CGC9000001` matches. The effective date and expiration date changed between the files.
- `CCC9000002` appeared in the previous file and is absent from the current file. That observation does not establish what happened to the license.
- `CRC9000003` has two distinct matches in the current file. The comparison records the ambiguity.
- `CBC9000099` is absent from both files.
- The two electrical rows demonstrate unsupported-source and unsupported-credential results.
- `CMC9000006` has the same source row in both files. The recorded agency codes are current/active, and the derived status is expired as of the evaluation date. The report records no source row change.

Both files have unknown publication and acquisition times in this invocation. To demonstrate a stale observation, rerun with `--published-at 2020-01-08T00:00:00Z` and a different output directory.

## Use with a local DBPR file

Save the construction **licensee** download and its posted date from [DBPR Construction Industry Public Records](https://www2.myfloridalicense.com/construction-industry/public-records/). Read [DBPR's data and refresh notes](https://www2.myfloridalicense.com/public-records-read-medisclaimer/) for how the data is provided. DBPR refreshes the download weekly and maintenance can delay updates. Its construction file covers active, inactive, and voluntarily inactive licensees. DBPR excludes null-and-void, delinquent, and involuntarily inactive records. Local permits, registrations outside DBPR coverage, and separate discipline records require other sources.

Supply a roster CSV containing the columns `source,license,business_label`. The first two columns are required. For construction, use `us.fl.dbpr.construction` or board `06` in the source column. For electrical, use `us.fl.dbpr.electrical_contractors` or board `08`. Preserve leading zeros in the license identifier. Quote labels containing commas. Keep each record on one line.

- `--file` selects the current local CSV. Add `--previous-file` to compare another selected CSV for the same board. Select one board per invocation with `--source 06` or `--source 08`. Construction is the default. Roster rows for other boards return unsupported-source results for that invocation.
- Supply `--published-at` and `--previous-published-at` when you have the agency's posted dates or times. Use `YYYY-MM-DD` for a date or a UTC ISO 8601 timestamp for an exact time. A date stays date-only in the evidence. Supply separately known acquisition times with `--acquired-at` and `--previous-acquired-at`.
- A date-only posting uses Florida calendar days in `America/New_York`. Ordering checks compare calendar days whenever either value has date-only precision. Times within the same date have unknown order relative to the posted date.
- Freshness uses a 14-day tolerance for the weekly cadence and possible delays. A date-only posting becomes stale on the 15th Florida calendar day after the posted date. An exact UTC publication time becomes stale after 14 elapsed days. Freshness remains unknown without publication evidence. Choose `--as-of` to replay the expiration interpretation at a specific UTC time. Both files use that evaluation time.
- Checksums and row fingerprints identify the bytes and matched rows. The report compares agency status codes, credential type, alternate identifier, and license dates. Changes outside those fields are reported without expanding the full source row.
- Malformed, empty, wrong-board, and suspiciously reduced inputs return exit code 3 with an unavailable observation. The roster counts structurally valid construction business-information rows without license identifiers or an expiration date and excludes them from license matching. Missing identifiers on other rows fail validation.
- Identifiers belonging only to financial responsible officers, course providers, courses, or undocumented occupations return an unsupported-credential result. An undocumented occupation sharing an identifier with a contractor makes the result ambiguous.
- A comparison uses two accepted observations. If the previous file is unavailable, the current file can still yield matches, and the report marks the comparison unavailable.
- A completed batch returns exit code 0. Inspect the per-row results for ambiguity, absence, stale observations, and unsupported rows. Invalid command options or roster input return exit code 2.

Keep these reports local. The construction source's redistribution status is unknown. The existing SQLite cache can accumulate rows across imports. This workflow uses explicitly selected files so each comparison has a snapshot boundary, a checksum, and an independently recorded publication time.

## Select the electrical board

With the same CLI build, use the synthetic electrical adapter sample.

```sh
node packages/cli/dist/index.js roster check --source 08 --roster examples/florida-roster/roster.electrical.synthetic.csv --file packages/adapter-fl-dbpr/fixtures/electrical-license-sample.csv --as-of 2026-09-01T00:00:00Z --out florida-electrical-demo
```

The first two rows match the electrical file. The construction row reports an unsupported source in this run. For actual electrical data, use the electrical **licensee** download. Its redistribution status is unknown. [DBPR Electrical Public Records](https://www2.myfloridalicense.com/electrical-contractors/public-records/)
