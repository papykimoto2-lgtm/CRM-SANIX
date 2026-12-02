-- Manuel de procédures du CRM : source unique lue par Jarvis pour former les utilisateurs.
-- Lecture réservée au serveur (service_role) et à la direction ; écriture réservée à la direction, journalisée.
create table if not exists public.ai_manuel (
  code text primary key check (code ~ '^[a-z0-9_]{3,60}$'),
  categorie text not null check (categorie in ('onglet', 'procedure')),
  titre text not null check (length(titre) between 3 and 160),
  vue text check (vue is null or vue ~ '^[a-z0-9_]{2,40}$'),
  contenu text not null check (length(contenu) between 20 and 8000),
  fts tsvector generated always as (to_tsvector('french', coalesce(titre, '') || ' ' || contenu)) stored,
  maj_at timestamptz not null default now()
);
create index if not exists ai_manuel_fts_idx on public.ai_manuel using gin (fts);
create index if not exists ai_manuel_vue_idx on public.ai_manuel (vue);
alter table public.ai_manuel enable row level security;
revoke all on public.ai_manuel from public, anon, authenticated;

-- Recherche : mots de la question (OU), bonus pour l'onglet affiché ; repli sur l'onglet affiché si aucun mot ne correspond.
create or replace function public.ai_manuel_chercher(p_q text, p_vue text default null, p_n int default 4)
returns table (code text, titre text, vue text, contenu text, rang real)
language plpgsql stable security definer set search_path = public as $$
declare v_tq tsquery; v_mots text; v_n int := greatest(1, least(coalesce(p_n, 4), 8)); v_vue text := nullif(lower(btrim(coalesce(p_vue, ''))), '');
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' and not public.ai_is_direction() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select string_agg(distinct quote_literal(w), ' | ') into v_mots
    from regexp_split_to_table(lower(regexp_replace(left(coalesce(p_q, ''), 400), '[^[:alnum:]àâäéèêëîïôöùûüç]+', ' ', 'g')), ' ') w where length(w) >= 4;
  if v_mots is not null then v_tq := to_tsquery('french', v_mots); end if;
  return query
    select m.code, m.titre, m.vue, m.contenu, (coalesce(ts_rank(m.fts, v_tq), 0) + case when v_vue is not null and m.vue = v_vue then 0.5 else 0 end)::real
      from public.ai_manuel m
     where (v_tq is not null and m.fts @@ v_tq) or (v_vue is not null and m.vue = v_vue)
     order by 5 desc, m.code limit v_n;
end $$;
revoke all on function public.ai_manuel_chercher(text, text, int) from public, anon;
grant execute on function public.ai_manuel_chercher(text, text, int) to authenticated, service_role;

