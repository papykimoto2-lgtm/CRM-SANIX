# Mode « abonnement » : missions des agents exécutées par Claude Code

Deux modes d'exécution par agent (Paramétrage → Agents → Modifier → « Mode d'exécution ») :

| Mode | Qui exécute | Coût | Rythme |
|---|---|---|---|
| `api` (défaut) | le moteur `ai-company`, chaque minute, via l'API Anthropic | crédit Console (écran Crédit IA) | continu |
| `abonnement` | une tâche planifiée Claude Code (session lancée par votre abonnement) | limites de l'abonnement, aucun coût API | par vagues (toutes les 2 h) |

Un agent en mode `abonnement` n'est **jamais** lancé par le moteur : ses missions restent `a_faire` jusqu'à ce que l'exécuteur les réclame.
Les fonctions SQL `ai_abonnement_reclamer(n)` et `ai_abonnement_cloturer(...)` (migration `20261204000000_mode_abonnement.sql`) imposent les mêmes règles de clôture que le moteur :
rapport factuel, au moins un résultat vérifiable pour « terminee », une seule mission en cours par agent, reprise après 3 h d'interruption.

Les agents responsables (qui assignent des missions) disposent en plus de la délégation encadrée (migration `20261205000000_abonnement_delegation.sql`) : `ai_abonnement_assigner`, `ai_abonnement_attendre`, `ai_abonnement_evaluer`, avec les règles du moteur (hiérarchie, plafonds, doublons, reprise automatique).

Les agents chasseurs peuvent créer des prospects via `ai_abonnement_creer_prospect` (migration `20261206000000_abonnement_prospects.sql`) : mêmes règles que le moteur (outil create_prospect, e-mail valide, logiciel actif, source https, 100 fiches maximum par mission, doublons refusés).

L'agent Data Analyst peut corriger l'e-mail d'une fiche via `ai_abonnement_corriger_email` (migration `20261207000000_abonnement_email.sql`) : seul le champ e-mail, adresse valide, doublons refusés, ajout seulement avec une source https, chaque changement journalisé (avant, après, motif).

**Web des agents chasseurs** : WebSearch et WebFetch d'abord ; en repli, uniquement les outils Firecrawl `firecrawl_search` et `firecrawl_scrape`, que le président pré-approuve (réglage de la tâche planifiée, section Connecteurs → Firecrawl → « Toujours autoriser »). Tout autre outil de connecteur reste interdit (il demande une validation humaine et fige la session). 25 appels Firecrawl au plus par mission ; la règle « page lue + coordonnée publiée » est inchangée.

**Agents experts et proactifs** (migration `20261221000001_agents_experts.sql`) : chaque agent a les outils complets de son métier et des compétences d'expert (chasse en Côte d'Ivoire, grille de qualification /100, enrichissement, rédaction WhatsApp/e-mail, cadence de relance, objections, conformité loi 2013-450 et WhatsApp, pilotage). Trois outils permettent aux agents d'aller vers le président : `ai_abonnement_rapport_president` (résultat notable → bureau exécutif, WhatsApp si fenêtre ouverte), `ai_abonnement_transmettre` (relais entre agents), `ai_abonnement_demander_decision` (décision → incident `decision_requise` → bureau). Le point du jour (`ai_point_du_jour_donnees`, `ai_publier_point_du_jour`) est rédigé chaque matin par la tâche planifiée « Point du jour des agents SANIX » (notification sur le téléphone).

Ce que l'abonnement ne permet pas : brancher l'abonnement sur l'API (non autorisé par Anthropic). L'exécuteur est une session Claude Code ordinaire.

## Revenir au mode API
Paramétrage → Agents → Modifier → Mode d'exécution → « API ». Les missions en attente sont alors reprises par le moteur à la minute suivante.

## Prompt de l'exécuteur (tâche planifiée)
Voir `docs/prompt_executeur_abonnement.txt` : il est copié tel quel dans la tâche planifiée.

## Correctifs de la revue (migration `20261208000000_abonnement_correctifs.sql`)
- Essais limités : une mission qui échoue en boucle est bloquée avec incident (comme le mode API).
- Clôture complète : rapport ou alerte au donneur d'ordre et au responsable, réponse au chat du président pour une instruction, activité et incidents de l'agent.
- Correction d'e-mail bornée : fiches désinscrites, liées à un client ou à un stade avancé refusées ; source https pour tout changement non trivial ; 40 corrections par mission.
- Plafond de 100 prospects compté par mission ; logiciel reconnu sans accents ni espaces ; délégation limitée à 10 dépendances et 8 objectifs.
- Reprise d'une exécution interrompue après 2 h (migration 20261214 ; 6 h auparavant). Risque résiduel : une exécution qui dépasserait 2 h pourrait être doublée par la suivante (une exécution normale dure quelques minutes).

