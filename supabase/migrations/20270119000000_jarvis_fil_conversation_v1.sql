-- Continuité de mémoire de Jarvis et des agents (V1).
-- 1) Fil de conversation durable de Jarvis (conversation, session, agent, type, mission, métadonnées), jamais remplacé par un résumé.
-- 2) Récupération contextuelle : derniers échanges + recherche plein texte dans tout l'historique + fenêtre temporelle (« hier »), dialogue DG et engagements.
-- 3) Mémoire d'équipe cloisonnée (périmètre ai_collab_scope) pour les agents.
-- 4) Diagnostic de continuité. Accès uniquement par RPC (RLS sans politique) ; secrets masqués.

create table if not exists public.ai_jarvis_fil (
  id              bigint generated always as identity primary key,
  user_id         uuid not null,
  conversation_id uuid not null,
  session_id      text check (session_id is null or length(session_id) <= 64),
  role            text not null check (role in ('user', 'assistant')),
  type            text not null default 'message' check (type in ('message', 'action', 'rupture')),
  canal           text not null default 'llm' check (canal in ('llm', 'local')),
  agent_id        uuid references public.ai_agents(id) on delete set null,
  task_id         uuid references public.ai_agent_tasks(id) on delete set null,
  contenu         text not null check (length(contenu) between 1 and 4000),
  meta            jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  fts             tsvector generated always as (to_tsvector('french'::regconfig, contenu)) stored
);
create index if not exists ai_jarvis_fil_user_idx on public.ai_jarvis_fil (user_id, id desc);
create index if not exists ai_jarvis_fil_conv_idx on public.ai_jarvis_fil (conversation_id, id);
create index if not exists ai_jarvis_fil_fts_idx on public.ai_jarvis_fil using gin (fts);
alter table public.ai_jarvis_fil enable row level security;
revoke all on public.ai_jarvis_fil from anon, authenticated;

create or replace function public.ai_jarvis_fil_masquer(p_txt text) returns text
language sql immutable as $$
  select left(regexp_replace(regexp_replace(btrim(coalesce(p_txt, '')),
    '(sk-[A-Za-z0-9_-]{10,}|sbp_[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{20,})', '[secret masqué]', 'g'),
    '((mot de passe|password|passwd|mdp|token|secret|api[ _-]?key|cle api)\s*[:=]\s*)\S+', '\1[masqué]', 'gi'), 4000)
$$;

