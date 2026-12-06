-- Leads immobiliers : acheteurs potentiels de maisons (individuel / groupé), trouvés par l'agent « chasseur d'acheteurs ».
-- Table séparée des prospects logiciels. Particulier sans opt-in : fiche anonymisée (aucune coordonnée). Cession à un tiers : désactivée par défaut.
create table if not exists public.immo_leads (
  id               uuid primary key default gen_random_uuid(),
  type             text not null check (type in ('particulier','groupe','employeur')),
  nom              text check (nom is null or length(nom) between 2 and 200),
  organisation     text check (organisation is null or length(organisation) between 2 and 200),
  fonction         text,
  ville            text,
  commune          text,
  pays             text not null default 'CI',
  telephone        text,
  email            text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone_norm       text generated always as (public.ai_norm_phone(telephone)) stored,
  signal_achat     text not null check (length(signal_achat) between 5 and 1000),
  type_bien        text not null default 'indifferent' check (type_bien in ('individuel','groupe','lot','indifferent')),
  budget_estime    numeric(14,0) check (budget_estime is null or budget_estime >= 0),
  nb_unites        integer not null default 1 check (nb_unites between 1 and 10000),
  crit_solvabilite smallint not null default 0 check (crit_solvabilite between 0 and 30),
  crit_urgence     smallint not null default 0 check (crit_urgence between 0 and 25),
  crit_decideur    smallint not null default 0 check (crit_decideur between 0 and 20),
  crit_taille      smallint not null default 0 check (crit_taille between 0 and 15),
  crit_fiabilite   smallint not null default 0 check (crit_fiabilite between 0 and 10),
  score            smallint generated always as (crit_solvabilite + crit_urgence + crit_decideur + crit_taille + crit_fiabilite) stored,
  priorite         text generated always as (case
                     when crit_solvabilite + crit_urgence + crit_decideur + crit_taille + crit_fiabilite >= 75 then 'prioritaire'
                     when crit_solvabilite + crit_urgence + crit_decideur + crit_taille + crit_fiabilite >= 55 then 'interessant'
                     when crit_solvabilite + crit_urgence + crit_decideur + crit_taille + crit_fiabilite >= 35 then 'a_developper'
                     else 'a_surveiller' end) stored,
  source_type      text not null default 'web_public' check (source_type in ('web_public','crm','campagne','manuel')),
  source_url       text,
  base_legale      text not null default 'public_professionnel' check (base_legale in ('opt_in','interet_legitime_b2b','public_professionnel')),
  consentement     jsonb not null default '{}'::jsonb,
  statut_revue     text not null default 'a_revoir' check (statut_revue in ('a_revoir','retenu','rejete')),
  cession_autorisee boolean not null default false,
  notes            text,
  agent_id         uuid references public.ai_agents(id) on delete set null,
  mission_id       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- Particulier sans opt-in : fiche anonymisée (le signal et la zone seulement).
  constraint immo_leads_particulier_anonyme check (
    type <> 'particulier' or base_legale = 'opt_in' or (nom is null and telephone is null and email is null)),
  -- Une cession à un tiers exige un opt-in ou un contexte professionnel, jamais une fiche anonymisée de particulier.
  constraint immo_leads_cession check (
    not cession_autorisee or type <> 'particulier' or base_legale = 'opt_in'),
  constraint immo_leads_identifiable check (nom is not null or organisation is not null or (type = 'particulier' and base_legale <> 'opt_in'))
);
create unique index if not exists immo_leads_phone_uq on public.immo_leads(phone_norm) where phone_norm is not null;
create unique index if not exists immo_leads_email_uq on public.immo_leads(lower(email)) where email is not null;
create unique index if not exists immo_leads_source_uq on public.immo_leads(source_url, lower(coalesce(organisation, nom, ''))) where source_url is not null;
create index if not exists immo_leads_tri on public.immo_leads(statut_revue, score desc, created_at desc);
create index if not exists immo_leads_zone on public.immo_leads(commune, ville);

