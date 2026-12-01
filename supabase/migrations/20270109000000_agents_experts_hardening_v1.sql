-- SANIX Agents experts V2 — périmètre de transmission, auteur « agent » distinct du directeur, plafonds, moindre privilège.

-- 1. Périmètre de collaboration en SQL (miroir de Org.collabScope) : DG = tous ; sinon direction (directeur de niveau ≤ 2 et ses descendants).
create or replace function public.ai_collab_scope(p_agent uuid) returns setof uuid
language sql stable set search_path = public as $$
  with recursive me as (select id, niveau from public.ai_agents where id = p_agent),
  up(id, niveau, manager_id, d) as (
    select a.id, a.niveau, a.manager_id, 0 from public.ai_agents a where a.id = p_agent
    union all
    select a.id, a.niveau, a.manager_id, up.d + 1 from public.ai_agents a join up on a.id = up.manager_id where up.d < 10),
  root as (select coalesce((select id from up where niveau <= 2 order by d limit 1), p_agent) as id),
  down(id, d) as (
    select id, 0 from root
    union all
    select a.id, down.d + 1 from public.ai_agents a join down on a.manager_id = down.id
     where down.d < 10 and a.archived_at is null and a.etat <> 'archive')
  select id from down
  union select p_agent
  union select a.id from public.ai_agents a where (select niveau from me) = 1 and a.archived_at is null and a.etat <> 'archive'
$$;
revoke all on function public.ai_collab_scope(uuid) from public, anon, authenticated;
grant execute on function public.ai_collab_scope(uuid) to service_role;

-- 2. Messages d'agents : auteur « agent » (jamais « directeur »), avec l'agent émetteur.
do $mig$
declare r record;
begin
  for r in select conname from pg_constraint where conrelid = 'public.ai_executive_messages'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%auteur%' loop
    execute format('alter table public.ai_executive_messages drop constraint %I', r.conname);
  end loop;
end $mig$;
alter table public.ai_executive_messages add constraint ai_executive_messages_auteur_check check (auteur in ('president', 'directeur', 'agent'));
alter table public.ai_executive_messages add column if not exists agent_id uuid references public.ai_agents(id) on delete set null;
create index if not exists ai_exec_agent_created on public.ai_executive_messages(agent_id, created_at desc) where agent_id is not null;

