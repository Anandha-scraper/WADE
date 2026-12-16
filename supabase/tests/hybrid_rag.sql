begin;
set local timezone = 'UTC';

do $$
declare
  alice uuid := '10000000-0000-4000-8000-000000000001';
  bob uuid := '10000000-0000-4000-8000-000000000002';
  vault uuid;
  other_vault uuid;
  document uuid;
  replacement uuid;
  claimed record;
  original_lease uuid;
  vector_one extensions.vector := ('[1' || repeat(',0', 511) || ']')::extensions.vector;
  vector_two extensions.vector := ('[0,1' || repeat(',0', 510) || ']')::extensions.vector;
  valid_passages jsonb := jsonb_build_array(
    jsonb_build_object('page', 1, 'body', 'Celestial observatory', 'embedding', vector_one::text::jsonb),
    jsonb_build_object('page', 2, 'body', 'Thermal diffusion', 'embedding', vector_two::text::jsonb)
  );
begin
  if has_table_privilege('authenticated', 'public.wade_index_jobs', 'SELECT') or
    has_function_privilege('anon', 'public.wade_retrieve_hybrid(uuid,uuid,text,extensions.vector,text)', 'EXECUTE') or
    has_function_privilege('authenticated', 'public.wade_finish_index(uuid,uuid,integer,jsonb,text,boolean,boolean)', 'EXECUTE') then
    raise exception 'Worker data or functions were exposed';
  end if;

  insert into auth.users(id,email) values (alice,'alice@example.invalid'), (bob,'bob@example.invalid');
  insert into public.wade_subjects(user_id,name,description) values (alice,'Astronomy','') returning id into vault;
  insert into public.wade_subjects(user_id,name,description) values (bob,'Other','') returning id into other_vault;
  if exists (select 1 from public.wade_claim_index()) then raise exception 'Worker is enabled by default'; end if;
  update public.wade_settings set rag_enabled = true where id;
  document := (public.wade_write(alice, 'file_reserve', jsonb_build_object('subjectId',vault,'name','Course.pdf','size',500))->>'id')::uuid;
  perform public.wade_write(alice,'file_uploaded',jsonb_build_object('id',document));
  begin
    perform public.wade_write(alice,'file_index',jsonb_build_object('id',document,'pages',1,
      'chunks',jsonb_build_array(jsonb_build_object('page',1,'body','Unverified text'))));
    raise exception 'Browser text entered a server-managed index';
  exception when sqlstate 'PT409' then null;
  end;
  select * into strict claimed from public.wade_claim_index();
  if claimed.file_id <> document or claimed.user_id <> alice then raise exception 'The worker picked the wrong document'; end if;
  if exists (select 1 from public.wade_claim_index()) then raise exception 'A live lease was claimed twice'; end if;

  original_lease := claimed.lease;
  update public.wade_index_jobs set available_at = now() - interval '1 second' where file_id = document;
  select * into strict claimed from public.wade_claim_index();
  if public.wade_finish_index(document,original_lease,2,valid_passages) then
    raise exception 'An expired lease could publish';
  end if;
  if not public.wade_finish_index(document,claimed.lease,2,valid_passages) then
    raise exception 'A valid server index failed';
  end if;
  if not exists (select 1 from public.wade_files where id = document and status = 'Ready' and pages = 2) then
    raise exception 'Server indexing left the PDF unavailable';
  end if;
  if not exists (select 1 from public.wade_retrieve_hybrid(alice,vault,'what causes diffusion?',null,'causes OR diffusion')
    where page = 2) then raise exception 'Keyword-only questions did not use the lexical fallback'; end if;
  if (select count(*) from public.wade_retrieve_hybrid(alice,vault,'diffusion',vector_one)) <> 2 then
    raise exception 'Hybrid retrieval failed to include both lexical and vector candidates';
  end if;
  if not exists (select 1 from public.wade_retrieve_hybrid(alice,vault,'untitled',vector_two) where page = 2 and file_id = document)
    or exists (select 1 from public.wade_retrieve_hybrid(bob,vault,'diffusion',vector_two))
    or exists (select 1 from public.wade_retrieve_hybrid(alice,other_vault,'diffusion',vector_two)) then
    raise exception 'Wrong page, file, or scope from semantic search';
  end if;

  update public.wade_settings set rag_account_daily_bytes = 520000, rag_global_daily_bytes = 520001 where id;
  perform public.wade_reserve_embedding(alice, 520000);
  begin
    perform public.wade_reserve_embedding(alice, 1);
    raise exception 'Per-user quota was exceeded';
  exception when sqlstate 'PT429' then null;
  end;
  begin
    perform public.wade_reserve_embedding(bob, 2);
    raise exception 'Global quota was exceeded';
  exception when sqlstate 'PT429' then null;
  end;

  replacement := (public.wade_write(alice,'file_reserve',
    jsonb_build_object('subjectId',vault,'name','New.pdf','size',500,'replacementId',document))->>'id')::uuid;
  perform public.wade_write(alice,'file_uploaded',jsonb_build_object('id',replacement));
  select * into strict claimed from public.wade_claim_index();
  if not public.wade_finish_index(replacement,claimed.lease,0,'[]','Quota exhausted',true,true) then
    raise exception 'Quota deferral was rejected';
  end if;
  if not exists (select 1 from public.wade_index_jobs where file_id = replacement and
    not finished and attempts = 0 and available_at > now()) then
    raise exception 'Quota exhaustion did not defer the job without consuming a retry';
  end if;
  update public.wade_index_jobs set available_at = now() where file_id = replacement;
  select * into strict claimed from public.wade_claim_index();
  if not public.wade_finish_index(replacement,claimed.lease,0,'[]','Unreadable PDF',false) or
    not exists (select 1 from public.wade_files where id = document and status = 'Ready') then
    raise exception 'A failed replacement took the original offline';
  end if;
  begin
    perform public.wade_retry_index(bob,replacement);
    raise exception 'A second user queued a retry';
  exception when sqlstate 'PT404' then null;
  end;
  perform public.wade_retry_index(alice,replacement);
  select * into strict claimed from public.wade_claim_index();
  if not public.wade_finish_index(replacement,claimed.lease,2,valid_passages) then
    raise exception 'A retried replacement failed';
  end if;
  if exists (select 1 from public.wade_chunks where file_id = document) or
    not exists (select 1 from public.wade_object_cleanup where object_key = alice || '/' || document || '.pdf') then
    raise exception 'Replacement left old derived content or failed to queue file cleanup';
  end if;
  perform public.wade_write(alice,'file_delete',jsonb_build_object('id',replacement));
  if public.wade_finish_index(replacement,claimed.lease,2,valid_passages) or
    exists (select 1 from public.wade_retrieve_hybrid(alice,vault,'diffusion',vector_two)) then
    raise exception 'Deleted content returned to the index';
  end if;
  raise notice 'Verified hybrid scope, lease recovery, quota deferral, and replacement cleanup.';
end;
$$;

rollback;
