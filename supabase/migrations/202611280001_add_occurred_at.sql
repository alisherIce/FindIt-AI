-- Store when the item was actually lost or found, separately from when it was submitted.
alter table public.items
  add column if not exists occurred_at timestamptz;

update public.items
set occurred_at = created_at
where occurred_at is null;

alter table public.items
  alter column occurred_at set default now(),
  alter column occurred_at set not null;

create index if not exists items_active_occurred_at_idx
  on public.items (occurred_at desc)
  where status = 'active';
