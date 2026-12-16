create extension if not exists supabase_vault with schema vault;

create table public.wade_settings (
  id boolean primary key default true check (id),
  revision integer not null default 1,
  shared_open boolean not null default false,
  subjects integer not null default 3 check (subjects between 1 and 50),
  files integer not null default 10 check (files between 1 and 100),
  file_mb integer not null default 5 check (file_mb between 1 and 20),
  account_daily integer not null default 5 check (account_daily between 1 and 500),
  global_daily integer not null default 50 check (global_daily between account_daily and 5000)
);
insert into public.wade_settings default values;

create table public.wade_admins (user_id uuid primary key references auth.users on delete cascade);
create table public.wade_preferences (
  user_id uuid primary key references auth.users on delete cascade,
  theme text not null default 'light' check (theme in ('light', 'dark'))
);
create table public.wade_subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 180),
  unique (id, user_id)
);
create unique index wade_subject_name on public.wade_subjects(user_id, lower(trim(name)));
create table public.wade_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  subject_id uuid not null,
  name text not null check (char_length(name) between 1 and 250),
  bytes integer not null check (bytes between 5 and 20971520),
  pages integer check (pages between 1 and 100),
  replaces uuid references public.wade_files(id) on delete set null,
  status text not null check (status in ('Uploading', 'Processing', 'Ready', 'Failed')),
  error text,
  created_at timestamptz not null default now(),
  foreign key (subject_id, user_id) references public.wade_subjects(id, user_id) on delete cascade
);
create index wade_files_user on public.wade_files(user_id, created_at desc);
create index wade_files_subject on public.wade_files(subject_id, user_id);
create unique index wade_one_replacement on public.wade_files(replaces) where replaces is not null;
create table public.wade_chunks (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.wade_files on delete cascade,
  page integer not null check (page between 1 and 100),
  body text not null check (char_length(body) between 1 and 1800),
  search tsvector generated always as (to_tsvector('simple'::regconfig, body)) stored
);
create index wade_chunks_file on public.wade_chunks(file_id);
create index wade_chunk_search on public.wade_chunks using gin(search);

create table public.wade_chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  subject_id uuid not null,
  title text not null check (char_length(trim(title)) between 1 and 100),
  updated_at timestamptz not null default now(),
  saved boolean not null default false,
  foreign key (subject_id, user_id) references public.wade_subjects(id, user_id) on delete cascade
);
create index wade_chats_user on public.wade_chats(user_id, updated_at desc);
create index wade_chats_subject on public.wade_chats(subject_id, user_id);
create table public.wade_turns (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.wade_chats on delete cascade,
  question text not null check (char_length(question) between 1 and 2000),
  model text not null,
  funding text not null check (funding in ('personal', 'shared')),
  answer jsonb not null check (octet_length(answer::text) <= 24000),
  answer_bytes integer generated always as (octet_length(answer::text)) stored,
  flagged boolean not null default false,
  created_at timestamptz not null default now()
);
create index wade_turn_chat on public.wade_turns(chat_id, created_at);
create table public.wade_connections (
  scope text primary key,
  secret_id uuid not null references vault.secrets(id),
  model text not null,
  ending text not null
);
create table public.wade_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  funding text not null check (funding in ('personal', 'shared')),
  requested_model text not null,
  served_model text,
  created_at timestamptz not null default now()
);
create index wade_requests_user on public.wade_requests(user_id, created_at desc);
create index wade_requests_shared on public.wade_requests(created_at) where funding = 'shared';

create table public.wade_object_cleanup (
  object_key text primary key,
  bytes integer not null,
  queued_at timestamptz not null default now()
);
create function public.wade_queue_cleanup() returns trigger language plpgsql set search_path = '' as $$
begin
  insert into public.wade_object_cleanup(object_key, bytes)
    values (old.user_id::text || '/' || old.id::text || '.pdf', old.bytes)
    on conflict do nothing;
  return old;
end;
$$;
create trigger wade_cleanup_after_delete after delete on public.wade_files
  for each row execute function public.wade_queue_cleanup();

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('wade-pdfs', 'wade-pdfs', false, 20971520, array['application/pdf']);

