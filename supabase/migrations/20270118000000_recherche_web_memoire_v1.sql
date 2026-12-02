-- Recherche web par connecteur et mémoire apprise du web (Jarvis et agents) : sourcée, « à vérifier », plafonnée, jamais une instruction.
insert into public.ai_connectors(code, nom, description, risque, statut, plafond_jour) values
  ('recherche_web', 'Recherche web', 'Recherche sur internet (Firecrawl) pour Jarvis et les agents ; résultats = données non fiables, mémoire apprise « à vérifier » avec sa source.', 'lecture', 'actif', 150)
on conflict (code) do nothing;

-- Mémoire apprise du web : contenu court + URL source (https) ; plafonds : 5 par mission, 30 par jour au total ; élagage des plus anciens (archivés).
create or replace function public.ai_memoire_apprendre_web(p_agent uuid, p_task uuid, p_contenu text, p_url text, p_tags text[] default '{}'::text[])
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v text; v_host text; v_niv smallint; v_id bigint;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if p_url is null or p_url !~* '^https://[^\s/]+\.[^\s/]+(/[^\s]*)?$' or length(p_url) > 300 then raise exception 'URL source https obligatoire'; end if;
  v := btrim(regexp_replace(coalesce(p_contenu, ''), '\s+', ' ', 'g'));
  if length(v) < 20 then raise exception 'Souvenir de 20 caractères au moins requis (fait précis, pas un titre)'; end if;
  v := left(v, 600);
  if p_task is not null and (select count(*) from public.ai_actions where action = 'apprentissage_web' and task_id = p_task) >= 5 then
    raise exception 'Plafond de 5 souvenirs appris du web par mission atteint'; end if;
  if (select count(*) from public.ai_actions where action = 'apprentissage_web'
       and at >= date_trunc('day', now() at time zone 'Africa/Abidjan') at time zone 'Africa/Abidjan') >= 30 then
    return jsonb_build_object('ok', false, 'plafond_jour', true); end if;
  v_host := lower(substring(p_url from '^https://([^/]+)'));
  v_niv := case when v_host ~ '(\.gouv\.|\.gov(\.|$)|\.int$|\.edu$|ohada|bceao|insee|data\.gouv)' then 1
                when v_host ~ '(reddit|quora|forum|facebook|tiktok|x\.com|twitter|youtube|medium\.com|blogspot|wordpress)' then 6 else 4 end;
  if exists (select 1 from public.ai_agent_memory where agent_id is not distinct from p_agent and lower(contenu) = lower('[Web] ' || v)) then
    return jsonb_build_object('ok', true, 'doublon', true); end if;
  insert into public.ai_agent_memory(agent_id, contenu, tags, importance, statut, source, niveau_preuve)
  values (p_agent, '[Web] ' || v, array(select distinct left(t, 40) from unnest(coalesce(p_tags, '{}'::text[]) || array['recherche_web']) t limit 6), 2, 'a_verifier', p_url, v_niv)
  returning id into v_id;
  insert into public.ai_actions(agent, action, agent_id, task_id, payload, ok, cout_usd)
  values ('memoire', 'apprentissage_web', p_agent, p_task, jsonb_build_object('id', v_id, 'source', left(p_url, 200), 'niveau', v_niv), true, 0);
  -- élagage : 150 souvenirs web non validés par périmètre (agent ou partagé) ; les plus anciens sont archivés
  with ev as (select id from public.ai_agent_memory where agent_id is not distinct from p_agent and statut <> 'valide' and 'recherche_web' = any(tags)
               order by created_at desc, id desc offset 150),
       d as (delete from public.ai_agent_memory m using ev where m.id = ev.id returning m.id, m.agent_id, m.contenu, m.tags, m.importance, m.task_id, m.created_at)
  insert into public.ai_agent_memory_archive(id, agent_id, contenu, tags, importance, task_id, created_at, motif, motif_type)
  select id, agent_id, contenu, tags, importance, task_id, created_at, 'Élagage des souvenirs appris du web', 'obsolete' from d on conflict (id) do nothing;
  return jsonb_build_object('ok', true, 'id', v_id, 'niveau_preuve', v_niv);
end $$;
revoke all on function public.ai_memoire_apprendre_web(uuid, uuid, text, text, text[]) from public, anon, authenticated;
grant execute on function public.ai_memoire_apprendre_web(uuid, uuid, text, text, text[]) to service_role;

-- Attribution (ajout seulement) : les agents qui disposent déjà de la recherche web, le DG et le directeur commercial.
update public.ai_agents set outils = (select array_agg(distinct x order by x) from unnest(outils || array['rechercher_web', 'memoriser_recherche']) x), updated_at = now()
 where archived_at is null and ('recherche_web' = any(outils) or code in ('sanix_ai_general_director', 'sanix_ai_sales_director'));
