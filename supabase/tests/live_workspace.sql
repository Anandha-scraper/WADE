-- Run only against a fresh local test database. Fixtures are rolled back.
begin;
set local timezone = 'UTC';

do $$
declare
  owner_id uuid := '00000000-0000-4000-8000-000000000001';
  user_id uuid := '00000000-0000-4000-8000-000000000002';
  other_id uuid := '00000000-0000-4000-8000-000000000003';
  subject uuid;
  other_subject uuid;
  original uuid;
  replacement uuid;
  count_result integer;
begin
  insert into auth.users(id,email,email_confirmed_at,last_sign_in_at,raw_app_meta_data) values
    (owner_id,'anandhakumarandev@gmail.com',now(),now(),'{"provider":"google"}'),
    (user_id,'student@example.invalid',now(),now(),'{"provider":"google"}'),
    (other_id,'another@example.invalid',now(),now(),'{"provider":"google"}');
  if not public.wade_claim_owner(owner_id) or public.wade_claim_owner(user_id) then
    raise exception 'Admin bootstrap failed';
  end if;
  if has_function_privilege('authenticated','public.wade_key(uuid,text,text,text,text)','EXECUTE')
    or has_table_privilege('anon','public.wade_connections','SELECT') then
    raise exception 'Credential data was exposed';
  end if;
  if jsonb_array_length(public.wade_account_history(owner_id,0)) <> 3 then
    raise exception 'Google account history did not include users';
  end if;
  begin
    perform public.wade_account_history(user_id,0);
    raise exception 'Non-admin account history access succeeded';
  exception when sqlstate 'PT403' then null;
  end;

  perform public.wade_key(owner_id,'shared','save','test-only','gpt-4.1-mini');
  begin
    perform public.wade_write(user_id,'reserve_model','{"funding":"shared","model":"gpt-4.1-mini"}');
    raise exception 'Closed shared model allowed a request';
  exception when sqlstate 'PT403' then null;
  end;
  perform public.wade_write(owner_id,'limits','{"revision":1,"open":true,"subjects":1,"files":1,"fileMB":1,"accountDaily":2,"globalDaily":3}');
  begin
    perform public.wade_write(owner_id,'limits','{"revision":1,"open":false,"subjects":1,"files":1,"fileMB":1,"accountDaily":2,"globalDaily":3}');
    raise exception 'Stale settings revision updated current limits';
  exception when sqlstate 'PT409' then null;
  end;
  perform public.wade_write(user_id,'reserve_model','{"funding":"shared","model":"gpt-4.1-mini"}');
  perform public.wade_write(user_id,'reserve_model','{"funding":"shared","model":"gpt-4.1-mini"}');
  begin
    perform public.wade_write(user_id,'reserve_model','{"funding":"shared","model":"gpt-4.1-mini"}');
    raise exception 'Per-account shared limit was exceeded';
  exception when sqlstate 'PT429' then null;
  end;
  perform public.wade_write(other_id,'reserve_model','{"funding":"shared","model":"gpt-4.1-mini"}');
  begin
    perform public.wade_write(other_id,'reserve_model','{"funding":"shared","model":"gpt-4.1-mini"}');
    raise exception 'Global shared limit was exceeded';
  exception when sqlstate 'PT429' then null;
  end;
  perform public.wade_key(owner_id,'shared','remove');
  if exists (select 1 from public.wade_settings where shared_open) then
    raise exception 'Removing the shared key did not close sharing';
  end if;

  subject := (public.wade_write(user_id,'subject_create','{"name":"Biology"}')->>'id')::uuid;
  other_subject := (public.wade_write(other_id,'subject_create','{"name":"Biology"}')->>'id')::uuid;
  begin
    perform public.wade_write(user_id,'subject_create','{"name":"Physics"}');
    raise exception 'Subject limit was exceeded';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.wade_write(other_id,'file_reserve',jsonb_build_object('subjectId',subject,'name','Course.pdf','size',500));
    raise exception 'Cross-workspace upload succeeded';
  exception when sqlstate 'PT404' then null;
  end;
  begin
    perform public.wade_write(user_id,'file_reserve',jsonb_build_object('subjectId',subject,'name','Too big.pdf','size',1048577));
    raise exception 'File size limit was exceeded';
  exception when sqlstate 'PT413' then null;
  end;
  original := (public.wade_write(user_id,'file_reserve',jsonb_build_object('subjectId',subject,'name','Course.pdf','size',500))->>'id')::uuid;
  perform public.wade_write(user_id,'file_uploaded',jsonb_build_object('id',original));
  perform public.wade_write(user_id,'file_index',jsonb_build_object('id',original,'pages',1,'chunks','[{"page":1,"body":"Photosynthesis converts light into stored chemical energy."}]'::jsonb));
  select count(*) into count_result from public.wade_retrieve(user_id,subject,'photosynthesis');
  if count_result <> 1 or exists(select 1 from public.wade_retrieve(other_id,subject,'photosynthesis')) then
    raise exception 'Retrieval did not enforce workspace ownership';
  end if;
  replacement := (public.wade_write(user_id,'file_reserve',jsonb_build_object('subjectId',subject,'name','Replacement.pdf','size',550,'replacementId',original))->>'id')::uuid;
  perform public.wade_write(user_id,'file_uploaded',jsonb_build_object('id',replacement));
  if not exists(select 1 from public.wade_files where id=original and status='Ready') then
    raise exception 'In-progress replacement removed the original';
  end if;
  perform public.wade_write(user_id,'file_index',jsonb_build_object('id',replacement,'pages',1,'chunks','[{"page":1,"body":"Photosynthesis takes place in chloroplasts."}]'::jsonb));
  if exists(select 1 from public.wade_files where id=original) or
    not exists(select 1 from public.wade_object_cleanup where object_key=user_id::text || '/' || original::text || '.pdf') then
    raise exception 'Replacement did not queue the original for cleanup';
  end if;
  if (public.wade_write(user_id,'save_turn',jsonb_build_object('subjectId',subject,'question','What is photosynthesis?',
    'model','gpt-4.1-mini','funding','personal','answer','{"sources":[]}'::jsonb))->>'chatId') is null then
    raise exception 'Conversation was not saved';
  end if;
  raise notice 'Verified role access, stale edits, shared quotas, ownership, upload limits, indexing, and replacement.';
end;
$$;

rollback;
