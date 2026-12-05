-- Run against a disposable PostgreSQL database after applying infra/postgres/migrations.
begin;

do $$
declare
  v_source constant text := 'us.fl.dbpr.promotion_fixture';
  v_snapshot bigint;
  v_manifest bigint;
  v_public_id uuid;
  v_sha256 text;
  v_status text;
  v_message text;
  v_accepted bigint;
  v_empty_snapshot bigint;
  v_empty_manifest bigint;
  v_empty_public_id uuid;
  v_reduced_snapshot bigint;
  v_reduced_manifest bigint;
  v_reduced_public_id uuid;
  v_failed_public_id uuid;
  v_late_public_id uuid;
  v_late_snapshot bigint;
  v_second_reduced_public_id uuid;
  v_first_rejection jsonb;
  v_fixture record;
begin
  for v_fixture in
    select * from (values
      (1, 10, 12, 12, 0, '[]', null),
      (2, 30,  0,  0, 0, '[]', 'empty-snapshot review'),
      (3, 25,  5,  5, 0, '[]', 'below half'),
      (4, 26,  5, 12, 0, '[]', 'counts do not match'),
      (5, 27, 12, 12, 0, '["Source board changed."]', 'schema drift'),
      (6, 28, 12, 12, 1, '[]', 'unresolved errors'),
      (10, 16, 5,  5, 0, '[]', 'below half'),
      (11, 29, 5,  5, 0, '[]', 'below half'),
      (12, 30, 12, 12, 0, '[]', 'more than one minute in the future'),
      (7, 20, 12, 12, 0, '[]', null),
      (8, 15,  5,  5, 0, '[]', 'was acquired before'),
      (9, 20, 12, 12, 0, '[]', null)
    ) as fixture(num, seconds, staged_count, declared_count, error_count, drift, diagnostic)
  loop
    v_sha256 := lpad(to_hex(v_fixture.num), 64, '0');
    insert into opentrade.source_snapshots (source_id, source_url, object_key, sha256, compressed_bytes, fetched_at)
    values (v_source, 'https://example.gov/synthetic.csv', 'synthetic/promotion/' || v_fixture.num,
            v_sha256, 42,
            case when v_fixture.num = 12 then clock_timestamp() + interval '1 day'
              else now() - interval '1 day' + make_interval(secs => v_fixture.seconds) end)
    returning id into v_snapshot;

    insert into opentrade.import_manifests (
      source_id, source_snapshot_id, schema_version, adapter_package, adapter_version, status,
      raw_record_count, normalized_record_count, error_count, schema_drift
    ) values (
      v_source, v_snapshot, '2.0', '@opentrade-registry/synthetic-test', '1.0.0', 'validated',
      v_fixture.declared_count, v_fixture.declared_count, v_fixture.error_count, v_fixture.drift::jsonb
    ) returning id, public_id into v_manifest, v_public_id;

    insert into opentrade.record_versions (
      import_manifest_id, source_snapshot_id, source_id, source_record_key, record_version, schema_version,
      jurisdiction_state, license_number, license_number_normalized, normalized_status,
      observed_at, publication_disposition, sensitivity_level, fingerprint, canonical_record
    )
    select v_manifest, v_snapshot, v_source, 'CGC' || row_id, lpad(to_hex(row_id), 64, '0'), '2.0',
           'FL', 'CGC' || row_id, 'CGC' || row_id, case when v_fixture.num in (7, 9) then 'expired' else 'active' end,
           now(), 'withheld', 'unknown', lpad(to_hex(row_id), 64, '0'), '{}'::jsonb
    from generate_series(1, v_fixture.staged_count) as rows(row_id);

    if v_fixture.num = 8 then
      insert into opentrade.snapshot_volume_review (source_snapshot_id, snapshot_sha256, kind, reason)
      values (v_snapshot, lpad(to_hex(8), 64, '0'), 'below_baseline', 'Synthetic review for older source data.');
    end if;

    set local role opentrade_worker;
    if v_fixture.diagnostic is null then
      select outcome.status into v_status from opentrade.try_promote_import(v_manifest, v_sha256) outcome;
      if v_status is distinct from 'promoted' then raise exception 'Expected fixture % to promote', v_fixture.num; end if;
      v_accepted := v_manifest;
    elsif v_fixture.num in (2, 3, 10, 11) then
      select outcome.status, outcome.message into v_status, v_message
      from opentrade.try_promote_import(v_manifest, v_sha256) outcome;
      if v_status is distinct from 'rejected' or position(v_fixture.diagnostic in v_message) = 0 then
        raise exception 'Expected volume rejection for fixture %, got %', v_fixture.num, v_message;
      end if;
      if not exists (
        select 1 from opentrade.import_manifests
        where id = v_manifest and status = 'rejected'
          and failure ->> 'code' = 'snapshot_volume_review_required'
          and metadata -> 'firstVolumeRejection' = failure
          and failure -> 'evidence' ->> 'snapshotSha256' = v_sha256
          and failure -> 'evidence' ->> 'previousManifestId' is not null
          and (failure -> 'evidence' ->> 'previousRecordCount')::int = 12
      ) then raise exception 'Volume refusal evidence missing for fixture %', v_fixture.num; end if;
    else
      begin
        perform opentrade.try_promote_import(v_manifest, v_sha256);
        raise exception 'Unexpected promotion for fixture %', v_fixture.num;
      exception when check_violation then
        if position(v_fixture.diagnostic in sqlerrm) = 0 then
          raise exception 'Expected % for fixture %, got %', v_fixture.diagnostic, v_fixture.num, sqlerrm;
        end if;
      end;
    end if;
    reset role;

    if v_fixture.num = 2 then
      v_empty_snapshot := v_snapshot;
      v_empty_manifest := v_manifest;
      v_empty_public_id := v_public_id;
    elsif v_fixture.num = 3 then
      v_reduced_snapshot := v_snapshot;
      v_reduced_manifest := v_manifest;
      v_reduced_public_id := v_public_id;
      select failure into v_first_rejection from opentrade.import_manifests where id = v_manifest;
    elsif v_fixture.num = 5 then
      v_failed_public_id := v_public_id;
      update opentrade.import_manifests set status = 'failed' where id = v_manifest;
    elsif v_fixture.num = 10 then
      v_late_public_id := v_public_id;
      v_late_snapshot := v_snapshot;
    elsif v_fixture.num = 11 then
      v_second_reduced_public_id := v_public_id;
    end if;
    if (select count(*) from opentrade.current_records where source_id = v_source and import_manifest_id = v_accepted) <> 12 then
      raise exception 'Accepted observation was lost after fixture %', v_fixture.num;
    end if;
    if (select count(*) from opentrade.record_changes where source_id = v_source) <> 12 then
      raise exception 'Unexpected license-change events after fixture %', v_fixture.num;
    end if;
  end loop;

  if (
    select manifest.public_id
    from opentrade.import_manifests manifest
    join opentrade.source_snapshots snapshot
      on snapshot.id = manifest.source_snapshot_id and snapshot.source_id = manifest.source_id
    where manifest.source_id = v_source and snapshot.sha256 = lpad(to_hex(3), 64, '0')
      and manifest.adapter_package = '@opentrade-registry/synthetic-test'
      and manifest.adapter_version = '1.0.0'
      and manifest.status = 'rejected' and manifest.failure ->> 'code' = 'snapshot_volume_review_required'
  ) is distinct from v_reduced_public_id then
    raise exception 'Rejected manifest could not be recovered without a completed job result';
  end if;

  if has_table_privilege('opentrade_worker', 'opentrade.snapshot_volume_review', 'INSERT')
    or has_function_privilege('opentrade_worker', 'opentrade.resume_volume_rejected_import(uuid,text)', 'EXECUTE')
    or has_function_privilege('opentrade_api', 'opentrade.resume_volume_rejected_import(uuid,text)', 'EXECUTE') then
    raise exception 'A service role can approve or resume a snapshot volume exception';
  end if;

  begin
    perform opentrade.resume_volume_rejected_import(v_failed_public_id, lpad(to_hex(5), 64, '0'));
    raise exception 'A generic failure was eligible for volume resume';
  exception when check_violation then
    if position('outstanding volume rejection' in sqlerrm) = 0 then raise; end if;
  end;

  insert into opentrade.snapshot_volume_review (source_snapshot_id, snapshot_sha256, kind, reason)
  values (v_late_snapshot, lpad(to_hex(10), 64, '0'), 'below_baseline', 'Synthetic review of a candidate superseded during review.');
  begin
    perform opentrade.resume_volume_rejected_import(v_late_public_id, lpad(to_hex(10), 64, '0'));
    raise exception 'An approved older observation replaced the newer projection';
  exception when check_violation then
    if position('was acquired before' in sqlerrm) = 0 then raise; end if;
  end;

  insert into opentrade.snapshot_volume_review (source_snapshot_id, snapshot_sha256, kind, reason)
  values (v_reduced_snapshot, lpad(to_hex(3), 64, '0'), 'empty', 'Synthetic review citing the wrong exception kind.');
  begin
    perform opentrade.resume_volume_rejected_import(v_reduced_public_id, lpad(to_hex(3), 64, '0'));
    raise exception 'An empty review permitted promotion of a reduced non-empty snapshot';
  exception when check_violation then
    if position('matching volume review' in sqlerrm) = 0 then raise; end if;
  end;

  update opentrade.snapshot_volume_review
  set kind = 'below_baseline', reason = 'Synthetic agency confirmation of a reduction in coverage.'
  where source_snapshot_id = v_reduced_snapshot;
  perform opentrade.resume_volume_rejected_import(v_reduced_public_id, lpad(to_hex(3), 64, '0'));
  if (select count(*) from opentrade.current_records where source_id = v_source and import_manifest_id = v_reduced_manifest) <> 5 then
    raise exception 'Reviewed volume drop did not promote the five accepted rows';
  end if;
  if (select count(*) from opentrade.record_changes where import_manifest_id = v_reduced_manifest and change_type = 'removed') <> 7 then
    raise exception 'Reviewed volume drop did not record seven removals';
  end if;
  if not exists (
    select 1 from opentrade.import_manifests
    where id = v_reduced_manifest and status = 'promoted' and failure is null
      and metadata -> 'firstVolumeRejection' = v_first_rejection
      and metadata -> 'volumeResume' ->> 'kind' = 'below_baseline'
      and metadata -> 'volumeResume' ->> 'resumedBy' = session_user
  ) then raise exception 'The successful resume did not preserve the original rejection evidence'; end if;

  begin
    perform opentrade.resume_volume_rejected_import(v_second_reduced_public_id, lpad(to_hex(11), 64, '0'));
    raise exception 'An earlier rejection was cleared by a newer, smaller baseline without review';
  exception when check_violation then
    if position('matching volume review' in sqlerrm) = 0 then raise; end if;
  end;

  insert into opentrade.snapshot_volume_review (source_snapshot_id, snapshot_sha256, kind, reason)
  values (v_empty_snapshot, repeat('0', 64), 'empty', 'Synthetic review of a different digest.');
  begin
    perform opentrade.resume_volume_rejected_import(v_empty_public_id, lpad(to_hex(2), 64, '0'));
    raise exception 'A review for different snapshot bytes permitted promotion';
  exception when check_violation then
    if position('matching volume review' in sqlerrm) = 0 then raise; end if;
  end;

  update opentrade.snapshot_volume_review
  set snapshot_sha256 = (select sha256 from opentrade.source_snapshots where id = v_empty_snapshot),
      reason = 'Synthetic agency confirmation of a legitimate empty extract.'
  where source_snapshot_id = v_empty_snapshot;
  begin
    perform opentrade.resume_volume_rejected_import(v_empty_public_id, repeat('0', 64));
    raise exception 'The operator supplied the wrong expected checksum';
  exception when check_violation then
    if position('supplied checksum does not match' in sqlerrm) = 0 then raise; end if;
  end;
  perform opentrade.resume_volume_rejected_import(v_empty_public_id, lpad(to_hex(2), 64, '0'));

  if exists (select 1 from opentrade.current_records where source_id = v_source) then
    raise exception 'Reviewed empty observation did not clear the current extract';
  end if;
  if (select count(*) from opentrade.record_changes where import_manifest_id = v_empty_manifest and change_type = 'removed') <> 5 then
    raise exception 'Reviewed empty observation did not record removals';
  end if;
  if not exists (
    select 1 from opentrade.import_manifests
    where id = v_empty_manifest and status = 'promoted'
      and metadata -> 'snapshotVolumeReview' ->> 'reviewedBy' = current_user
      and metadata -> 'snapshotVolumeReview' ->> 'snapshotSha256' = lpad(to_hex(2), 64, '0')
  ) then
    raise exception 'Review evidence was not retained on the promoted manifest';
  end if;
end;
$$;

rollback;