-- 3. Transmission : mêmes règles qu'en mode API (périmètre, pas de directeur, pas de soi-même, pas de boucle).
create or replace function public.ai_abonnement_transmettre(p_task uuid, p_vers text, p_objet text, p_contenu text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.ai_agents; v public.ai_agents; v_id bigint;
begin
  a := public.ai_abo_agent(p_task, 'transmettre');
  perform public.ai_abo_plafond(p_task, 'abonnement_transmettre', 10);
  select * into v from public.ai_agents where code = p_vers and etat = 'actif' and archived_at is null;
  if v.id is null then raise exception 'Agent destinataire introuvable ou inactif : %', p_vers; end if;
  if v.id = a.id then raise exception 'Transmission à soi-même interdite'; end if;
  if v.niveau <= 2 then raise exception 'Un dossier ne se transmet pas à un directeur : remonte-le dans ton rapport'; end if;
  if not exists (select 1 from public.ai_collab_scope(a.id) s where s = v.id) then
    raise exception '% est hors de ta direction : passe par ton responsable', v.nom;
  end if;
  if exists (select 1 from public.ai_task_chain_agents(p_task) c where c = v.id) then
    raise exception 'Boucle évitée : % est déjà intervenu dans cette chaîne de traitement', v.nom;
  end if;
  if length(btrim(coalesce(p_contenu, ''))) < 20 then raise exception 'Contenu de 20 caractères au moins requis'; end if;
  insert into public.ai_agent_communications(de_agent_id, vers_agent_id, task_id, type, objet, contenu)
  values (a.id, v.id, p_task, 'transmission', left(coalesce(nullif(btrim(p_objet), ''), 'Transmission'), 200), left(btrim(p_contenu), 8000))
  returning id into v_id;
  insert into public.ai_actions(agent, action, agent_id, task_id, payload, ok, cout_usd)
  values ('abonnement', 'abonnement_transmettre', a.id, p_task, jsonb_build_object('vers', p_vers), true, 0);
  return jsonb_build_object('ok', true, 'communication_id', v_id);
end $$;
revoke all on function public.ai_abonnement_transmettre(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.ai_abonnement_transmettre(uuid, text, text, text) to service_role;

-- 4. Rapport au président : auteur « agent », plafond de 5 par agent et par 24 h.
create or replace function public.ai_abonnement_rapport_president(p_task uuid, p_contenu text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.ai_agents; t public.ai_agent_tasks; v_id bigint;
begin
  a := public.ai_abo_agent(p_task, 'rapport_president');
  perform public.ai_abo_plafond(p_task, 'abonnement_rapport_president', 3);
  if (select count(*) from public.ai_executive_messages where agent_id = a.id and created_at > now() - interval '24 hours') >= 5 then
    raise exception 'Plafond de 5 rapports au président par 24 h atteint : regroupe tes résultats dans ton rapport de mission';
  end if;
  if length(btrim(coalesce(p_contenu, ''))) < 40 then raise exception 'Rapport de 40 caractères au moins requis'; end if;
  select * into t from public.ai_agent_tasks where id = p_task;
  insert into public.ai_executive_messages(auteur, agent_id, contenu, canal, task_id, wa_statut)
  values ('agent', a.id, left('[' || a.nom || ' — ' || t.titre || E']\n' || btrim(p_contenu), 6000), 'bureau', p_task, 'en_attente')
  returning id into v_id;
  insert into public.ai_actions(agent, action, agent_id, task_id, payload, ok, cout_usd)
  values ('abonnement', 'abonnement_rapport_president', a.id, p_task, jsonb_build_object('message', v_id), true, 0);
  return jsonb_build_object('ok', true, 'message_id', v_id);
end $$;
revoke all on function public.ai_abonnement_rapport_president(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_abonnement_rapport_president(uuid, text) to service_role;

create or replace function public.ai_incident_decision_vers_president() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.type = 'decision_requise' then
    insert into public.ai_executive_messages(auteur, agent_id, contenu, canal, task_id, wa_statut)
    values (case when new.agent_id is null then 'directeur' else 'agent' end, new.agent_id, left(E'DÉCISION REQUISE\n' || new.message, 6000), 'bureau', new.task_id, 'en_attente');
  end if;
  return null;
end $$;

-- 5. Point du jour : au plus un toutes les 12 h (idempotent, renvoie le message existant).
create or replace function public.ai_publier_point_du_jour(p_texte text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id bigint;
begin
  if length(btrim(coalesce(p_texte, ''))) < 40 then raise exception 'Point du jour trop court'; end if;
  select id into v_id from public.ai_executive_messages
   where auteur = 'directeur' and contenu like 'POINT DU JOUR%' and created_at > now() - interval '12 hours' order by id desc limit 1;
  if v_id is not null then return v_id; end if;
  insert into public.ai_executive_messages(auteur, contenu, canal, wa_statut)
  values ('directeur', left(E'POINT DU JOUR\n' || btrim(p_texte), 6000), 'bureau', 'en_attente') returning id into v_id;
  return v_id;
end $$;
revoke all on function public.ai_publier_point_du_jour(text) from public, anon, authenticated;
grant execute on function public.ai_publier_point_du_jour(text) to service_role;

-- 6. Moindre privilège : retraits ciblés, sans rien ajouter ni toucher aux autres personnalisations.
do $mig$
declare m jsonb := jsonb_build_object(
  'sanix_ai_general_director', array['update_prospect', 'set_stage'],
  'ia_wa_1',    array['recherche_web', 'firecrawl_scrape'],
  'ia_rdv_1',   array['recherche_web', 'firecrawl_scrape'],
  'ia_nego_1',  array['recherche_web', 'firecrawl_scrape'],
  'ia_success', array['recherche_web', 'firecrawl_scrape']);
  k text;
begin
  for k in select jsonb_object_keys(m) loop
    update public.ai_agents set outils = coalesce((select array_agg(x order by x) from unnest(outils) x where x <> all (array(select jsonb_array_elements_text(m -> k)))), '{}'), updated_at = now()
     where code = k and archived_at is null;
  end loop;
end $mig$;

-- 7. Missions déléguées par un agent archivé lors de la réorganisation : donneur d'ordre transféré au repreneur.
do $mig$
declare repl jsonb := jsonb_build_object(
    'ia_dir_admin', 'sanix_ai_sales_director', 'ia_dir_intel', 'ia_market', 'ia_dir_marketing', 'ia_market',
    'ia_dir_client', 'ia_success', 'ia_sup_immo', 'ia_resp_prospection', 'ia_sup_sante', 'ia_resp_prospection',
    'ia_sup_distribution', 'ia_resp_prospection', 'ia_mail_1', 'ia_wa_1', 'ia_veille', 'ia_market',
    'ia_content', 'ia_market', 'ia_social', 'ia_market', 'ia_docs', 'ia_nego_1');
  k text; v_old uuid; v_new uuid;
begin
  for k in select jsonb_object_keys(repl) loop
    select id into v_old from public.ai_agents where code = k;
    select id into v_new from public.ai_agents where code = repl ->> k and archived_at is null;
    continue when v_old is null or v_new is null;
    update public.ai_agent_tasks set donneur_agent_id = v_new where donneur_agent_id = v_old and statut in ('a_faire', 'en_cours', 'attente_sous_taches', 'attente_validation', 'bloquee');
  end loop;
end $mig$;

-- 8. Compétences : liste de logiciels indicative ; plafonds de score présentés comme règles à appliquer par l'agent.
update public.ai_skills set contenu = contenu || E'\nNB : les logiciels et villes cités sont indicatifs ; seuls les logiciels ACTIFS du catalogue (get_product, mission) font foi.'
 where code = 'prospection_web' and contenu not like '%seuls les logiciels ACTIFS du catalogue%';
update public.ai_skills set contenu = replace(contenu,
  'Un grand groupe noté « peu prioritaire » plafonne à 45. Une fiche sans téléphone ni e-mail plafonne à 40.',
  'RÈGLES À APPLIQUER TOI-MÊME (le serveur ne les impose pas) : un grand groupe « peu prioritaire » ne dépasse pas 45 ; une fiche sans téléphone ni e-mail ne dépasse pas 40 — ajuste tes critères pour que le total les respecte.')
 where code = 'qualification_score';
