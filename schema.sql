-- FactoryOps AI v1.0 schema. Run in Supabase SQL Editor as project owner.
create extension if not exists pgcrypto;
create table if not exists public.companies (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(name) between 2 and 120),
 created_at timestamptz not null default now()
);
create table if not exists public.company_members (
 company_id uuid not null references public.companies(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null default 'admin' check (role in ('admin','manager','operator','viewer')),
 created_at timestamptz not null default now(),
 primary key(company_id,user_id)
);
create table if not exists public.records (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 module text not null check (module in ('bom','production','quality','cost','inventory','suppliers','maintenance','actions','risks')),
 title text not null check (char_length(title) between 1 and 240),
 status text not null default 'Open',
 record_date date not null default current_date,
 value numeric not null default 0,
 notes text not null default '',
 details jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
-- Keep cloud storage aligned with every data-bearing module in App.tsx.
-- AI Assistant, Dashboard and Settings are views/tools, not record modules.
alter table public.records drop constraint if exists records_module_check;
alter table public.records add constraint records_module_check
 check (module in ('bom','production','quality','cost','inventory','suppliers','maintenance','actions','risks'));
create index if not exists records_company_module_date_idx on public.records(company_id,module,record_date desc);
create index if not exists members_user_idx on public.company_members(user_id);

-- Keep modification timestamps reliable for cloud records.
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path=public
as $$ begin new.updated_at=now(); return new; end $$;
drop trigger if exists records_set_updated_at on public.records;
create trigger records_set_updated_at before update on public.records
for each row execute function public.set_updated_at();
alter table public.companies enable row level security;
alter table public.company_members enable row level security;
alter table public.records enable row level security;
create or replace function public.is_company_member(cid uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.company_members m where m.company_id=cid and m.user_id=auth.uid()) $$;
create or replace function public.is_company_admin(cid uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.company_members m where m.company_id=cid and m.user_id=auth.uid() and m.role='admin') $$;
create or replace function public.create_company(company_name text)
returns uuid language plpgsql security definer set search_path=public
as $$ declare new_id uuid; begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 if char_length(trim(company_name))<2 or char_length(trim(company_name))>120 then raise exception 'Company name must be 2-120 characters'; end if;
 insert into public.companies(name) values(trim(company_name)) returning id into new_id;
 insert into public.company_members(company_id,user_id,role) values(new_id,auth.uid(),'admin');
 return new_id;
end $$;
-- Restrict helper RPCs to signed-in users; avoid default PUBLIC execution.
revoke all on function public.create_company(text) from public, anon;
revoke all on function public.is_company_member(uuid) from public, anon;
revoke all on function public.is_company_admin(uuid) from public, anon;
grant execute on function public.create_company(text) to authenticated;
grant execute on function public.is_company_member(uuid) to authenticated;
grant execute on function public.is_company_admin(uuid) to authenticated;
-- Policies are recreated so this schema can be safely re-applied to an existing project.
drop policy if exists "Members can view their companies" on public.companies;
drop policy if exists "Members can view memberships in their companies" on public.company_members;
drop policy if exists "Admins can add members" on public.company_members;
drop policy if exists "Members can read company records" on public.records;
drop policy if exists "Members can create company records" on public.records;
drop policy if exists "Members can update company records" on public.records;
-- Also remove the names used by the earlier deployed schema.
drop policy if exists "Operators and above can create company records" on public.records;
drop policy if exists "Operators and above can update company records" on public.records;
drop policy if exists "Admins and managers can delete records" on public.records;

create policy "Members can view their companies" on public.companies
 for select to authenticated using(public.is_company_member(id));

create policy "Members can view memberships in their companies" on public.company_members
 for select to authenticated using(public.is_company_member(company_id));

-- Membership invitations are not implemented in this MVP. Do not allow direct
-- client-side membership inserts or client-selected role assignment.
-- The create_company() security-definer function creates only the owner's admin membership.

create policy "Members can read company records" on public.records
 for select to authenticated using(public.is_company_member(company_id));

create policy "Operators and above can create company records" on public.records
 for insert to authenticated with check (
  exists(select 1 from public.company_members m
   where m.company_id=records.company_id and m.user_id=auth.uid()
   and m.role in ('admin','manager','operator'))
 );

create policy "Operators and above can update company records" on public.records
 for update to authenticated using (
  exists(select 1 from public.company_members m
   where m.company_id=records.company_id and m.user_id=auth.uid()
   and m.role in ('admin','manager','operator'))
 ) with check (
  exists(select 1 from public.company_members m
   where m.company_id=records.company_id and m.user_id=auth.uid()
   and m.role in ('admin','manager','operator'))
 );

create policy "Admins and managers can delete records" on public.records
 for delete to authenticated using (
  exists(select 1 from public.company_members m
   where m.company_id=records.company_id and m.user_id=auth.uid()
   and m.role in ('admin','manager'))
 );


-- Dedicated AX BOM synchronization tables.
-- The Excel workbook remains the source of truth; source_payload preserves every AX column.
create table if not exists public.bom_lines (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 line_key text not null,
 module text not null default '',
 bom text not null default '',
 part_number text not null default '',
 product_name text not null default '',
 product_group text not null default '',
 product_classification text not null default '',
 sub_product_group text not null default '',
 product_type text not null default '',
 unit text not null default '',
 production_status text not null default '',
 quantity numeric,
 exchange_rate numeric,
 production_line text not null default '',
 approval_status text not null default '',
 validation_status text not null default '',
 validation_date date,
 master_bom text not null default '',
 blocking_status text not null default '',
 price numeric,
 currency text not null default '',
 source_payload jsonb not null default '{}'::jsonb,
 source_hash text not null default '',
 is_active boolean not null default true,
 first_seen_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(company_id,line_key)
);
create index if not exists bom_lines_company_bom_idx on public.bom_lines(company_id,bom);
create index if not exists bom_lines_company_part_idx on public.bom_lines(company_id,part_number);
create index if not exists bom_lines_company_active_idx on public.bom_lines(company_id,is_active);
create index if not exists bom_lines_company_active_id_idx on public.bom_lines(company_id,is_active,id);
create table if not exists public.bom_sync_runs (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 source_name text not null default 'AX Power Query workbook',
 source_file_id text,
 source_modified_at timestamptz,
 started_at timestamptz not null default now(),
 completed_at timestamptz,
 status text not null default 'running' check(status in ('running','completed','failed','preview')),
 rows_read integer not null default 0,
 rows_added integer not null default 0,
 rows_updated integer not null default 0,
 rows_unchanged integer not null default 0,
 rows_missing integer not null default 0,
 error_message text not null default '',
 created_by uuid references auth.users(id)
);
create index if not exists bom_sync_runs_company_date_idx on public.bom_sync_runs(company_id,started_at desc);
alter table public.bom_lines enable row level security;
alter table public.bom_sync_runs enable row level security;
drop policy if exists "Members can read BOM lines" on public.bom_lines;
drop policy if exists "Operators can insert BOM lines" on public.bom_lines;
drop policy if exists "Operators can update BOM lines" on public.bom_lines;
drop policy if exists "Managers can delete BOM lines" on public.bom_lines;
drop policy if exists "Members can read BOM sync history" on public.bom_sync_runs;
drop policy if exists "Operators can create BOM sync runs" on public.bom_sync_runs;
drop policy if exists "Operators can update BOM sync runs" on public.bom_sync_runs;
create policy "Members can read BOM lines" on public.bom_lines
 for select to authenticated using(public.is_company_member(company_id));
create policy "Operators can insert BOM lines" on public.bom_lines
 for insert to authenticated with check(exists(select 1 from public.company_members m where m.company_id=bom_lines.company_id and m.user_id=auth.uid() and m.role in ('admin','manager','operator')));
create policy "Operators can update BOM lines" on public.bom_lines
 for update to authenticated using(exists(select 1 from public.company_members m where m.company_id=bom_lines.company_id and m.user_id=auth.uid() and m.role in ('admin','manager','operator')))
 with check(exists(select 1 from public.company_members m where m.company_id=bom_lines.company_id and m.user_id=auth.uid() and m.role in ('admin','manager','operator')));
create policy "Managers can delete BOM lines" on public.bom_lines
 for delete to authenticated using(exists(select 1 from public.company_members m where m.company_id=bom_lines.company_id and m.user_id=auth.uid() and m.role in ('admin','manager')));
create policy "Members can read BOM sync history" on public.bom_sync_runs
 for select to authenticated using(public.is_company_member(company_id));
create policy "Operators can create BOM sync runs" on public.bom_sync_runs
 for insert to authenticated with check(exists(select 1 from public.company_members m where m.company_id=bom_sync_runs.company_id and m.user_id=auth.uid() and m.role in ('admin','manager','operator')));
create policy "Operators can update BOM sync runs" on public.bom_sync_runs
 for update to authenticated using(exists(select 1 from public.company_members m where m.company_id=bom_sync_runs.company_id and m.user_id=auth.uid() and m.role in ('admin','manager','operator')))
 with check(exists(select 1 from public.company_members m where m.company_id=bom_sync_runs.company_id and m.user_id=auth.uid() and m.role in ('admin','manager','operator')));


-- High-volume monthly production usage imports. Keep full source rows for workbook parity.
create table if not exists public.usage_lines (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 line_key text not null,
 physical_date date,
 production_order text not null default '',
 item_number text not null default '',
 bom_reference text not null default '',
 quantity numeric not null default 0,
 fg numeric not null default 0,
 product_group text not null default '',
 production_line text not null default '',
 source_payload jsonb not null default '{}'::jsonb,
 source_hash text not null default '',
 imported_at timestamptz not null default now(),
 unique(company_id,line_key)
);
create index if not exists usage_lines_company_date_idx on public.usage_lines(company_id,physical_date);
create index if not exists usage_lines_company_id_idx on public.usage_lines(company_id,id);
create index if not exists usage_lines_company_bom_idx on public.usage_lines(company_id,bom_reference);
create index if not exists usage_lines_company_item_idx on public.usage_lines(company_id,item_number);
create index if not exists usage_lines_company_line_idx on public.usage_lines(company_id,production_line);
alter table public.usage_lines enable row level security;
drop policy if exists "Members can read usage lines" on public.usage_lines;
drop policy if exists "Operators can insert usage lines" on public.usage_lines;
drop policy if exists "Operators can update usage lines" on public.usage_lines;
drop policy if exists "Managers can delete usage lines" on public.usage_lines;
create policy "Members can read usage lines" on public.usage_lines
 for select to authenticated using(public.is_company_member(company_id));
create policy "Operators can insert usage lines" on public.usage_lines
 for insert to authenticated with check(exists(select 1 from public.company_members m where m.company_id=usage_lines.company_id and m.user_id=auth.uid() and m.role in ('admin','manager','operator')));
create policy "Operators can update usage lines" on public.usage_lines
 for update to authenticated using(exists(select 1 from public.company_members m where m.company_id=usage_lines.company_id and m.user_id=auth.uid() and m.role in ('admin','manager','operator')))
 with check(exists(select 1 from public.company_members m where m.company_id=usage_lines.company_id and m.user_id=auth.uid() and m.role in ('admin','manager','operator')));
create policy "Managers can delete usage lines" on public.usage_lines
 for delete to authenticated using(exists(select 1 from public.company_members m where m.company_id=usage_lines.company_id and m.user_id=auth.uid() and m.role in ('admin','manager')));
