# Salle de contrôle (SANIX AI)

Fenêtre d'affichage en direct de l'activité des agents, pour un second écran, une télévision ou un téléphone. Bureau SANIX AI → bouton **🖥 Salle de contrôle** (ou `company/live.html`). Lecture seule, réservée aux opérateurs connectés.

## Ce qu'elle montre (données réelles, rafraîchies toutes les 6 s)
- **Réseau des agents** : un point par agent, groupés par direction. Cyan pulsant = au travail ; violet = coordonne ses équipes ; orange = attend une validation ; rouge = mission bloquée (6 h) ; gris = en attente ou suspendu. Chaque action d'un agent envoie une impulsion vers la direction générale ; une fiche créée déclenche une onde verte. Survol = détail ; clic = ses missions.
- **Indicateurs** : agents au travail, missions en cours, fiches créées aujourd'hui, prospects en base, décisions à valider, coût IA du jour.
- **Missions en direct** : état, priorité, logiciel, durée écoulée et progression en fiches créées (objectif lu dans le titre ou les objectifs de la mission, ex. « 20 fiches »).
- **Flux d'actions** (journal `ai_actions`) et **bandeau des nouvelles fiches**.
- **Indice de santé 0-100** : réussite des missions sur 7 jours (40 %), absence de missions figées de plus de 90 min (25 %), blocages des 24 h (15 %), part des fiches du jour avec un contact et une source https (20 %). Il signale les problèmes ; il ne remplace pas la lecture des rapports.

## Technique
- Le statut d'un agent est déduit de ses missions (les agents en mode abonnement ne publient pas d'activité détaillée).
- La fenêtre hérite de la session du Bureau (`window.open`) ; c'est le Bureau qui renouvelle le jeton et le lui transmet (`postMessage`, même origine). Si le Bureau est fermé, la salle fonctionne jusqu'à l'expiration du jeton, puis demande de la rouvrir depuis le Bureau.
- `?kiosk=1` masque les boutons (affichage mural). Test : `node company/tests/live_test.js`.

## Vue 3D et assistant vocal « Jarvis »

**Vue 3D** (Three.js, locale, aucune dépendance externe) : le directeur général au centre, les agents en anneaux par niveau et par département. Un agent au travail s'allume et un anneau tourne autour de lui ; les liens hiérarchiques actifs s'illuminent ; chaque nouvelle fiche déclenche une impulsion lumineuse de l'agent vers le centre.
- Glisser : tourner · molette / pincement : zoomer · clic droit, Maj+glisser ou deux doigts : déplacer · double-clic : vue d'ensemble · clic sur un agent : la caméra s'en approche et sa fiche s'ouvre.
- Boutons : zoom +/−, vue d'ensemble, rotation automatique, plein cadre (masque les panneaux).
- Repli automatique en vue 2D si WebGL est indisponible ; `?2d` force la vue 2D.

