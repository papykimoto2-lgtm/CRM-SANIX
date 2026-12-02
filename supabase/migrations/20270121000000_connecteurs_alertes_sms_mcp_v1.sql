-- Connecteurs V3 — alertes direction (Telegram, Slack), SMS (Africa's Talking, dans le circuit d'envoi gouverné existant) et passerelle MCP en lecture seule.
-- Rien n'est activé automatiquement : chaque connecteur passe « prêt » (désactivé) quand ses secrets existent, puis la direction l'active.

-- ───────── Registre : l'ancien « alertes_direction » devient Telegram ; Slack s'ajoute ─────────
update public.ai_connectors set code = 'alertes_telegram', nom = 'Alertes Telegram', risque = 'ecriture',
  description = 'Décisions requises, point du jour, rapports d''agents, demandes à approuver et paiements poussés sur le Telegram de la direction (bot).' where code = 'alertes_direction';
insert into public.ai_connectors(code, nom, description, risque, statut, plafond_jour) values
  ('alertes_telegram', 'Alertes Telegram', 'Décisions requises, point du jour, rapports d''agents, demandes à approuver et paiements poussés sur le Telegram de la direction (bot).', 'ecriture', 'a_configurer', 60),
  ('alertes_slack', 'Alertes Slack', 'Mêmes alertes dans un canal Slack (webhook entrant).', 'ecriture', 'a_configurer', 60)
on conflict (code) do nothing;
update public.ai_connectors set plafond_jour = 60 where code in ('alertes_telegram', 'alertes_slack');
update public.ai_connectors set nom = 'SMS (Africa''s Talking)', description = 'Relances par SMS quand WhatsApp n''est pas disponible : même gouvernance que WhatsApp et l''e-mail (consentement, désinscription STOP, validation ou autonomie, heures autorisées).', risque = 'ecriture', plafond_jour = 100 where code = 'sms';
update public.ai_connectors set nom = 'Passerelle MCP (lecture seule)', description = 'Serveurs MCP tiers déclarés par la direction : outils en liste blanche, lecture seule attestée, sorties traitées comme données non fiables.', risque = 'lecture', plafond_jour = 100 where code = 'mcp_generique';

-- ───────── Alertes : file d'envoi dédupliquée ─────────
create table if not exists public.ai_alertes (
  id         bigint generated always as identity primary key,
  canal      text not null check (canal in ('telegram', 'slack')),
  source     text not null check (length(source) between 2 and 40),
  source_id  text not null check (length(source_id) between 1 and 80),
  texte      text not null check (length(texte) between 1 and 1500),
  statut     text not null default 'en_attente' check (statut in ('en_attente', 'envoi', 'envoye', 'echec', 'abandonne')),
  tentatives smallint not null default 0,
  detail     text,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  unique (canal, source, source_id)
);
create index if not exists ai_alertes_file on public.ai_alertes (statut, id) where statut in ('en_attente', 'envoi');
alter table public.ai_alertes enable row level security;
revoke all on public.ai_alertes from anon, authenticated;

-- Mise en file (interne) : seulement vers les canaux ACTIFS, dans la limite du plafond journalier de chaque canal ; secrets masqués ; jamais bloquant.
create or replace function public.ai_alerte_enqueue(p_source text, p_source_id text, p_texte text) returns void
language plpgsql security definer set search_path = public as $$
declare c record; v text := public.ai_jarvis_fil_masquer(p_texte);
begin
  for c in select code, plafond_jour from public.ai_connectors where code in ('alertes_telegram', 'alertes_slack') and statut = 'actif' loop
    if (select count(*) from public.ai_alertes where canal = substr(c.code, 9) and created_at >= date_trunc('day', now() at time zone 'Africa/Abidjan') at time zone 'Africa/Abidjan') >= c.plafond_jour then continue; end if;
    insert into public.ai_alertes(canal, source, source_id, texte) values (substr(c.code, 9), p_source, p_source_id, left(v, 1500)) on conflict do nothing;
  end loop;
exception when others then null;
end $$;
revoke all on function public.ai_alerte_enqueue(text, text, text) from public, anon, authenticated;

create or replace function public.ai_alerte_depuis_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.auteur = 'directeur' and (new.contenu like 'DÉCISION REQUISE%' or new.contenu like 'POINT DU JOUR%') then
    perform public.ai_alerte_enqueue('dg', new.id::text, (case when new.contenu like 'POINT DU JOUR%' then '📊 ' else '🔔 ' end) || left(new.contenu, 1000));
  elsif new.auteur = 'agent' then
    perform public.ai_alerte_enqueue('agent', new.id::text, '📨 Rapport d''agent' || E'\n' || left(new.contenu, 1000));
  end if;
  return null;
exception when others then return null;
end $$;
drop trigger if exists ai_alerte_message_t on public.ai_executive_messages;
create trigger ai_alerte_message_t after insert on public.ai_executive_messages for each row execute function public.ai_alerte_depuis_message();

create or replace function public.ai_alerte_depuis_demande() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.ai_alerte_enqueue('demande', new.id::text, '🔔 Demande à approuver (' || case new.connecteur when 'mobile_money' then 'Mobile Money' else 'Agenda' end || ') : ' || new.resume || E'\nOuvrez l''onglet Connecteurs pour décider.');
  return null;