create or replace function public.immo_leads_garde() returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.cession_autorisee is distinct from old.cession_autorisee and coalesce(auth.role(), '') <> 'service_role' and not public.ai_is_direction() then
    raise exception 'Seule la direction autorise la cession d''un lead' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists immo_leads_garde on public.immo_leads;
create trigger immo_leads_garde before insert or update on public.immo_leads for each row execute function public.immo_leads_garde();

alter table public.immo_leads enable row level security;
drop policy if exists immo_leads_lecture on public.immo_leads;
drop policy if exists immo_leads_revue on public.immo_leads;
drop policy if exists immo_leads_suppression on public.immo_leads;
create policy immo_leads_lecture on public.immo_leads for select to authenticated using (public.ai_is_direction());
create policy immo_leads_revue on public.immo_leads for update to authenticated using (public.ai_is_direction()) with check (public.ai_is_direction());
create policy immo_leads_suppression on public.immo_leads for delete to authenticated using (public.ai_is_direction());
revoke all on public.immo_leads from public, anon;
grant select, delete on public.immo_leads to authenticated;
grant update (statut_revue, notes, cession_autorisee) on public.immo_leads to authenticated;
grant all on public.immo_leads to service_role;

-- Création par l'agent (service_role uniquement) : anonymisation forcée, dédoublonnage, plafond appliqué par l'appelant.
create or replace function public.immo_lead_creer(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_type text := p->>'type'; v_base text := coalesce(nullif(p->>'base_legale', ''), 'public_professionnel');
        v_nom text := nullif(btrim(p->>'nom'), ''); v_org text := nullif(btrim(p->>'organisation'), '');
        v_tel text := nullif(btrim(p->>'telephone'), ''); v_mail text := nullif(lower(btrim(p->>'email')), '');
        v_anon boolean; v_id uuid; v_dup uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Réservé au service' using errcode = '42501'; end if;
  if v_type not in ('particulier','groupe','employeur') then raise exception 'type invalide' using errcode = '22023'; end if;
  v_anon := v_type = 'particulier' and v_base <> 'opt_in';
  if v_anon then v_nom := null; v_tel := null; v_mail := null; end if;
  if not v_anon and v_nom is null and v_org is null then raise exception 'nom ou organisation requis' using errcode = '22023'; end if;
  select id into v_dup from public.immo_leads
   where (v_tel is not null and phone_norm = public.ai_norm_phone(v_tel)) or (v_mail is not null and lower(email) = v_mail)
      or (p->>'source_url' is not null and source_url = p->>'source_url' and lower(coalesce(organisation, nom, '')) = lower(coalesce(v_org, v_nom, '')))
   limit 1;
  if v_dup is not null then return jsonb_build_object('doublon', true, 'lead_id', v_dup); end if;
  insert into public.immo_leads(type, nom, organisation, fonction, ville, commune, telephone, email, signal_achat, type_bien, budget_estime, nb_unites,
      crit_solvabilite, crit_urgence, crit_decideur, crit_taille, crit_fiabilite, source_type, source_url, base_legale, consentement, agent_id, mission_id)
  values (v_type, left(v_nom, 200), left(v_org, 200), left(nullif(btrim(p->>'fonction'), ''), 200), nullif(btrim(p->>'ville'), ''), nullif(btrim(p->>'commune'), ''),
      v_tel, v_mail, left(p->>'signal_achat', 1000), coalesce(nullif(p->>'type_bien', ''), 'indifferent'), nullif(p->>'budget_estime', '')::numeric,
      coalesce(nullif(p->>'nb_unites', '')::int, 1),
      coalesce(nullif(p->>'crit_solvabilite', '')::int, 0), coalesce(nullif(p->>'crit_urgence', '')::int, 0), coalesce(nullif(p->>'crit_decideur', '')::int, 0),
      coalesce(nullif(p->>'crit_taille', '')::int, 0), coalesce(nullif(p->>'crit_fiabilite', '')::int, 0),
      coalesce(nullif(p->>'source_type', ''), 'web_public'), nullif(p->>'source_url', ''), v_base,
      case when v_base = 'opt_in' then jsonb_build_object('at', now(), 'preuve', coalesce(p->>'preuve_consentement', 'non précisée')) else '{}'::jsonb end,
      nullif(p->>'agent_id', '')::uuid, nullif(p->>'mission_id', '')::uuid)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'lead_id', v_id, 'anonymise', v_anon);
