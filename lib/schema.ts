// Database schema. Runs on every cold start; every statement is idempotent.
export const SCHEMA = `
create table if not exists clients (
  id          text primary key,
  name        text not null,
  domain      text not null default '',
  snippet_key text not null unique,
  created_at  timestamptz not null default now()
);

create table if not exists experiments (
  id          text primary key,
  client_id   text not null references clients(id) on delete cascade,
  name        text not null,
  type        text not null default 'ab',          -- ab | split_url | aa
  status      text not null default 'draft',       -- draft | running | paused | finished
  url_pattern text not null default '',
  url_match   text not null default 'contains',    -- contains | exact | starts_with | regex
  device      text not null default 'all',         -- all | desktop | mobile
  traffic     integer not null default 100,        -- % of matching visitors that enter the test
  hypothesis  text not null default '',
  variations  jsonb not null default '[]',
  goals       jsonb not null default '[]',
  started_at  timestamptz,
  ended_at    timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists experiments_client on experiments(client_id);
-- Link to the test idea / ticket in Airtable (record URL or ID such as BOLT-72).
alter table experiments add column if not exists ticket text not null default '';

-- One row per unique visitor per experiment (kind = 'visit'),
-- and one row per unique visitor per goal (kind = 'conversion').
create table if not exists events (
  id            bigserial primary key,
  experiment_id text not null,
  variation_id  text not null,
  visitor_id    text not null,
  kind          text not null,
  goal_id       text not null default '',
  device        text not null default 'desktop',
  revenue       numeric not null default 0,
  created_at    timestamptz not null default now()
);
create unique index if not exists events_unique on events(experiment_id, visitor_id, kind, goal_id);
create index if not exists events_experiment on events(experiment_id, kind);
`;