-- The owner is enrolled once, after a verified Google sign-in, with their immutable user ID.
create table public.wade_owner_bootstrap (id boolean primary key check (id), email text not null);
insert into public.wade_owner_bootstrap values (true, 'anandhakumarandev@gmail.com');
create function public.wade_claim_owner(actor uuid) returns boolean language plpgsql
security definer set search_path = '' as $$
begin
  with claimed as (
    delete from public.wade_owner_bootstrap b using auth.users u
    where u.id = actor and lower(u.email) = b.email and u.email_confirmed_at is not null
      and u.raw_app_meta_data ->> 'provider' = 'google'
    returning u.id
  )
  insert into public.wade_admins(user_id) select id from claimed on conflict do nothing;
  return exists (select 1 from public.wade_admins where user_id = actor);
end;
$$;

create function public.wade_account_history(actor uuid, page_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.wade_admins where user_id = actor) then
    raise exception using errcode = 'PT403', message = 'Administrator access required';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(rows)) from (
      select u.id, u.email, a.user_id is not null as is_admin,
        u.last_sign_in_at, r.served_model as model, r.funding
      from auth.users u
      left join public.wade_admins a on a.user_id = u.id
      left join lateral (
        select served_model, funding from public.wade_requests
        where user_id = u.id and served_model is not null
        order by created_at desc limit 1
      ) r on true
      where u.last_sign_in_at is not null and u.raw_app_meta_data ->> 'provider' = 'google'
      order by u.last_sign_in_at desc, u.id offset greatest(0, page_offset) limit 50
    ) rows
  ), '[]'::jsonb);
end;
$$;