exception when others then return null;
end $$;
drop trigger if exists ai_alerte_demande_t on public.ai_connector_demandes;
create trigger ai_alerte_demande_t after insert on public.ai_connector_demandes for each row execute function public.ai_alerte_depuis_demande();

create or replace function public.ai_alerte_depuis_paiement() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.statut in ('accepte', 'ecart') and new.statut is distinct from old.statut then
    perform public.ai_alerte_enqueue('paiement', new.id::text || ':' || new.statut,
      case new.statut when 'accepte' then '✅ Paiement reçu : ' else '⚠️ Écart de paiement à examiner : ' end || to_char(new.montant, 'FM999G999G999') || ' FCFA — ' || new.objet);
  end if;
  return null;
exception when others then return null;
end $$;
drop trigger if exists ai_alerte_paiement_t on public.ai_paiements_mm;
create trigger ai_alerte_paiement_t after update of statut on public.ai_paiements_mm for each row execute function public.ai_alerte_depuis_paiement();

-- Réservation atomique par la fonction d'envoi (SKIP LOCKED) ; une alerte de plus de 6 h n'est plus envoyée (périmée) ; 3 essais au plus.
create or replace function public.ai_alertes_reserver(p_n int default 10) returns table (id bigint, canal text, texte text)
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  update public.ai_alertes a set statut = 'en_attente' where a.statut = 'envoi' and a.created_at < now() - interval '5 minutes' and a.tentatives < 3;
  update public.ai_alertes a set statut = 'abandonne', detail = coalesce(a.detail, 'périmée') where a.statut = 'en_attente' and (a.tentatives >= 3 or a.created_at < now() - interval '6 hours');
  return query update public.ai_alertes a set statut = 'envoi', tentatives = a.tentatives + 1
    where a.id in (select b.id from public.ai_alertes b where b.statut = 'en_attente' order by b.id for update skip locked limit greatest(1, least(coalesce(p_n, 10), 20)))
    returning a.id, a.canal, a.texte;
end $$;
revoke all on function public.ai_alertes_reserver(int) from public, anon, authenticated;
grant execute on function public.ai_alertes_reserver(int) to service_role;

