-- Document Filing (manual MVP).
-- Cloud stores configuration, device registrations, job status and document
-- metadata only. Scan bytes, OCR text and absolute local paths stay on the
-- user's Mac with the filing agent. All rows are scoped by organisation.

create table if not exists public.filing_settings (
  org_id uuid primary key references public.organisations(id) on delete cascade,
  low_confidence_threshold numeric(3,2) not null default 0.75 check (low_confidence_threshold between 0.30 and 0.99),
  practice_label text not null default 'Practice',
  private_label text not null default 'Personal',
  ollama_model text,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

create table if not exists public.filing_document_types (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  code text not null check (code ~ '^[a-z][a-z0-9_]{1,47}$'),
  label text not null,
  category text not null default 'General',
  allowed_streams text[] not null check (allowed_streams <@ array['client','practice','private']::text[] and cardinality(allowed_streams) > 0),
  date_rule text not null default 'issue_date'
    check (date_rule in ('issue_date','period','period_end','received_date','due_date','payment_date')),
  filename_template text not null default '{date} - {party} - {type} - {ref}',
  destination_area text not null,
  aliases text[] not null default '{}',
  enabled boolean not null default true,
  sort_order integer not null default 0,
  is_seed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, code)
);
create index if not exists filing_document_types_org_order_idx on public.filing_document_types (org_id, sort_order);

create table if not exists public.filing_client_aliases (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  folder_name text not null,
  aliases text[] not null default '{}',
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, folder_name)
);

create table if not exists public.filing_devices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  name text not null default 'Mac filing agent',
  status text not null default 'pending' check (status in ('pending','active','revoked')),
  paired_by uuid not null references auth.users(id),
  pairing_code_hash text,
  pairing_expires_at timestamptz,
  credential_hash text,
  credential_rotated_at timestamptz,
  agent_version text,
  last_seen_at timestamptz,
  ollama_status jsonb not null default '{}'::jsonb,
  roots jsonb not null default '[]'::jsonb,
  client_folders text[] not null default '{}',
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists filing_devices_org_idx on public.filing_devices (org_id, status);
create unique index if not exists filing_devices_pairing_code_idx on public.filing_devices (pairing_code_hash) where pairing_code_hash is not null;
create unique index if not exists filing_devices_credential_idx on public.filing_devices (credential_hash) where credential_hash is not null;

create table if not exists public.filing_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  device_id uuid not null references public.filing_devices(id) on delete cascade,
  kind text not null check (kind in ('check_folders','open_source')),
  mode text not null default 'manual' check (mode in ('manual','background')),
  item_id uuid,
  status text not null default 'queued' check (status in ('queued','claimed','completed','failed','cancelled')),
  requested_by uuid references auth.users(id),
  error_code text,
  found_count integer,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  completed_at timestamptz
);
create index if not exists filing_jobs_device_status_idx on public.filing_jobs (device_id, status, created_at);

create table if not exists public.filing_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organisations(id) on delete cascade,
  device_id uuid not null references public.filing_devices(id) on delete cascade,
  job_id uuid references public.filing_jobs(id) on delete set null,
  owner_user_id uuid not null references auth.users(id),
  stream text not null check (stream in ('client','practice','private')),
  source_name text not null,
  source_size bigint,
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  scan_date date,
  extraction jsonb not null default '{}'::jsonb,
  document_type_code text,
  client_folder text,
  linked_client text,
  doc_date date,
  doc_date_end date,
  date_source text,
  reference text,
  destination_key text,
  destination_area text,
  proposed_filename text,
  final_filename text,
  confidence numeric(4,3) not null default 0,
  flags text[] not null default '{}',
  status text not null default 'needs_review'
    check (status in ('needs_review','approved','moved','synced','skipped','failed')),
  approval_id uuid unique,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  outcome_code text,
  moved_at timestamptz,
  sync_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists filing_items_org_status_idx on public.filing_items (org_id, status, created_at desc);
create unique index if not exists filing_items_open_source_idx
  on public.filing_items (device_id, stream, source_name, content_sha256)
  where status in ('needs_review','approved','failed');

