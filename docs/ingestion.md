# Ingestion And Promotion Contract

The v2 ingestion path treats a source snapshot as immutable input and an import manifest as the boundary between parsing and publication.

## Lifecycle

1. Create a `pending` manifest linked to a source snapshot, adapter package, and adapter version.
2. Stream and normalize records into staging while preserving source record keys, fingerprints, warnings, and raw provenance.
3. Mark the manifest `validated` only after counts, duplicate handling, schema-drift review, canonical validation, and publication/privacy checks pass.
4. Build a deterministic promotion plan containing added, changed, removed, and unchanged records.
5. Promote the plan in one transaction scoped to the source. A failed transaction must leave the prior current dataset unchanged.
6. Commit the manifest's `promoted` state together with the current-record update and change events.

`packages/core/src/ingestion/manifest.ts` is the shared offline contract. `assertPromotionReady` rejects non-validated manifests, unresolved schema drift, errors, count mismatches, duplicate source keys, and cross-source records. `buildPromotionPlan` sorts changes by source record key so manifests and tests remain deterministic.

`services/ingestion-worker` is the private lifecycle service built on this contract. It claims jobs through the Postgres functions, dispatches only explicitly configured handlers, sends heartbeats, and records completion or failure without writing current records directly. It is available through the opt-in `worker` Compose profile. An empty `OPENTRADE_WORKER_ADAPTERS` value leaves source imports disabled; configuring a package/export pair enables the generic snapshot handler for that adapter, subject to the same manifest, privacy, and promotion gates.

Migration `0004_snapshot_import_enqueue.sql` adds an idempotent enqueue boundary. Snapshot deduplication is scoped to source ID plus SHA-256, and a unique job key prevents the same snapshot, adapter package, and adapter version from being queued twice. The function supplies snapshot and source identifiers in the job payload itself so caller JSON cannot replace them.

## Snapshot acceptance

The worker records source layout diagnostics from the adapter before promotion. Header-based CSV adapters check required columns and detect inconsistent row widths. DBPR extracts also check the board number and documented field layout. Missing columns, wrong-board files, and unresolved parsing errors fail the import. It deduplicates exact repeats and rejects different rows that share the same source record key. An adapter for a source that supports distinct records under one license number needs an authoritative record key to promote those rows. A truncation that ends at a valid row can still look structurally correct, so promotion also applies a volume check.

The official DBPR construction extract includes rows with neither a primary nor an alternate license identifier and distinct rows that share a normalized license key. Strict v2 promotion with the default license-number key cannot accept this file as a current-table snapshot. The local Florida roster workflow can check the identifier-bearing records, report ambiguous matches, and report the count of unindexable rows.

Migration `0005_snapshot_promotion_guards.sql` checks the actual staged rows before changing current records or writing change events. Under the source lock it compares the archived acquisition time to the last accepted observation. A strictly older acquisition can be archived and staged for replay. It cannot replace the current observation. The enqueue command and database promotion both reject acquisition times more than one minute ahead of their respective clocks. This allowance covers minor clock differences between hosts. The volume gate requires a documented review before promoting a non-empty refresh with fewer than half the records of its last accepted observation when that observation contained at least ten. A source's first non-empty extract has no historical baseline, so its input still needs source and completeness review.

A fully staged import that fails just the volume gate gets a `rejected` manifest. The worker completes the job with `promoted: false` and `promotion.status: "rejected"`, so that job does not requeue. Staged records and the first rejection stay available for review. The private manifest stores the rejected checksum and the comparison baseline in `metadata.firstVolumeRejection`.

To authorize a confirmed exception, use the registered source ID and SHA-256 as the database owner. Use `empty` for an official extract with zero covered rows or `below_baseline` for a smaller non-empty extract. Keep the confirmation reference in the review reason.

```sql
insert into opentrade.snapshot_volume_review (source_snapshot_id, snapshot_sha256, kind, reason)
select id, sha256, 'empty', 'Agency confirmation reference and explanation'
from opentrade.source_snapshots
where source_id = '<source ID>' and sha256 = '<verified SHA-256>'
returning source_snapshot_id, reviewed_by, reviewed_at;
```

You can record approval before the import runs. For a rejected manifest, re-run the original local snapshot enqueue command below to recheck archive integrity, storage admission, and the source publication policy immediately before resuming. The command returns the existing job for the registered bytes. Use that job UUID to locate the rejected manifest.

```sql
select result ->> 'manifestId' as manifest_id
from opentrade.worker_jobs
where public_id = '<job UUID>' and result #>> '{promotion,status}' = 'rejected';
```

If the worker recorded the rejection and then lost its connection before saving the job result, use the registered source ID, verified checksum, and the original adapter identity. The original job payload carries `adapterPackage` and `adapterVersion`.

