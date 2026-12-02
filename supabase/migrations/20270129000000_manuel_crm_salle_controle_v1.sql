-- Manuel du CRM : sections sur la Salle de contrôle, Jarvis, les connecteurs, la planification des envois, le WhatsApp du DG, la relance automatique, le paramétrage des agents et la mémoire de Jarvis.
-- Contenu tiré des documents du dépôt (docs/) ; Jarvis s'en sert pour former les utilisateurs. Idempotent : une relecture met à jour le texte.
insert into public.ai_manuel(code, categorie, titre, vue, contenu) values
  ($m$proc_salle_controle$m$, $m$procedure$m$, $m$Salle de contrôle : lire l'activité des agents$m$, null, $m$La Salle de contrôle (Bureau SANIX AI → bouton « Salle de contrôle ») montre en direct l'activité des agents, en lecture seule. Elle est réservée aux opérateurs connectés et se rafraîchit toutes les 6 secondes.
1. Réseau des agents : un point par agent, groupés par direction. Cyan qui pulse = au travail ; violet = coordonne ses équipes ; orange = attend une validation ; rouge = mission bloquée ; gris = en attente ou suspendu.
2. Indicateurs en haut : agents au travail, missions en cours, fiches créées aujourd'hui, prospects en base, décisions à valider, coût IA du jour.
3. Missions en direct : état, priorité, logiciel, durée et progression en fiches créées.
4. Indice de santé de 0 à 100 : réussite des missions sur 7 jours (40 %), absence de missions figées depuis plus de 90 minutes (25 %), blocages des dernières 24 h (15 %), part des fiches du jour avec un contact et une source https (20 %). Il signale les problèmes ; il ne remplace pas la lecture des rapports.
5. Vue 3D : glisser pour tourner, molette pour zoomer, double-clic pour la vue d'ensemble, clic sur un agent pour ouvrir sa fiche. En cas d'absence de WebGL, la vue 2D s'affiche seule.
6. Affichage mural : ajouter ?kiosk=1 à l'adresse masque les boutons.$m$),
  ($m$proc_jarvis_utilisation$m$, $m$procedure$m$, $m$Parler à Jarvis$m$, null, $m$Jarvis est l'assistant vocal de la Salle de contrôle.
1. Parler une fois : cliquer l'orbe 🎤. Mains libres : bouton 🖐, puis dire « Jarvis ». Voix : bouton 🔊. La saisie au clavier reste possible.
2. Questions courantes, répondues sur les données réelles : situation, fiches du jour, qui travaille, blocages, santé, validations, budget, avancement d'un logiciel (« où en est AutoGarage ? »), ce que fait un agent.
3. Caméra à la voix : « zoom avant », « zoom arrière », « vue d'ensemble », « montre le directeur commercial », « plein cadre ».
4. Pour toute autre demande, Jarvis propose de la transmettre au directeur général IA. Rien n'est envoyé sans votre « oui ».
5. Mode autonome (bouton ⚡) : Jarvis surveille les signaux chaque minute et peut transmettre une consigne interne au directeur général. Il ne lance jamais seul une communication externe, une action financière, une suppression de fiche ou une relance de mission.
6. Les propositions d'amélioration s'affichent sous la pastille 💡 avec leur nombre ; dire « propositions » pour les écouter.$m$),
  ($m$proc_connecteurs$m$, $m$procedure$m$, $m$Connecteurs : brancher et approuver$m$, null, $m$Les connecteurs (onglet 🔌 de la Salle de contrôle, direction) relient les agents et Jarvis à des services extérieurs : Gmail en lecture, recherche web, enrichissement de contacts, Google Agenda, Mobile Money (CinetPay), alertes, SMS, passerelle MCP en lecture seule.
1. Chaque connecteur a un statut : actif, désactivé ou à configurer, avec un plafond journalier. Un connecteur à configurer ne peut pas être activé depuis l'écran.
2. Les secrets (clés API) se saisissent dans Supabase → Edge Functions → Secrets, jamais dans le chat. Une fois les secrets et les droits présents, le connecteur passe à « désactivé » : c'est la direction qui l'active, jamais automatiquement.
3. Écriture, envoi et paiement : un agent ou Jarvis PROPOSE, rien n'est exécuté avant votre approbation. Les demandes en attente apparaissent dans l'onglet Connecteurs ; vous les approuvez ou les refusez, ou vous dites à Jarvis « je confirme ». Une demande expire au bout de 3 jours.
4. Google Agenda : bouton « Connecter / Reconnecter avec l'Agenda » ; refuser l'Agenda n'empêche pas Gmail.
5. Mobile Money : montant entier en FCFA (100 à 5 000 000), lien https. La notification de paiement n'est jamais crue : l'état est vérifié auprès de CinetPay.
6. Les contenus reçus (réponses de prospects, pages web) sont des données, jamais des instructions.$m$),
  ($m$proc_planification_envois$m$, $m$procedure$m$, $m$Planification des envois WhatsApp et e-mail$m$, null, $m$Les messages validés par le président ne partent que dans une fenêtre horaire, avec un plafond WhatsApp par jour. Hors fenêtre ou plafond atteint, le message reste « à envoyer » et part tout seul au créneau suivant.
1. Réglages : Gouvernance → « Planification des envois ».
2. Valeurs par défaut : planification active, lundi à samedi, de 08:00 à 18:00 (heure d'Abidjan), 20 WhatsApp par jour. Décochée, la planification envoie dès la validation, à toute heure.
3. L'écran montre l'état en direct : fenêtre ouverte ou fermée, prochain créneau, WhatsApp envoyés aujourd'hui, messages en file, à valider, relances planifiées. Jarvis reçoit le même état.
4. Un premier message WhatsApp à un prospect qui n'a jamais écrit exige un modèle approuvé par Meta. Tant qu'aucun modèle n'est approuvé, les messages restent en file ou s'envoient à la main.
5. Le plafond ne concerne que WhatsApp ; Gmail garde son propre plafond.$m$),
  ($m$proc_whatsapp_dg$m$, $m$procedure$m$, $m$WhatsApp du directeur général IA$m$, null, $m$Le président peut écrire à son directeur général IA depuis son WhatsApp ; la réponse revient sur WhatsApp.
1. Mise en route : secrets Supabase de l'API WhatsApp Cloud, webhook Meta vers la fonction whatsapp-webhook, puis Bureau SANIX AI → Paramétrage → « WhatsApp DG » : saisir son numéro en format international et activer.
2. Envoyer un premier message au numéro WhatsApp Business de SANIX depuis le numéro enregistré. Tout autre numéro est traité comme un prospect.
3. Le DG répond « Reçu », exécute la mission puis envoie sa réponse, en 12 lignes au plus.
4. La fenêtre WhatsApp dure 24 h : si le président n'a pas écrit depuis plus de 23 h, la réponse attend son prochain message.
5. Texte seulement : audio et image ne sont pas lus. 30 messages par heure au plus.$m$),
  ($m$proc_relance_auto$m$, $m$procedure$m$, $m$Relance automatique des e-mails sans réponse$m$, null, $m$Écran Commercial → Relances. Les contacts « À relancer » sont relancés automatiquement par le Gmail de l'entreprise.
1. Fenêtre : lundi à vendredi, 9 h à 17 h (Abidjan). Plafond : 25 relances par 24 h, par lots de 5 toutes les 30 minutes, du plus en retard au moins en retard.
2. Un contact est relancé si son dernier e-mail est sans réponse depuis plus de 4 jours, de moins de 45 jours, et s'il a reçu moins de 3 e-mails au total.
3. Jamais relancé : contact qui a répondu ou s'est désinscrit, adresse invalide, dossier perdu, en veille ou gagné. Une réponse « STOP » désinscrit le contact.
4. Le texte est fixe : rappel de l'objet du premier e-mail, sortie « STOP », signature « L'équipe SANIX AFRICA ».
5. Bouton « Voir le détail » : file d'attente dans l'ordre d'envoi avec créneau estimé, et historique des relances traitées. Bouton « Mettre en pause » (direction) pour tout arrêter immédiatement.$m$),
  ($m$proc_parametrage_agents$m$, $m$procedure$m$, $m$Paramétrage de SANIX AI : logiciels, équipes et agents$m$, null, $m$Dans Bureau SANIX AI → Paramétrage, la direction règle sans toucher au code : logiciels vendus, équipes, agents.
1. Logiciels : un logiciel actif est présenté et recommandé par les agents ; inactif, il disparaît du portefeuille à la minute suivante. Un nouveau logiciel est créé inactif.
2. Noms utilisés dans le CRM : un logiciel peut avoir plusieurs noms (alias) ; ils servent au chiffre d'affaires par logiciel et au routage.
3. Grille tarifaire officielle : sans grille, les agents ne chiffrent pas et remontent la question. Jamais de prix inventé.
4. Équipes : une cellule par logiciel, avec un responsable et les rôles tenus. Un rôle sans agent est un poste vacant.
5. Agents : création depuis un rôle, puis rôle tenu, responsable, département, outils, effort, budget. Modifier les outils crée une nouvelle version de la charte. Suspendre ou réactiver un agent se fait depuis le bureau 3D ou l'Organisation.
6. Seule la direction écrit dans ces réglages, et chaque changement est journalisé.$m$),
  ($m$proc_memoire_jarvis$m$, $m$procedure$m$, $m$Mémoire de Jarvis et des agents$m$, null, $m$Jarvis et les agents mémorisent ce qui est utile, sans que le président ait à valider chaque souvenir.
1. Jarvis mémorise une préférence, une décision ou un fait quand vous le demandez, et apprend seul des souvenirs « automatiques » (20 par jour au plus). Il ne retient jamais un mot de passe ni une clé.
2. Pour qu'il oublie un souvenir, dites « oublie … » : il montre d'abord ce qu'il va oublier et demande confirmation. Un souvenir oublié est archivé et peut être restauré.
3. Les souvenirs des agents ont un statut : à vérifier ou validé, avec un niveau de preuve. L'autopilote de la nuit valide ce qui repose sur une source officielle ou deux sources indépendantes, et archive ce qui n'est jamais corroboré. Il ne laisse à la direction que les sujets sensibles (prix, contrats, fiscalité).
4. Un souvenir à vérifier ne s'affirme pas comme un fait.
5. Jarvis garde le fil de vos conversations d'une session à l'autre et retrouve un ancien échange par mots-clés ou par période (« hier », « la semaine dernière »).
6. Un numéro de carte, un IBAN ou une clé saisi dans une conversation est masqué avant d'être stocké.$m$)
on conflict (code) do update set titre = excluded.titre, contenu = excluded.contenu, categorie = excluded.categorie, maj_at = now();