## Messages et relances (migration `20261209000000_abonnement_messages.sql`)
- `ai_abonnement_message` : la routine n'envoie jamais ; elle place le message dans la file de validation du président (statut `a_valider` + approbation), avec les garde-fous du moteur (gouvernance en mode validation, prospect non désinscrit, consentement si exigé, mention « assistant IA » au premier message, 30 messages par mission).
- `ai_abonnement_relance` : planifie une relance (2 h à 60 jours, la précédente est annulée, 50 par mission).
- Toujours NON couverts en abonnement : prise de rendez-vous, création d'offres, changement d'étape et notation des fiches, escalade vers un humain, actions commerciales proposées.

## Mémoire des agents (migration `20261211000000_memoire_agents.sql`)

Chaque agent a une mémoire de travail, en mode API comme en mode abonnement (table `ai_agent_memory`, mémoire individuelle + mémoire partagée).

- **Automatique** : à la clôture d'une mission (terminée, bloquée, échouée), un souvenir daté (titre + début du rapport) est enregistré pour l'agent, un par mission, 60 au plus par agent (les plus anciens sont retirés).
- **À la réclamation** : `ai_abonnement_reclamer` ajoute `memoire` à chaque mission (8 souvenirs : ceux qui correspondent au titre d'abord, puis par importance et récence ; individuels + partagés).
- **`ai_abonnement_rappeler(mission, mots-clés)`** : recherche plein texte dans la mémoire de l'agent et la mémoire partagée.
- **`ai_abonnement_memoriser(mission, contenu, tags, partage)`** : 5 souvenirs au plus par mission ; la mémoire partagée est réservée aux agents de niveau ≤ 3.
- Le prompt de l'exécuteur contient la règle 14 : mettre à jour les instructions de la routine.
- Amorçage : les 3 dernières missions terminées de chaque agent et 4 faits partagés vérifiés (règles permanentes, e-mails, relances, levée de fonds).

## Mains et compétences (migration `20261212000000_mains_competences.sql`)

**Actions encadrées** (service seulement ; l'acteur est l'agent de la mission en cours ; l'outil doit figurer dans `ai_agents.outils` ; plafonds par mission ; mêmes règles que le moteur) : `ai_abonnement_qualifier` (score /100 avec justification, 40), `ai_abonnement_etape` (pipeline, étapes engageantes refusées, 40), `ai_abonnement_creneaux`, `ai_abonnement_rdv` (créneau réel du commercial, 10), `ai_abonnement_compte_rendu` (10, jamais d'écrasement), `ai_abonnement_offre` (grille officielle, remise > délégation = validation direction, > plafond direction = refus, 10), `ai_abonnement_escalade` (20), `ai_abonnement_action_commerciale` (5). Aucun envoi externe. Remarque : sans opérateur commercial actif (`ai_operators`) et sans disponibilités (`ai_availability`), les rendez-vous sont impossibles et l'agent escalade.

**Compétences** : 17 méthodes de métier (`ai_skills`) rattachées aux 27 agents (`ai_agent_skills`), fournies dans la clé `competences` de chaque mission réclamée (règle 16 du prompt). Elles sont modifiables en base (lecture pour la direction dans le CRM).

## Connexion en masse (migration `20261217000000_abonnement_connecter_tous.sql`)
Paramétrage → Agents → « Connecter tous les agents à l'abonnement Claude » : `ai_cfg_set_mode_execution_tous('abonnement')` (direction seule, journalisé, agents archivés exclus). « Tous en mode API » annule. `ai_abonnement_etat()` renvoie le nombre d'agents par mode, les missions en attente et la dernière activité de l'exécuteur. La tâche planifiée Claude Code (prompt : `docs/prompt_executeur_abonnement.txt`) reste indispensable : le CRM ne peut pas lancer Claude lui-même.

## Assistant IA de la fiche prospect du CRM (migration `20261224050000_cockpit_abonnement.sql`)
Les onglets Stratégie, Message WhatsApp, Objections, Relance et Closing de la fiche prospect n'appellent plus l'API Anthropic par défaut : chaque demande devient une mission « Cockpit CRM · <onglet> · <fiche> » confiée à un agent commercial en mode `abonnement` (`ia_nego_1`, ou `ia_wa_1` pour WhatsApp et relance).
- `ai_cockpit_demander(rid, onglet, consigne)` crée la mission (opérateurs seulement, 20 demandes par heure, une seule mission ouverte par fiche et onglet) ; `ai_cockpit_etat(rid, onglet)` renvoie son état et le texte rédigé.
- L'exécuteur réclame la mission comme les autres, rédige le texte et clôture avec `ai_abonnement_cloturer` : le `rapport` est le texte affiché dans la fiche.
- Le texte n'est jamais envoyé automatiquement. Le résultat est différé (prochaine exécution de la routine) ; la fiche se met à jour toute seule et réaffiche un résultat de moins de 24 h.
- Retour à l'API (instantané, payant) : bouton « Abonnement Claude » dans l'assistant, préférence mémorisée sur l'appareil.

## Enrichissement des coordonnées des prospects (migration `20261225000000_enrichissement_contacts.sql`)
Constat du 27/11/2026 : 154 fiches sur 979 sans aucun contact, 834 sans e-mail. Un lot de 12 fiches au plus est confié à l'agent Data Analyst (`ia_enrich_1`, mode abonnement) :
- **Lancement :** toutes les 2 heures (`ai_enrichissement_lancer`, job `ai_enrichissement_contacts`), un seul lot ouvert à la fois, ou à la demande par le bouton « 🔎 Enrichir maintenant » de la page Clients & Prospects (direction). Vague 1 : aucune coordonnée ; vague 2 : téléphone connu, e-mail manquant. Une fiche déjà cherchée attend 14 jours.
- **Écriture :** `ai_abonnement_enrichir_contact` (téléphone au format +225 + 10 chiffres, e-mail valide, **source https obligatoire**, jamais d'écrasement, doublons refusés, 30 par mission) puis report dans la fiche du CRM. `ai_abonnement_contact_introuvable` consigne les recherches vaines.
- **Suivi :** `ai_contacts_couverture` alimente l'indicateur de la page Clients & Prospects.
- Le prompt de l'exécuteur (règle 11 bis) est dans `docs/prompt_executeur_abonnement.txt` ; la mission contient aussi la procédure exacte.

## Pack quotidien : chaîne acquisition → conversion (migration `20270105000000_pack_quotidien_contacts.sql`)
Constat du 29/11/2026 : les agents chassent et notent, mais rien ne déclenchait le premier contact (222 fiches ≥ 50 jamais contactées par l'IA, dont 92 déjà contactées à la main dans le CRM). Chaque jour ouvré, la base crée elle-même trois missions (aucun envoi, tout passe par la file de validation du président) :
- **Premiers contacts** (`ai_pack_premiers_contacts`, 05 h 35) → `ia_wa_1` : 20 fiches au plus, notées ≥ 50, jamais contactées (IA **ni** historique d'interactions du CRM), joignables par mobile (01/05/07) ou e-mail valide. Les fiches chaudes qui n'ont qu'un fixe sont listées au président dans le point du jour (`a_appeler_telephone_fixe`).
- **Relances** (`ai_pack_relances`, 05 h 50) → `ia_wa_1` : 15 fiches au plus, contactées par l'IA ou à la main (WhatsApp/e-mail du CRM) sans réponse ; 1re relance après 3 jours, 2e après 4 jours de plus, pas de 3e.
- **Réponses** (`ai_pack_reponses`, toutes les 2 h, 06 h–17 h) → `ia_nego_1` : réponses entrantes (WhatsApp saisi, e-mail) sans mission créée depuis ; classement, réponse proposée, créneaux réels ou demande de décision, offre sur la grille officielle.
- Garde-fous : une seule mission ouverte par famille et par agent ; pas de nouveau pack si 20 messages (30 pour les relances) attendent déjà le président ; gouvernance inactive = rien.
- Parcours du président : le point du jour annonce « N messages prêts » → bureau → « Tout approuver » → les e-mails partent dans la fenêtre d'envoi (08 h–18 h, lun.–sam.), les WhatsApp s'ouvrent d'un clic (lien wa.me) puis sont marqués envoyés ; les réponses sont saisies (`ai_wa_reponse`) ou arrivent par Gmail.
