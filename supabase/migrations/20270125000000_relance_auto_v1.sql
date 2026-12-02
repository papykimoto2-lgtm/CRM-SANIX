-- Relance automatique des e-mails sans réponse (écran Commercial → Relances).
-- Règles : un contact n'est relancé que si son dernier e-mail est resté sans réponse au-delà du délai choisi à l'envoi, depuis moins de 45 jours,
-- avec au plus `max_envois` e-mails au total (envoi initial compris), jamais s'il a répondu, s'est désinscrit, si son adresse est invalide ou si le dossier est clos.
-- L'envoi lui-même est fait par la fonction Edge crm-gmail (fenêtre horaire, plafond quotidien, texte fixe). Interrupteur et plafond réglables par la direction.
create table if not exists public.crm_relance_auto_config (
  id smallint primary key default 1 check (id = 1),
  actif boolean not null default true,
  plafond_jour int not null default 25 check (plafond_jour between 1 and 60),
  max_envois int not null default 3 check (max_envois between 2 and 6),
  heure_debut int not null default 9 check (heure_debut between 0 and 23),
  heure_fin int not null default 17 check (heure_fin between 1 and 24),
  maj_at timestamptz not null default now(),
  check (heure_fin > heure_debut)
);
insert into public.crm_relance_auto_config(id) values (1) on conflict do nothing;
alter table public.crm_relance_auto_config enable row level security;
revoke all on public.crm_relance_auto_config from public, anon, authenticated;

-- Contacts à relancer maintenant, du plus en retard au moins en retard (service uniquement).
create or replace function public.crm_relance_auto_candidats(p_n int default 5)
returns table (client_rid text, to_email text, subject text, nb bigint, retard_jours int)
language plpgsql stable security definer set search_path = public as $$
declare v_max int;
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select max_envois into v_max from public.crm_relance_auto_config where id = 1;
  return query
  with m as (select x.*, coalesce(x.client_rid, lower(x.to_email)) as k from public.crm_mails x),
  dernier as (select distinct on (k) * from m order by k, sent_at desc),
  stats as (select k, count(*) as nb, bool_or(status = 'repondu') as a_repondu from m group by k)
  select d.client_rid, d.to_email, d.subject, s.nb,
         greatest(0, floor(extract(epoch from (now() - (d.sent_at + make_interval(days => d.relance_apres_jours)))) / 86400))::int
    from dernier d join stats s on s.k = d.k
    left join lateral (select p.opt_out, p.email_statut, p.stage from public.ai_prospects p
                        where (d.client_rid is not null and p.crm_rid = d.client_rid) or lower(p.email) = lower(d.to_email) limit 1) p on true
   where d.status = 'envoye' and not s.a_repondu and s.nb < v_max
     and d.sent_at < now() - make_interval(days => d.relance_apres_jours) and d.sent_at > now() - interval '45 days'
     and coalesce(p.opt_out, false) = false and coalesce(p.email_statut, 'inconnu') <> 'invalide'
     and coalesce(p.stage, '') not in ('perdu', 'en_veille', 'marche_gagne')
   order by d.sent_at + make_interval(days => d.relance_apres_jours), d.to_email
   limit greatest(1, least(coalesce(p_n, 5), 25));
end $$;
revoke all on function public.crm_relance_auto_candidats(int) from public, anon, authenticated;
grant execute on function public.crm_relance_auto_candidats(int) to service_role;

-- Réglages et compteurs pour la fonction d'envoi (service uniquement).
create or replace function public.crm_relance_auto_cfg() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then raise exception 'Accès refusé' using errcode = '42501'; end if;
  return (select to_jsonb(c) - 'id' || jsonb_build_object('envoyes_24h', (select count(*) from public.crm_mails where sent_by = 'Relance auto' and status <> 'echec' and sent_at > now() - interval '24 hours')) from public.crm_relance_auto_config c where id = 1);
end $$;
revoke all on function public.crm_relance_auto_cfg() from public, anon, authenticated;
grant execute on function public.crm_relance_auto_cfg() to service_role;

-- État pour l'écran (opérateurs).
create or replace function public.crm_relance_auto_etat() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_c public.crm_relance_auto_config; v_n int;
begin
  if not public.ai_is_operator() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select * into v_c from public.crm_relance_auto_config where id = 1;
  select count(*) into v_n from (
    with m as (select x.*, coalesce(x.client_rid, lower(x.to_email)) as k from public.crm_mails x),
    dernier as (select distinct on (k) * from m order by k, sent_at desc),
    stats as (select k, count(*) as nb, bool_or(status = 'repondu') as a_repondu from m group by k)
    select 1 from dernier d join stats s on s.k = d.k
      left join lateral (select p.opt_out, p.email_statut, p.stage from public.ai_prospects p
                          where (d.client_rid is not null and p.crm_rid = d.client_rid) or lower(p.email) = lower(d.to_email) limit 1) p on true
     where d.status = 'envoye' and not s.a_repondu and s.nb < v_c.max_envois
       and d.sent_at < now() - make_interval(days => d.relance_apres_jours) and d.sent_at > now() - interval '45 days'
       and coalesce(p.opt_out, false) = false and coalesce(p.email_statut, 'inconnu') <> 'invalide' and coalesce(p.stage, '') not in ('perdu', 'en_veille', 'marche_gagne')) z;
  return jsonb_build_object('actif', v_c.actif, 'plafond_jour', v_c.plafond_jour, 'max_envois', v_c.max_envois, 'heure_debut', v_c.heure_debut, 'heure_fin', v_c.heure_fin,
    'envoyes_24h', (select count(*) from public.crm_mails where sent_by = 'Relance auto' and status <> 'echec' and sent_at > now() - interval '24 hours'),
    'en_attente', v_n, 'peut_regler', public.ai_is_direction());
end $$;
revoke all on function public.crm_relance_auto_etat() from public, anon;
grant execute on function public.crm_relance_auto_etat() to authenticated;

-- Interrupteur et plafond (direction), journalisés.
create or replace function public.crm_relance_auto_regler(p_actif boolean, p_plafond int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  update public.crm_relance_auto_config set actif = coalesce(p_actif, actif), plafond_jour = coalesce(p_plafond, plafond_jour), maj_at = now() where id = 1;
  insert into public.ai_actions(agent, action, payload, ok, cout_usd) values ('relance', 'relance_auto_reglage', jsonb_build_object('actif', p_actif, 'plafond', p_plafond), true, 0);
  return public.crm_relance_auto_etat();
end $$;
revoke all on function public.crm_relance_auto_regler(boolean, int) from public, anon;
grant execute on function public.crm_relance_auto_regler(boolean, int) to authenticated;