**Cerveau 3D (vue Mémoire active)** : les souvenirs sont des points posés sur le cortex (jamais dans les hippocampes) et suivent les filtres agent, logiciel et prospect. Hémisphère gauche : souvenirs propres aux agents (ambre) ; hémisphère droit : mémoire partagée (violet) et connaissances validées (vert). Cliquer un agent ou un point ouvre son détail (le plus proche de la caméra d'abord) ; cliquer l'hémisphère ouvre un résumé. Glisser fait tourner le cerveau. Les étiquettes d'agents s'estompent à l'arrière ; `prefers-reduced-motion` arrête la rotation ; si le contexte WebGL est perdu, la salle replie sur le cerveau 2D.

**Légende et faisceaux du cerveau (vue Mémoire active)** : une légende à gauche explique les couleurs des souvenirs (validé vert, à vérifier ambre, partagé violet), des agents (turquoise = au travail ; anneau = score moyen : ≥ 80 vert, 60 à 79 bleu, < 60 orange, non évalué gris), des hémisphères et des hippocampes. Trois faisceaux neuronaux, activables par cases à cocher : agent → hippocampe (doré), agent → ses souvenirs (couleur du souvenir, 6 au plus par agent) et échanges réels entre agents (cyan ; blanc à partir de 3 échanges, d'après le courrier interne récent).

**Hippocampe actif (vue Mémoire active)** : les deux hippocampes pulsent selon l'activité réelle de la mémoire (souvenirs enregistrés : clôtures de mission, mémorisations d'agents, leçons du pipeline). États : au repos (rien depuis 24 h), en veille (rien depuis 1 h), actif (au moins un souvenir sur 1 h), en consolidation (au moins un sur 15 min). Un anneau part de chaque hippocampe à chaque nouveau souvenir (arrêté par `prefers-reduced-motion`). L'état et les compteurs 15 min / 1 h / 24 h figurent dans la légende ; cliquer un hippocampe ouvre son détail et les 5 derniers souvenirs.

**Jarvis** (Web Speech API du navigateur, sans clé ni service tiers ; Chrome/Edge/Safari) :
- 🎤 (orbe) : parler une fois ; 🖐 mains libres : dire « Jarvis » pour l'appeler ; 🔊 voix on/off ; saisie au clavier toujours possible.
- Réponses calculées localement sur les données réelles : situation, fiches du jour / total, qui travaille, blocages, santé, validations, budget, avancement d'un logiciel (« où en est AutoGarage ? »), ce que fait un agent.
- Caméra à la voix : « zoom avant / arrière », « vue d'ensemble », « montre le directeur commercial », « arrête / lance la rotation », « plein cadre ».
- Toute autre demande : Jarvis propose de la transmettre au directeur général IA ; **rien n'est envoyé sans « oui »**. La réponse du directeur est ensuite lue à voix haute dès son arrivée.

**Mode autonome Jarvis**
- Le bouton ⚡ active/désactive le mode et mémorise le choix sur le navigateur (conservé après rechargement).
- Lorsque le mode est actif et que la salle est ouverte avec une session valide, Jarvis examine les signaux de supervision toutes les minutes et peut transmettre au directeur général une consigne interne prioritaire, une à la fois ; un même signal est dédupliqué pendant 6 h.
- Le mode autonome n'est pas un accès « sans limites » : aucune communication externe, action financière, suppression de fiche, relance/réaffectation de mission n'est lancée par la boucle proactive. Ces opérations restent soumises aux contrôles et validations existants.
- La supervision proactive du navigateur s'arrête quand la salle est fermée ou masquée ; l'orchestration normale des agents continue côté serveur selon le planificateur de l'entreprise virtuelle.

**Mode dynamique (mouvement perpétuel)** — activé par défaut, bouton ✺ ou voix (« mode calme » / « active le mode dynamique ») : les agents orbitent en permanence autour du directeur général (anneaux en sens alternés, vitesses différentes), les liens suivent, la caméra « respire » doucement et suit l'agent sélectionné. Le mode calme fige les agents.

**Jarvis conversationnel** — la fonction Edge `ai-jarvis` (Sonnet, budget IA appliqué, JWT direction) reçoit la demande, les 8 derniers échanges et un instantané en direct (agents, missions, indicateurs, activité) et répond en langage naturel, lu à voix haute. Elle peut commander l'interface (zoom, vue d'ensemble, focus sur un agent, mode calme/dynamique, panneaux) et **proposer** une consigne au directeur général ou une mission à un agent : rien n'est envoyé sans « oui ». Après une réponse vocale, le micro se rouvre seul pour la suite de la discussion. Sans serveur (budget, réseau, fonction non déployée), Jarvis retombe sur ses réponses locales.

**Propositions d'amélioration** — Jarvis analyse en continu les données réelles (missions bloquées ou figées, prospection sous-performante, qualité des fiches, taux de réussite, décisions en attente, capacité IA inutilisée, logiciels sans mission) et affiche une pastille 💡 avec leur nombre. Dites « propositions » (ou touchez 💡) : il en énonce trois au maximum, numérotées, avec le constat chiffré et la piste. Répondez « la deux », « toutes » ou « non » : la consigne ou la mission correspondante n'est envoyée qu'après ce choix. Le serveur (`ai-jarvis`) reçoit ces constats et peut en ajouter ; sans serveur, les propositions sont calculées localement.

**Jarvis sur le CRM** — lecture : résumé par logiciel et étape, derniers prospects, fiches correspondant à la demande (ni téléphone ni e-mail transmis à l'IA). Écriture, par le même chemin que l'écran CRM (`crm_sync_push`, opérateurs seulement, champs sensibles protégés par la version de la fiche) : `crm_update` (statut prospect/client/inactif, logiciel, secteur, adresse, commercial, nom, téléphone, e-mail, valeur ; les notes s'ajoutent à l'historique, jamais d'écrasement), `crm_log` (note, contact, démo, proposition, négociation, relance, perdu, converti : fait avancer l'étape du pipeline ; « converti » passe la fiche en client), `crm_create` et `crm_delete` (suppression douce). 25 fiches au plus par action ; seuls les ids présents dans le contexte sont acceptés. Mode prudent : confirmation avant chaque écriture ; mode autonome : exécution immédiate, **sauf la suppression, les modifications de statut, nom, téléphone, e-mail, valeur ou commercial, et les actions sur plus de 5 fiches, qui demandent toujours un « oui »**. Jarvis n'envoie jamais de message à un prospect.

**Jarvis et le module Finance (tous les onglets)** — l'instantané financier est construit **côté serveur** (jamais à partir de chiffres fournis par le navigateur), chargé quand la question parle de finance.
- **Comptabilité** (équivalents Journal, Balance, SIG, TVA) : ventes HT, TVA collectée, encaissements par mode de paiement, créances clients et plus grosses créances, trésorerie encaissée, CA sur 12 mois. Calculé comme le CRM : commandes confirmées / en cours / livrées, un règlement par paiement plafonné au TTC, contrats signés non liés à une commande. Le fichier FEC et le grand livre détaillé restent dans le CRM.
- **Commissions** : calculées selon les règles du CRM (5 % salarié, 10 % apporteur, sur le HT des commandes du client gagné). Les **statuts de paiement ne sont pas visibles** : ils sont enregistrés dans le navigateur du CRM.
- **Financement** : le modèle à 5 ans et ses hypothèses sont enregistrés dans le navigateur : non visibles ; Jarvis le dit.
- **Levée de fonds** : financeurs par statut et type, contacts, brouillons à valider, financeurs cités dans la question. **Écriture possible, toujours après « oui », même en mode autonome** : statut d'un financeur, note ajoutée (jamais d'écrasement), validation ou abandon d'un brouillon. Jarvis ne peut jamais marquer un brouillon « envoyé » ni envoyer quoi que ce soit.
- Jarvis ne modifie ni écritures, ni commissions, ni paiements, ni factures.


