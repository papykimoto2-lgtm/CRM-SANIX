-- Autopilote mémoire : les souvenirs sont validés, revalidés ou archivés AUTOMATIQUEMENT d'après leurs preuves ; la direction n'est sollicitée que sur les sujets sensibles.
-- Règles explicites et traçables (jamais de validation « à l'aveugle ») ; une validation humaine n'est jamais défaite ; tout est journalisé.

alter table public.ai_agent_memory add column if not exists valide_mode text check (valide_mode in ('humain', 'auto'));
update public.ai_agent_memory set valide_mode = 'humain' where statut = 'valide' and valide_mode is null;

-- Toute validation qui n'est pas posée par l'autopilote est une validation humaine (écran Mémoire, ai_memoire_valider…).
create or replace function public.ai_memoire_valide_mode() returns trigger
language plpgsql as $$
begin
  if new.statut = 'valide' and (tg_op = 'INSERT' or old.statut is distinct from 'valide') and new.valide_mode is null then new.valide_mode := 'humain'; end if;
  if new.statut <> 'valide' then new.valide_mode := null; end if;
  return new;
end $$;
drop trigger if exists ai_memoire_valide_mode_t on public.ai_agent_memory;
create trigger ai_memoire_valide_mode_t before insert or update of statut on public.ai_agent_memory for each row execute function public.ai_memoire_valide_mode();

-- Sujet sensible : jamais validé automatiquement sans une source officielle (niveau 1-2).
create or replace function public.ai_memoire_sensible(p_txt text) returns boolean
language sql immutable as $$
  select coalesce(p_txt, '') ~* '(prix|tarif|montant|fcfa|xof|€|\$|usd|contrat|juridi|\mloi\M|\mtaxe|imp[oô]t|salaire|remise|garantie|rembours|pénalit|penalit|licenci|facture|paiement|virement)'
$$;

-- Empreinte lexicale : recouvrement de deux souvenirs (part des lexèmes de a présents dans b).
create or replace function public.ai_memoire_recouvrement(a tsvector, b tsvector) returns numeric
language sql immutable as $$
  select case when cardinality(tsvector_to_array(a)) = 0 then 0
         else round(cardinality(array(select unnest(tsvector_to_array(a)) intersect select unnest(tsvector_to_array(b))))::numeric / cardinality(tsvector_to_array(a)), 3) end
$$;

create or replace function public.ai_memoire_autopilote() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_r1 int := 0; v_r2 int := 0; v_arch int := 0; v_jarvis int := 0; v_rev int := 0; v_dem int := 0; v_att int := 0;
begin
  -- Appel réservé au service ou à la connexion directe (planificateur) : jamais à un utilisateur connecté.
  if coalesce(auth.role(), 'service_role') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;

  -- R1 — Source officielle (niveau 1-2) ou production du système, vieille d'au moins 1 jour : validée.
  with u as (update public.ai_agent_memory m set statut = 'valide', valide_at = now(), valide_mode = 'auto'
     where m.statut = 'a_verifier' and m.niveau_preuve between 1 and 2 and m.created_at < now() - interval '1 day'
       and (m.source like 'http%' or m.source like 'stage:%' or m.source like 'bilan:%' or m.source like 'erreur:%') returning 1)
  select count(*) into v_r1 from u;

  -- R2 — Corroboration : deux souvenirs de sources différentes (hôte ou agent) disent la même chose (recouvrement ≥ 60 %, ≥ 4 mots communs) ; non sensible ; le niveau de preuve gagne un cran, sans passer sous le niveau 3.
  with paires as (
    select distinct a.id as ida, b.id as idb, least(a.niveau_preuve, b.niveau_preuve) as niv
      from public.ai_agent_memory a join public.ai_agent_memory b on b.id > a.id
     where a.statut = 'a_verifier' and b.statut = 'a_verifier' and a.created_at < now() - interval '1 day' and b.created_at < now() - interval '1 day'
       and a.task_id is null and b.task_id is null and a.niveau_preuve is not null and b.niveau_preuve is not null
       and (coalesce(substring(a.source from '^https?://([^/]+)'), 'a' || coalesce(a.agent_id::text, '')) is distinct from coalesce(substring(b.source from '^https?://([^/]+)'), 'b' || coalesce(b.agent_id::text, '')))
       and not public.ai_memoire_sensible(a.contenu) and not public.ai_memoire_sensible(b.contenu)
       and public.ai_memoire_recouvrement(a.fts, b.fts) >= 0.6 and public.ai_memoire_recouvrement(b.fts, a.fts) >= 0.6
       and cardinality(array(select unnest(tsvector_to_array(a.fts)) intersect select unnest(tsvector_to_array(b.fts)))) >= 4),
  ids as (select ida as id, niv from paires union select idb, niv from paires),
  u as (update public.ai_agent_memory m set statut = 'valide', valide_at = now(), valide_mode = 'auto', niveau_preuve = greatest(i.niv - 1, 3)::smallint
          from ids i where m.id = i.id and m.statut = 'a_verifier' returning 1)
  select count(*) into v_r2 from u;

  -- R3 — Archivage : souvenir non corroboré après 45 jours (120 jours pour un sujet sensible) ; les souvenirs de mission et les validations humaines sont épargnés.
  with ev as (select m.id from public.ai_agent_memory m where m.statut = 'a_verifier' and m.task_id is null and m.importance <= 3
               and m.created_at < now() - case when public.ai_memoire_sensible(m.contenu) then interval '120 days' else interval '45 days' end),
       d as (delete from public.ai_agent_memory m using ev where m.id = ev.id returning m.id, m.agent_id, m.contenu, m.tags, m.importance, m.task_id, m.created_at)
  insert into public.ai_agent_memory_archive(id, agent_id, contenu, tags, importance, task_id, created_at, motif, motif_type)
  select id, agent_id, contenu, tags, importance, task_id, created_at, 'Autopilote : non corroboré après 45 jours (120 pour un sujet sensible)', 'obsolete' from d on conflict (id) do nothing;
  get diagnostics v_arch = row_count;

  -- R4 — Souvenirs de Jarvis appris seul : confirmés tacitement après 7 jours sans archivage (ils viennent des propres mots du président).
  update public.ai_jarvis_memory set source = 'president', revalide_at = now() where source = 'auto' and archived_at is null and created_at < now() - interval '7 days';
  get diagnostics v_jarvis = row_count;

  -- R5 — Revalidation des validations AUTOMATIQUES de plus de 180 jours : conservées si source officielle (1-2), sinon redescendues « à vérifier » (elles vieillissent ou se recorroborent).
  update public.ai_agent_memory set valide_at = now() where statut = 'valide' and valide_mode = 'auto' and coalesce(valide_at, created_at) < now() - interval '180 days' and niveau_preuve between 1 and 2;
  get diagnostics v_rev = row_count;
  update public.ai_agent_memory set statut = 'a_verifier', valide_at = null where statut = 'valide' and valide_mode = 'auto' and coalesce(valide_at, created_at) < now() - interval '180 days' and (niveau_preuve is null or niveau_preuve > 2);
  get diagnostics v_dem = row_count;

  select count(*) into v_att from public.ai_agent_memory where statut = 'a_verifier' and task_id is null and public.ai_memoire_sensible(contenu) and coalesce(niveau_preuve, 6) > 2;
  if v_r1 + v_r2 + v_arch + v_jarvis + v_rev + v_dem > 0 then
    insert into public.ai_actions(agent, action, payload, ok, cout_usd)
    values ('memoire', 'memoire_autopilote', jsonb_build_object('officiel', v_r1, 'corrobore', v_r2, 'archives', v_arch, 'jarvis_confirmes', v_jarvis, 'revalides', v_rev, 'redescendus', v_dem, 'a_arbitrer', v_att), true, 0);
  end if;
  return jsonb_build_object('officiel', v_r1, 'corrobore', v_r2, 'archives', v_arch, 'jarvis_confirmes', v_jarvis, 'revalides', v_rev, 'redescendus', v_dem, 'a_arbitrer', v_att);
end $$;
revoke all on function public.ai_memoire_autopilote() from public, anon, authenticated;
grant execute on function public.ai_memoire_autopilote() to service_role;

-- Seul reste à l'arbitrage de la direction : les sujets sensibles non établis par une source officielle.
create or replace function public.ai_memoire_a_arbitrer(p_n int default 10) returns table (id bigint, agent_nom text, contenu text, source text, niveau_preuve smallint, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  return query select m.id, coalesce(a.nom, 'Partagée'), m.contenu, m.source, m.niveau_preuve, m.created_at
    from public.ai_agent_memory m left join public.ai_agents a on a.id = m.agent_id
   where m.statut = 'a_verifier' and m.task_id is null and public.ai_memoire_sensible(m.contenu) and coalesce(m.niveau_preuve, 6) > 2
   order by m.importance desc, m.created_at desc limit greatest(1, least(coalesce(p_n, 10), 30));
end $$;
revoke all on function public.ai_memoire_a_arbitrer(int) from public, anon;
grant execute on function public.ai_memoire_a_arbitrer(int) to authenticated;

-- Compteurs de l'autopilote pour l'écran Mémoire.
create or replace function public.ai_memoire_autopilote_etat() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  return jsonb_build_object('valides_auto', (select count(*) from public.ai_agent_memory where statut = 'valide' and valide_mode = 'auto'),
    'valides_humain', (select count(*) from public.ai_agent_memory where statut = 'valide' and valide_mode = 'humain'),
    'a_arbitrer', (select count(*) from public.ai_agent_memory where statut = 'a_verifier' and task_id is null and public.ai_memoire_sensible(contenu) and coalesce(niveau_preuve, 6) > 2),
    'derniere_execution', (select max(at) from public.ai_actions where action = 'memoire_autopilote'),
    'archives_auto_30j', (select count(*) from public.ai_agent_memory_archive where motif like 'Autopilote%' and archived_at > now() - interval '30 days'));
end $$;
revoke all on function public.ai_memoire_autopilote_etat() from public, anon;
grant execute on function public.ai_memoire_autopilote_etat() to authenticated;
