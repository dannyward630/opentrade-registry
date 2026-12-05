# Canonical Schema

The v1 schema identifier is exported as `OPENTRADE_CANONICAL_SCHEMA_VERSION`. See the [compatibility policy](compatibility-policy.md) before changing required fields or semantics.

The canonical schema is the shape adapters produce after reading an official source. It gives developers a consistent record to work with while keeping the original source record close by.

That second part is important. Normalized fields are convenient, but official data can be incomplete, stale, or shaped by agency-specific rules. A canonical record should make the common fields easy to read without hiding where the data came from.

## What A Record Keeps

A canonical trade-license record includes:

- Source identity, source URL, fetched time, caveats, and redistribution status.
- U.S. jurisdiction fields for state, county, and municipality.
- Agency name and URL.
- License number, normalized number, alternate numbers, type, classifications, and trade categories.
- Business name, DBA name, licensee name, and personnel when the source provides them.
- Raw status codes plus a normalized status.
- Important dates such as issue, effective, expiration, and renewal dates.
- Public-record address and contact fields.
- Optional placeholders for bond, insurance, workers' compensation, complaints, and discipline.
- The raw source record and a stable fingerprint.

## Normalized And Raw Together

Adapters should not throw away source fields just because they do not fit the canonical model yet. Preserve the raw record, then map the fields that are understood. Unknown source values can become warnings instead of hard failures when a useful canonical record can still be produced.

### Status evaluation and replay

Raw status codes and labels preserve the agency values and the adapter's label mapping. `status.normalized` and `status.isCurrent` express the adapter's interpretation as of the optional UTC timestamp `status.evaluatedAt`. Historical observations use the recorded `source.fetchedAt` as the default evaluation time. Keep the source publication time, acquisition time, and evaluation time distinct.

To replay a historical row, use the same source bytes, adapter build, and observation metadata. Pass `{ evaluatedAt }` to `adapter.normalize(raw, options)` when the interpretation needs a different UTC time. Date-based status changes take effect on the UTC day after the stated expiration date. Older records without `status.evaluatedAt` remain readable with an unknown evaluation time.

The worker uses the registered snapshot acquisition time when normalizing, including on a later retry. The worker's `recordVersion` and change detection use the raw-record fingerprint. If only the evaluation time or resulting interpretation changes, the source record has the same version and yields no agency change in promotion. A v2 observation can still have its own snapshot ID and timestamp.

## What The Schema Does Not Decide

The schema does not decide whether a person or business should be hired. It records what an official source said, when it was checked, and what caveats came with that source.

Dates are ISO strings rather than `Date` objects. Fingerprints are deterministic SHA-256 hashes of stable raw-record serialization. Compliance sections remain source-cited placeholders and should not be interpreted without source-specific semantics.
