begin;

-- A review belongs to one archived source snapshot and is written by a database operator.
create table opentrade.snapshot_volume_review (
  source_snapshot_id bigint primary key references opentrade.source_snapshots(id) on delete restrict,
  snapshot_sha256 text not null check (snapshot_sha256 ~ '^[a-f0-9]{64}$'),
  kind text not null check (kind in ('empty', 'below_baseline')),
  reason text not null check (btrim(reason) <> ''),
  reviewed_by text not null default current_user check (btrim(reviewed_by) <> ''),
  reviewed_at timestamptz not null default now()
);

revoke all on opentrade.snapshot_volume_review from public;
grant select on opentrade.snapshot_volume_review to opentrade_worker;

create index import_manifests_source_last_promoted_idx
  on opentrade.import_manifests (source_id, promoted_at desc nulls last, id desc)
  where status = 'promoted';

create or replace function opentrade.promote_import(p_import_manifest_id bigint)
returns void
language plpgsql
as $$
declare
  v_manifest opentrade.import_manifests%rowtype;
  v_source_id text;
  v_snapshot_sha256 text;
  v_snapshot_fetched_at timestamptz;
  v_previous_manifest_id uuid;
  v_previous_fetched_at timestamptz;
  v_staged_count bigint;
  v_previous_count bigint;
  v_required_review text;
  v_volume_message text;
  v_volume_review opentrade.snapshot_volume_review%rowtype;
