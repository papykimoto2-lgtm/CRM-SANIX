-- Connecteurs V2 — Google Agenda et Mobile Money (CinetPay) : actions d'ÉCRITURE soumises à la confirmation de la direction.
-- Principe : un agent ou Jarvis PROPOSE (demande en attente) ; la direction approuve ; seule la fonction Edge `ai-connectors` exécute (secrets côté serveur).
-- Aucune écriture comptable n'est générée automatiquement (SYSCOHADA : l'enregistrement comptable reste une décision humaine).

create table if not exists public.ai_connector_demandes (
  id          uuid primary key default gen_random_uuid(),
  connecteur  text not null references public.ai_connectors(code),
  agent_id    uuid references public.ai_agents(id) on delete set null,
  task_id     uuid references public.ai_agent_tasks(id) on delete set null,
  origine     text not null default 'agent' check (origine in ('agent', 'jarvis')),
  payload     jsonb not null,
  resume      text not null check (length(resume) between 5 and 300),
  statut      text not null default 'en_attente' check (statut in ('en_attente', 'approuvee', 'en_execution', 'executee', 'echec', 'refusee', 'expiree')),
  decide_par  uuid,
  decide_at   timestamptz,
  motif       text,
  resultat    jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists ai_connector_demandes_statut on public.ai_connector_demandes (statut, created_at desc);
alter table public.ai_connector_demandes enable row level security;
revoke all on public.ai_connector_demandes from anon, authenticated;

create table if not exists public.ai_paiements_mm (
  id             uuid primary key default gen_random_uuid(),
  transaction_id text not null unique check (transaction_id ~ '^SX[a-z0-9]{6,30}$'),
  demande_id     uuid unique references public.ai_connector_demandes(id) on delete set null,
  provider       text not null default 'cinetpay',
  client_rid     text,
  prospect_id    uuid references public.ai_prospects(id) on delete set null,
  montant        integer not null check (montant between 100 and 5000000),
  devise         text not null default 'XOF',
  objet          text not null check (length(objet) between 3 and 200),
  statut         text not null default 'attente' check (statut in ('attente', 'accepte', 'refuse', 'ecart')),
  lien           text,
  methode        text,
  paye_at        timestamptz,
  verif          jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists ai_paiements_mm_client on public.ai_paiements_mm (client_rid, created_at desc);
create index if not exists ai_paiements_mm_prospect on public.ai_paiements_mm (prospect_id, created_at desc);
alter table public.ai_paiements_mm enable row level security;
revoke all on public.ai_paiements_mm from anon, authenticated;

-- Création d'une demande par un agent (service_role) : connecteur actif + plafond du jour (passerelle), charge utile validée, doublons évités.
create or replace function public.ai_connector_demande_creer(p_agent uuid, p_task uuid, p_connecteur text, p_payload jsonb, p_origine text default 'agent') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_resume text; v_id uuid; v_n int; v_deb timestamptz; v_fin timestamptz; v_m numeric; v_obj text; v_titre text; v_mail text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if p_connecteur not in ('google_calendar', 'mobile_money') then raise exception 'Connecteur sans action d''écriture : %', p_connecteur; end if;
  if p_origine not in ('agent', 'jarvis') then raise exception 'Origine invalide'; end if;
  if p_connecteur = 'google_calendar' then
    v_titre := btrim(coalesce(p_payload ->> 'titre', ''));
    if length(v_titre) < 3 or length(v_titre) > 120 then raise exception 'Titre du rendez-vous : 3 à 120 caractères'; end if;
    begin v_deb := (p_payload ->> 'debut')::timestamptz; v_fin := (p_payload ->> 'fin')::timestamptz; exception when others then raise exception 'Dates invalides (ISO 8601 attendu)'; end;
    if v_deb is null or v_fin is null or v_fin <= v_deb then raise exception 'La fin doit suivre le début'; end if;
    if v_fin - v_deb > interval '4 hours' then raise exception 'Rendez-vous limité à 4 heures'; end if;
    if v_deb < now() or v_deb > now() + interval '120 days' then raise exception 'Début hors de la plage autorisée (futur, 120 jours au plus)'; end if;
    v_mail := nullif(btrim(coalesce(p_payload ->> 'invite_email', '')), '');
    if v_mail is not null and v_mail !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail de l''invité invalide'; end if;
    p_payload := jsonb_build_object('titre', v_titre, 'debut', v_deb, 'fin', v_fin, 'invite_email', v_mail, 'description', left(btrim(coalesce(p_payload ->> 'description', '')), 500));
    v_resume := left('RDV « ' || v_titre || ' » le ' || to_char(v_deb at time zone 'Africa/Abidjan', 'DD/MM/YYYY à HH24:MI'), 300);
  else
    begin v_m := (p_payload ->> 'montant')::numeric; exception when others then raise exception 'Montant invalide'; end;
    if v_m is null or v_m <> trunc(v_m) or v_m < 100 or v_m > 5000000 or mod(v_m, 5) <> 0 then raise exception 'Montant : entier en FCFA, de 100 à 5 000 000, multiple de 5'; end if;
    v_obj := btrim(coalesce(p_payload ->> 'objet', ''));
    if length(v_obj) < 3 or length(v_obj) > 120 then raise exception 'Objet du paiement : 3 à 120 caractères'; end if;
    p_payload := jsonb_build_object('montant', v_m::int, 'objet', v_obj, 'client_rid', nullif(btrim(coalesce(p_payload ->> 'client_rid', '')), ''), 'prospect_id', nullif(p_payload ->> 'prospect_id', ''));
    if p_payload ->> 'prospect_id' is not null and not exists (select 1 from public.ai_prospects where id = (p_payload ->> 'prospect_id')::uuid) then raise exception 'Prospect introuvable'; end if;
    v_resume := left('Lien de paiement ' || to_char(v_m, 'FM999G999G999') || ' FCFA — ' || v_obj, 300);
  end if;
  -- doublon en attente (même agent, même charge utile) : renvoyé tel quel
  select id into v_id from public.ai_connector_demandes where connecteur = p_connecteur and statut = 'en_attente' and agent_id is not distinct from p_agent and payload = p_payload limit 1;
  if v_id is not null then return jsonb_build_object('ok', true, 'doublon', true, 'demande_id', v_id, 'statut', 'en_attente'); end if;
  select count(*) into v_n from public.ai_connector_demandes where statut = 'en_attente' and agent_id is not distinct from p_agent;
  if v_n >= 5 then raise exception 'Plafond de 5 demandes en attente atteint : attends la décision de la direction'; end if;
  perform public.ai_connector_usage(p_connecteur, p_agent, p_task, jsonb_build_object('demande', true));
  insert into public.ai_connector_demandes(connecteur, agent_id, task_id, origine, payload, resume) values (p_connecteur, p_agent, p_task, p_origine, p_payload, v_resume) returning id into v_id;
  return jsonb_build_object('ok', true, 'demande_id', v_id, 'statut', 'en_attente', 'resume', v_resume,
    'info', 'Demande transmise à la direction : rien n''est exécuté tant qu''elle n''est pas approuvée.');
end $$;
revoke all on function public.ai_connector_demande_creer(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.ai_connector_demande_creer(uuid, uuid, text, jsonb, text) to service_role;

-- Liste pour la direction (et Jarvis côté serveur) : en attente d'abord ; les demandes en attente depuis plus de 3 jours expirent.
create or replace function public.ai_connector_demandes_liste(p_n int default 30) returns table (id uuid, connecteur text, agent_nom text, origine text, resume text, statut text, motif text, resultat jsonb, created_at timestamptz, decide_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.ai_is_direction()) then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  update public.ai_connector_demandes x set statut = 'expiree', updated_at = now() where x.statut = 'en_attente' and x.created_at < now() - interval '3 days';
  return query select d.id, d.connecteur, a.nom, d.origine, d.resume, d.statut, d.motif, d.resultat, d.created_at, d.decide_at
    from public.ai_connector_demandes d left join public.ai_agents a on a.id = d.agent_id
   order by (d.statut = 'en_attente') desc, d.created_at desc limit greatest(1, least(coalesce(p_n, 30), 100));
end $$;
revoke all on function public.ai_connector_demandes_liste(int) from public, anon;
grant execute on function public.ai_connector_demandes_liste(int) to authenticated, service_role;

-- Décision de la direction : approuver ou refuser (une seule fois, depuis « en attente »).
create or replace function public.ai_connector_demande_decider(p_id uuid, p_ok boolean, p_motif text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.ai_connector_demandes;
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  select * into d from public.ai_connector_demandes where id = p_id for update;
  if d.id is null then raise exception 'Demande introuvable'; end if;
  if d.statut <> 'en_attente' then raise exception 'Demande déjà traitée (%)', d.statut; end if;
  if d.created_at < now() - interval '3 days' then
    update public.ai_connector_demandes set statut = 'expiree', updated_at = now() where id = p_id; raise exception 'Demande expirée : à redemander'; end if;
  update public.ai_connector_demandes set statut = case when coalesce(p_ok, false) then 'approuvee' else 'refusee' end, decide_par = auth.uid(), decide_at = now(), motif = left(p_motif, 300), updated_at = now() where id = p_id;
  insert into public.ai_actions(agent, action, agent_id, payload, ok, cout_usd)
  values ('connecteur', 'connecteur_decision', d.agent_id, jsonb_build_object('demande', p_id, 'connecteur', d.connecteur, 'approuvee', coalesce(p_ok, false), 'par', auth.uid()), true, 0);
  return jsonb_build_object('ok', true, 'statut', case when coalesce(p_ok, false) then 'approuvee' else 'refusee' end);
end $$;
revoke all on function public.ai_connector_demande_decider(uuid, boolean, text) from public, anon;
grant execute on function public.ai_connector_demande_decider(uuid, boolean, text) to authenticated;

-- Prise en charge atomique par la fonction Edge : approuvee → en_execution (une seule exécution possible).
create or replace function public.ai_connector_demande_prendre(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.ai_connector_demandes;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  update public.ai_connector_demandes set statut = 'en_execution', updated_at = now() where id = p_id and statut = 'approuvee' returning * into d;
  if d.id is null then raise exception 'Demande non approuvée ou déjà exécutée'; end if;
  return jsonb_build_object('id', d.id, 'connecteur', d.connecteur, 'payload', d.payload, 'agent_id', d.agent_id);
end $$;
revoke all on function public.ai_connector_demande_prendre(uuid) from public, anon, authenticated;
grant execute on function public.ai_connector_demande_prendre(uuid) to service_role;

create or replace function public.ai_connector_demande_resultat(p_id uuid, p_ok boolean, p_resultat jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  update public.ai_connector_demandes set statut = case when coalesce(p_ok, false) then 'executee' else 'echec' end, resultat = left(coalesce(p_resultat, '{}'::jsonb)::text, 3000)::jsonb, updated_at = now()
   where id = p_id and statut = 'en_execution';
  if not found then raise exception 'Demande non en cours d''exécution'; end if;
  insert into public.ai_actions(agent, action, payload, ok, cout_usd) values ('connecteur', 'connecteur_execution', jsonb_build_object('demande', p_id), coalesce(p_ok, false), 0);
end $$;
revoke all on function public.ai_connector_demande_resultat(uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.ai_connector_demande_resultat(uuid, boolean, jsonb) to service_role;

-- Paiements : création idempotente à l'exécution, mise à jour vérifiée (le webhook n'est jamais cru sur parole : la fonction Edge interroge le fournisseur).
create or replace function public.ai_paiement_creer(p_demande uuid, p_tx text, p_lien text, p_montant int, p_objet text, p_client_rid text, p_prospect uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  insert into public.ai_paiements_mm(transaction_id, demande_id, client_rid, prospect_id, montant, objet, lien)
  values (p_tx, p_demande, p_client_rid, p_prospect, p_montant, p_objet, p_lien)
  on conflict (demande_id) do update set lien = coalesce(public.ai_paiements_mm.lien, excluded.lien) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.ai_paiement_creer(uuid, text, text, int, text, text, uuid) from public, anon, authenticated;
grant execute on function public.ai_paiement_creer(uuid, text, text, int, text, text, uuid) to service_role;

create or replace function public.ai_paiement_maj(p_tx text, p_statut text, p_montant int, p_devise text, p_methode text, p_paye_at timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.ai_paiements_mm; v_new text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if p_statut not in ('attente', 'accepte', 'refuse') then raise exception 'Statut invalide'; end if;
  select * into p from public.ai_paiements_mm where transaction_id = p_tx for update;
  if p.id is null then return jsonb_build_object('ok', false, 'inconnu', true); end if;
  if p.statut = 'accepte' then return jsonb_build_object('ok', true, 'deja', true, 'statut', 'accepte'); end if;   -- un paiement accepté est définitif
  -- Un « accepté » dont le montant ou la devise diffère de la demande n'est JAMAIS enregistré comme accepté : écart à examiner.
  v_new := case when p_statut = 'accepte' and (p_montant is distinct from p.montant or coalesce(p_devise, 'XOF') <> p.devise) then 'ecart' else p_statut end;
  update public.ai_paiements_mm set statut = v_new, methode = coalesce(left(p_methode, 40), methode), paye_at = case when v_new = 'accepte' then coalesce(p_paye_at, now()) else paye_at end,
         verif = verif || jsonb_build_object('derniere_verification', now(), 'montant_recu', p_montant, 'devise_recue', p_devise), updated_at = now() where id = p.id;
  insert into public.ai_actions(agent, action, payload, ok, cout_usd) values ('connecteur', 'paiement_maj', jsonb_build_object('tx', p_tx, 'statut', v_new), v_new <> 'ecart', 0);
  return jsonb_build_object('ok', v_new <> 'ecart', 'statut', v_new, 'ecart', v_new = 'ecart');
end $$;
revoke all on function public.ai_paiement_maj(text, text, int, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_paiement_maj(text, text, int, text, text, timestamptz) to service_role;

create or replace function public.ai_paiement_existe(p_tx text) returns boolean
language sql stable security definer set search_path = public as $$ select exists (select 1 from public.ai_paiements_mm where transaction_id = p_tx and statut <> 'accepte') $$;
revoke all on function public.ai_paiement_existe(text) from public, anon, authenticated;
grant execute on function public.ai_paiement_existe(text) to service_role;

create or replace function public.ai_paiements_liste(p_n int default 30) returns table (id uuid, transaction_id text, client_rid text, montant int, devise text, objet text, statut text, methode text, lien text, paye_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.ai_is_direction()) then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  return query select p.id, p.transaction_id, p.client_rid, p.montant, p.devise, p.objet, p.statut, p.methode, p.lien, p.paye_at, p.created_at from public.ai_paiements_mm p order by p.created_at desc limit greatest(1, least(coalesce(p_n, 30), 100));
end $$;
revoke all on function public.ai_paiements_liste(int) from public, anon;
grant execute on function public.ai_paiements_liste(int) to authenticated, service_role;

-- Lecture pour les agents : statut des paiements d'un client ou prospect (sans lien ni détail fournisseur).
create or replace function public.ai_paiement_statut_agent(p_client_rid text default null, p_prospect uuid default null) returns table (reference text, montant int, devise text, objet text, statut text, quand timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if p_client_rid is null and p_prospect is null then raise exception 'client_rid ou prospect_id requis'; end if;
  return query select p.transaction_id, p.montant, p.devise, p.objet, p.statut, coalesce(p.paye_at, p.created_at) from public.ai_paiements_mm p
   where (p_client_rid is not null and p.client_rid = p_client_rid) or (p_prospect is not null and p.prospect_id = p_prospect) order by p.created_at desc limit 5;
end $$;
revoke all on function public.ai_paiement_statut_agent(text, uuid) from public, anon, authenticated;
grant execute on function public.ai_paiement_statut_agent(text, uuid) to service_role;

-- État de préparation d'un connecteur (calculé par la fonction Edge d'après les secrets et droits réellement présents) :
-- prêt → « désactivé » (la direction l'active), plus prêt → « à configurer ». Jamais d'activation automatique.
create or replace function public.ai_connector_sync_statut(p_code text, p_pret boolean) returns text
language plpgsql security definer set search_path = public as $$
declare c public.ai_connectors;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select * into c from public.ai_connectors where code = p_code for update;
  if c.code is null then raise exception 'Connecteur inconnu'; end if;
  if coalesce(p_pret, false) and c.statut = 'a_configurer' then update public.ai_connectors set statut = 'desactive', updated_at = now() where code = p_code; return 'desactive'; end if;
  if not coalesce(p_pret, false) and c.statut <> 'a_configurer' then update public.ai_connectors set statut = 'a_configurer', updated_at = now() where code = p_code; return 'a_configurer'; end if;
  return c.statut;
end $$;
revoke all on function public.ai_connector_sync_statut(text, boolean) from public, anon, authenticated;
grant execute on function public.ai_connector_sync_statut(text, boolean) to service_role;

-- Plafonds prudents pour les connecteurs d'écriture.
update public.ai_connectors set plafond_jour = 60 where code = 'google_calendar';
update public.ai_connectors set plafond_jour = 15 where code = 'mobile_money';

-- Attribution (ajout seulement) : agenda aux agents commerciaux et au DG, paiements au directeur commercial, au DG et au succès client.
update public.ai_agents set outils = (select array_agg(distinct x order by x) from unnest(outils || array['consulter_agenda', 'proposer_rdv_agenda']) x), updated_at = now()
 where archived_at is null and ('schedule_followup' = any(outils) or 'book_appointment' = any(outils) or code in ('sanix_ai_general_director', 'sanix_ai_sales_director'));
update public.ai_agents set outils = (select array_agg(distinct x order by x) from unnest(outils || array['proposer_lien_paiement', 'consulter_paiements']) x), updated_at = now()
 where archived_at is null and code in ('sanix_ai_general_director', 'sanix_ai_sales_director', 'ia_success', 'ia_nego_1');
