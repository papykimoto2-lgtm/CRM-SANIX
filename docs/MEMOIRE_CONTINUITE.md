# Continuité de mémoire de Jarvis et des agents (incident architectural)

## Cause racine (audit du code et de la production)
1. **Aucun fil de conversation côté serveur** : l'historique de Jarvis n'existait que dans la mémoire du navigateur (`hist`, 16 tours, perdu au rechargement), ne contenait que les tours du modèle, et était transmis comme « non vérifié » (8 × 600 caractères). Les réponses locales n'y figuraient jamais.
2. **Réponses locales prioritaires** : sept familles de règles (`prioris…`, objectifs, « que sais-tu… », mémoire, e-mails, état/situation…) répondaient par du texte construit sans consulter le modèle, l'historique ni la mémoire.
3. **Aucune récupération** : pas de recherche dans les échanges passés ; seuls les derniers tours (et 6 messages DG) étaient transmis.
4. **Mémoire du président et constitution ignorées par le serveur** (corrigé en V4), mémoire vide, et un prompt qui disait à Jarvis qu'il ne mémorisait rien.
5. **Trois mémoires sans lien** : chat de Jarvis (aucune persistance), dialogue DG ↔ président (bureau + WhatsApp, `ai_executive_messages`, déjà persistant), mémoire individuelle des agents (`ai_agent_memory`, privée) — sans récupération commune ni outil pour retrouver ce qu'un collègue a conclu.

## Mécanismes existants conservés (pas de duplication)
`ai_executive_messages` (DG/WhatsApp), `ai_agent_memory` (individuelle/partagée, qualifiée), `ai_jarvis_memory` (long terme du président), `ai_memoire_collective_interne`, `ai_collab_scope` (périmètre). Rien n'est supprimé.

## Architecture
| Mémoire | Support | Lecture avant chaque réponse |
|---|---|---|
| Conversationnelle | `ai_jarvis_fil` (nouvelle) : conversation, session, agent, type (message/action/rupture), canal (llm/local), mission, métadonnées, plein texte français | fil récent (16 tours, 12 h) + **recherche dans tout l'historique** (`ai_jarvis_rappel`, requête permissive, fenêtre « hier / semaine dernière… ») |
| Long terme | `ai_jarvis_memory` (+ constitution) | `ai_jarvis_contexte` |
| Collective | `ai_agent_memory`, `ai_memoire_collective_interne` | contexte neuronal ; agents : `rappeler` + **`rappeler_equipe`** (`ai_memoire_equipe`, cloisonné par `ai_collab_scope`, audité) |
| Opérationnelle | tours de type « action » (résultat des actions exécutées), journal `jarvis_execution`, dialogue DG (bureau/WhatsApp) | section ACTIONS ET ENGAGEMENTS + DIALOGUE AVEC LE DG RETROUVÉ |

- Tout tour est enregistré : message du président, réponse (avec références utilisées et actions proposées), réponses locales, résultat des actions. Secrets masqués. Rétention 365 jours, 3 000 tours/utilisateur. **« Nouvelle conversation » n'efface rien** (rupture).
- Récupération côté serveur (`ai-jarvis`) : `ai_jarvis_rappel` → section DISCUSSIONS ANTÉRIEURES PERTINENTES avec références `msg#`/`dg#` et dates → **transmise au modèle** (`buildContext`). Si rien n'est retrouvé, le modèle reçoit l'instruction de le dire honnêtement.
- Le DG (mission « instruction ») reçoit aussi la mémoire de direction (décisions/préférences du président).
- Réponses locales : désormais **uniquement quand le modèle est indisponible** (repli), plus jamais devant le modèle ; commandes d'interface et de mémoire inchangées.
- Pas de recherche vectorielle (pgvector non installé) : plein texte français + fenêtre temporelle. Évolution possible.

## Observabilité
`ai_memoire_diagnostic()` (onglet Mémoire) : messages/conversations conservés, réponses modèle vs locales, récupérations (sans résultat, échecs, temps), souvenirs, consultations « équipe », dialogue DG/WhatsApp. Chaque réponse journalise `jarvis_contexte` (compteurs, durée, sans contenu) et ses références utilisées.

## Tests
`jarvis_continuite_test.sql` (T1 à T7) et `jarvis_continuite_e2e_test.sh` (base réelle → rappel → `buildContext` → vérification que le contexte transmis contient la décision, les références et la date ; et que `ai-jarvis` câble bien fil, rappel et contexte). CI : « Test de continuité de mémoire ».
