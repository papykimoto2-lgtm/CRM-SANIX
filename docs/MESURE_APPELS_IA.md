# Mesure des appels IA

Chaque appel (`llm_turn`, table `ai_actions`) enregistre désormais dans `payload` :
- `entree_total` : taille **réelle** de l'entrée en tokens (plein tarif + lu en cache + écrit en cache). Le champ `tokens_in` ne compte que le plein tarif : il affichait ~3 pour le DG.
- `octets` : caractères par section : `systeme`, `outils` (+ `nb_outils`), `premier` (contexte de mission), `suite` (tours précédents et résultats d'outils), `nb_messages`. Environ 3,5 caractères par token en français.

Lecture (direction) : `select * from ai_llm_mesure(7);` (par agent et modèle, 1 à 90 jours) : tours, entrée moyenne et maximale, poids moyen de chaque section, coût.
Les appels antérieurs à la mesure n'y figurent pas.

Lire le résultat : `premier_car` élevé → contexte de mission trop riche (compétences, mémoire, organisation) ; `outils_car` élevé → catalogue d'outils trop gros ; `suite_car` élevé → résultats d'outils volumineux (plafonner leur taille) ; `systeme_car` élevé → règles et charte à raccourcir.
