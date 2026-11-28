-- Keep signed-in users' saved reports in sync across browsers and devices.
create table if not exists public.saved_reports (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

create index if not exists saved_reports_item_id_idx
  on public.saved_reports (item_id);

alter table public.saved_reports enable row level security;

revoke all on table public.saved_reports from anon, authenticated;
grant select, insert, delete on table public.saved_reports to authenticated;

drop policy if exists "Users can read their saved reports" on public.saved_reports;
create policy "Users can read their saved reports"
  on public.saved_reports for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users can save active reports" on public.saved_reports;
create policy "Users can save active reports"
  on public.saved_reports for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.items i
      where i.id = saved_reports.item_id
        and i.status = 'active'
    )
  );

drop policy if exists "Users can remove their saved reports" on public.saved_reports;
create policy "Users can remove their saved reports"
  on public.saved_reports for delete
  to authenticated
  using (user_id = (select auth.uid()));
