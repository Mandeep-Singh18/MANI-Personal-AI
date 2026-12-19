-- Project JARVIS V2.0 Structured Learning Agent
-- Run this in your Supabase Dashboard -> SQL Editor

create table if not exists public.learning_topics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  topic text not null,
  stage text not null default 'teaching' check (stage in ('teaching', 'testing', 'completed')),
  curriculum jsonb not null default '[]'::jsonb,
  current_step integer not null default 0,
  weak_areas jsonb not null default '[]'::jsonb,
  sources jsonb not null default '[]'::jsonb,
  next_review_at timestamptz not null default (now() + interval '1 day'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_learning_topics_user_review
  on public.learning_topics(user_id, next_review_at);

alter table public.learning_topics enable row level security;

create policy "Users can manage their own learning topics"
  on public.learning_topics for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
