-- SANIX Skills Engine V5 — durcissement : preuves non effaçables, publication complète, versions stables.

-- 1. Mode abonnement : ne livrer que les compétences validées (comme le moteur API).
do $mig$
declare d text; n text;
begin
  d := pg_get_functiondef('public.ai_abonnement_reclamer(integer)'::regprocedure);
  n := replace(d, 'join public.ai_skills s on s.code = k.skill_code and s.actif where',
                  'join public.ai_skills s on s.code = k.skill_code and s.actif and s.statut_validation = ''validee'' where');
  if n = d then raise exception 'ai_abonnement_reclamer : motif à remplacer introuvable'; end if;
  execute n;
end $mig$;

-- 5. Les preuves et versions ne disparaissent plus avec la compétence (archiver : actif = false).
do $mig$
declare r record;
begin
  for r in select c.conrelid::regclass as t, c.conname from pg_constraint c
            where c.contype = 'f' and c.confrelid = 'public.ai_skills'::regclass and c.confdeltype = 'c'
              and c.conrelid in ('public.ai_skill_evaluations'::regclass, 'public.ai_skill_versions'::regclass) loop
    execute format('alter table %s drop constraint %I', r.t, r.conname);
    execute format('alter table %s add constraint %I foreign key (skill_code) references public.ai_skills(code) on delete restrict', r.t, r.conname);
  end loop;
end $mig$;

-- 7. Un rattachement existant conserve sa version d'origine.
create or replace function public.ai_task_link_skill(p_task_id uuid, p_skill_code text, p_linked_by text default 'system')
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  t public.ai_agent_tasks; s public.ai_skills; v_link public.ai_task_skill_links;
begin
  if p_task_id is null or nullif(btrim(coalesce(p_skill_code,'')), '') is null then
    raise exception 'Mission et compétence obligatoires';
  end if;
  select * into t from public.ai_agent_tasks where id = p_task_id;
  if t.id is null then raise exception 'Mission introuvable'; end if;
  select * into s from public.ai_skills where code = p_skill_code and actif = true and statut_validation = 'validee';
  if s.code is null then raise exception 'Compétence inactive ou non validée'; end if;
  if not exists (select 1 from public.ai_agent_skills x where x.agent_id = t.agent_id and x.skill_code = s.code) then
    raise exception 'Compétence non attribuée à l''agent chargé de cette mission';
  end if;
  insert into public.ai_task_skill_links(task_id, agent_id, skill_code, skill_version, linked_by)
  values (t.id, t.agent_id, s.code, s.version, left(coalesce(nullif(btrim(p_linked_by),''),'system'),120))
  on conflict (task_id, skill_code) do nothing;
  select * into v_link from public.ai_task_skill_links where task_id = t.id and skill_code = s.code;
  return jsonb_build_object('ok', true, 'link_id', v_link.id, 'task_id', t.id, 'agent_id', v_link.agent_id,
    'skill_code', s.code, 'skill_version', v_link.skill_version);
end $fn$;
revoke all on function public.ai_task_link_skill(uuid, text, text) from public, anon, authenticated;
grant execute on function public.ai_task_link_skill(uuid, text, text) to service_role;

-- 8. Validation initiale du catalogue existant tracée explicitement.
update public.ai_skills set valide_par = 'migration_skills_v1'
where valide_par is null and statut_validation = 'validee' and origine in ('sanix', 'menco_sanix');

-- 4. Publication complète : tests copiés, examinateur authentifié distinct du proposant, refus tracé.
drop function if exists public.ai_skill_publish_proposal(uuid, text, text);
create or replace function public.ai_skill_review_proposal(
  p_proposal_id uuid, p_decision text, p_examinateur_user uuid, p_commentaire text default null
) returns text
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare p public.ai_skill_proposals; v_nom text;
begin
  if p_decision not in ('approuver', 'refuser') then raise exception 'Décision invalide'; end if;
  if p_examinateur_user is null or not exists (select 1 from public.ai_operators where user_id = p_examinateur_user and role in ('direction','admin')) then
    raise exception 'Examinateur non autorisé';
  end if;
  select * into p from public.ai_skill_proposals where id = p_proposal_id for update;
  if p.id is null then raise exception 'Proposition introuvable'; end if;
  if p.statut not in ('soumise','en_test') then raise exception 'Proposition déjà traitée'; end if;
  if p.propose_par_user is not null and p.propose_par_user = p_examinateur_user then
    raise exception 'Le proposant ne peut pas approuver sa propre proposition';
  end if;
  select nom into v_nom from public.ai_operators where user_id = p_examinateur_user;
  if p_decision = 'refuser' then
    update public.ai_skill_proposals set statut = 'refusee', commentaire_validation = left(p_commentaire, 1000),
      examine_par = coalesce(v_nom, p_examinateur_user::text), examine_at = now(), updated_at = now() where id = p.id;
    return 'refusee';
  end if;
  if exists (select 1 from public.ai_skills where code = p.code) then raise exception 'Code déjà publié'; end if;
  insert into public.ai_skills(code, nom, description, contenu, categorie, tests_acceptation, statut_validation, origine, valide_at, valide_par)
  values (p.code, p.nom, p.description, p.contenu, p.categorie, coalesce(p.tests_proposes, '[]'::jsonb),
          'validee', 'proposition_agent', now(), coalesce(v_nom, p_examinateur_user::text));
  update public.ai_skill_proposals set statut = 'approuvee', commentaire_validation = left(p_commentaire, 1000),
    examine_par = coalesce(v_nom, p_examinateur_user::text), examine_at = now(), skill_code_publie = p.code, updated_at = now()
  where id = p.id;
  return p.code;
end $fn$;
revoke all on function public.ai_skill_review_proposal(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.ai_skill_review_proposal(uuid, text, uuid, text) to service_role;
