create extension if not exists vector with schema extensions;

alter table public.wade_settings
  add column rag_enabled boolean not null default false,
  add column rag_account_daily_bytes integer not null default 600000 check (rag_account_daily_bytes >= 520000),
  add column rag_global_daily_bytes integer not null default 6000000 check (rag_global_daily_bytes >= rag_account_daily_bytes);

alter table public.wade_files add column rag_model text;
alter table public.wade_chunks add column embedding extensions.vector(512);

create table public.wade_index_jobs (
  file_id uuid primary key references public.wade_files on delete cascade,
  available_at timestamptz not null default now(),
  attempts integer not null default 0,
  lease uuid,
  finished boolean not null default false
);
create index wade_index_jobs_available on public.wade_index_jobs(available_at, file_id) where not finished;

-- Keep a separate ledger for owner-funded embeddings. Generation retains its existing funding and limits.
create table public.wade_embedding_usage (
  day date not null,
  user_id uuid not null references auth.users on delete cascade,
  input_bytes integer not null check (input_bytes > 0),
  primary key (day, user_id)
);
create table public.wade_embedding_totals (
  day date primary key,
  input_bytes integer not null check (input_bytes > 0)
);

create function public.wade_enqueue_uploaded() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'Uploading' and new.status = 'Processing' and
    (select rag_enabled from public.wade_settings where id) then
    insert into public.wade_index_jobs(file_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger wade_index_after_upload after update of status on public.wade_files
for each row execute function public.wade_enqueue_uploaded();

create function public.wade_retry_index(actor uuid, file uuid) returns void
language plpgsql set search_path = '' as $$
declare current_status text;
begin
  if not (select rag_enabled from public.wade_settings where id) then
    raise exception using errcode = 'PT409', message = 'Refresh the workspace before processing this PDF.';
  end if;
  select status into current_status from public.wade_files
    where id = file and user_id = actor for update;
  if not found or current_status = 'Uploading' then
    raise exception using errcode = 'PT404', message = 'PDF unavailable.';
  end if;
  -- Cached clients may submit extracted pages after the worker completes.
  if current_status = 'Ready' then return; end if;
  insert into public.wade_index_jobs(file_id) values (file)
    on conflict (file_id) do update set available_at = now(), attempts = 0, lease = null, finished = false
    where wade_index_jobs.finished;
  update public.wade_files set status = 'Processing', error = null
    where id = file and status = 'Failed';
end;
$$;

create function public.wade_claim_index()
returns table(file_id uuid, user_id uuid, bytes integer, lease uuid, attempts integer)
language plpgsql set search_path = '' as $$
begin
  if not (select rag_enabled from public.wade_settings where id) then return; end if;

  -- Enqueue pre-migration files in small batches. Prefer uploads over backfill.
  insert into public.wade_index_jobs(file_id, available_at)
    select f.id, now() from public.wade_files f
    where f.status in ('Ready', 'Processing') and f.rag_model is null
      and not exists (select 1 from public.wade_index_jobs j where j.file_id = f.id)
    order by f.created_at, f.id limit 10
    on conflict do nothing;

  return query
    with next_job as (
      select j.file_id from public.wade_index_jobs j
      join public.wade_files f on f.id = j.file_id
      where not j.finished and j.available_at <= now()
      order by (f.status = 'Ready'), j.available_at, j.file_id
      limit 1 for update of j skip locked
    ), claimed as (
      update public.wade_index_jobs j
      set lease = gen_random_uuid(), attempts = j.attempts + 1, available_at = now() + interval '3 minutes'
      from next_job n where j.file_id = n.file_id
      returning j.file_id, j.lease, j.attempts
    )
    select f.id, f.user_id, f.bytes, c.lease, c.attempts
    from claimed c join public.wade_files f on f.id = c.file_id;
end;
$$;

create function public.wade_finish_index(
  file uuid, claim uuid, page_count integer, passages jsonb, failure text default null,
  retry boolean default true, quota_wait boolean default false
) returns boolean
language plpgsql set search_path = '' as $$
declare
  cfg public.wade_settings;
  item public.wade_files;
  job public.wade_index_jobs;
begin
  select * into cfg from public.wade_settings where id for update;
  if not cfg.rag_enabled then return false; end if;
  select * into item from public.wade_files where id = file for update;
  if not found then return false; end if;
  select * into job from public.wade_index_jobs where file_id = file for update;
  if not found or claim is null or job.lease is distinct from claim or job.available_at <= now() or job.finished then return false; end if;

  if failure is not null then
    if quota_wait then
      update public.wade_index_jobs
      set lease = null, attempts = attempts - 1,
          available_at = (date_trunc('day', now() at time zone 'UTC') + interval '1 day') at time zone 'UTC'
      where file_id = file;
    elsif retry and job.attempts < 3 then
      update public.wade_index_jobs
      set lease = null, available_at = now() + job.attempts * interval '1 minute'
      where file_id = file;
    else
      update public.wade_index_jobs set finished = true, lease = null where file_id = file;
      update public.wade_files set status = 'Failed', error = left(failure, 200)
        where id = file and status <> 'Ready';
    end if;
    return true;
  end if;

  if item.status not in ('Ready', 'Processing') or page_count is null or page_count not between 1 and 100
    or passages is null or jsonb_array_length(passages) not between 1 and 180
    or exists (
      select 1 from jsonb_to_recordset(passages) as p(page integer, body text, embedding extensions.vector(512))
      where p.page is null or p.page not between 1 and page_count or p.body is null
        or char_length(p.body) not between 1 and 1800 or p.embedding is null
        or extensions.vector_norm(p.embedding) = 0
    ) then
    raise exception using errcode = 'PT400', message = 'Extracted PDF text exceeds the processing limit.';
  end if;

  if (select coalesce(sum(octet_length(body)), 0) from public.wade_chunks where file_id <> file)
    + (select sum(octet_length(p.body)) from jsonb_to_recordset(passages) as p(body text)) > 62914560
    or (select count(*) from public.wade_chunks where file_id <> file and embedding is not null)
      + jsonb_array_length(passages) > 25000 then
    raise exception using errcode = 'PT409', message = 'WADE has reached its shared index capacity.';
  end if;

  delete from public.wade_chunks where file_id = file;
  insert into public.wade_chunks(file_id, page, body, embedding)
    select file, p.page, p.body, p.embedding
    from jsonb_to_recordset(passages) as p(page integer, body text, embedding extensions.vector(512));
  update public.wade_files set status = 'Ready', pages = page_count, error = null, rag_model = 'text-embedding-3-small:512'
    where id = file;
  update public.wade_index_jobs set finished = true, lease = null where file_id = file;
  if item.replaces is not null then
    delete from public.wade_files where id = item.replaces and user_id = item.user_id and subject_id = item.subject_id;
  end if;
  return true;
end;
$$;

create function public.wade_reserve_embedding(actor uuid, bytes integer) returns void
language plpgsql set search_path = '' as $$
declare
  utc_day date := (now() at time zone 'UTC')::date;
  cfg public.wade_settings;
begin
  select * into cfg from public.wade_settings where id for update;
  if not cfg.rag_enabled then
    raise exception using errcode = 'PT503', message = 'Hybrid indexing is unavailable.';
  end if;
  if bytes is null or bytes not between 1 and 520000 then
    raise exception using errcode = 'PT400', message = 'Embedding input exceeds the processing limit.';
  end if;
  if coalesce((select input_bytes from public.wade_embedding_usage where day = utc_day and user_id = actor), 0)
      + bytes > cfg.rag_account_daily_bytes
    or coalesce((select input_bytes from public.wade_embedding_totals where day = utc_day), 0)
      + bytes > cfg.rag_global_daily_bytes then
    raise exception using errcode = 'PT429', message = 'The daily embedding limit was reached.';
  end if;
  delete from public.wade_embedding_usage where day < utc_day - 30;
  delete from public.wade_embedding_totals where day < utc_day - 30;
  insert into public.wade_embedding_usage values (utc_day, actor, bytes)
    on conflict (day, user_id) do update set input_bytes = wade_embedding_usage.input_bytes + excluded.input_bytes;
  insert into public.wade_embedding_totals values (utc_day, bytes)
    on conflict (day) do update set input_bytes = wade_embedding_totals.input_bytes + excluded.input_bytes;
end;
$$;

create function public.wade_retrieve_hybrid(
  actor uuid, subject uuid, question text, query_embedding extensions.vector(512), fallback_question text default ''
)
returns table(id uuid, file_id uuid, page integer, body text, name text)
language sql stable set search_path = '' as $$
  with vault_chunks as materialized (
    select c.id, c.file_id, c.page, c.body, c.search, c.embedding, f.rag_model, f.name
    from public.wade_files f join public.wade_chunks c on c.file_id = f.id
    where f.user_id = actor and f.subject_id = subject and f.status = 'Ready'
  ), keyword as (
    select c.id, row_number() over (order by ts_rank(c.search, q.terms) desc, c.id) as rank
    from vault_chunks c cross join lateral (select websearch_to_tsquery('simple', question) as terms) q
    where c.search @@ q.terms order by rank limit 20
  ), keyword_fallback as (
    select c.id, row_number() over (order by ts_rank(c.search, q.terms) desc, c.id) as rank
    from vault_chunks c cross join lateral (select websearch_to_tsquery('simple', fallback_question) as terms) q
    where not exists (select 1 from keyword) and c.search @@ q.terms order by rank limit 20
  ), semantic as (
    select c.id, row_number() over (order by c.embedding operator(extensions.<=>) query_embedding, c.id) as rank
    from vault_chunks c
    where c.rag_model = 'text-embedding-3-small:512' and c.embedding operator(extensions.<=>) query_embedding <= 0.65
    order by rank limit 20
  ), scores as (
    select id, sum(1.0 / (60 + rank)) as score
    from (select * from keyword union all select * from keyword_fallback union all select * from semantic) ranks group by id
  )
  select c.id, c.file_id, c.page, c.body, c.name
  from scores s join vault_chunks c on c.id = s.id
  order by s.score desc, c.id limit 7
$$;

-- The legacy RPC inserts text without vectors. Its whole transaction must roll back
-- if an old Edge instance is still processing requests when the mode changes.
create function public.wade_guard_browser_index() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.embedding is null then
    if (select rag_enabled from public.wade_settings where id) then
      raise exception using errcode = 'PT409', message = 'This PDF is processed by the WADE server.';
    end if;
    update public.wade_files set rag_model = null where id = new.file_id and rag_model is not null;
    if found then delete from public.wade_index_jobs where file_id = new.file_id; end if;
  end if;
  return new;
end;
$$;

-- Only the existing service-role boundary and the worker can access these objects.
alter table public.wade_index_jobs enable row level security;
alter table public.wade_embedding_usage enable row level security;
alter table public.wade_embedding_totals enable row level security;
revoke all on public.wade_index_jobs, public.wade_embedding_usage, public.wade_embedding_totals from public, anon, authenticated;
grant select, insert, update, delete on public.wade_index_jobs, public.wade_embedding_usage, public.wade_embedding_totals to service_role;
revoke execute on function public.wade_enqueue_uploaded(), public.wade_guard_browser_index(),
  public.wade_retry_index(uuid, uuid), public.wade_claim_index(), public.wade_finish_index(uuid, uuid, integer, jsonb, text, boolean, boolean),
  public.wade_reserve_embedding(uuid, integer), public.wade_retrieve_hybrid(uuid, uuid, text, extensions.vector, text)
  from public, anon, authenticated;
grant execute on function public.wade_retry_index(uuid, uuid), public.wade_claim_index(),
  public.wade_finish_index(uuid, uuid, integer, jsonb, text, boolean, boolean), public.wade_reserve_embedding(uuid, integer),
  public.wade_retrieve_hybrid(uuid, uuid, text, extensions.vector, text) to service_role;

create trigger wade_guard_browser_index before insert on public.wade_chunks
for each row execute function public.wade_guard_browser_index();
