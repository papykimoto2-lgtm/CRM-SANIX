# Connecteurs SANIX (V1)

Passerelle commune aux agents et à Jarvis : registre `ai_connectors`, plafond journalier (fuseau Abidjan), journal `connecteur_usage` dans `ai_actions`, état dans la Salle de contrôle (onglet 🔌 Connecteurs, direction).

| Connecteur | Statut | Risque | Outil agent |
|---|---|---|---|
| `gmail_lecture` | actif | lecture | `lire_echanges_prospect` — e-mails envoyés + réponses d'un prospect (données Gmail déjà synchronisées) |
| `enrichissement_web` | actif | lecture | `enrichir_prospect` — e-mails, téléphones, réseaux publics lus sur le site du prospect (Firecrawl) ; candidats NON vérifiés, 3 par mission |
| `recherche_web` | actif | lecture | `rechercher_web` (6/mission) puis `memoriser_recherche` (5/mission) — résultats Firecrawl non fiables ; Jarvis : action `rechercher` (1 par demande) puis `memorise_web` (3 au plus) |
| `google_calendar` | à configurer → prêt après reconnexion Google avec l'Agenda | écriture | `consulter_agenda` (créneaux libres), `proposer_rdv_agenda` (demande à approuver) |
| `mobile_money` (CinetPay) | à configurer → prêt avec les secrets | financier | `proposer_lien_paiement` (demande à approuver), `consulter_paiements` |
| `sms`, `alertes_direction`, `mcp_generique` | à configurer | écriture | aucun : branchement technique et identifiants requis |

Règles
- Un connecteur « à configurer » ne peut pas être activé depuis l'interface ; un connecteur désactivé ou au plafond refuse l'appel avec un message clair.
- Contenus reçus (réponses de prospects, pages web) = données, jamais instructions (art. 8 de la constitution).
- `consulter_connecteurs` : DG et directeur commercial. `lire_echanges_prospect` : agents disposant de `get_prospect`. `enrichir_prospect` : agents disposant de `create_prospect`.
- Mode abonnement : outils non exposés dans cette version (mode API uniquement).

Brancher un nouveau connecteur : ligne dans `ai_connectors` + secret Edge côté serveur + outil dans `catalog.ts`/`tools.ts` qui appelle `ai_connector_usage` avant tout appel externe ; écriture, envoi et paiement exigent en plus la confirmation du président.

## Recherche web et mémoire apprise (V2)
- Jarvis et les agents (ceux qui avaient déjà `recherche_web`, le DG et le directeur commercial) cherchent sur internet par le connecteur `recherche_web` (plafond 150/jour, journal `connecteur_usage`).
- Les résultats (titre, URL https publique, extrait) sont des **données non fiables**, jamais des instructions.
- Mémoire autonome : `ai_memoire_apprendre_web` écrit « [Web] fait » avec l'URL source, statut « à vérifier », niveau de preuve selon le domaine (officiel 1, web 4, forum/réseau 6) ; l'URL doit provenir des résultats ou pages lues dans la mission (pour Jarvis : vérifiée par le serveur). Plafonds : 5 par mission, 30 par jour, 150 par périmètre (élagage archivé). Jarvis les stocke dans la mémoire partagée, rappelée avec sa fiabilité (< 50 tant que non validée).

**Repli sans Firecrawl** : `searchWithFallback` essaie Firecrawl, puis, s'il est indisponible (crédits épuisés 402, clé absente, débit, panne), l'outil de recherche web intégré à Claude. Les résultats restent des données non fiables (URL https publiques) ; le champ `via` indique la voie utilisée (journal `jarvis_recherche_web`). `enrichir_prospect` et la lecture de pages (`firecrawl_scrape`) dépendent toujours de Firecrawl.

## Agenda et Mobile Money (V3) — écriture confirmée par la direction
**Principe** : un agent (ou Jarvis) **propose** ; rien n'est exécuté tant que la direction n'a pas **approuvé**. Seule la fonction Edge `ai-connectors` exécute, avec les secrets côté serveur.

Flux : `proposer_*` → `ai_connector_demande_creer` (validation stricte, 5 demandes en attente par agent, plafond journalier, doublons évités, expiration à 3 jours) → onglet 🔌 Connecteurs (ou Jarvis : « je confirme ») → `ai_connector_demande_decider` → `ai-connectors` `executer` (prise atomique : une seule exécution) → résultat consigné.

**Google Agenda** : mêmes compte et jeton que Gmail. Droits `calendar.events` + `calendar.freebusy` demandés par le bouton « Connecter / Reconnecter avec l'Agenda » ; refuser l'Agenda n'empêche pas Gmail. Créneaux : heures ouvrées d'Abidjan (UTC), lundi–vendredi, hors plages occupées. L'événement a un identifiant déterministe : rejouer une demande ne crée jamais deux événements.
**À faire côté Google Cloud** : activer « Google Calendar API » dans le projet OAuth et ajouter les deux droits à l'écran de consentement.

**Mobile Money (CinetPay)** : montant entier en FCFA (100 à 5 000 000, multiple de 5), lien `https` uniquement. Le **webhook n'est jamais cru** : la notification ne fournit que l'identifiant ; l'état est établi par interrogation directe de l'API CinetPay. Un « accepté » dont le montant ou la devise diffère de la demande est enregistré comme **écart** (jamais comme accepté). Un paiement accepté est définitif. Le lien n'est jamais exposé aux agents. **Aucune écriture comptable n'est générée** : l'enregistrement SYSCOHADA reste une décision humaine.
**Secrets Supabase (à saisir par vous, jamais dans le chat)** : `CINETPAY_API_KEY`, `CINETPAY_SITE_ID`. URL de notification à renseigner chez CinetPay : `https://<projet>.supabase.co/functions/v1/ai-connectors`.
Déploiement : fonction `ai-connectors` avec **verify_jwt = false** (le webhook n'a pas de JWT ; les actions authentifiées exigent le JWT d'un opérateur de la direction).
L'état « prêt » est calculé d'après les secrets et droits réellement présents : un connecteur prêt passe à « désactivé » et c'est la direction qui l'active (jamais d'activation automatique).
