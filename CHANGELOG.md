# Changelog

All notable changes follow semantic versioning from v1 onward.

## Unreleased

- Enforced publication and field redaction on public v2 record responses. Record search, detail, verification, and job polling share request limits. Job polling returns job metadata.
- Added local Florida construction and electrical roster checks, snapshot comparisons, and Markdown and JSON evidence. Updated the pilot source contracts using DBPR's coverage, code, and refresh documentation.

- Protect current v2 records from older, future-dated, or structurally invalid imports. Require an audited, checksum-specific review before promoting an empty or sharply reduced extract. Database owners can resume an eligible volume rejection with its original staging and audit evidence.

- Made time-dependent license normalization reproducible using an explicit evaluation time that defaults to snapshot acquisition. An optional canonical status timestamp records the evaluation, and source-change events still compare raw fingerprints.

- Added Level 4 Florida DBPR electrical and asbestos bulk-file adapters with separate source provenance and official coverage caveats.
- Expanded the board-specific source registry from 56 to 58 terminal entries.

## 1.0.1 - 2026-06-28

- Bundled the source registry and U.S. coverage indexes into the published CLI package so registry commands work outside the repository.
- Extended package verification to execute `sources list` and `sources coverage` from a clean tarball installation.

## 1.0.0 - 2026-06-28

- Stabilized canonical, source registry, adapter, verification, CLI, and JSON contracts with v1 identifiers and v0.2 compatibility readers.
- Finalized 56 source decisions across all states, DC, and five major territories: 7 Level 4 adapters and 49 evidence-backed blockers.
- Validated California and Minnesota local-file mappings against current official export columns; retained only hand-authored fixture rows in git.
- Corrected Alaska, Illinois, and Indiana from unsupported fixture claims to evidence-backed blocked outcomes.
- Added Arizona ROC and promoted existing adapters to local-file or explicit network capability.
- Published the public package family under the owned `@opentrade-registry/*` npm scope.
- Added `@opentrade-registry/registry` file/cache/network orchestration.
- Added a versioned Node-compatible SQLite cache with migrations, transactions, indexes, retention, redaction, and atomic persistence.
- Added CLI SQLite sync and verification.
- Hardened downloads, CSV/XLSX parsing, malformed-row isolation, cancellation, safe CSV export, and atomic outputs.
- Added property, archive-limit, large-file memory, cancellation, migration, package-install, hosted parity, and adapter conformance tests.
- Added API versioning, bounded caching, public-read CORS, sanitized errors, and metadata parity health checks.
- Added Node 20/22/24 Linux/macOS/Windows CI, pinned Actions, dependency review, CodeQL, deterministic status matrix, and npm provenance metadata.

## 0.2.0

- Expanded the researched source registry and adapter set.
- Added explicit Florida URL sync, source-quality reporting, optional hosted metadata, and Level 4 verification semantics.

## 0.1.0

- Added the initial TypeScript workspace, canonical schema, Florida local-file adapter, CLI, and public data-use documentation.
