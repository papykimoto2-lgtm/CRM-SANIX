-- SANIX Skills Engine V7 — conditions d'utilisation des compétences et lecture des propositions par la direction.

alter table public.ai_skills add column if not exists conditions_usage jsonb not null default '[]'::jsonb;
alter table public.ai_skill_proposals add column if not exists conditions_usage jsonb not null default '[]'::jsonb;

-- Les conditions d'utilisation évoluent avec la méthode : toute modification crée une nouvelle version.
do $mig$
declare d text; n text;
begin
  d := pg_get_functiondef('public.ai_skill_version_prepare()'::regprocedure);
  n := replace(d, 'or new.tests_acceptation is distinct from old.tests_acceptation then',
                  'or new.tests_acceptation is distinct from old.tests_acceptation or new.conditions_usage is distinct from old.conditions_usage then');
  if n = d then raise exception 'ai_skill_version_prepare : motif introuvable'; end if;
  execute n;
  d := pg_get_functiondef('public.ai_skill_version_snapshot()'::regprocedure);
  n := replace(d, '''tests_acceptation'',new.tests_acceptation)', '''tests_acceptation'',new.tests_acceptation,''conditions_usage'',new.conditions_usage)');
  if n = d then raise exception 'ai_skill_version_snapshot : motif introuvable'; end if;
  execute n;
end $mig$;

-- Proposition avec conditions d'utilisation (remplace la signature précédente).
drop function if exists public.ai_skill_propose(text, text, text, text, text, text, jsonb, jsonb, uuid);
create or replace function public.ai_skill_propose(
  p_code text, p_nom text, p_description text, p_contenu text, p_categorie text, p_motif text,
  p_cas_usage jsonb default '[]'::jsonb, p_tests jsonb default '[]'::jsonb, p_agent_id uuid default null,
  p_conditions jsonb default '[]'::jsonb
) returns uuid
language plpgsql set search_path = public as $fn$
declare v_id uuid;
begin
  if p_code !~ '^[a-z0-9_]{3,50}$' then raise exception 'Code de compétence invalide'; end if;
  if exists (select 1 from public.ai_skills where code = p_code) then raise exception 'Cette compétence existe déjà : proposer une évolution par revue dédiée'; end if;
  if exists (select 1 from public.ai_skill_proposals where code = p_code and statut in ('soumise', 'en_test')) then raise exception 'Une proposition est déjà en attente pour ce code'; end if;
  if p_categorie not in ('intelligence','developpement','prospection','commercial','marketing','finance','juridique','gestion','data','communication','strategie','apprentissage','transversal') then
    raise exception 'Catégorie invalide';
  end if;
  insert into public.ai_skill_proposals(code, nom, description, contenu, categorie, motif, cas_usage, tests_proposes, conditions_usage, propose_par_agent, propose_par_user)
  values (p_code, p_nom, p_description, p_contenu, p_categorie, p_motif, coalesce(p_cas_usage, '[]'::jsonb), coalesce(p_tests, '[]'::jsonb), coalesce(p_conditions, '[]'::jsonb), p_agent_id, auth.uid())
  returning id into v_id;
  return v_id;
end $fn$;
revoke all on function public.ai_skill_propose(text, text, text, text, text, text, jsonb, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ai_skill_propose(text, text, text, text, text, text, jsonb, jsonb, uuid, jsonb) to service_role;

-- La revue copie aussi les conditions d'utilisation.
do $mig$
declare d text; n text;
begin
  d := pg_get_functiondef('public.ai_skill_review_proposal(uuid, text, uuid, text)'::regprocedure);
  n := replace(d, 'categorie, tests_acceptation, statut_validation', 'categorie, tests_acceptation, conditions_usage, statut_validation');
  n := replace(n, 'coalesce(p.tests_proposes, ''[]''::jsonb),', 'coalesce(p.tests_proposes, ''[]''::jsonb), coalesce(p.conditions_usage, ''[]''::jsonb),');
  if n = d or position('conditions_usage' in n) = 0 then raise exception 'ai_skill_review_proposal : motif introuvable'; end if;
  execute n;
end $mig$;

-- Lecture des propositions pour l'écran de revue (direction uniquement) : en attente d'abord, puis les 10 dernières décisions.
create or replace function public.ai_skill_proposals_list()
returns table (id uuid, code text, nom text, description text, contenu text, categorie text, motif text, cas_usage jsonb, tests_proposes jsonb,
               conditions_usage jsonb, statut text, agent_nom text, commentaire_validation text, examine_par text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.ai_is_direction()) then
    raise exception 'Réservé à la direction' using errcode = '42501';
  end if;
  return query
  select x.id, x.code, x.nom, x.description, x.contenu, x.categorie, x.motif, x.cas_usage, x.tests_proposes, x.conditions_usage, x.statut,
         x.agent_nom, x.commentaire_validation, x.examine_par, x.created_at
    from (
      select p.id, p.code, p.nom, p.description, p.contenu, p.categorie, p.motif, p.cas_usage, p.tests_proposes, p.conditions_usage, p.statut,
             a.nom as agent_nom, p.commentaire_validation, p.examine_par, p.created_at
        from public.ai_skill_proposals p left join public.ai_agents a on a.id = p.propose_par_agent
       where p.statut in ('soumise', 'en_test')
      union all
      (select p.id, p.code, p.nom, p.description, p.contenu, p.categorie, p.motif, p.cas_usage, p.tests_proposes, p.conditions_usage, p.statut,
              a.nom, p.commentaire_validation, p.examine_par, p.created_at
         from public.ai_skill_proposals p left join public.ai_agents a on a.id = p.propose_par_agent
        where p.statut in ('approuvee', 'refusee') order by p.examine_at desc nulls last limit 10)
    ) x
   order by (x.statut in ('soumise', 'en_test')) desc, x.created_at desc;
end $$;
revoke all on function public.ai_skill_proposals_list() from public, anon;
grant execute on function public.ai_skill_proposals_list() to authenticated, service_role;