create or replace function public.ai_alerte_resultat(p_id bigint, p_ok boolean, p_detail text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  update public.ai_alertes set statut = case when coalesce(p_ok, false) then 'envoye' when tentatives >= 3 then 'echec' else 'en_attente' end,
         sent_at = case when coalesce(p_ok, false) then now() else sent_at end, detail = left(public.ai_jarvis_fil_masquer(p_detail), 200) where id = p_id and statut = 'envoi';
end $$;
revoke all on function public.ai_alerte_resultat(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.ai_alerte_resultat(bigint, boolean, text) to service_role;

create or replace function public.ai_alertes_liste(p_n int default 20) returns table (id bigint, canal text, source text, statut text, detail text, extrait text, created_at timestamptz, sent_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.ai_is_direction()) then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  return query select a.id, a.canal, a.source, a.statut, a.detail, left(a.texte, 140), a.created_at, a.sent_at from public.ai_alertes a order by a.id desc limit greatest(1, least(coalesce(p_n, 20), 50));
end $$;
revoke all on function public.ai_alertes_liste(int) from public, anon;
grant execute on function public.ai_alertes_liste(int) to authenticated, service_role;

-- ───────── SMS entrant (Africa's Talking) : réponse STOP → désinscription par le déclencheur existant ai_on_message ─────────
create or replace function public.ai_sms_entrant(p_phone text, p_texte text, p_ext_id text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.ai_prospects;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select * into p from public.ai_prospects where phone_norm = public.ai_norm_phone(p_phone) limit 1;
  if p.id is null then
    insert into public.ai_actions(agent, action, payload, ok, cout_usd) values ('connecteur', 'sms_entrant_inconnu', '{}'::jsonb, true, 0);
    return jsonb_build_object('ok', false, 'inconnu', true);
  end if;
  insert into public.ai_messages(prospect_id, canal, sens, auteur, contenu, statut, external_id)
  values (p.id, 'sms', 'entrant', 'prospect', left(btrim(coalesce(p_texte, '')), 1000), 'recu', nullif(left(p_ext_id, 80), '')) on conflict do nothing;
  return jsonb_build_object('ok', true, 'opt_out', (select opt_out from public.ai_prospects where id = p.id));
end $$;
revoke all on function public.ai_sms_entrant(text, text, text) from public, anon, authenticated;
grant execute on function public.ai_sms_entrant(text, text, text) to service_role;

-- ───────── Passerelle MCP : serveurs déclarés par la direction, outils en liste blanche, lecture seule attestée ─────────
create table if not exists public.ai_mcp_serveurs (
  code       text primary key check (code ~ '^[a-z0-9_]{3,30}$'),
  nom        text not null check (length(nom) between 2 and 80),
  url        text not null check (url ~ '^https://[^/@\s]+\.[^/@\s]+(/[^\s]*)?$' and length(url) <= 300),
  secret_nom text check (secret_nom is null or secret_nom ~ '^MCP_[A-Z0-9_]{3,40}$'),
  outils     text[] not null check (cardinality(outils) between 1 and 10),
  lecture_seule_attestee boolean not null default false check (lecture_seule_attestee),
  actif      boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ai_mcp_serveurs enable row level security;
revoke all on public.ai_mcp_serveurs from anon, authenticated;

create or replace function public.ai_mcp_serveur_enregistrer(p_code text, p_nom text, p_url text, p_secret_nom text, p_outils text[], p_attestation boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_host text; o text;
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  if not coalesce(p_attestation, false) then raise exception 'Attestation de lecture seule obligatoire : seuls des outils qui ne modifient rien peuvent être autorisés'; end if;
  v_host := lower(substring(p_url from '^https://([^/:]+)'));
  if v_host is null or v_host ~ '^(localhost|[0-9.]+|0x[0-9a-f]+)$' or v_host ~ '\.(local|internal|localhost|lan|home|corp)$' or v_host ~ '^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.)' or p_url ~ '^https://[^/]*:' then
    raise exception 'URL refusée : hôte local, interne, adresse IP ou port non standard interdits'; end if;
  foreach o in array coalesce(p_outils, '{}') loop
    if o !~ '^[A-Za-z0-9_.-]{1,60}$' then raise exception 'Nom d''outil invalide : %', left(o, 40); end if;
  end loop;
  insert into public.ai_mcp_serveurs(code, nom, url, secret_nom, outils, lecture_seule_attestee, created_by) values (p_code, btrim(p_nom), p_url, nullif(btrim(coalesce(p_secret_nom, '')), ''), p_outils, true, auth.uid())
  on conflict (code) do update set nom = excluded.nom, url = excluded.url, secret_nom = excluded.secret_nom, outils = excluded.outils, actif = false, updated_at = now();
  insert into public.ai_actions(agent, action, payload, ok, cout_usd) values ('connecteur', 'mcp_serveur_declare', jsonb_build_object('code', p_code, 'outils', p_outils, 'par', auth.uid()), true, 0);
  return jsonb_build_object('ok', true, 'actif', false, 'info', 'Serveur déclaré, désactivé : activez-le après avoir vérifié ses outils.');
end $$;
revoke all on function public.ai_mcp_serveur_enregistrer(text, text, text, text, text[], boolean) from public, anon;
grant execute on function public.ai_mcp_serveur_enregistrer(text, text, text, text, text[], boolean) to authenticated;

create or replace function public.ai_mcp_serveur_activer(p_code text, p_actif boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  update public.ai_mcp_serveurs set actif = coalesce(p_actif, false), updated_at = now() where code = p_code;
  if not found then raise exception 'Serveur introuvable'; end if;
  insert into public.ai_actions(agent, action, payload, ok, cout_usd) values ('connecteur', 'mcp_serveur_statut', jsonb_build_object('code', p_code, 'actif', coalesce(p_actif, false), 'par', auth.uid()), true, 0);
end $$;
revoke all on function public.ai_mcp_serveur_activer(text, boolean) from public, anon;
grant execute on function public.ai_mcp_serveur_activer(text, boolean) to authenticated;

create or replace function public.ai_mcp_serveurs_liste() returns table (code text, nom text, url text, secret_nom text, outils text[], actif boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.ai_is_direction()) then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  return query select s.code, s.nom, s.url, s.secret_nom, s.outils, s.actif from public.ai_mcp_serveurs s order by s.code;
end $$;
revoke all on function public.ai_mcp_serveurs_liste() from public, anon;
grant execute on function public.ai_mcp_serveurs_liste() to authenticated, service_role;

-- Résolution d'un appel d'agent : connecteur actif + plafond, serveur actif, outil en liste blanche.
create or replace function public.ai_mcp_pour_appel(p_agent uuid, p_task uuid, p_code text, p_outil text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.ai_mcp_serveurs;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select * into s from public.ai_mcp_serveurs where code = p_code;
  if s.code is null or not s.actif then raise exception 'Serveur MCP inconnu ou désactivé : %', left(coalesce(p_code, ''), 30); end if;
  if not (p_outil = any (s.outils)) then raise exception 'Outil non autorisé sur ce serveur (liste blanche) : %', left(coalesce(p_outil, ''), 40); end if;
  perform public.ai_connector_usage('mcp_generique', p_agent, p_task, jsonb_build_object('serveur', p_code, 'outil', p_outil));
  return jsonb_build_object('url', s.url, 'secret_nom', s.secret_nom, 'nom', s.nom);
end $$;
revoke all on function public.ai_mcp_pour_appel(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.ai_mcp_pour_appel(uuid, uuid, text, text) to service_role;

-- Attribution (ajout seulement) : la passerelle MCP est réservée au DG et au directeur commercial.
update public.ai_agents set outils = (select array_agg(distinct x order by x) from unnest(outils || array['appeler_mcp', 'lister_mcp']) x), updated_at = now()
 where archived_at is null and code in ('sanix_ai_general_director', 'sanix_ai_sales_director');
