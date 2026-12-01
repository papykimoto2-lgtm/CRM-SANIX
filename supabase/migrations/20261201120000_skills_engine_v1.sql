-- SANIX SKILLS ENGINE v1
-- Extension additive : conserve ai_skills / ai_agent_skills et les missions existantes.
-- Le catalogue n'exécute aucun outil par lui-même : les permissions restent celles de ai_agents.outils.

alter table public.ai_skills
  add column if not exists categorie text not null default 'transversal',
  add column if not exists version integer not null default 1,
  add column if not exists niveau text not null default 'intermediaire',
  add column if not exists outils_requis jsonb not null default '[]'::jsonb,
  add column if not exists entrees jsonb not null default '[]'::jsonb,
  add column if not exists sorties jsonb not null default '[]'::jsonb,
  add column if not exists criteres_qualite jsonb not null default '[]'::jsonb,
  add column if not exists tests_acceptation jsonb not null default '[]'::jsonb,
  add column if not exists statut_validation text not null default 'validee',
  add column if not exists origine text not null default 'sanix',
  add column if not exists valide_at timestamptz,
  add column if not exists valide_par text;

alter table public.ai_skills
  drop constraint if exists ai_skills_categorie_check,
  add constraint ai_skills_categorie_check check (categorie in
    ('intelligence','developpement','prospection','commercial','marketing','finance',
     'juridique','gestion','data','communication','strategie','apprentissage','transversal')),
  drop constraint if exists ai_skills_niveau_check,
  add constraint ai_skills_niveau_check check (niveau in ('debutant','intermediaire','avance','expert')),
  drop constraint if exists ai_skills_statut_validation_check,
  add constraint ai_skills_statut_validation_check check (statut_validation in ('brouillon','en_test','validee','suspendue'));

update public.ai_skills set
  categorie = case
    when code in ('prospection_web','enrichissement_fiche','qualite_donnees','conformite_prospection') then 'prospection'
    when code in ('qualification_score','decouverte_besoins','traitement_objections','offre_commerciale','prise_rdv','relance_sequence','succes_client','suivi_partenariats') then 'commercial'
    when code in ('contenu_marketing') then 'marketing'
    when code in ('recherche_financeurs') then 'finance'
    when code in ('veille_concurrentielle','etude_marche','pilotage_direction','rapport_resultats') then 'strategie'
    when code in ('redaction_message','compte_rendu_rdv') then 'communication'
    when code in ('admin_documents') then 'gestion'
    else 'transversal'
  end,
  statut_validation = 'validee',
  valide_at = coalesce(valide_at, now())
where categorie = 'transversal';

create table if not exists public.ai_skill_versions (
  id bigint generated always as identity primary key,
  skill_code text not null references public.ai_skills(code) on delete cascade,
  version integer not null check (version >= 1),
  nom text not null,
  description text not null,
  contenu text not null,
  metadata jsonb not null default '{}'::jsonb,
  motif text,
  created_at timestamptz not null default now(),
  unique(skill_code, version)
);
create index if not exists ai_skill_versions_code_created on public.ai_skill_versions(skill_code, created_at desc);

