-- SANIX Skills Engine v3 — rattachement explicite des compétences aux missions.
-- Additif : ne modifie ni les missions, ni les affectations, ni les règles de gouvernance existantes.

create table if not exists public.ai_task_skill_links (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.ai_agent_tasks(id) on delete cascade,
  agent_id uuid not null references public.ai_agents(id) on delete restrict,
  skill_code text not null references public.ai_skills(code) on delete restrict,
  skill_version integer not null check (skill_version >= 1),
  linked_by text not null default 'system',
  linked_at timestamptz not null default now(),
  unique (task_id, skill_code)
);

create index if not exists ai_task_skill_links_agent_created
  on public.ai_task_skill_links(agent_id, linked_at desc);
create index if not exists ai_task_skill_links_skill_created
  on public.ai_task_skill_links(skill_code, linked_at desc);

alter table public.ai_task_skill_links enable row level security;
revoke all on public.ai_task_skill_links from anon, authenticated;
grant select, insert, update, delete on public.ai_task_skill_links to service_role;
grant usage, select on sequence public.ai_task_skill_links_id_seq to service_role;

-- Seul le backend de confiance peut créer un rattachement.
-- La compétence doit déjà être attribuée à l'agent réellement chargé de la mission.
create or replace function public.ai_task_link_skill(
  p_task_id uuid,
  p_skill_code text,
  p_linked_by text default 'system'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  t public.ai_agent_tasks;
  s public.ai_skills;
  v_link_id bigint;
begin
  if p_task_id is null or nullif(btrim(coalesce(p_skill_code,'')), '') is null then
    raise exception 'Mission et compétence obligatoires';
  end if;

  select * into t from public.ai_agent_tasks where id = p_task_id;
  if t.id is null then raise exception 'Mission introuvable'; end if;

  select * into s from public.ai_skills where code = p_skill_code and actif = true
    and statut_validation = 'validee';
  if s.code is null then raise exception 'Compétence inactive ou non validée'; end if;

  if not exists (
    select 1 from public.ai_agent_skills x
    where x.agent_id = t.agent_id and x.skill_code = s.code
  ) then
    raise exception 'Compétence non attribuée à l’agent chargé de cette mission';
  end if;

  insert into public.ai_task_skill_links(task_id, agent_id, skill_code, skill_version, linked_by)
  values (t.id, t.agent_id, s.code, s.version, left(coalesce(nullif(btrim(p_linked_by),''),'system'),120))
  on conflict (task_id, skill_code) do update
    set agent_id = excluded.agent_id,
        skill_version = excluded.skill_version,
        linked_by = excluded.linked_by
  returning id into v_link_id;

  return jsonb_build_object(
    'ok', true,
    'link_id', v_link_id,
    'task_id', t.id,
    'agent_id', t.agent_id,
    'skill_code', s.code,
    'skill_version', s.version
  );
end
$fn$;

revoke all on function public.ai_task_link_skill(uuid, text, text) from public, anon, authenticated;
grant execute on function public.ai_task_link_skill(uuid, text, text) to service_role;

comment on table public.ai_task_skill_links is
  'Compétences explicitement mobilisées par mission ; source de vérité pour les futures évaluations de maîtrise.';
comment on function public.ai_task_link_skill(uuid, text, text) is
  'Rattache une compétence validée à une mission uniquement si elle est déjà affectée à l’agent de cette mission.';
