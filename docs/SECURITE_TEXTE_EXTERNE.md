# Texte externe et données sensibles

Inspiré des pratiques de l'écosystème n8n (principes, aucun code copié).

| Risque | Protection | Où |
|---|---|---|
| Instruction cachée par des caractères Unicode invisibles (zéro-largeur, directionnels, « tag » U+E00xx) | `stripInvisibleUnicode` | `_shared/sensible.ts`, appelé par `neutralize()` (prospects, WhatsApp, e-mails), résultats de recherche web, sortie MCP, contexte de Jarvis (`clipS`) |
| Balise de données « fermée » par un contenu tiers | `neutralize()` remplace tous les chevrons ; pages web lues par un agent entourées de `<resultat_web source="…">` | `_shared/core.ts`, `_shared/agent.ts` |
| Numéro de carte, IBAN, clé ou jeton stocké en clair | `ai_masquer_sensible()` : Luhn (cartes 15–19 chiffres), modulo 97 (IBAN), motifs de clés (sk-, AKIA, ghp_, xox, JWT, clé privée) | déclencheurs sur `ai_jarvis_memory`, `ai_jarvis_fil`, `ai_agent_memory` |

Pas de faux positif sur un numéro de commande, un téléphone (+225…) ou une date : seuls les numéros qui passent la somme de contrôle sont masqués.
Limite : le masquage s'applique à ce qui est **stocké**. Un texte saisi à l'oral ou écrit par le président est lu une fois par le modèle avant stockage.
Tests : `masquage_sensible_test.sql`, `sensible_node_test.cjs`, `recherche_node_test.cjs`, `jarvis_node_test.cjs`.
