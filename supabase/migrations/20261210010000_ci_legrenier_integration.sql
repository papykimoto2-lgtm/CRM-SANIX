-- Inbox durable et idempotente pour les événements externes reçus par SANIX CRM.
create table if not exists public.crm_external_events (
  event_id text primary key check (length(event_id) between 8 and 160),
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'processing' check (status in ('processing','done','failed')),
  attempts integer not null default 1 check (attempts > 0),
  prospect_id uuid references public.ai_prospects(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists crm_external_events_status_at
  on public.crm_external_events(status, updated_at desc);
alter table public.crm_external_events enable row level security;
revoke all on public.crm_external_events from public, anon, authenticated;
grant all on public.crm_external_events to service_role;
comment on table public.crm_external_events is
  'Inbox serveur-à-serveur des connecteurs externes ; event_id assure l’idempotence, accès service_role uniquement.';