-- Complément ou correction du manuel par la direction.
create or replace function public.ai_manuel_ecrire(p_code text, p_titre text, p_contenu text, p_categorie text default 'procedure', p_vue text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.ai_is_direction() then raise exception 'Réservé à la direction' using errcode = '42501'; end if;
  insert into public.ai_manuel(code, categorie, titre, vue, contenu) values (lower(btrim(p_code)), p_categorie, btrim(p_titre), nullif(lower(btrim(coalesce(p_vue, ''))), ''), btrim(p_contenu))
  on conflict (code) do update set titre = excluded.titre, contenu = excluded.contenu, categorie = excluded.categorie, vue = excluded.vue, maj_at = now();
  insert into public.ai_actions(agent, action, payload, ok, cout_usd) values ('manuel', 'manuel_ecrit', jsonb_build_object('code', lower(btrim(p_code))), true, 0);
  return jsonb_build_object('ok', true, 'code', lower(btrim(p_code)));
end $$;
revoke all on function public.ai_manuel_ecrire(text, text, text, text, text) from public, anon;
grant execute on function public.ai_manuel_ecrire(text, text, text, text, text) to authenticated;

insert into public.ai_manuel(code, categorie, titre, vue, contenu) values
  ($m$vue_bureau$m$, $m$onglet$m$, $m$Bureau du jour$m$, $m$bureau$m$, $m$Une seule page pour la journée : ce qui demande votre action, ce que les agents ont fait, l'état de l'entreprise IA et l'activité e-mail.
1. « À faire par vous » liste d'abord les urgences (validations d'agents, réponses reçues, e-mails à renvoyer), puis le reste de la journée. Chaque ligne ouvre l'écran qui permet de la traiter.
2. La partie agents demande la connexion de l'agent IA (session opérateur) : sans elle, seules les actions du CRM s'affichent, rien n'est inventé.
3. Une pastille rouge signale un problème d'agents (clé IA absente, agents suspendus…). Le coût IA du jour se compare au budget fixé dans la gouvernance.$m$),
  ($m$vue_dashboard$m$, $m$onglet$m$, $m$Tableau de bord$m$, $m$dashboard$m$, $m$Vue d'ensemble de l'activité : chiffre d'affaires, entonnoir de transformation, santé du pipeline, relances à faire et échéances de licences.
1. Le chiffre d'affaires est celui des commandes confirmées, en cours ou livrées (hors taxes).
2. « Prospects à relancer » et « Licences & échéances » sont les deux listes à traiter chaque jour.
3. Le bouton Actualiser recalcule les chiffres à partir des données du CRM.$m$),
  ($m$vue_pipeline$m$, $m$onglet$m$, $m$Pipeline Commercial$m$, $m$pipeline$m$, $m$Suivi des opportunités commerciales, de Prospect à Gagné ou Perdu.
1. Étapes : Prospect, Contact, Démo, Proposition, Négociation, Gagné, Perdu. Faites avancer une fiche à chaque événement réel.
2. Un montant ne compte comme prévision qu'à partir du devis : avant, la fiche est « non chiffrée ».
3. Une fiche gagnée doit avoir sa commande dans l'onglet Commandes : seul un paiement enregistré fait une vente.
4. Le bouton « À faire aujourd'hui » affiche la liste du jour : rendez-vous, argent à encaisser, affaires à relancer (les plus en retard d'abord) et 5 premiers contacts. « Fait » ou « Contacté » fait sortir une ligne de la liste.$m$),
  ($m$vue_qualification$m$, $m$onglet$m$, $m$Qualification des prospects$m$, $m$qualification$m$, $m$Qualification rapide des prospects : un clic dit où en est chacun et le fait avancer dans le pipeline.
1. Boutons : Contacté, Démo faite, Devis envoyé, Négociation. On n'avance jamais en arrière.
2. Le bouton Devis envoyé demande le montant du devis : c'est lui qui rend la fiche chiffrée.
3. Les lignes cochées se traitent en lot (marquer contactés, démo faite, attribuer à un commercial).$m$),
  ($m$vue_conversion$m$, $m$onglet$m$, $m$Relances prioritaires (moteur de conversion)$m$, $m$conversion$m$, $m$Relances prioritaires : l'action suivante à faire pour chaque prospect, classée par score.
1. Commencez par le haut de la liste : ce sont les prospects les plus susceptibles de signer.
2. Chaque action réalisée alimente l'historique de la fiche et le suivi hebdomadaire de l'onglet Stratégie.$m$),
  ($m$vue_commandes$m$, $m$onglet$m$, $m$Commandes Clients$m$, $m$commandes$m$, $m$Bons de commande clients, de la validation à la facturation et à l'encaissement.
1. Statuts : brouillon, confirmée, en cours, livrée, annulée. Le chiffre d'affaires ne compte que confirmée, en cours et livrée.
2. Plusieurs paiements par commande (bouton 💶) : date, montant, mode, référence. Le total versé et le reste à payer se mettent à jour seuls.
3. Un paiement ne peut pas dépasser le reste dû ni avoir une date future ; il est refusé sur une commande en brouillon ou annulée.
4. Les numéros CMD-AAAA-NNN ne se réutilisent jamais, même après suppression.$m$),
  ($m$vue_contrats$m$, $m$onglet$m$, $m$Contrats & Conventions de Vente$m$, $m$contrats$m$, $m$Contrats de licence et conventions de vente, de la rédaction à la signature.
1. Un contrat est lié à sa commande ; il reste en brouillon tant qu'il n'est pas signé.
2. Ne faites signer que ce qui a été convenu : la maintenance, par exemple, n'est due que si le client l'a acceptée.$m$),
  ($m$vue_licences$m$, $m$onglet$m$, $m$Licences Attribuées$m$, $m$licences$m$, $m$Clés de licence attribuées aux clients, avec leur validité.
1. Une licence perpétuelle n'a pas de date de fin ; les abonnements ont une date d'expiration.
2. « Vérifier expirations » recalcule les jours restants et les alertes.
3. Pour une licence sans contrat de maintenance accepté, cochez « sans maintenance » : elle n'apparaît plus dans les relances.$m$),
  ($m$vue_documents$m$, $m$onglet$m$, $m$Documents & Modèles$m$, $m$documents$m$, $m$Génération et vérification des documents : conventions, factures, programmes, procès-verbaux, listes de présence.
1. Chaque document est rattaché à un client et porte une référence unique.
2. « Vérifier un document » contrôle l'authenticité d'un document émis.$m$),
  ($m$vue_apresvente$m$, $m$onglet$m$, $m$Après-vente et fidélisation$m$, $m$apresvente$m$, $m$Après-vente et fidélisation : renouvellements de licences, maintenance, clients silencieux.
1. L'échéancier propose les relances par palier : J-60, J-30, J-15, J-7 et expiré.
2. Le bouton de facturation crée une facture de renouvellement en brouillon : rien n'est envoyé ni facturé sans votre accord.
3. La maintenance ne se facture que si le client l'a acceptée.$m$),
  ($m$vue_comptabilite$m$, $m$onglet$m$, $m$Comptabilité SYSCOHADA$m$, $m$comptabilite$m$, $m$Comptabilité SYSCOHADA : journal, grand livre, balance, soldes intermédiaires, TVA et FEC.
1. Les écritures sont générées automatiquement depuis les commandes et chaque paiement (à sa date et selon son mode : caisse 571, banque 521, Mobile Money 552, règlement en nature 471).
2. « Régénérer écritures » recalcule les écritures automatiques sans toucher aux écritures manuelles.
3. Ces écritures sont une aide : à faire valider par un expert-comptable avant tout usage officiel.$m$),
  ($m$vue_commissions$m$, $m$onglet$m$, $m$Gestion des Commissions$m$, $m$commissions$m$, $m$Suivi et paiement des commissions des commerciaux et des apporteurs d'affaires.
1. La commission se calcule sur le montant hors taxes de la vente.
2. « Recalculer » refait les commissions à partir des commandes ; « Saisie manuelle » ajoute un cas particulier.
3. Marquez une commission payée uniquement quand elle l'est : cela évite de la payer deux fois.$m$),
  ($m$vue_creditia$m$, $m$onglet$m$, $m$Crédit IA$m$, $m$creditia$m$, $m$Crédit IA : le solde du crédit Anthropic et la consommation de vos agents (dépense par jour, par modèle, par collaborateur, plafonds).
1. Le solde est estimé : dernier solde que vous déclarez (lu dans la Console Anthropic), moins la dépense enregistrée par les agents depuis.
2. Remettez-le à jour avec « Déclarer le solde » après une recharge ou de temps en temps.
3. Une alerte apparaît quand le crédit est bas ou quand la dépense de fin de mois dépasserait le plafond mensuel.$m$),
  ($m$vue_levee$m$, $m$onglet$m$, $m$Levée de fonds$m$, $m$levee$m$, $m$Levée de fonds : votre niveau de préparation, votre éligibilité par type de financeur (business angels, fonds, banque, subvention, accélérateur) et la simulation pour y arriver.
1. Les indicateurs sont mesurés dans vos commandes, vos paiements et votre pipeline ; seuls les critères de dossier (pacte, équipe, pitch deck…) se cochent à la main.
2. Chaque critère a une note explicative : cliquez sur une ligne de l'onglet Indicateurs.
3. Les seuils sont des repères indicatifs : adaptez-les au règlement du financeur visé (onglet Éligibilité).
4. L'onglet Simulation montre ce qu'il faut atteindre pour devenir éligible et ce que coûte la levée en part cédée.$m$),
  ($m$vue_financement$m$, $m$onglet$m$, $m$Plan de financement$m$, $m$financement$m$, $m$Plan de financement sur 5 ans : combien lever, dans quel montage, et à quelle condition l'activité devient rentable.
1. Les hypothèses partent des chiffres réels du CRM ; modifiez-les dans l'onglet Hypothèses, puis lisez Projections et Indicateurs.
2. Le régime d'imposition se choisit selon le chiffre d'affaires (taxe de l'entreprenant, micro-entreprise, réel simplifié, réel normal) ; l'IS est à 30 % pour un éditeur de logiciels.
3. Le dossier ne peut être validé que si le plan est rentable, si le montage tient et si le régime d'imposition est confirmé par votre expert-comptable.
4. Ce sont des projections, pas des promesses : la maintenance et la croissance sont des hypothèses tant qu'elles ne sont pas contractualisées.$m$),
  ($m$vue_budget$m$, $m$onglet$m$, $m$Budget et plan d'actions$m$, $m$budget$m$, $m$Budget et plan d'actions : objectifs mensuels, dépenses engagées et actions à mener.
1. Saisissez l'objectif de chaque mois et vos dépenses pour voir l'écart avec le réalisé.
2. Le plan d'actions liste ce qui reste à faire pour atteindre l'objectif.$m$),
  ($m$vue_direction$m$, $m$onglet$m$, $m$Direction et cockpit$m$, $m$direction$m$, $m$Vue direction : l'essentiel commercial en un coup d'œil, exportable en PDF.
1. Pensée pour une lecture rapide en réunion ; les chiffres viennent des mêmes données que le tableau de bord.$m$),
  ($m$vue_cockpit$m$, $m$onglet$m$, $m$Cockpit IA$m$, $m$cockpit$m$, $m$Cockpit IA : priorités, prévisions et risques calculés à partir du pipeline.
1. Le pipeline pondéré multiplie chaque montant par sa probabilité de signature : c'est une prévision, pas un chiffre acquis.
2. « Silence prolongé » liste les prospects à sauver en priorité.$m$),
  ($m$vue_aisales$m$, $m$onglet$m$, $m$Directeur commercial IA$m$, $m$aisales$m$, $m$Directeur commercial IA : prospection, qualification sur 100, conversations, relances et validations.
1. Le score sur 100 est calculé localement (produit, besoin, finance, décideur…).
2. Les actions de l'agent sont des propositions : vous validez avant tout envoi.$m$),
  ($m$vue_intel$m$, $m$onglet$m$, $m$CRM Intelligence$m$, $m$intel$m$, $m$CRM Intelligence : huit indices calculés automatiquement pour prioriser le portefeuille (score, probabilité, urgence, intérêt, financier, sécurité, délai, valeur client).
1. La colonne Priorité résume les indices : traitez d'abord les priorités hautes.$m$),
  ($m$vue_clients$m$, $m$onglet$m$, $m$Clients & Prospects$m$, $m$clients$m$, $m$Fiches clients et prospects, avec carte QR, statut, commercial et valeur.
1. Un prospect devient client dès qu'il a une commande confirmée, en cours ou livrée.
2. « Doublons » détecte les fiches en double ; « Importer contacts » charge une liste de contacts.
3. La valeur d'une fiche n'est comptée qu'à partir d'un devis.$m$),
  ($m$vue_logiciels$m$, $m$onglet$m$, $m$Catalogue Logiciels$m$, $m$logiciels$m$, $m$Catalogue des produits SANIX : prix de licence, type de licence, modules, démos et manuels.
1. Le prix catalogue alimente les commandes et le plan de financement : tenez-le à jour.
2. Un logiciel absent du catalogue n'a pas de prix dans l'onglet Stratégie.$m$),
  ($m$vue_presentations$m$, $m$onglet$m$, $m$Présentations & Démos$m$, $m$presentations$m$, $m$Planification et historique des démonstrations clients.
1. Notez le résultat et la suite de chaque démo : c'est ce qui fait avancer la fiche dans le pipeline.$m$),
  ($m$vue_marketing$m$, $m$onglet$m$, $m$Moteur marketing$m$, $m$marketing$m$, $m$Campagnes multicanal, tunnel d'acquisition et pages de capture.
1. « Estimer la cible » compte les prospects touchés avant de lancer.
2. La page de capture envoie le formulaire vers votre WhatsApp.$m$),
  ($m$vue_messagerie$m$, $m$onglet$m$, $m$Messagerie Commerciale$m$, $m$messagerie$m$, $m$Envoi de messages WhatsApp et e-mail, individuels ou groupés, avec modèles.
1. Les modèles se sauvegardent pour réutilisation ; l'historique liste tous les envois.
2. Envoyez à des personnes qui peuvent légitimement être contactées.$m$),
  ($m$vue_journal$m$, $m$onglet$m$, $m$Journal des contacts & PV$m$, $m$journal$m$, $m$Journal des contacts et procès-verbaux : l'état des messages envoyés aux prospects.
1. Cochez des lignes pour enregistrer leur procès-verbal en lot, imprimer l'état ou l'exporter en CSV.$m$),
  ($m$vue_rapports$m$, $m$onglet$m$, $m$Rapports de prospection$m$, $m$rapports$m$, $m$Rapports de prospection : saisie terrain et transmission au supérieur.
1. Le rapport journalier se génère automatiquement ; l'historique garde les précédents.
2. « Envoyer au N+1 » transmet le rapport au responsable.$m$),
  ($m$vue_agenda$m$, $m$onglet$m$, $m$Agenda intelligent$m$, $m$agenda$m$, $m$Rendez-vous commerciaux et visios, avec export vers Google Agenda ou Outlook.
1. Un créneau est proposé : vous le confirmez en enregistrant le rendez-vous.
2. Le rappel ou l'invitation part par WhatsApp ou e-mail.$m$),
  ($m$vue_carte$m$, $m$onglet$m$, $m$Carte & Géolocalisation$m$, $m$carte$m$, $m$Carte des clients, prospects et commerciaux (Abidjan et environs).
1. Seules les fiches avec coordonnées GPS apparaissent ; la liste des fiches sans coordonnées est à compléter.
2. Itinéraire, densité et tournée optimisée aident à organiser les visites.$m$),
  ($m$vue_planning$m$, $m$onglet$m$, $m$Planning de déploiement$m$, $m$planning$m$, $m$Planning de déploiement : installation et mise en production chez chaque client.
1. Chaque déploiement a une phase, un avancement, un responsable et une date cible.$m$),
  ($m$vue_equipe$m$, $m$onglet$m$, $m$Équipe & Apporteurs$m$, $m$equipe$m$, $m$Équipe commerciale et apporteurs d'affaires.
1. Ajoutez un membre pour qu'il apparaisse dans les attributions et les commissions.$m$),
  ($m$vue_apporteurs$m$, $m$onglet$m$, $m$Apporteurs d'affaires$m$, $m$apporteurs$m$, $m$Réseau d'apporteurs d'affaires : conventions et commissions sur les ventes apportées.
1. Une commission n'est due que sur une vente effectivement conclue.$m$),
  ($m$vue_users$m$, $m$onglet$m$, $m$Utilisateurs & Accès$m$, $m$users$m$, $m$Comptes utilisateurs, rôles et permissions.
1. Quatre rôles : Super Admin, Manager, Commercial, Apporteur ; la matrice indique ce que chacun voit.
2. Donnez à chacun le rôle minimal nécessaire et gardez un mot de passe personnel.$m$),
  ($m$vue_parametrage$m$, $m$onglet$m$, $m$Paramétrage$m$, $m$parametrage$m$, $m$Paramètres métier : identité de l'entreprise, TVA, phases du pipeline, secteurs, catégories de logiciels.
1. Changer les phases du pipeline change les étapes proposées partout.
2. Le diagnostic de la base et l'import CSV se trouvent ici ; pensez à la sauvegarde complète avant une grosse modification.$m$),
  ($m$vue_parametres$m$, $m$onglet$m$, $m$Paramètres & Synchronisation$m$, $m$parametres$m$, $m$Synchronisation avec Supabase et gestion des données locales.
1. Pull récupère les données du serveur, Push envoie les vôtres, « Tout synchroniser » fait les deux.
2. La sauvegarde complète (JSON) et la restauration protègent vos données : faites une sauvegarde régulièrement.
3. « Reset données » efface les données de cet appareil : à n'utiliser qu'en connaissance de cause.$m$),
  ($m$proc_parcours_commercial$m$, $m$procedure$m$, $m$Parcours commercial de bout en bout$m$, null, $m$Procédure de vente, du prospect à l'encaissement :
1. Créer ou importer un prospect (onglet Clients & Prospects, « Importer contacts »). « Doublons » détecte les fiches en double.
2. Vérifier coordonnées et source, puis qualifier le besoin, le produit, le budget et le potentiel (onglet Qualification : boutons Contacté, Démo faite, Devis envoyé, Négociation ; on n'avance jamais en arrière).
3. Affecter le dossier à un commercial (la réaffectation est réservée à la direction).
4. Faire avancer le dossier dans le Pipeline Commercial au fil des interactions ; chaque transition est historisée.
5. Programmer une prochaine action datée sur la fiche ; les échéances dépassées sont signalées dans « Relances prioritaires ».
6. Planifier la démonstration (Présentations & Démos) et noter son résultat et la suite.
7. Envoyer le devis (le montant du devis est demandé : il rend la fiche chiffrée), négocier, puis créer la commande (Commandes Clients) : statut brouillon, confirmée, en cours, livrée.
8. Générer et faire signer le contrat (Contrats & Conventions) puis attribuer la licence (Licences Attribuées).
9. Enregistrer chaque paiement sur la commande (bouton 💶 : date, montant, mode, référence) ; le reste à payer se met à jour seul. Les écritures comptables SYSCOHADA se génèrent seules.
Garde-fous : aucun message externe ne part par le simple déplacement d'une carte ; une désinscription (opt-out) reste prioritaire ; le potentiel estimé n'est ni une offre acceptée, ni un contrat signé, ni un encaissement.$m$),
  ($m$proc_etapes_pipeline$m$, $m$procedure$m$, $m$Étapes du pipeline et probabilités$m$, null, $m$Quatre phases du Kanban : Exploration (identifié, enregistré, qualifié, premier contact, conversation, besoin identifié, intéressé, RDV proposé, RDV confirmé) ; Proposition (démo réalisée, offre transmise) ; Négociation (négociation, offre acceptée) ; Closing (contrat transmis, contrat signé, paiement attendu, paiement confirmé, marché gagné, déploiement, client fidélisé).
Les dossiers perdus et en veille sont dans « Résultats clôturés » et ne comptent pas comme opportunités actives.
Prévision pondérée = potentiel × probabilité indicative de l'étape (identifié 3 %, qualifié 10 %, conversation 18 %, intéressé 30 %, RDV confirmé 40 %, démo réalisée 45 %, offre transmise 55 %, négociation 65 %, offre acceptée 80 %, contrat transmis 90 %, paiement attendu 95 %). C'est une prévision de pilotage, pas un chiffre acquis.
Taux de conversion = gagnés / (gagnés + perdus) ; les dossiers en veille ne sont pas des perdus.$m$),
  ($m$proc_terrain$m$, $m$procedure$m$, $m$Prospection terrain : tournée d'un commercial$m$, null, $m$Menu Trouver → Terrain.
1. Planifier la feuille de route depuis la base de prospects (filtres ville, logiciel, secteur, « non visités depuis 14 j ») ; l'ordre de visite suit la proximité, avec distance et durée estimées selon la mobilité.
2. Démarrer la tournée et accepter la géolocalisation (consentement daté et révocable) : la position n'est transmise que pendant la tournée.
3. Sur place, appuyer sur « Je suis arrivé » : la présence est vérifiée si la distance au prospect est ≤ max(150 m, précision GPS).
4. Saisir le résultat : il ajoute une interaction « Visite terrain » à la fiche et fait avancer son étape (démo, devis, vente).
5. Clôturer la tournée avec un résumé obligatoire ; la direction valide le rapport ou le renvoie « à revoir » avec commentaire.
Installation sur téléphone : bouton « Installer l'app sur un téléphone (QR code) ». Android : bouton Installer ; iPhone : Safari → Partager → Sur l'écran d'accueil.
Limites : le suivi se suspend si l'écran est verrouillé ; hors connexion, les points de position sont perdus.$m$),
  ($m$proc_acces_roles$m$, $m$procedure$m$, $m$Comptes, rôles et accès$m$, null, $m$Onglet Utilisateurs & Accès. Quatre rôles : Super Admin, Manager, Commercial, Apporteur ; la matrice montre ce que chacun voit. Donner à chacun le rôle minimal nécessaire ; chaque utilisateur garde un mot de passe personnel.
Pour qu'un collaborateur apparaisse dans les attributions et les commissions, l'ajouter dans Équipe & Apporteurs.$m$),
  ($m$proc_sauvegarde_sync$m$, $m$procedure$m$, $m$Sauvegarde et synchronisation$m$, null, $m$Onglet Paramètres & Synchronisation. Pull récupère les données du serveur, Push envoie celles de l'appareil, « Tout synchroniser » fait les deux. Faire régulièrement une sauvegarde complète (JSON) ; la restauration la recharge. « Reset données » efface les données de cet appareil : à n'utiliser qu'en connaissance de cause. Avant une grosse modification (paramétrage, import CSV), faire une sauvegarde complète.$m$),
  ($m$proc_paiement_commission$m$, $m$procedure$m$, $m$Encaisser une vente et payer une commission$m$, null, $m$Encaissement : ouvrir la commande, bouton 💶, saisir date, montant, mode (caisse, banque, Mobile Money, règlement en nature) et référence ; plusieurs paiements par commande sont possibles. Le chiffre d'affaires ne compte que les commandes confirmée, en cours ou livrée.
Commission : calculée sur le montant hors taxes de la vente et due uniquement sur une vente effectivement conclue. « Recalculer » refait les commissions depuis les commandes ; « Saisie manuelle » ajoute un cas particulier. Marquer une commission payée seulement quand elle l'est, pour éviter un double paiement.$m$),
  ($m$proc_renouvellement$m$, $m$procedure$m$, $m$Renouvellements de licences et maintenance$m$, null, $m$Onglet Après-vente. L'échéancier propose les relances par palier : J-60, J-30, J-15, J-7 et expiré. Le bouton de facturation crée une facture de renouvellement en brouillon : rien n'est envoyé ni facturé sans accord. La maintenance ne se facture que si le client l'a acceptée ; pour une licence sans maintenance acceptée, cocher « sans maintenance ». « Vérifier expirations » (onglet Licences) recalcule les jours restants et les alertes.$m$)
on conflict (code) do nothing;
