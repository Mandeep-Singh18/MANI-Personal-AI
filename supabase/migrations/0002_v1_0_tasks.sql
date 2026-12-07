-- Project JARVIS V1.0 Tasks (Attention Manager - Top 3 Daily Priorities)
-- Run this in your Supabase Dashboard -> SQL Editor

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  is_top_three boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'done')),
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tasks_user_priority
  on public.tasks(user_id, is_top_three desc, status asc, created_at desc);

alter table public.tasks enable row level security;

create policy "Users can manage their own tasks"
  on public.tasks for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