```sql
select manifest.public_id as manifest_id
from opentrade.import_manifests manifest
join opentrade.source_snapshots snapshot
  on snapshot.id = manifest.source_snapshot_id and snapshot.source_id = manifest.source_id
where manifest.source_id = '<source ID>'
  and snapshot.sha256 = '<verified SHA-256>'
  and manifest.adapter_package = '<adapter package>'
  and manifest.adapter_version = '<adapter version>'
  and manifest.status = 'rejected'
  and manifest.failure ->> 'code' = 'snapshot_volume_review_required';
```

Resume the manifest with the same verified SHA-256 as the database owner.

```sql
select opentrade.resume_volume_rejected_import('<rejected manifest UUID>', '<verified SHA-256>');
```

The resume function accepts only a volume-rejected manifest with a matching approval. It rechecks the staged data and observation chronology under the ordinary promotion lock, promotes those same records, and adds `metadata.volumeResume` with the approving and resuming identities and times. The job result and first rejection stay intact. An extract approved as empty must contain zero raw rows. Removals following a reviewed extract describe absence from the source's covered records.

The optional SQL integration check can run with `psql -X -v ON_ERROR_STOP=1 -f tests/postgres-snapshot-promotion.sql` against a disposable database after applying the ordered migrations under `infra/postgres/migrations`. Its synthetic fixtures run in a transaction that rolls back at the end.

## Worker Boundary

The existing Postgres foundation in `infra/postgres/migrations/0001_v2_record_platform.sql` provides immutable snapshots, append-only record versions, current records, change history, transactional `promote_import`, and `FOR UPDATE SKIP LOCKED` job claims. Migration `0003_ingestion_worker_hardening.sql` adds heartbeats, stale-job recovery, cancellation requests, retry transitions, and dead-letter state. A worker implementation must call those contracts through the least-privilege worker role; it must not write current records outside the promotion function.

Worker retries must preserve the manifest and snapshot identifiers, heartbeat while processing, isolate malformed rows, record structured failure details, and stop retrying after the configured attempt limit. Cancellation must leave a valid prior current dataset in place. Dead-letter jobs require operator review before replay.

## Local Snapshot Enqueue

The operator command accepts a JSON file rather than a long list of security-sensitive flags. The request must be reviewed per source and stored under the read-only staging mount:

```json
{
  "sourceId": "us.fl.dbpr.construction",
  "sourceUrl": "https://www2.myfloridalicense.com/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv",
  "objectKey": "us/fl/dbpr/2026-07-10/construction-license.csv",
  "filePath": "/var/lib/opentrade/staging/construction-license.csv",
  "fetchedAt": "2026-07-10T12:00:00.000Z",
  "contentType": "text/csv",
  "strict": true,
  "publication": {
    "disposition": "review_required",
    "rawRecordDisposition": "withheld",
    "reviewedAt": "2026-07-10T12:00:00.000Z"
  },
  "sensitivity": {
    "level": "unknown",
    "containsHomeAddress": "unknown",
    "containsPersonalEmail": "unknown",
    "containsPersonalPhone": "unknown"
  }
}
```

Run it inside the worker image. The command archives the staged bytes under `objectKey` before enqueueing the database job:

```bash
docker compose --env-file infra/.env -f infra/compose.yaml --profile worker run --rm \
  ingestion-worker node dist/enqueue-main.js \
  --request /var/lib/opentrade/staging/import-request.json
```

The command loads source-host and adapter authority from the checked-in registry and installed adapter package. The request cannot provide its own allowlist, adapter identity, adapter version, or trusted archive evidence. A source whose redistribution status is not `allowed` cannot request `allowed` publication. The command also requires HTTPS, a normalized relative object key, a regular staging file confined below `OPENTRADE_SNAPSHOT_ROOT`, and a configured size ceiling.

Before database access, the command writes the object to the configured private S3-compatible bucket using a conditional create. An existing key is reused only when its byte length, source metadata, metadata SHA-256, and server-reported SHA-256 all match the staged file. A conflicting key or checksum mismatch stops enqueue. The verified bucket, key, digest, object version, ETag, timestamps, and byte count are persisted in trusted snapshot metadata. The worker then re-verifies both the staging digest and archive object before parsing and immediately before promotion.

## Failure And Privacy Rules

- A warning does not silently become a licensing conclusion.
- A malformed row can be isolated only when the import policy permits partial ingestion; unresolved errors block promotion.
- Schema drift blocks promotion until the adapter or source review is updated.
- Raw source snapshots remain private, checksum-linked, and outside git, Vercel, and Supabase metadata storage.
- Publication disposition and sensitivity policy are evaluated before records become visible through hosted APIs.

The Compose worker profile includes a private storage monitor. It writes an atomic capacity observation from the MinIO volume; enqueue and promotion require a fresh, schema-valid observation using the same configured thresholds. Warning observations remain visible in import results, while critical, stale, missing, malformed, future-dated, or threshold-mismatched observations fail closed.

The Compose stack and recovery runbook remain deployment work. Until container startup, backup, restore, restart, alert-delivery, and controlled disk-pressure drills pass on the host, the private record platform is a foundation rather than a production service. Before enabling a source handler, add its fixture/conformance tests, wire it to manifest staging and promotion, and document its source-specific operational and privacy checks.