## Gouvernance fonctionnelle : Directeur général IA ↔ Jarvis

### Répartition des responsabilités
- **Directeur général IA** : propriétaire des objectifs et des résultats collectifs ; stratégie, arbitrage, allocation des ressources, délégation hiérarchique, évaluation des livrables et compte rendu au Président.
- **Jarvis** : chef de cabinet opérationnel ; interface vocale, observation de la salle, détection des signaux, transmission fidèle des demandes et restitution des décisions du DG. Jarvis ne devient pas un second directeur et ne contourne pas la hiérarchie.

### Cycle de commandement
1. Jarvis observe et formule un constat sourcé par les données disponibles.
2. Jarvis transmet une remontée au DG, sans la transformer en ordre autonome.
3. Le DG vérifie le constat par les indicateurs, les missions et les performances.
4. Le DG décide, délègue au directeur compétent et fixe livrable, responsable, échéance, indicateur et dépendances.
5. Le DG attend les sous-missions, vérifie les preuves et évalue les résultats.
6. Le DG rend compte au Président ; Jarvis restitue le retour et signale explicitement tout retour manquant.

### Compétences exécutives renforcées
- Cadrage d'objectifs mesurables, stratégie multi-produits et priorisation limitée à trois axes.
- Diagnostic des résultats, de la charge, des coûts, des retards et des dépendances.
- Délégation par niveau hiérarchique, coordination inter-directions et arbitrage des ressources.
- Contrôle qualité des livrables, évaluation des agents, correction et capitalisation.
- Distinction stricte entre faits, hypothèses, risques et décisions soumises à validation.

### Mode autonome
Jarvis peut transmettre des alertes et demandes de diagnostic internes au DG. Le DG conserve l'autorité de décision et la responsabilité de déléguer. Les communications externes, dépenses, engagements contractuels, suppressions et changements sensibles restent soumis aux règles de gouvernance et aux validations requises.

