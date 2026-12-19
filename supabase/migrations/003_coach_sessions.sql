-- Project JARVIS V3.0 Communication & Interview Coach
-- Run this in your Supabase Dashboard -> SQL Editor

create table if not exists public.coach_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('interview', 'tech_explain', 'fluency', 'public_speaking')),
  language text not null default 'english' check (language in ('english', 'hindi', 'hinglish')),
  topic text not null,
  status text not null default 'active' check (status in ('active', 'completed')),
  transcript jsonb not null default '[]'::jsonb,
  feedback jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_coach_sessions_user_created
  on public.coach_sessions(user_id, created_at desc);

alter table public.coach_sessions enable row level security;

create policy "Users can manage their own coach sessions"
  on public.coach_sessions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
