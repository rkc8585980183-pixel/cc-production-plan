-- Bakery Distribution-to-PO Automation Schema (Supabase PostgreSQL)
create extension if not exists pgcrypto;

-- 1. Departments (Admin can add/rename anytime)
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  created_at timestamptz default now()
);

-- Seed default departments
insert into public.departments (name) values
  ('Bakery'),
  ('Classic'),
  ('Dessert')
on conflict (name) do nothing;

-- 2. Profiles (Role-based access + allowed tabs)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'planner' check (role in ('super_admin', 'admin', 'planner', 'viewer')),
  department_id uuid references public.departments(id) on delete set null,
  allowed_tabs text[] default array['dashboard','import','export','catalog','hampers','history'],
  created_at timestamptz default now()
);

-- Auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, email, full_name, role, allowed_tabs)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    'planner',
    array['dashboard','import','export','catalog','hampers','history']
  );
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3. Master Item Catalog
create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  department_id uuid references public.departments(id) on delete set null,
  category text not null,
  unit text not null default 'Piece',
  is_dispatch boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz default now()
);

-- 4. Hamper / Combo Expansion Rules
create table if not exists public.hamper_rules (
  id uuid primary key default gen_random_uuid(),
  parent_item_id uuid not null references public.items(id) on delete cascade,
  component_item_id uuid not null references public.items(id) on delete cascade,
  qty_per_hamper numeric not null default 1 check (qty_per_hamper > 0),
  keep_parent_in_po boolean not null default false,
  created_at timestamptz default now(),
  unique(parent_item_id, component_item_id)
);

-- 5. Daily Runs (Version Lock)
create table if not exists public.daily_runs (
  id uuid primary key default gen_random_uuid(),
  run_date date not null unique,
  status text not null default 'draft' check (status in ('draft', 'finalized')),
  raw_row_sum numeric not null default 0,
  dispatch_removed_qty numeric not null default 0,
  hamper_expanded_qty numeric not null default 0,
  hamper_added_qty numeric not null default 0,
  net_po_qty numeric not null default 0,
  is_balanced boolean not null default false,
  created_by text,
  locked_by text,
  locked_at timestamptz,
  created_at timestamptz default now()
);

-- 6. Daily Run Line Items
create table if not exists public.daily_run_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.daily_runs(id) on delete cascade,
  item_name text not null,
  department_name text not null,
  category text not null,
  unit text not null default 'Piece',
  source_qty numeric not null default 0,
  added_hamper_qty numeric not null default 0,
  final_po_qty numeric not null default 0,
  line_type text not null check (line_type in ('po', 'dispatch_removed', 'hamper_expanded'))
);

-- 7. Audit Logs
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references public.daily_runs(id) on delete set null,
  action text not null,
  actor_email text,
  details text,
  created_at timestamptz default now()
);

-- Row Level Security
alter table public.departments enable row level security;
alter table public.profiles enable row level security;
alter table public.items enable row level security;
alter table public.hamper_rules enable row level security;
alter table public.daily_runs enable row level security;
alter table public.daily_run_lines enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists "auth_read_departments" on public.departments;
drop policy if exists "auth_write_departments" on public.departments;
drop policy if exists "auth_read_profiles" on public.profiles;
drop policy if exists "auth_update_own_profile" on public.profiles;
drop policy if exists "auth_update_all_profiles" on public.profiles;
drop policy if exists "auth_all_items" on public.items;
drop policy if exists "auth_all_hamper_rules" on public.hamper_rules;
drop policy if exists "auth_all_daily_runs" on public.daily_runs;
drop policy if exists "auth_all_daily_run_lines" on public.daily_run_lines;
drop policy if exists "auth_all_audit_logs" on public.audit_logs;

create policy "auth_read_departments" on public.departments for select to authenticated using (true);
create policy "auth_write_departments" on public.departments for all to authenticated using (true) with check (true);
create policy "auth_read_profiles" on public.profiles for select to authenticated using (true);
create policy "auth_update_all_profiles" on public.profiles for update to authenticated using (true) with check (true);
create policy "auth_all_items" on public.items for all to authenticated using (true) with check (true);
create policy "auth_all_hamper_rules" on public.hamper_rules for all to authenticated using (true) with check (true);
create policy "auth_all_daily_runs" on public.daily_runs for all to authenticated using (true) with check (true);
create policy "auth_all_daily_run_lines" on public.daily_run_lines for all to authenticated using (true) with check (true);
create policy "auth_all_audit_logs" on public.audit_logs for all to authenticated using (true) with check (true);

-- 24-Hour PO Snapshot Vault (saves every upload, reset/delete, move, finalize & rollback for 24 hours)
create table if not exists public.po_snapshots (
  id uuid primary key default gen_random_uuid(),
  run_date date not null,
  action text not null,
  actor_email text not null,
  actor_role text not null default 'planner',
  note text,
  raw_row_sum numeric not null default 0,
  dispatch_qty numeric not null default 0,
  net_po_qty numeric not null default 0,
  is_balanced boolean not null default true,
  raw_rows jsonb not null default '[]'::jsonb,
  temp_mappings jsonb not null default '{}'::jsonb,
  dispatch_overrides jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create index if not exists idx_po_snapshots_expires_at on public.po_snapshots (expires_at desc);

alter table public.po_snapshots enable row level security;
drop policy if exists "auth_all_po_snapshots" on public.po_snapshots;
create policy "auth_all_po_snapshots" on public.po_snapshots for all to authenticated using (true) with check (true);