create table if not exists public.filing_audit_events (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organisations(id) on delete cascade,
  item_id uuid references public.filing_items(id) on delete set null,
  device_id uuid references public.filing_devices(id) on delete set null,
  actor_user_id uuid references auth.users(id),
  action text not null,
  stream text,
  prior_filename text,
  final_filename text,
  destination_key text,
  outcome text,
  created_at timestamptz not null default now()
);
create index if not exists filing_audit_events_org_idx on public.filing_audit_events (org_id, created_at desc);

-- Membership helpers (security definer so policies can read profiles safely).
create or replace function public.filing_is_member(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid() and p.org_id = p_org and coalesce(p.is_active, true)
  );
$$;

create or replace function public.filing_is_admin(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid() and p.org_id = p_org and coalesce(p.is_active, true)
      and p.role in ('owner','admin')
  );
$$;

revoke all on function public.filing_is_member(uuid) from public;
revoke all on function public.filing_is_admin(uuid) from public;
grant execute on function public.filing_is_member(uuid) to authenticated;
grant execute on function public.filing_is_admin(uuid) to authenticated;

alter table public.filing_settings enable row level security;
alter table public.filing_document_types enable row level security;
alter table public.filing_client_aliases enable row level security;
alter table public.filing_devices enable row level security;
alter table public.filing_jobs enable row level security;
alter table public.filing_items enable row level security;
alter table public.filing_audit_events enable row level security;

-- Configuration: members read, owners/admins write.
drop policy if exists "filing settings member read" on public.filing_settings;
create policy "filing settings member read" on public.filing_settings for select using (public.filing_is_member(org_id));
drop policy if exists "filing settings admin write" on public.filing_settings;
create policy "filing settings admin write" on public.filing_settings for all
  using (public.filing_is_admin(org_id)) with check (public.filing_is_admin(org_id));

drop policy if exists "filing types member read" on public.filing_document_types;
create policy "filing types member read" on public.filing_document_types for select using (public.filing_is_member(org_id));
drop policy if exists "filing types admin write" on public.filing_document_types;
create policy "filing types admin write" on public.filing_document_types for all
  using (public.filing_is_admin(org_id)) with check (public.filing_is_admin(org_id));

drop policy if exists "filing aliases member read" on public.filing_client_aliases;
create policy "filing aliases member read" on public.filing_client_aliases for select using (public.filing_is_member(org_id));
drop policy if exists "filing aliases admin write" on public.filing_client_aliases;
create policy "filing aliases admin write" on public.filing_client_aliases for all
  using (public.filing_is_admin(org_id)) with check (public.filing_is_admin(org_id));

-- Devices, jobs, items and audit: read-only to members (private-stream items
-- only to their owner). All writes go through the API, which validates the
-- user, organisation, role and device credential on every request.
drop policy if exists "filing devices member read" on public.filing_devices;
create policy "filing devices member read" on public.filing_devices for select using (public.filing_is_member(org_id));
drop policy if exists "filing jobs member read" on public.filing_jobs;
create policy "filing jobs member read" on public.filing_jobs for select using (public.filing_is_member(org_id));
drop policy if exists "filing items member read" on public.filing_items;
create policy "filing items member read" on public.filing_items for select
  using (public.filing_is_member(org_id) and (stream <> 'private' or owner_user_id = auth.uid()));
drop policy if exists "filing audit member read" on public.filing_audit_events;
create policy "filing audit member read" on public.filing_audit_events for select using (public.filing_is_member(org_id));

-- Never expose credential or pairing hashes through PostgREST to end users:
-- a table-level grant would override column revokes, so grant columns explicitly.
revoke all on public.filing_devices from anon, authenticated;
grant select (id, org_id, name, status, paired_by, pairing_expires_at, credential_rotated_at, agent_version,
  last_seen_at, ollama_status, roots, client_folders, created_at, revoked_at)
  on public.filing_devices to authenticated;
revoke all on public.filing_items, public.filing_jobs, public.filing_audit_events from anon;

create or replace function public.filing_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists filing_document_types_touch on public.filing_document_types;
create trigger filing_document_types_touch before update on public.filing_document_types
  for each row execute function public.filing_touch_updated_at();
drop trigger if exists filing_client_aliases_touch on public.filing_client_aliases;
create trigger filing_client_aliases_touch before update on public.filing_client_aliases
  for each row execute function public.filing_touch_updated_at();
drop trigger if exists filing_items_touch on public.filing_items;
create trigger filing_items_touch before update on public.filing_items
  for each row execute function public.filing_touch_updated_at();