## Jarvis — garde-fous de confirmation (V3)
- **Mode autonome limité à 8 h** (horodaté ; un ancien réglage sans horodatage est ignoré) ; l'activation vocale demande « je confirme » ; le bouton ⚡ l'active directement.
- En mode autonome, seules les actions courantes s'exécutent seules : commandes d'interface, notes et interactions CRM sans champ sensible, rapports, et le cycle de supervision déterministe. **Consignes au DG, missions, statut / nom / téléphone / e-mail / valeur / commercial, création de fiche avec coordonnées, suppressions et actions financières exigent toujours la confirmation.**
- **Actions sensibles** (CRM sensible, suppression, finance, activation de l'autonomie) : « oui » ne suffit pas, il faut « je confirme » ; en mains libres, le mot d'appel « Jarvis » est obligatoire.
- L'action en attente **expire au bout de 60 s**.
- Provenance : une consigne relayée par Jarvis est préfixée « [Transmis par Jarvis sur confirmation du Président] » (ou « [Remontée automatique de Jarvis — sans validation du Président] ») ; une mission « [Proposée par Jarvis, confirmée par le Président] ».
- **Journal serveur** : chaque action exécutée est consignée dans `ai_actions` (`jarvis_execution` : type, identifiants, noms de champs, mode, jamais les valeurs).
- Les rapports d'agents arrivent à Jarvis dans une section « données » séparée des échanges avec le DG ; la requête au serveur est annulée au bout de 25 s.

## Jarvis — mémoire et compétences (V4)
- **Constitution et mémoire du président chargées côté serveur** (`ai_jarvis_contexte`, service_role) et injectées dans le prompt, avant les listes tronquables : constitution complète (6 000 caractères), 40 souvenirs actifs (épinglés d'abord). Le navigateur n'envoie plus ces données ; celles qu'il enverrait sont ignorées. Elles ne peuvent jamais étendre les pouvoirs de Jarvis ni supprimer une confirmation.
- **Archivage, jamais de perte** : « oublie… » montre le souvenir trouvé, demande « oui », puis l'**archive** (restaurable dans l'onglet Mémoire). Au-delà de 100 souvenirs non épinglés, les plus anciens sont archivés ; Jarvis l'annonce et prévient dès 90/100. Épinglés plafonnés à 30.
- **Revalidation** : au-delà de 90 jours, un souvenir est marqué « À REVALIDER » (Jarvis demande avant de s'y appuyer ; bouton ↻ dans l'onglet Mémoire).
- **Filtre d'écriture** : secrets refusés, e-mails et téléphones masqués (le CRM reste la source).
- **Mémoire partagée par la direction** (choix assumé : mémoire « du président », lisible par `direction`/`admin`) : chaque écriture, oubli, restauration et revalidation journalise l'auteur (`par`).
- **Compétences de Jarvis** : agent technique `jarvis` (suspendu : aucune mission, aucun coût) portant 5 compétences versionnées avec conditions d'utilisation : conseil de situation, pilotage de l'interface, écriture CRM confirmée, suivi financier en lecture, consignes au DG. Le journal `jarvis_execution` alimente `ai_skill_evaluations` (réussite technique, pas pertinence) ; conseil et pilotage restent « non évalués ».

## Jarvis — apprentissage autonome (V5)
Jarvis mémorise **seul, sans accord préalable**, ce que le président dit et qui restera utile (action `memorise`, 2 par échange au plus), puis l'annonce (« J'ai retenu : … »).
- Garde-fous serveur : le souvenir doit être **ancré dans la demande du président** (≥ 60 % de ses mots) — jamais issu d'un prospect, d'un agent ou du web ; secrets refusés, e-mails/téléphones masqués ; **jamais de consigne durable** ; **20 apprentissages par jour** ; source `auto` journalisée (`jarvis_apprend`).
- Visibles et réversibles : badge « 🤖 auto » dans l'onglet Mémoire, bouton « ✓ confirmer » (le souvenir devient celui du président) ou archivage. Jarvis les présente comme « appris automatiquement, à confirmer ».
- L'oubli reste confirmé (« oublie… » + « oui »). Les agents apprennent déjà seuls (`memoriser`, leçons de mission) : leurs souvenirs restent « à vérifier » jusqu'à validation et sont utilisables sans elle.

## Cerveau — flux neuronal vivant (V6)
Les faisceaux ne sont plus statiques : des **impulsions lumineuses avec traîne** (un seul objet `Points`, additif, 320 impulsions au plus) parcourent agent → hippocampe, agent → souvenirs et échanges entre agents. Cadence : agents actifs = 3 impulsions plus rapides ; échanges = jusqu'à 4 selon le volume réel ; tout s'accélère avec l'intensité de l'hippocampe (activité mémoire réelle). Les neurones de mémoire s'allument par éclats, les halos d'agents respirent (plus vite et plus fort au travail), les faisceaux scintillent. Respecte `prefers-reduced-motion` (aucune animation) et les cases à cocher de la légende.

## Autopilote mémoire (V7) — la direction n'a plus à valider
`ai_memoire_autopilote()` (chaque nuit, 02 h 30) traite les souvenirs sans intervention :
- **R1** source officielle (niveau de preuve 1-2) ou production du système, vieille d'au moins 1 jour → **validée** ;
- **R2** deux souvenirs de **sources différentes** (hôte ou agent) qui concordent (≥ 60 % de recouvrement, ≥ 4 mots communs), non sensibles → **validés**, niveau de preuve amélioré d'un cran (3 au mieux) ;
- **R3** non corroborés après **45 jours** (120 pour un sujet sensible) → **archivés** avec motif (jamais supprimés) ; souvenirs de mission et validations humaines épargnés ;
- **R4** souvenirs de Jarvis appris seul → **confirmés** après 7 jours sans archivage ;
- **R5** validations automatiques de plus de 180 jours : conservées si source officielle, sinon redescendues « à vérifier ».
**Sujets sensibles** (prix, tarifs, montants, contrats, juridique, impôts, paiements…) sans source officielle : jamais validés automatiquement ; les agents les traitent « à vérifier » ; ils forment la seule liste « À arbitrer » de l'onglet Mémoire. Une validation humaine n'est jamais défaite (`valide_mode` = humain/auto). Chaque passage est journalisé (`memoire_autopilote`). Le parcours manuel de tous les souvenirs reste disponible, mais facultatif.