begin
  select *
  into v_manifest
  from opentrade.import_manifests
  where id = p_import_manifest_id
  for update;

  if not found then
    raise exception 'Unknown import manifest %', p_import_manifest_id;
  end if;
  if v_manifest.status <> 'validated' then
    raise exception 'Import manifest % must be validated before promotion', p_import_manifest_id;
  end if;

  v_source_id := v_manifest.source_id;
  perform pg_advisory_xact_lock(hashtextextended(v_source_id, 0));

  if v_manifest.error_count <> 0 or v_manifest.schema_drift <> '[]'::jsonb then
    raise exception 'Import manifest % has unresolved errors or schema drift', p_import_manifest_id
      using errcode = 'check_violation';
  end if;

  select sha256, fetched_at into v_snapshot_sha256, v_snapshot_fetched_at
  from opentrade.source_snapshots
  where id = v_manifest.source_snapshot_id and source_id = v_source_id;

  if not found or exists (
    select 1 from opentrade.record_versions
    where import_manifest_id = p_import_manifest_id
      and (source_id <> v_source_id or source_snapshot_id <> v_manifest.source_snapshot_id)
  ) then
    raise exception 'Import manifest % contains records or a snapshot from a different source or snapshot', p_import_manifest_id
      using errcode = 'check_violation';
  end if;

  if v_snapshot_fetched_at > clock_timestamp() + interval '1 minute' then
    raise exception 'Snapshot acquisition time for % is more than one minute in the future', v_source_id
      using errcode = 'check_violation';
  end if;

  select count(*) into v_staged_count
  from opentrade.record_versions
  where import_manifest_id = p_import_manifest_id;

  if v_staged_count <> v_manifest.normalized_record_count or v_staged_count > v_manifest.raw_record_count then
    raise exception 'Import manifest % counts do not match its staged records', p_import_manifest_id
      using errcode = 'check_violation';
  end if;

  -- Read comparison evidence only after acquiring the source lock.
  select previous.normalized_record_count, snapshot.fetched_at, previous.public_id
  into v_previous_count, v_previous_fetched_at, v_previous_manifest_id
  from opentrade.import_manifests previous
  join opentrade.source_snapshots snapshot on snapshot.id = previous.source_snapshot_id
  where previous.source_id = v_source_id and previous.status = 'promoted'
  order by previous.promoted_at desc nulls last, previous.id desc
  limit 1;

  if v_snapshot_fetched_at < v_previous_fetched_at then
    raise exception 'Snapshot for % was acquired before the last accepted observation', v_source_id
      using errcode = 'check_violation';
  end if;

  if v_staged_count = 0 then
    if v_manifest.raw_record_count <> 0 then
      raise exception 'Import manifest % had raw rows but produced no staged records', p_import_manifest_id
        using errcode = 'check_violation';
    end if;
    v_required_review := 'empty';
  elsif v_previous_count >= 10 and v_staged_count < v_previous_count::numeric / 2 then
    v_required_review := 'below_baseline';
  end if;

  if v_required_review is not null then
    select review.* into v_volume_review
    from opentrade.snapshot_volume_review review
    join opentrade.source_snapshots snapshot
      on snapshot.id = review.source_snapshot_id and snapshot.sha256 = review.snapshot_sha256
    where review.source_snapshot_id = v_manifest.source_snapshot_id and review.kind = v_required_review;

    if not found then
      v_volume_message := case when v_required_review = 'empty' then
        format('Snapshot for %s has no records and requires an explicit empty-snapshot review', v_source_id)
      else
        format('Snapshot for %s has %s records, below half of its last accepted count (%s), and requires a volume review',
          v_source_id, v_staged_count, v_previous_count)
      end;
      raise exception using errcode = 'check_violation',
        constraint = 'snapshot_volume_review_required',
        message = v_volume_message,
        detail = jsonb_build_object(
          'kind', v_required_review,
          'snapshotSha256', v_snapshot_sha256,
          'snapshotFetchedAt', v_snapshot_fetched_at,
          'normalizedRecordCount', v_staged_count,
          'previousManifestId', v_previous_manifest_id,
          'previousRecordCount', v_previous_count,
          'previousFetchedAt', v_previous_fetched_at
        )::text;
    end if;
  end if;

  insert into opentrade.record_changes (
    import_manifest_id, source_id, source_record_key, change_type,
    previous_record_version_id, next_record_version_id
  )
  select
    p_import_manifest_id,
    next.source_id,
    next.source_record_key,
    case when current.id is null then 'added' else 'changed' end,
    current.record_version_id,
    next.id
  from opentrade.record_versions next
  left join opentrade.current_records current
    on current.source_id = next.source_id
   and current.source_record_key = next.source_record_key
  where next.import_manifest_id = p_import_manifest_id
    and (current.id is null or current.fingerprint <> next.fingerprint);

  insert into opentrade.record_changes (
    import_manifest_id, source_id, source_record_key, change_type,
    previous_record_version_id, next_record_version_id
  )
  select
    p_import_manifest_id,
    current.source_id,
    current.source_record_key,
    'removed',
    current.record_version_id,
    null
  from opentrade.current_records current
  where current.source_id = v_source_id
    and not exists (
      select 1
      from opentrade.record_versions next
      where next.import_manifest_id = p_import_manifest_id
        and next.source_record_key = current.source_record_key
    );

  insert into opentrade.current_records (
    source_id, source_record_key, record_version_id, import_manifest_id,
    jurisdiction_state, license_number, license_number_normalized,
    business_name, licensee_name, normalized_status, trade_categories,
    observed_at, publication_disposition, sensitivity_level, fingerprint,
    canonical_record, promoted_at
  )
  select
    source_id, source_record_key, id, import_manifest_id,
    jurisdiction_state, license_number, license_number_normalized,
    business_name, licensee_name, normalized_status, trade_categories,
    observed_at, publication_disposition, sensitivity_level, fingerprint,
    canonical_record, now()
  from opentrade.record_versions
  where import_manifest_id = p_import_manifest_id
  on conflict (source_id, source_record_key) do update set
    record_version_id = excluded.record_version_id,
    import_manifest_id = excluded.import_manifest_id,
    jurisdiction_state = excluded.jurisdiction_state,
    license_number = excluded.license_number,
    license_number_normalized = excluded.license_number_normalized,
    business_name = excluded.business_name,
    licensee_name = excluded.licensee_name,
    normalized_status = excluded.normalized_status,
    trade_categories = excluded.trade_categories,
    observed_at = excluded.observed_at,
    publication_disposition = excluded.publication_disposition,
    sensitivity_level = excluded.sensitivity_level,
    fingerprint = excluded.fingerprint,
    canonical_record = excluded.canonical_record,
    promoted_at = excluded.promoted_at;

  delete from opentrade.current_records current
  where current.source_id = v_source_id
    and current.import_manifest_id <> p_import_manifest_id;

  update opentrade.import_manifests
  set status = 'promoted', promoted_at = clock_timestamp(), finished_at = coalesce(finished_at, now()),
      metadata = case when v_required_review is not null then
        metadata || jsonb_build_object('snapshotVolumeReview', jsonb_build_object(
          'kind', v_volume_review.kind,
          'snapshotSha256', v_volume_review.snapshot_sha256,
          'reason', v_volume_review.reason,
          'reviewedBy', v_volume_review.reviewed_by,
          'reviewedAt', v_volume_review.reviewed_at
        ))
      else metadata end
  where id = p_import_manifest_id;
end;
$$;

