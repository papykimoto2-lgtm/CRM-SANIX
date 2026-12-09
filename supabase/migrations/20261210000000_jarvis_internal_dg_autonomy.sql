alter table public.ai_governance add column if not exists jarvis_autonomie_interne boolean not null default false;
update public.ai_governance set jarvis_autonomie_interne = true where id = 1;