-- Écriture unique : une conversation continue tant que l'intervalle reste < 12 h et qu'aucune rupture n'a été demandée.
create or replace function public.ai_jarvis_fil_ecrire_interne(p_user uuid, p_role text, p_contenu text, p_canal text, p_type text default 'message',
  p_session text default null, p_agent uuid default null, p_task uuid default null, p_meta jsonb default '{}'::jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v text := public.ai_jarvis_fil_masquer(p_contenu); l public.ai_jarvis_fil; v_conv uuid; v_id bigint;
begin
  if p_user is null or length(v) < 1 then return null; end if;
  if p_type not in ('message', 'action', 'rupture') then raise exception 'Type invalide'; end if;
  if pg_column_size(coalesce(p_meta, '{}'::jsonb)) > 4000 then raise exception 'Métadonnées trop volumineuses'; end if;
  select * into l from public.ai_jarvis_fil where user_id = p_user order by id desc limit 1;
  v_conv := case when l.id is null or l.type = 'rupture' or l.created_at < now() - interval '12 hours' then gen_random_uuid() else l.conversation_id end;
  if p_type = 'rupture' then v_conv := coalesce(l.conversation_id, gen_random_uuid()); end if;
  insert into public.ai_jarvis_fil(user_id, conversation_id, session_id, role, type, canal, agent_id, task_id, contenu, meta)
  values (p_user, v_conv, left(p_session, 64), p_role, p_type, case when p_canal = 'local' then 'local' else 'llm' end, p_agent, p_task, v, coalesce(p_meta, '{}'::jsonb))
  returning id into v_id;
  delete from public.ai_jarvis_fil where user_id = p_user and (created_at < now() - interval '365 days'
    or id in (select id from public.ai_jarvis_fil where user_id = p_user order by id desc offset 3000));
  return v_id;
end $$;
revoke all on function public.ai_jarvis_fil_ecrire_interne(uuid, text, text, text, text, text, uuid, uuid, jsonb) from public, anon, authenticated;

-- Écriture par le serveur (tour du modèle) : service_role.
create or replace function public.ai_jarvis_fil_ecrire(p_user uuid, p_role text, p_contenu text, p_canal text default 'llm', p_type text default 'message',
  p_session text default null, p_meta jsonb default '{}'::jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_agent uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if p_role not in ('user', 'assistant') then raise exception 'Rôle invalide'; end if;
  if p_role = 'assistant' then select id into v_agent from public.ai_agents where code = 'jarvis'; end if;
  return public.ai_jarvis_fil_ecrire_interne(p_user, p_role, p_contenu, p_canal, p_type, p_session, v_agent, null, p_meta);
end $$;
revoke all on function public.ai_jarvis_fil_ecrire(uuid, text, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.ai_jarvis_fil_ecrire(uuid, text, text, text, text, text, jsonb) to service_role;

-- Écriture par le navigateur (réponses locales, résultats d'actions) : direction uniquement, fil de l'appelant.
create or replace function public.ai_jarvis_fil_ajouter(p_role text, p_contenu text, p_canal text default 'local', p_type text default 'message', p_session text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_agent uuid;
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  if p_role not in ('user', 'assistant') then raise exception 'Rôle invalide'; end if;
  if p_type not in ('message', 'action') then raise exception 'Type invalide'; end if;
  if p_role = 'assistant' then select id into v_agent from public.ai_agents where code = 'jarvis'; end if;
  return public.ai_jarvis_fil_ecrire_interne(auth.uid(), p_role, p_contenu, 'local', p_type, p_session, v_agent, null, '{}'::jsonb);
end $$;
revoke all on function public.ai_jarvis_fil_ajouter(text, text, text, text, text) from public, anon;
grant execute on function public.ai_jarvis_fil_ajouter(text, text, text, text, text) to authenticated;

-- Fil de la conversation en cours (12 h, depuis la dernière rupture) : du plus ancien au plus récent.
create or replace function public.ai_jarvis_fil_lire(p_user uuid, p_n int default 16)
returns table (id bigint, role text, type text, canal text, contenu text, created_at timestamptz, conversation_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare l public.ai_jarvis_fil;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select * into l from public.ai_jarvis_fil f where f.user_id = p_user order by f.id desc limit 1;
  if l.id is null or l.type = 'rupture' or l.created_at < now() - interval '12 hours' then return; end if;
  return query select x.id, x.role, x.type, x.canal, x.contenu, x.created_at, x.conversation_id from (
    select f.id, f.role, f.type, f.canal, f.contenu, f.created_at, f.conversation_id from public.ai_jarvis_fil f
     where f.user_id = p_user and f.conversation_id = l.conversation_id and f.type <> 'rupture' order by f.id desc limit greatest(1, least(coalesce(p_n, 16), 40))) x order by x.id;
end $$;
revoke all on function public.ai_jarvis_fil_lire(uuid, int) from public, anon, authenticated;
grant execute on function public.ai_jarvis_fil_lire(uuid, int) to service_role;

-- « Nouvelle conversation » : ouvre une nouvelle conversation SANS rien effacer (l'historique reste consultable par la recherche).
create or replace function public.ai_jarvis_fil_nouvelle() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  perform public.ai_jarvis_fil_ecrire_interne(auth.uid(), 'assistant', '[nouvelle conversation]', 'local', 'rupture', null, null, null, '{}'::jsonb);
end $$;
revoke all on function public.ai_jarvis_fil_nouvelle() from public, anon;
grant execute on function public.ai_jarvis_fil_nouvelle() to authenticated;

-- Récupération contextuelle : anciens échanges pertinents (plein texte français, requête permissive + fenêtre temporelle), dialogue avec le DG, engagements et actions récents.
-- Chaque élément porte une référence traçable (msg#, dg#). Rien n'est fabriqué : sans résultat, les listes sont vides.
create or replace function public.ai_jarvis_rappel(p_user uuid, p_q text, p_depuis timestamptz default null, p_jusqu timestamptz default null, p_exclure bigint[] default '{}'::bigint[])
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz := clock_timestamp(); q tsquery; v_old jsonb; v_dg jsonb; v_eng jsonb; v_to timestamptz := coalesce(p_jusqu, now());
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  begin q := replace(plainto_tsquery('french'::regconfig, left(coalesce(p_q, ''), 500))::text, '&', '|')::tsquery; exception when others then q := null; end;
  if q is not null and numnode(q) = 0 then q := null; end if;

  select coalesce(jsonb_agg(jsonb_build_object('ref', 'msg#' || x.id, 'quand', x.created_at, 'role', x.role, 'canal', x.canal, 'extrait', left(x.contenu, 600), 'rang', round(x.score::numeric, 3)) order by x.created_at), '[]'::jsonb)
    into v_old from (
      select f.id, f.created_at, f.role, f.canal, f.contenu,
             (case when q is not null and f.fts @@ q then ts_rank(f.fts, q) else 0 end
              + case when p_depuis is not null and f.created_at >= p_depuis and f.created_at < v_to then .5 else 0 end) as score
        from public.ai_jarvis_fil f
       where f.user_id = p_user and f.type <> 'rupture' and f.id <> all (coalesce(p_exclure, '{}'::bigint[]))
         and ((q is not null and f.fts @@ q) or (p_depuis is not null and f.created_at >= p_depuis and f.created_at < v_to))
       order by score desc, f.created_at desc limit 8) x;

  select coalesce(jsonb_agg(jsonb_build_object('ref', 'dg#' || y.id, 'quand', y.created_at, 'auteur', y.auteur, 'canal', y.canal, 'extrait', left(y.contenu, 500)) order by y.created_at), '[]'::jsonb)
    into v_dg from (
      select m.id, m.created_at, m.auteur, m.canal, m.contenu from public.ai_executive_messages m
       where m.auteur in ('president', 'directeur') and m.created_at > now() - interval '180 days'
         and ((q is not null and to_tsvector('french'::regconfig, m.contenu) @@ q) or (p_depuis is not null and m.created_at >= p_depuis and m.created_at < v_to))
       order by m.created_at desc limit 4) y;

  select coalesce(jsonb_agg(jsonb_build_object('ref', 'msg#' || z.id, 'quand', z.created_at, 'extrait', left(z.contenu, 400)) order by z.created_at), '[]'::jsonb)
    into v_eng from (
      select f.id, f.created_at, f.contenu from public.ai_jarvis_fil f
       where f.user_id = p_user and f.type = 'action' and f.created_at > now() - interval '14 days' order by f.id desc limit 8) z;

  return jsonb_build_object('disponible', true, 'anciens', v_old, 'dg', v_dg, 'engagements', v_eng,
    'fenetre', case when p_depuis is null then null else jsonb_build_object('depuis', p_depuis, 'jusqu', v_to) end,
    'nb', jsonb_build_object('anciens', jsonb_array_length(v_old), 'dg', jsonb_array_length(v_dg), 'engagements', jsonb_array_length(v_eng)),
    'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $$;
revoke all on function public.ai_jarvis_rappel(uuid, text, timestamptz, timestamptz, bigint[]) from public, anon, authenticated;
grant execute on function public.ai_jarvis_rappel(uuid, text, timestamptz, timestamptz, bigint[]) to service_role;

-- Mémoire d'équipe : un agent retrouve les souvenirs des autres agents de son PÉRIMÈTRE (ai_collab_scope), jamais ceux d'une autre direction ni les conversations privées de Jarvis.
-- Chaque consultation est journalisée (audit des accès).
create or replace function public.ai_memoire_equipe(p_agent uuid, p_q text, p_n int default 6)
returns table (ref text, agent_nom text, contenu text, statut text, niveau_preuve smallint, fiabilite int, source text, quand timestamptz)
language plpgsql security definer set search_path = public as $$
declare q tsquery; v_n int := greatest(1, least(coalesce(p_n, 6), 8)); v_rows int;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if not exists (select 1 from public.ai_agents where id = p_agent and archived_at is null) then raise exception 'Agent introuvable'; end if;
  begin q := replace(plainto_tsquery('french'::regconfig, left(coalesce(p_q, ''), 300))::text, '&', '|')::tsquery; exception when others then q := null; end;
  if q is null or numnode(q) = 0 then raise exception 'Requête trop courte'; end if;
  return query
  select 'mem#' || m.id, a.nom, left(m.contenu, 600), m.statut, m.niveau_preuve,
         public.ai_memoire_fiabilite(m.statut, m.niveau_preuve, coalesce(m.valide_at, m.created_at)), m.source, m.created_at
    from public.ai_agent_memory m join public.ai_agents a on a.id = m.agent_id
   where m.agent_id <> p_agent and m.agent_id in (select public.ai_collab_scope(p_agent)) and m.fts @@ q
   order by (m.statut = 'valide') desc, ts_rank(m.fts, q) desc, m.created_at desc limit v_n;
  get diagnostics v_rows = row_count;
  insert into public.ai_actions(agent, action, agent_id, payload, ok, cout_usd)
  values ('memoire', 'memoire_equipe', p_agent, jsonb_build_object('resultats', v_rows), true, 0);
end $$;
revoke all on function public.ai_memoire_equipe(uuid, text, int) from public, anon, authenticated;
grant execute on function public.ai_memoire_equipe(uuid, text, int) to service_role;

-- Diagnostic de continuité (direction) : persistance, récupération, génération. Aucun contenu de message n'est exposé.
create or replace function public.ai_memoire_diagnostic() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.ai_is_direction()) then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  return jsonb_build_object(
    'fil', jsonb_build_object('messages', (select count(*) from public.ai_jarvis_fil where type <> 'rupture'), 'conversations', (select count(distinct conversation_id) from public.ai_jarvis_fil),
      'dernier', (select max(created_at) from public.ai_jarvis_fil), 'sessions_24h', (select count(distinct session_id) from public.ai_jarvis_fil where created_at > now() - interval '24 hours')),
    'generation_24h', jsonb_build_object(
      'modele', (select count(*) from public.ai_jarvis_fil where role = 'assistant' and canal = 'llm' and type = 'message' and created_at > now() - interval '24 hours'),
      'locales', (select count(*) from public.ai_jarvis_fil where role = 'assistant' and canal = 'local' and type = 'message' and created_at > now() - interval '24 hours')),
    'recuperation_24h', coalesce((select jsonb_build_object('appels', count(*), 'echecs', count(*) filter (where not ok),
        'sans_resultat', count(*) filter (where coalesce((payload ->> 'anciens')::int, 0) = 0 and coalesce((payload ->> 'dg')::int, 0) = 0),
        'ms_moyen', round(avg((payload ->> 'ms')::numeric)), 'ms_max', max((payload ->> 'ms')::numeric),
        'fil_moyen', round(avg((payload ->> 'fil')::numeric), 1), 'souvenirs_moyen', round(avg((payload ->> 'souvenirs')::numeric), 1))
        from public.ai_actions where agent = 'jarvis' and action = 'jarvis_contexte' and at > now() - interval '24 hours'), '{}'::jsonb),
    'jarvis_memoire', jsonb_build_object('actifs', (select count(*) from public.ai_jarvis_memory where archived_at is null),
      'appris_seul', (select count(*) from public.ai_jarvis_memory where archived_at is null and source = 'auto'), 'archives', (select count(*) from public.ai_jarvis_memory where archived_at is not null)),
    'agents_memoire', jsonb_build_object('souvenirs', (select count(*) from public.ai_agent_memory), 'valides', (select count(*) from public.ai_agent_memory where statut = 'valide'),
      'partages', (select count(*) from public.ai_agent_memory where agent_id is null), 'appris_du_web', (select count(*) from public.ai_agent_memory where 'recherche_web' = any(tags)),
      'consultations_equipe_24h', (select count(*) from public.ai_actions where action = 'memoire_equipe' and at > now() - interval '24 hours')),
    'dialogue_dg', jsonb_build_object('messages_30j', (select count(*) from public.ai_executive_messages where created_at > now() - interval '30 days'),
      'whatsapp_30j', (select count(*) from public.ai_executive_messages where canal = 'whatsapp' and created_at > now() - interval '30 days')));
end $$;
revoke all on function public.ai_memoire_diagnostic() from public, anon;
grant execute on function public.ai_memoire_diagnostic() to authenticated, service_role;
