-- SANIX Mémoire agents V2 — qualification homogène, plafonds, validation exigeante, filtre d'écriture, traçabilité.

-- 1. Mode abonnement : mémoire qualifiée (statut, preuve, fiabilité) comme en mode API.
do $mig$
declare d text; n text;
begin
  d := pg_get_functiondef('public.ai_abonnement_reclamer(integer)'::regprocedure);
  n := regexp_replace(d,
    'coalesce\(\(select jsonb_agg\(jsonb_build_object\(''id'', q\.id,.*?q\.rang <= 8\), ''\[\]''::jsonb\)',
    'coalesce((select jsonb_agg(jsonb_build_object(''contenu'', m.contenu, ''statut'', m.statut, ''experience'', m.experience, ''niveau_preuve'', m.niveau_preuve, ''fiabilite'', m.fiabilite, ''source'', m.source, ''partage'', m.partage)) from public.ai_memoire_recherche_interne(got.agent_id, got.titre || '' '' || coalesce(got.description, ''''), 6) m), ''[]''::jsonb)',
    's');
  if n = d then raise exception 'ai_abonnement_reclamer : bloc mémoire introuvable'; end if;
  execute n;
end $mig$;

-- 2. Rappel qualifié (abonnement) : mêmes champs que la recherche interne.
create or replace function public.ai_abonnement_rappeler(p_task uuid, p_requete text)
returns jsonb language plpgsql set search_path = public as $$
declare t public.ai_agent_tasks; a public.ai_agents; r jsonb;
begin
  select * into t from public.ai_agent_tasks where id = p_task;
  if t.id is null then raise exception 'Mission introuvable'; end if;
  select * into a from public.ai_agents where id = t.agent_id;
  if a.mode_execution <> 'abonnement' then raise exception 'Cet agent n''est pas en mode abonnement'; end if;
  if length(btrim(coalesce(p_requete, ''))) < 2 then raise exception 'Requête trop courte'; end if;
  select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) into r from public.ai_memoire_recherche_interne(a.id, left(p_requete, 300), 8) s;
  return case when jsonb_array_length(r) = 0 then jsonb_build_object('info', 'Rien en mémoire sur ce sujet') else r end;
end $$;
revoke all on function public.ai_abonnement_rappeler(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_abonnement_rappeler(uuid, text) to service_role;

-- 5. Filtre d'écriture : secrets, e-mails et téléphones masqués (le CRM reste la source de ces données).
create or replace function public.ai_memoire_agent_nettoyer() returns trigger
language plpgsql set search_path = public as $$
declare v text := new.contenu;
begin
  v := regexp_replace(v, '(sk-[A-Za-z0-9_-]{10,}|sbp_[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{20,})', '[secret masqué]', 'g');
  v := regexp_replace(v, '((mot de passe|password|passwd|mdp|token|secret|api[ _-]?key|cle api)\s*[:=]\s*)\S+', '\1[masqué]', 'gi');
  v := regexp_replace(v, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[e-mail masqué]', 'g');
  v := regexp_replace(v, '(^|[^0-9])((\+|00)[0-9][0-9 .-]{7,}[0-9]|0[0-9]([ .-]?[0-9]{2}){4})(?![0-9])', '\1[tél. masqué]', 'g');
  new.contenu := left(v, 4000);
  return new;
end $$;
drop trigger if exists ai_memoire_agent_nettoyer_t on public.ai_agent_memory;
create trigger ai_memoire_agent_nettoyer_t before insert or update of contenu on public.ai_agent_memory
  for each row execute function public.ai_memoire_agent_nettoyer();

-- 3. Plafonds des souvenirs manuels : 300 par agent, 500 en mémoire partagée ; jamais les validés ; éviction archivée.
create or replace function public.ai_memoire_plafond() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.task_id is not null or new.source is not null then return null; end if;
  with ev as (
    select id from public.ai_agent_memory
     where agent_id is not distinct from new.agent_id and task_id is null and source is null and statut <> 'valide'
     order by importance desc, created_at desc, id desc
     offset case when new.agent_id is null then 500 else 300 end
  ), d as (
    delete from public.ai_agent_memory m using ev where m.id = ev.id
    returning m.id, m.agent_id, m.contenu, m.tags, m.importance, m.task_id, m.created_at
  )
  insert into public.ai_agent_memory_archive(id, agent_id, contenu, tags, importance, task_id, created_at, motif, motif_type)
  select id, agent_id, contenu, tags, importance, task_id, created_at, 'Plafond de mémoire atteint', 'obsolete' from d
  on conflict (id) do nothing;
  return null;
end $$;
drop trigger if exists ai_memoire_plafond_t on public.ai_agent_memory;
create trigger ai_memoire_plafond_t after insert on public.ai_agent_memory
  for each row execute function public.ai_memoire_plafond();

-- 6. Mémoire de mission : l'élagage (60 par agent) archive et épargne les souvenirs validés.
create or replace function public.ai_memoire_mission() returns trigger language plpgsql set search_path = public as $$
declare lib text;
begin
  if new.statut not in ('terminee', 'bloquee', 'echouee') or old.statut is not distinct from new.statut then return new; end if;
  lib := case new.statut when 'terminee' then 'terminée' when 'bloquee' then 'bloquée' else 'échouée' end;
  insert into public.ai_agent_memory(agent_id, contenu, tags, importance, task_id)
  values (new.agent_id,
          left(format('[%s] Mission « %s » %s. %s', to_char(coalesce(new.finished_at, now()) at time zone 'Africa/Abidjan', 'DD/MM/YYYY'), left(new.titre, 120), lib,
                coalesce(left(regexp_replace(coalesce(new.rapport, ''), '\s+', ' ', 'g'), 600), '')), 4000),
          array['mission', new.statut], case when new.statut = 'terminee' then 2 else 3 end, new.id)
  on conflict (task_id) where task_id is not null do nothing;
  with ev as (
    select id from public.ai_agent_memory
     where agent_id = new.agent_id and task_id is not null and statut <> 'valide'
     order by importance desc, created_at desc offset 60
  ), d as (
    delete from public.ai_agent_memory m using ev where m.id = ev.id
    returning m.id, m.agent_id, m.contenu, m.tags, m.importance, m.task_id, m.created_at
  )
  insert into public.ai_agent_memory_archive(id, agent_id, contenu, tags, importance, task_id, created_at, motif, motif_type)
  select id, agent_id, contenu, tags, importance, null, created_at, 'Élagage automatique (60 souvenirs de mission par agent)', 'obsolete' from d
  on conflict (id) do nothing;
  return new;
end $$;

-- 4. Validation exigeante : niveau de preuve obligatoire ; une expérience validée reste une expérience (task_id conservé).
drop function if exists public.ai_memoire_valider(bigint, boolean, text, smallint, text);
create function public.ai_memoire_valider(p_id bigint, p_ok boolean, p_motif text default null, p_niveau smallint default null, p_motif_type text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.ai_agent_memory;
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  if p_niveau is not null and p_niveau not between 1 and 6 then raise exception 'Niveau de preuve invalide (1 à 6)'; end if;
  if p_motif_type is not null and p_motif_type not in ('obsolete', 'contredit', 'faux', 'autre') then raise exception 'Motif invalide'; end if;
  select * into r from public.ai_agent_memory where id = p_id for update;
  if r.id is null then raise exception 'Souvenir introuvable'; end if;
  if coalesce(p_ok, true) then
    if coalesce(p_niveau, r.niveau_preuve) is null then raise exception 'Niveau de preuve obligatoire pour valider un souvenir (1 officiel … 6 forum)'; end if;
    update public.ai_agent_memory set statut = 'valide', valide_at = now(), niveau_preuve = coalesce(p_niveau, niveau_preuve), importance = greatest(importance, 4::smallint) where id = p_id;
  else
    insert into public.ai_agent_memory_archive(id, agent_id, contenu, tags, importance, task_id, created_at, motif, motif_type)
      values (r.id, r.agent_id, r.contenu, r.tags, r.importance, r.task_id, r.created_at, left(nullif(btrim(coalesce(p_motif, '')), ''), 300), coalesce(p_motif_type, 'autre')) on conflict (id) do nothing;
    delete from public.ai_agent_memory where id = p_id;
  end if;
  insert into public.ai_actions(agent, action, agent_id, payload, ok, cout_usd)
    values ('memoire', case when coalesce(p_ok, true) then 'souvenir_valide' else 'souvenir_archive' end, r.agent_id, jsonb_build_object('id', p_id, 'niveau', p_niveau, 'motif', p_motif_type), true, 0);
  return jsonb_build_object('ok', true, 'statut', case when coalesce(p_ok, true) then 'valide' else 'archive' end);
end $$;
revoke all on function public.ai_memoire_valider(bigint, boolean, text, smallint, text) from public, anon, authenticated;
grant execute on function public.ai_memoire_valider(bigint, boolean, text, smallint, text) to authenticated;

-- 7. Les échecs de la mémoire de leçons ne bloquent toujours pas l'étape, mais sont journalisés.
create or replace function public.ai_memoire_lecon_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin perform public.ai_memoire_lecon(new.id);
  exception when others then
    insert into public.ai_actions(agent, action, payload, ok, cout_usd)
      values ('memoire', 'lecon_erreur', jsonb_build_object('hist', new.id, 'e', left(sqlerrm, 300)), false, 0);
  end;
  return new;
end $$;
revoke all on function public.ai_memoire_lecon_trg() from public, anon, authenticated;
