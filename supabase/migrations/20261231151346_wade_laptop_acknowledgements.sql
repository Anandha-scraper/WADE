create table public.wade_laptop_acknowledgements (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null check (version ~ '^laptop-inference-v[1-9][0-9]{0,8}$'),
  acknowledged_at timestamptz not null default now(),
  primary key (user_id, version)
);

alter table public.wade_laptop_acknowledgements enable row level security;
revoke all on public.wade_laptop_acknowledgements from public, anon, authenticated, service_role;
grant select, insert on public.wade_laptop_acknowledgements to service_role;