create function public.wade_key(actor uuid, funding text, operation text, new_key text default null, new_model text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare key_scope text; old_id uuid; new_id uuid;
begin
  if funding not in ('personal', 'shared') then raise exception 'Invalid funding source'; end if;
  if funding = 'shared' and operation <> 'read' and not exists (select 1 from public.wade_admins where user_id = actor) then
    raise exception using errcode = 'PT403', message = 'Administrator access required';
  end if;
  key_scope := case when funding = 'shared' then 'shared' else actor::text end;
  if operation = 'read' then
    return (select jsonb_build_object('key', v.decrypted_secret, 'model', c.model)
      from public.wade_connections c join vault.decrypted_secrets v on v.id=c.secret_id where c.scope=key_scope);
  end if;
  perform 1 from public.wade_settings where id for update;
  select secret_id into old_id from public.wade_connections where scope = key_scope;
  if operation = 'save' then
    new_id := vault.create_secret(new_key);
    insert into public.wade_connections values (key_scope, new_id, new_model, right(new_key, 4))
      on conflict (scope) do update set secret_id = excluded.secret_id, model = excluded.model, ending = excluded.ending;
  elsif operation = 'remove' then
    if funding = 'shared' then
      update public.wade_settings set shared_open=false, revision=revision+1 where id;
    end if;
    delete from public.wade_connections where scope=key_scope;
  else
    raise exception 'Invalid key operation';
  end if;
  delete from vault.secrets where id=old_id;
  return null;
end;
$$;

create function public.wade_write(actor uuid, action text, payload jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  cfg public.wade_settings; object_id uuid; subject uuid; replaced uuid;
  bytes integer; current_model text; funding text; day_start timestamptz;
  chat uuid; result jsonb; chunk_pages integer;
begin
  -- One short transaction serializes limit changes and reservations across Edge instances.
  select * into cfg from public.wade_settings where id for update;
  case action
    when 'limits' then
      if not exists (select 1 from public.wade_admins where user_id=actor) then
        raise exception using errcode='PT403', message='Administrator access required';
      end if;
      if cfg.revision <> (payload->>'revision')::integer then
        raise exception using errcode='PT409', message='Limits changed. Refresh before saving.';
      end if;
      if (payload->>'open')::boolean and not exists (select 1 from public.wade_connections where scope='shared') then
        raise exception using errcode='PT409', message='Set and validate a shared model first.';
      end if;
      update public.wade_settings set subjects=(payload->>'subjects')::integer, files=(payload->>'files')::integer,
        file_mb=(payload->>'fileMB')::integer, shared_open=(payload->>'open')::boolean,
        account_daily=(payload->>'accountDaily')::integer, global_daily=(payload->>'globalDaily')::integer,
        revision=revision+1 where id;
    when 'subject_create' then
      if (select count(*) from public.wade_subjects where user_id=actor) >= cfg.subjects then
        raise exception using errcode='PT409', message='Your workspace has reached its subject limit.';
      end if;
      insert into public.wade_subjects(user_id,name,description)
        values(actor,trim(payload->>'name'),coalesce(trim(payload->>'description'),'')) returning id into object_id;
    when 'file_reserve' then
      subject := (payload->>'subjectId')::uuid;
      replaced := (payload->>'replacementId')::uuid;
      bytes := (payload->>'size')::integer;
      if not exists (select 1 from public.wade_subjects where user_id=actor and id=subject) then
        raise exception using errcode='PT404', message='Subject unavailable.';
      end if;
      if replaced is not null and not exists (select 1 from public.wade_files f where f.id=replaced and f.user_id=actor and f.subject_id=subject and f.status = 'Ready' and f.replaces is null) then
        raise exception using errcode='PT409', message='The PDF being replaced is unavailable.';
      end if;
      if bytes > cfg.file_mb * 1048576 then
        raise exception using errcode='PT413', message='The PDF exceeds the current size limit.';
      end if;
      if (select count(*) from public.wade_files f where f.user_id=actor and f.id is distinct from replaced) >= cfg.files then
        raise exception using errcode='PT409', message='Your workspace has reached its PDF limit.';
      end if;
      if bytes + (select coalesce(sum(f.bytes),0) from public.wade_files f)
          + (select coalesce(sum(c.bytes),0) from public.wade_object_cleanup c) > 838860800 then
        raise exception using errcode='PT409', message='WADE has reached its shared storage limit.';
      end if;
      -- Reserve the capacity atomically. A replacement is committed after storage succeeds.
      insert into public.wade_files(user_id,subject_id,name,bytes,status,replaces)
        values(actor,subject,payload->>'name',bytes,'Uploading',replaced) returning id into object_id;
    when 'file_uploaded' then
      object_id := (payload->>'id')::uuid;
      update public.wade_files set status='Processing' where id=object_id and user_id=actor and status='Uploading';
      if not found then raise exception using errcode='PT409', message='The upload reservation expired.'; end if;
    when 'file_index' then
      object_id := (payload->>'id')::uuid;
      chunk_pages := (payload->>'pages')::integer;
      if not exists (select 1 from public.wade_files where id=object_id and user_id=actor and status in ('Processing','Failed','Ready')) then
        raise exception using errcode='PT404', message='PDF unavailable.';
      end if;
      if chunk_pages not between 1 and 100 or jsonb_array_length(payload->'chunks') not between 1 and 180
        or length((payload->'chunks')::text) > 200000
        or exists (select 1 from jsonb_to_recordset(payload->'chunks') as x(page integer, body text) where page not between 1 and chunk_pages) then
        raise exception using errcode='PT400', message='Extracted PDF text exceeds the processing limit.';
      end if;
      if (select coalesce(sum(octet_length(c.body)),0) from public.wade_chunks c where c.file_id<>object_id)
        + octet_length((payload->'chunks')::text) > 62914560 then
        raise exception using errcode='PT409', message='WADE has reached its shared text index limit.';
      end if;
      delete from public.wade_chunks where file_id=object_id;
      insert into public.wade_chunks(file_id,page,body)
        select object_id,x.page,x.body from jsonb_to_recordset(payload->'chunks') as x(page integer, body text);
      update public.wade_files set status='Ready', pages=chunk_pages, error=null where id=object_id returning replaces into replaced;
      if replaced is not null then delete from public.wade_files where id=replaced and user_id=actor; end if;
    when 'file_failed' then
      update public.wade_files set status='Failed', error=left(payload->>'error', 200)
        where id=(payload->>'id')::uuid and user_id=actor and status='Processing';
    when 'file_delete' then
      delete from public.wade_files where id=(payload->>'id')::uuid and user_id=actor;
    when 'subject_delete' then
      delete from public.wade_subjects where id=(payload->>'id')::uuid and user_id=actor;
    when 'workspace_clear' then
      delete from public.wade_subjects where user_id=actor;
      delete from public.wade_preferences where user_id=actor;
    when 'reserve_model' then
      funding := payload->>'funding';
      day_start := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
      if funding not in ('personal', 'shared') or (funding='shared' and not cfg.shared_open) then
        raise exception using errcode='PT403', message='Shared model access is closed.';
      end if;
      if funding='shared' and (
        (select count(*) from public.wade_requests r where r.user_id=actor and r.funding='shared' and r.created_at>=day_start) >= cfg.account_daily
        or (select count(*) from public.wade_requests r where r.funding='shared' and r.created_at>=day_start) >= cfg.global_daily
      ) then raise exception using errcode='PT429', message='The shared model has reached its daily limit.'; end if;
      select model into current_model from public.wade_connections where scope=case when funding='shared' then 'shared' else actor::text end;
      if current_model is null or current_model<>payload->>'model' then
        raise exception using errcode='PT409', message='Model configuration changed. Refresh before sending.';
      end if;
      insert into public.wade_requests(user_id,funding,requested_model)
        values(actor,funding,current_model) returning id into object_id;
    when 'save_turn' then
      subject := (payload->>'subjectId')::uuid;
      chat := (payload->>'chatId')::uuid;
      if chat is null then
        if (select count(*) from public.wade_chats where user_id=actor) >= 50 then
          raise exception using errcode='PT409', message='Delete a conversation before starting another.';
        end if;
        insert into public.wade_chats(user_id,subject_id,title)
          values(actor,subject,left(payload->>'question',90)) returning id into chat;
      elsif not exists (select 1 from public.wade_chats where id=chat and user_id=actor and subject_id=subject) then
        raise exception using errcode='PT404', message='Conversation unavailable.';
      end if;
      if (select count(*) from public.wade_turns where chat_id=chat) >= 40 then
        raise exception using errcode='PT409', message='Start a new conversation to continue.';
      end if;
      if (select coalesce(sum(answer_bytes),0) from public.wade_turns) + octet_length((payload->'answer')::text) > 83886080 then
        raise exception using errcode='PT409', message='WADE has reached its shared conversation storage limit.';
      end if;
      insert into public.wade_turns(chat_id,question,model,funding,answer)
        values(chat,payload->>'question',payload->>'model',payload->>'funding',payload->'answer') returning id into object_id;
      update public.wade_chats set updated_at=now() where id=chat;
      result := jsonb_build_object('chatId',chat,'turnId',object_id);
    else raise exception 'Invalid workspace operation';
  end case;
  return coalesce(result,jsonb_build_object('id',object_id));
end;
$$;

create function public.wade_retrieve(actor uuid, subject uuid, question text)
returns table(id uuid, file_id uuid, page integer, body text, name text)
language sql stable set search_path = '' as $$
  select c.id,c.file_id,c.page,c.body,f.name from public.wade_chunks c
  join public.wade_files f on f.id=c.file_id
  cross join lateral (select websearch_to_tsquery('simple',question) as q) t
  where f.user_id=actor and f.subject_id=subject and f.status='Ready' and c.search @@ t.q
  order by ts_rank(c.search,t.q) desc, c.id limit 7
$$;

do $$
declare name text;
begin
  foreach name in array array['wade_settings','wade_admins','wade_preferences','wade_subjects','wade_files','wade_chunks','wade_chats','wade_turns','wade_connections','wade_requests','wade_object_cleanup','wade_owner_bootstrap'] loop
    execute format('alter table public.%I enable row level security',name);
    execute format('revoke all on public.%I from public,anon,authenticated',name);
    execute format('grant select,insert,update,delete on public.%I to service_role',name);
  end loop;
end $$;
revoke execute on function public.wade_queue_cleanup(), public.wade_claim_owner(uuid),
  public.wade_account_history(uuid, integer), public.wade_key(uuid,text,text,text,text),
  public.wade_write(uuid,text,jsonb), public.wade_retrieve(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.wade_claim_owner(uuid), public.wade_account_history(uuid,integer),
  public.wade_key(uuid,text,text,text,text), public.wade_write(uuid,text,jsonb),
  public.wade_retrieve(uuid,uuid,text) to service_role;