-- Save the volume refusal after rolling back the attempted promotion. Other errors retain their normal failure path.
create function opentrade.try_promote_import(p_import_manifest_id bigint, p_snapshot_sha256 text)
returns table (status text, message text)
language plpgsql
as $$
declare
  v_registered_sha256 text;
  v_constraint text;
  v_message text;
  v_detail text;
  v_rejection jsonb;
begin
  select snapshot.sha256 into v_registered_sha256
  from opentrade.import_manifests manifest
  join opentrade.source_snapshots snapshot on snapshot.id = manifest.source_snapshot_id
  where manifest.id = p_import_manifest_id
  for update of manifest for share of snapshot;

  if not found or v_registered_sha256 is distinct from p_snapshot_sha256 then
    raise exception 'The verified archive checksum does not match import manifest %', p_import_manifest_id
      using errcode = 'check_violation';
  end if;

  begin
    perform opentrade.promote_import(p_import_manifest_id);
  exception when check_violation then
    get stacked diagnostics v_constraint = constraint_name, v_message = message_text, v_detail = pg_exception_detail;
    if v_constraint is distinct from 'snapshot_volume_review_required' then
      raise;
    end if;

    v_rejection := jsonb_build_object(
      'code', v_constraint,
      'message', v_message,
      'rejectedAt', clock_timestamp(),
      'evidence', v_detail::jsonb
    );
    update opentrade.import_manifests
    set status = 'rejected', failure = v_rejection,
        metadata = metadata || jsonb_build_object('firstVolumeRejection', v_rejection)
    where id = p_import_manifest_id;
    return query select 'rejected'::text, v_message;
    return;
  end;

  return query select 'promoted'::text, null::text;
end;
$$;

revoke all on function opentrade.try_promote_import(bigint, text) from public;
grant execute on function opentrade.try_promote_import(bigint, text) to opentrade_worker;

create function opentrade.resume_volume_rejected_import(p_manifest_id uuid, p_snapshot_sha256 text)
returns void
language plpgsql
as $$
declare
  v_manifest opentrade.import_manifests%rowtype;
  v_registered_sha256 text;
  v_evidence jsonb;
  v_volume_review opentrade.snapshot_volume_review%rowtype;
begin
  select * into v_manifest
  from opentrade.import_manifests
  where public_id = p_manifest_id
  for update;

  if not found or v_manifest.status <> 'rejected'
    or v_manifest.failure ->> 'code' is distinct from 'snapshot_volume_review_required'
    or v_manifest.metadata -> 'firstVolumeRejection' is distinct from v_manifest.failure then
    raise exception 'Import manifest % does not have an outstanding volume rejection', p_manifest_id
      using errcode = 'check_violation';
  end if;
  v_evidence := v_manifest.failure -> 'evidence';

  select sha256 into v_registered_sha256
  from opentrade.source_snapshots
  where id = v_manifest.source_snapshot_id and source_id = v_manifest.source_id
  for share;

  if not found or v_registered_sha256 is distinct from p_snapshot_sha256
    or v_registered_sha256 is distinct from v_evidence ->> 'snapshotSha256' then
    raise exception 'The supplied checksum does not match the rejected snapshot for import manifest %', p_manifest_id
      using errcode = 'check_violation';
  end if;
  if v_manifest.normalized_record_count is distinct from (v_evidence ->> 'normalizedRecordCount')::bigint then
    raise exception 'The staged count for import manifest % changed after volume rejection', p_manifest_id
      using errcode = 'check_violation';
  end if;

  select * into v_volume_review
  from opentrade.snapshot_volume_review
  where source_snapshot_id = v_manifest.source_snapshot_id
    and snapshot_sha256 = v_registered_sha256 and kind = v_evidence ->> 'kind'
  for share;

  if not found then
    raise exception 'Import manifest % requires a matching volume review for the rejected checksum', p_manifest_id
      using errcode = 'check_violation';
  end if;

  update opentrade.import_manifests set status = 'validated' where id = v_manifest.id;
  perform opentrade.promote_import(v_manifest.id);

  update opentrade.import_manifests
  set failure = null, metadata = metadata || jsonb_build_object('volumeResume', jsonb_build_object(
    'kind', v_volume_review.kind,
    'snapshotSha256', v_registered_sha256,
    'reason', v_volume_review.reason,
    'reviewedBy', v_volume_review.reviewed_by,
    'reviewedAt', v_volume_review.reviewed_at,
    'resumedBy', session_user,
    'resumedAt', clock_timestamp()
  ))
  where id = v_manifest.id;
end;
$$;

revoke all on function opentrade.resume_volume_rejected_import(uuid, text) from public, opentrade_worker, opentrade_api;

commit;