create table if not exists public.ai_skill_proposals (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[a-z0-9_]{3,50}$'),
  nom text not null check (length(nom) between 3 and 120),
  description text not null check (length(description) between 10 and 500),
  contenu text not null check (length(contenu) between 50 and 16000),
  categorie text not null check (categorie in
    ('intelligence','developpement','prospection','commercial','marketing','finance',
     'juridique','gestion','data','communication','strategie','apprentissage','transversal')),
  motif text not null check (length(motif) between 10 and 1000),
  cas_usage jsonb not null default '[]'::jsonb,
  tests_proposes jsonb not null default '[]'::jsonb,
  statut text not null default 'soumise' check (statut in ('soumise','en_test','approuvee','refusee')),
  commentaire_validation text,
  propose_par_agent uuid references public.ai_agents(id) on delete set null,
  propose_par_user uuid references auth.users(id) on delete set null,
  examine_par text,
  examine_at timestamptz,
  skill_code_publie text references public.ai_skills(code) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_skill_proposals_status_created on public.ai_skill_proposals(statut, created_at desc);
create index if not exists ai_skill_proposals_code on public.ai_skill_proposals(code);

create table if not exists public.ai_skill_evaluations (
  id bigint generated always as identity primary key,
  skill_code text not null references public.ai_skills(code) on delete cascade,
  skill_version integer not null,
  agent_id uuid references public.ai_agents(id) on delete set null,
  task_id uuid references public.ai_agent_tasks(id) on delete set null,
  resultat text not null check (resultat in ('reussi','partiel','echec','non_applicable')),
  score smallint check (score between 0 and 100),
  latence_ms integer check (latence_ms is null or latence_ms >= 0),
  cout_usd numeric(12,6) check (cout_usd is null or cout_usd >= 0),
  observations text,
  preuves jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ai_skill_evaluations_code_created on public.ai_skill_evaluations(skill_code, created_at desc);
create index if not exists ai_skill_evaluations_agent_created on public.ai_skill_evaluations(agent_id, created_at desc);

alter table public.ai_skill_versions enable row level security;
alter table public.ai_skill_proposals enable row level security;
alter table public.ai_skill_evaluations enable row level security;
revoke all on public.ai_skill_versions, public.ai_skill_proposals, public.ai_skill_evaluations from anon, authenticated;
grant select, insert, update, delete on public.ai_skill_versions, public.ai_skill_proposals, public.ai_skill_evaluations to service_role;
grant usage, select on sequence public.ai_skill_versions_id_seq, public.ai_skill_evaluations_id_seq to service_role;

-- Historique immuable des versions publiées. Le numéro est préparé avant écriture,
-- puis la photographie est insérée après écriture pour respecter la FK vers ai_skills.
create or replace function public.ai_skill_version_prepare() returns trigger
language plpgsql set search_path = public as $fn$
begin
  if tg_op = 'INSERT' then
    new.version := greatest(new.version, 1);
  elsif new.nom is distinct from old.nom or new.description is distinct from old.description or new.contenu is distinct from old.contenu
    or new.categorie is distinct from old.categorie or new.niveau is distinct from old.niveau
    or new.outils_requis is distinct from old.outils_requis or new.entrees is distinct from old.entrees
    or new.sorties is distinct from old.sorties or new.criteres_qualite is distinct from old.criteres_qualite
    or new.tests_acceptation is distinct from old.tests_acceptation then
    new.version := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end $fn$;

create or replace function public.ai_skill_version_snapshot() returns trigger
language plpgsql set search_path = public as $fn$
declare v_motif text;
begin
  if tg_op = 'INSERT' then
    v_motif := 'Création initiale';
  elsif new.version is distinct from old.version then
    v_motif := 'Évolution de la méthode';
  else
    return new;
  end if;
  insert into public.ai_skill_versions(skill_code, version, nom, description, contenu, metadata, motif)
  values (new.code, new.version, new.nom, new.description, new.contenu,
    jsonb_build_object('categorie',new.categorie,'niveau',new.niveau,'outils_requis',new.outils_requis,
      'entrees',new.entrees,'sorties',new.sorties,'criteres_qualite',new.criteres_qualite,'tests_acceptation',new.tests_acceptation),
    v_motif)
  on conflict (skill_code,version) do nothing;
  return new;
end $fn$;

drop trigger if exists ai_skill_version_prepare on public.ai_skills;
create trigger ai_skill_version_prepare before insert or update on public.ai_skills
for each row execute function public.ai_skill_version_prepare();
drop trigger if exists ai_skill_version_snapshot on public.ai_skills;
create trigger ai_skill_version_snapshot after insert or update on public.ai_skills
for each row execute function public.ai_skill_version_snapshot();

-- Capture des 21 compétences déjà présentes sans réécrire leurs méthodes.
insert into public.ai_skill_versions(skill_code, version, nom, description, contenu, metadata, motif)
select s.code, s.version, s.nom, s.description, s.contenu,
  jsonb_build_object('categorie',s.categorie,'niveau',s.niveau,'outils_requis',s.outils_requis,
    'entrees',s.entrees,'sorties',s.sorties,'criteres_qualite',s.criteres_qualite,'tests_acceptation',s.tests_acceptation),
  'Photographie initiale du catalogue existant'
from public.ai_skills s
where not exists (select 1 from public.ai_skill_versions v where v.skill_code=s.code and v.version=s.version);

-- Compétences complémentaires : les méthodes restent explicites et vérifiables.
insert into public.ai_skills(code,nom,description,contenu,categorie,niveau,entrees,sorties,criteres_qualite,tests_acceptation,origine,statut_validation,valide_at)
values
('analyse_documentaire','Analyse documentaire','Extraire, structurer et vérifier les informations d’un dossier.',
'OBJECTIF : produire une synthèse fidèle d’un dossier sans combler les lacunes. MÉTHODE : 1) inventorier les pièces, dates, auteurs et versions ; 2) extraire les faits avec référence à la pièce/page ; 3) distinguer fait, déclaration, hypothèse et absence de preuve ; 4) relever contradictions, pièces manquantes et échéances ; 5) produire une synthèse et une liste de vérifications. INTERDIT : inventer une clause, une date, une signature ou une donnée absente. Toute conclusion sensible est soumise à validation humaine.',
'gestion','avance','[{"nom":"documents","type":"fichiers"}]'::jsonb,'[{"nom":"synthese","type":"markdown"},{"nom":"anomalies","type":"json"}]'::jsonb,'["Chaque fait important est traçable à une pièce","Les incertitudes sont explicitement signalées","Aucune donnée manquante n’est inventée"]'::jsonb,'["Dossier avec pièce manquante","Dossier contenant deux dates contradictoires"]'::jsonb,'sanix','validee',now()),
('analyse_financiere','Analyse financière','Analyser la performance, la trésorerie et les marges à partir de données vérifiées.',
'OBJECTIF : éclairer une décision financière à partir des données disponibles. MÉTHODE : 1) définir période, périmètre et source ; 2) contrôler cohérence des totaux et unités ; 3) calculer chiffre d’affaires, charges, marge, trésorerie et écarts lorsque les données existent ; 4) comparer aux périodes précédentes ; 5) expliquer les facteurs observés et les limites. Ne jamais présenter une estimation comme une écriture comptable. Signaler les données manquantes et faire valider toute écriture ou décision de paiement.',
'finance','avance','[{"nom":"donnees_financieres","type":"tableaux"}]'::jsonb,'[{"nom":"indicateurs","type":"json"},{"nom":"analyse","type":"markdown"}]'::jsonb,'["Calculs reproductibles","Périodes et unités indiquées","Données manquantes séparées des zéros"]'::jsonb,'["Vérifier une marge sur données simples","Repérer un total incohérent"]'::jsonb,'sanix','validee',now()),
('prevision_tresorerie','Prévision de trésorerie','Construire des scénarios de trésorerie avec hypothèses explicites.',
'OBJECTIF : anticiper les tensions de trésorerie sans prétendre connaître l’avenir. MÉTHODE : 1) établir le solde initial vérifié ; 2) lister encaissements et décaissements datés ; 3) distinguer confirmé, probable et hypothétique ; 4) construire scénario prudent, central et favorable ; 5) repérer les dates de solde négatif et les leviers possibles. Chaque hypothèse porte une source ou un responsable. Ne déclencher aucun paiement ni engagement.',
'finance','avance','[{"nom":"solde_initial","type":"montant"},{"nom":"flux","type":"liste"}]'::jsonb,'[{"nom":"scenarios","type":"json"},{"nom":"alertes","type":"liste"}]'::jsonb,'["Hypothèses visibles","Scénarios distincts","Solde initial sourcé"]'::jsonb,'["Flux datés avec un encaissement incertain","Détection d’un besoin de financement"]'::jsonb,'sanix','validee',now()),
('gestion_projet','Gestion de projet','Transformer un objectif en lots, responsables, échéances et critères de réception.',
'OBJECTIF : rendre un projet pilotable. MÉTHODE : 1) reformuler le résultat attendu ; 2) découper en livrables et dépendances ; 3) affecter un responsable à chaque lot ; 4) définir échéance, risque et preuve de réception ; 5) suivre avancement réel et blocages ; 6) proposer une action corrective. Ne jamais déclarer un livrable terminé sans preuve.',
'gestion','avance','[{"nom":"objectif","type":"texte"},{"nom":"contraintes","type":"liste"}]'::jsonb,'[{"nom":"plan","type":"json"},{"nom":"risques","type":"liste"}]'::jsonb,'["Chaque lot a un responsable","Les dépendances sont explicites","La réception repose sur une preuve"]'::jsonb,'["Projet avec dépendance bloquante","Projet avec échéance dépassée"]'::jsonb,'sanix','validee',now()),
('simulation_scenarios','Simulation de scénarios','Comparer des futurs possibles en faisant varier des hypothèses explicites.',
'OBJECTIF : aider à choisir entre plusieurs trajectoires. MÉTHODE : 1) définir la décision et l’horizon ; 2) établir la situation de référence ; 3) sélectionner les variables influentes ; 4) définir scénario prudent, central et ambitieux avec hypothèses ; 5) calculer les conséquences et sensibilités ; 6) identifier seuils d’alerte et données à collecter. Étiqueter toute projection comme simulation, jamais comme prévision certaine.',
'strategie','expert','[{"nom":"situation_reference","type":"json"},{"nom":"variables","type":"liste"}]'::jsonb,'[{"nom":"scenarios","type":"json"},{"nom":"sensibilites","type":"json"}]'::jsonb,'["Hypothèses documentées","Résultats comparables","Incertitudes et sensibilités indiquées"]'::jsonb,'["Variation d’une variable de 10 pour cent","Comparaison de trois scénarios"]'::jsonb,'sanix','validee',now()),
('veille_reglementaire','Veille réglementaire','Surveiller les textes applicables et dater chaque vérification.',
'OBJECTIF : détecter les changements réglementaires pertinents. MÉTHODE : 1) identifier juridiction, secteur et thème ; 2) rechercher prioritairement les sources officielles ; 3) lire le texte ou la publication primaire ; 4) noter référence, date de publication, entrée en vigueur et périmètre ; 5) comparer à la version précédente ; 6) signaler les impacts possibles et demander une validation juridique. Ne jamais conclure à la conformité sur la seule base d’un résumé secondaire.',
'juridique','avance','[{"nom":"juridiction","type":"texte"},{"nom":"secteur","type":"texte"}]'::jsonb,'[{"nom":"veille","type":"tableau"},{"nom":"impacts_a_valider","type":"liste"}]'::jsonb,'["Source officielle citée","Date de lecture indiquée","Publication et entrée en vigueur distinguées"]'::jsonb,'["Texte modifié sans date d’entrée en vigueur","Source secondaire sans texte primaire"]'::jsonb,'sanix','validee',now()),
('cartographie_acteurs','Cartographie des acteurs','Identifier les acteurs, rôles, relations et niveaux de preuve d’un écosystème.',
'OBJECTIF : représenter un écosystème décisionnel sans confondre influence supposée et rôle officiel. MÉTHODE : 1) définir le territoire et le sujet ; 2) recenser institutions, opérateurs, partenaires et bénéficiaires ; 3) documenter mandat et source ; 4) qualifier relations confirmées, déclarées ou hypothétiques ; 5) repérer dépendances, interfaces et inconnues ; 6) produire une carte et un registre de sources. Ne jamais attribuer un pouvoir ou une relation sans preuve.',
'intelligence','avance','[{"nom":"perimetre","type":"texte"},{"nom":"sources","type":"liste"}]'::jsonb,'[{"nom":"acteurs","type":"json"},{"nom":"relations","type":"json"}]'::jsonb,'["Rôle justifié par source","Relations qualifiées par niveau de preuve","Inconnues visibles"]'::jsonb,'["Acteur sans mandat documenté","Relation institutionnelle à confirmer"]'::jsonb,'menco_sanix','validee',now()),
('analyse_geospatiale','Analyse géospatiale','Analyser des couches territoriales et leurs relations spatiales.',
'OBJECTIF : produire une lecture spatiale reproductible. MÉTHODE : 1) inventorier les couches, dates, sources, systèmes de coordonnées et statuts ; 2) vérifier géométrie, emprise et unités ; 3) contrôler chevauchements, intersections et distances ; 4) distinguer zonage réglementaire, indicatif et observation ; 5) documenter les limites de précision ; 6) livrer carte, tableaux et anomalies. Ne jamais transformer une couche indicative en décision réglementaire.',
'data','expert','[{"nom":"couches_sig","type":"geodata"},{"nom":"emprise","type":"geometrie"}]'::jsonb,'[{"nom":"analyse_spatiale","type":"json"},{"nom":"anomalies","type":"liste"}]'::jsonb,'["CRS explicite","Sources et dates conservées","Statut réglementaire non extrapolé"]'::jsonb,'["Couches avec CRS différents","Détection d’intersections inattendues"]'::jsonb,'menco_sanix','validee',now()),
('controle_coherence','Contrôle de cohérence','Détecter les contradictions entre données, documents et indicateurs.',
'OBJECTIF : repérer les incohérences sans corriger silencieusement les données. MÉTHODE : 1) définir les règles de cohérence ; 2) comparer les champs et agrégats ; 3) classer anomalie bloquante, avertissement ou information ; 4) conserver les valeurs originales ; 5) proposer une correction avec justification et source ; 6) mesurer les anomalies résolues. Toute correction destructive exige une validation.',
'data','avance','[{"nom":"jeu_donnees","type":"tableau"},{"nom":"regles","type":"liste"}]'::jsonb,'[{"nom":"anomalies","type":"json"},{"nom":"propositions","type":"liste"}]'::jsonb,'["Aucune correction silencieuse","Chaque anomalie est reproductible","Valeur initiale conservée"]'::jsonb,'["Total différent de la somme des lignes","Dates incompatibles entre deux pièces"]'::jsonb,'sanix','validee',now()),
('redaction_rapport_decision','Rédaction de rapport décisionnel','Produire un rapport qui sépare constats, analyses, options et décisions.',
'OBJECTIF : permettre à un décideur de trancher rapidement. STRUCTURE : 1) question à décider ; 2) résumé exécutif ; 3) faits établis et sources ; 4) analyse et limites ; 5) options comparées ; 6) recommandation motivée ; 7) risques, conditions et décisions attendues. Le rapport distingue explicitement données vérifiées, calculs, hypothèses et avis. Ne jamais fabriquer de chiffres ni masquer une incertitude.',
'communication','avance','[{"nom":"dossier","type":"texte"},{"nom":"destinataire","type":"texte"}]'::jsonb,'[{"nom":"rapport","type":"markdown"},{"nom":"decisions","type":"liste"}]'::jsonb,'["Sources traçables","Options comparées","Recommandation argumentée"]'::jsonb,'["Rapport avec sources contradictoires","Rapport avec données insuffisantes"]'::jsonb,'sanix','validee',now()),
('audit_logiciel','Audit fonctionnel et technique','Évaluer un logiciel sans casser les fonctions existantes.',
'OBJECTIF : identifier défauts, risques et améliorations en préservant la production. MÉTHODE : 1) établir périmètre, version et architecture ; 2) cartographier parcours et dépendances ; 3) reproduire les anomalies ; 4) vérifier sécurité, données, performances et tests ; 5) classer les constats par gravité et preuve ; 6) proposer des changements minimaux, réversibles et testables. Ne jamais modifier la production pendant un audit.',
'developpement','expert','[{"nom":"depot","type":"code"},{"nom":"perimetre","type":"texte"}]'::jsonb,'[{"nom":"constats","type":"json"},{"nom":"plan_correctif","type":"liste"}]'::jsonb,'["Constats reproductibles","Régressions recherchées","Plan de retour arrière"]'::jsonb,'["Parcours nominal et erreur","Contrôle des autorisations","Test de non-régression"]'::jsonb,'sanix','validee',now()),
('conception_processus','Conception et optimisation de processus','Formaliser un processus métier avec contrôles et responsabilités.',
'OBJECTIF : décrire un processus de bout en bout. MÉTHODE : 1) identifier déclencheur et résultat ; 2) décrire acteurs, étapes et décisions ; 3) identifier données entrantes et preuves ; 4) repérer doublons, ruptures et risques ; 5) proposer un processus cible avec contrôles ; 6) définir indicateurs et procédure d’exception. Toute automatisation respecte les validations et délégations existantes.',
'gestion','avance','[{"nom":"processus_actuel","type":"texte"}]'::jsonb,'[{"nom":"processus_cible","type":"diagramme"},{"nom":"controles","type":"liste"}]'::jsonb,'["Responsables identifiés","Exceptions décrites","Contrôles et preuves définis"]'::jsonb,'["Processus avec approbation humaine","Cas d’exception et reprise"]'::jsonb,'sanix','validee',now()),
('extraction_donnees','Extraction et structuration de données','Extraire des données de documents et pages sans perdre leur provenance.',
'OBJECTIF : convertir une source en données structurées fiables. MÉTHODE : 1) identifier la source et les droits d’accès ; 2) extraire sans compléter les champs absents ; 3) normaliser formats et unités ; 4) associer chaque champ à sa source et son emplacement ; 5) valider types, doublons et cohérence ; 6) produire un lot avec erreurs et taux de complétude. Les données sensibles ne sont pas diffusées hors périmètre autorisé.',
'data','avance','[{"nom":"source","type":"document_ou_page"}]'::jsonb,'[{"nom":"donnees","type":"json"},{"nom":"journal_qualite","type":"json"}]'::jsonb,'["Provenance champ par champ","Valeurs absentes laissées nulles","Erreurs conservées dans le journal"]'::jsonb,'["Document avec tableau et texte","Champ absent et valeur ambiguë"]'::jsonb,'sanix','validee',now()),
('gestion_incident','Gestion et résolution d’incident','Qualifier, contenir, résoudre et documenter un incident.',
'OBJECTIF : rétablir un service en limitant les effets secondaires. MÉTHODE : 1) qualifier impact, périmètre et urgence ; 2) préserver journaux et preuves ; 3) appliquer une mesure de contention réversible ; 4) rechercher la cause racine ; 5) tester le correctif hors production ; 6) obtenir validation avant déploiement ; 7) documenter résolution et prévention. Ne jamais supprimer des preuves ni effectuer une action destructive non autorisée.',
'developpement','avance','[{"nom":"symptome","type":"texte"},{"nom":"journaux","type":"fichiers"}]'::jsonb,'[{"nom":"diagnostic","type":"markdown"},{"nom":"plan_reprise","type":"liste"}]'::jsonb,'["Impact documenté","Preuves préservées","Correctif testé et réversible"]'::jsonb,'["Incident intermittent","Correctif susceptible de régression"]'::jsonb,'sanix','validee',now())
on conflict (code) do nothing;

-- Compléter les champs de gouvernance des compétences existantes sans toucher à leur méthode.
update public.ai_skills set
  entrees = case when entrees = '[]'::jsonb then jsonb_build_array(jsonb_build_object('nom','contexte_mission','type','texte')) else entrees end,
  sorties = case when sorties = '[]'::jsonb then jsonb_build_array(jsonb_build_object('nom','resultat','type','rapport')) else sorties end,
  criteres_qualite = case when criteres_qualite = '[]'::jsonb then jsonb_build_array('Résultat vérifiable','Sources et limites explicites') else criteres_qualite end,
  tests_acceptation = case when tests_acceptation = '[]'::jsonb then jsonb_build_array('Cas nominal','Cas incomplet','Cas ambigu') else tests_acceptation end,
  valide_at = coalesce(valide_at, now())
where categorie is not null;

-- Affectations complémentaires aux agents déjà présents : aucune création d'agent.
insert into public.ai_agent_skills(agent_id, skill_code, ordre)
select a.id, v.skill_code, v.ordre
from (values
 ('sanix_ai_general_director','simulation_scenarios',8),
 ('sanix_ai_general_director','redaction_rapport_decision',9),
 ('sanix_ai_general_director','gestion_projet',10),
 ('sanix_ai_sales_director','analyse_financiere',12),
 ('sanix_ai_sales_director','gestion_projet',13),
 ('ia_market','cartographie_acteurs',7),
 ('ia_market','veille_reglementaire',8),
 ('ia_market','redaction_rapport_decision',9),
 ('ia_resp_prospection','controle_coherence',8),
 ('ia_enrich_1','extraction_donnees',7),
 ('ia_enrich_1','controle_coherence',8),
 ('ia_nego_1','analyse_documentaire',8),
 ('ia_nego_1','redaction_rapport_decision',9),
 ('ia_success','gestion_incident',7)
) v(agent_code,skill_code,ordre)
join public.ai_agents a on a.code=v.agent_code and a.archived_at is null
join public.ai_skills s on s.code=v.skill_code and s.actif
on conflict (agent_id,skill_code) do nothing;

-- Proposer une compétence : elle n'est jamais publiée automatiquement.
create or replace function public.ai_skill_propose(
  p_code text, p_nom text, p_description text, p_contenu text, p_categorie text, p_motif text,
  p_cas_usage jsonb default '[]'::jsonb, p_tests jsonb default '[]'::jsonb,
  p_agent_id uuid default null
) returns uuid
language plpgsql set search_path = public as $fn$
declare v_id uuid;
begin
  if p_code !~ '^[a-z0-9_]{3,50}$' then raise exception 'Code de compétence invalide'; end if;
  if exists(select 1 from public.ai_skills where code=p_code) then raise exception 'Cette compétence existe déjà : proposer une évolution par revue dédiée'; end if;
  if p_categorie not in ('intelligence','developpement','prospection','commercial','marketing','finance','juridique','gestion','data','communication','strategie','apprentissage','transversal') then
    raise exception 'Catégorie invalide';
  end if;
  insert into public.ai_skill_proposals(code,nom,description,contenu,categorie,motif,cas_usage,tests_proposes,propose_par_agent,propose_par_user)
  values (p_code,p_nom,p_description,p_contenu,p_categorie,p_motif,coalesce(p_cas_usage,'[]'::jsonb),coalesce(p_tests,'[]'::jsonb),p_agent_id,auth.uid())
  returning id into v_id;
  return v_id;
end $fn$;

-- Publication uniquement après décision explicite de la direction.
create or replace function public.ai_skill_publish_proposal(p_proposal_id uuid, p_commentaire text default null, p_examinateur text default 'direction')
returns text
language plpgsql set search_path = public as $fn$
declare p public.ai_skill_proposals;
begin
  select * into p from public.ai_skill_proposals where id=p_proposal_id for update;
  if p.id is null then raise exception 'Proposition introuvable'; end if;
  if p.statut not in ('soumise','en_test') then raise exception 'Proposition déjà traitée'; end if;
  if exists(select 1 from public.ai_skills where code=p.code) then raise exception 'Code déjà publié'; end if;
  insert into public.ai_skills(code,nom,description,contenu,categorie,statut_validation,origine,valide_at,valide_par)
  values(p.code,p.nom,p.description,p.contenu,p.categorie,'validee','proposition_agent',now(),p_examinateur);
  update public.ai_skill_proposals set statut='approuvee',commentaire_validation=p_commentaire,
    examine_par=p_examinateur,examine_at=now(),skill_code_publie=p.code,updated_at=now()
  where id=p.id;
  return p.code;
end $fn$;

revoke all on function public.ai_skill_propose(text,text,text,text,text,text,jsonb,jsonb,uuid) from public, anon, authenticated;
revoke all on function public.ai_skill_publish_proposal(uuid,text,text) from public, anon, authenticated;
grant execute on function public.ai_skill_propose(text,text,text,text,text,text,jsonb,jsonb,uuid) to service_role;
grant execute on function public.ai_skill_publish_proposal(uuid,text,text) to service_role;