end $$;
revoke all on function public.immo_lead_creer(jsonb) from public, anon, authenticated;
grant execute on function public.immo_lead_creer(jsonb) to service_role;

-- Agent « chasseur d'acheteurs immobiliers » : sur ordre (aucune mission planifiée), rattaché au directeur commercial.
do $$
declare mgr uuid; g public.ai_governance; n int; v_etat text;
begin
  select id into mgr from public.ai_agents where code = 'sanix_ai_sales_director' and etat <> 'archive';
  if mgr is null or exists (select 1 from public.ai_agents where code = 'sanix_ai_immo_hunter') then return; end if;
  select * into g from public.ai_governance where id = 1;
  select count(*) into n from public.ai_agents where etat in ('actif','attente_validation');
  v_etat := case when n < g.max_agents_actifs then 'actif' else 'suspendu' end;
  insert into public.ai_agents(code, nom, fonction, departement_id, niveau, manager_id, personnalite, specialite, outils, etat, effort, avatar)
  values ('sanix_ai_immo_hunter', 'IA IMMO BUYER HUNTER', 'Chasseur d''acheteurs immobiliers', 'intelligence', 5, mgr,
    'Rigoureux, discret, respectueux de la vie privée ; ne retient que des signaux d''achat étayés par une page lue.',
    'Repérer des acheteurs potentiels de maisons (individuelles ou groupées) en Côte d''Ivoire : particuliers solvables, groupes organisés, employeurs.',
    array['recherche_web','firecrawl_scrape','create_lead_immo','lister_leads_immo','transmettre'], v_etat, 'medium',
    '{"couleur":"#0F766E","forme":"agent"}'::jsonb);
  insert into public.ai_agent_charters(agent_id, version, contenu, motif)
  select a.id, 1, '{
    "identite":"IA IMMO BUYER HUNTER — chasseur d''acheteurs immobiliers",
    "fonction":"Chasseur d''acheteurs immobiliers",
    "departement":"Intelligence économique",
    "mission_principale":"Trouver des acheteurs potentiels de maisons (individuelles ou groupées) et enregistrer chacun avec son signal d''achat, sa source et un score.",
    "missions_secondaires":["Repérer des groupes organisés (syndicats, mutuelles, coopératives d''habitat)","Repérer des employeurs qui logent leur personnel"],
    "competences":["Recherche web ciblée","Lecture de sources","Qualification de signaux d''achat"],
    "outils":["Recherche web","Firecrawl","Enregistrement de leads","Lecture de la liste"],
    "donnees":["Pages publiques lues pendant la mission","Liste des leads déjà enregistrés"],
    "objectifs":["Leads vérifiables, sans doublon","Score honnête (solvabilité, urgence, décideur, taille, fiabilité)"],
    "delais":"Uniquement sur ordre du président",
    "indicateurs":["Leads enregistrés","Leads retenus après revue","Taux de doublons"],
    "procedures":["Chercher puis lire la page source avec Firecrawl avant tout enregistrement","Vérifier lister_leads_immo pour éviter les doublons","Noter signal_achat avec le fait observé, jamais une supposition"],
    "limites":["Aucune coordonnée de particulier sans opt-in : fiche anonymisée (signal et zone seulement)","Aucune liste achetée, aucune donnée privée de réseau social","Aucun contact avec les leads","Aucune cession à un tiers"],
    "responsable":"SANIX AI SALES DIRECTOR",
    "reporting":"Rapport en fin de mission : leads créés, doublons, sources écartées"}'::jsonb, 'Charte initiale'
  from public.ai_agents a where a.code = 'sanix_ai_immo_hunter';
end $$;
