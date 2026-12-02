# Connecteurs SANIX (V1)

Passerelle commune aux agents et à Jarvis : registre `ai_connectors`, plafond journalier (fuseau Abidjan), journal `connecteur_usage` dans `ai_actions`, état dans la Salle de contrôle (onglet 🔌 Connecteurs, direction).

| Connecteur | Statut | Risque | Outil agent |
|---|---|---|---|
| `gmail_lecture` | actif | lecture | `lire_echanges_prospect` — e-mails envoyés + réponses d'un prospect (données Gmail déjà synchronisées) |
| `enrichissement_web` | actif | lecture | `enrichir_prospect` — e-mails, téléphones, réseaux publics lus sur le site du prospect (Firecrawl) ; candidats NON vérifiés, 3 par mission |
| `recherche_web` | actif | lecture | `rechercher_web` (6/mission) puis `memoriser_recherche` (5/mission) — résultats Firecrawl non fiables ; Jarvis : action `rechercher` (1 par demande) puis `memorise_web` (3 au plus) |
| `google_calendar`, `mobile_money`, `sms`, `alertes_direction`, `mcp_generique` | à configurer | écriture / financier | aucun : branchement technique et identifiants requis |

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
