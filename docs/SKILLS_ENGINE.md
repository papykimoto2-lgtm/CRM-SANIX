# SANIX Skills Engine v1

## Principes
- Le moteur étend les tables existantes `ai_skills` et `ai_agent_skills`; il ne les remplace pas.
- Une compétence publiée est une méthode versionnée avec catégorie, niveau, entrées, sorties, critères de qualité et tests d'acceptation.
- Les compétences actives restent injectées dans les missions par le mécanisme existant.
- Les outils réellement exécutables restent limités par `ai_agents.outils`; une compétence ne confère jamais une permission.
- Une compétence proposée par un agent reste en attente : aucune auto-publication.

## Cycle de vie
1. L'agent constate une lacune et soumet une proposition via `ai_skill_propose`.
2. La direction examine la méthode, ses cas d'usage et ses tests.
3. Les essais sont documentés dans `ai_skill_evaluations`.
4. Après décision explicite, `ai_skill_publish_proposal` publie la compétence.
5. Toute modification ultérieure du nom, de la description ou du contenu crée une nouvelle ligne dans `ai_skill_versions`.

## Tables
- `ai_skills` : catalogue actif et métadonnées.
- `ai_agent_skills` : affectation des compétences aux agents existants.
- `ai_skill_versions` : historique des méthodes publiées.
- `ai_skill_proposals` : demandes d'ajout, en attente de décision.
- `ai_skill_evaluations` : résultats de tests et mesures d'utilisation.

## Sécurité
Les nouvelles tables ont RLS activé et aucun accès direct `anon` / `authenticated`. Les opérations de proposition et publication sont réservées au rôle serveur `service_role`. La publication doit être appelée uniquement après authentification de la direction dans la couche serveur. Les permissions d'outils restent gouvernées par `ai_agents.outils`.

## Première vague
La migration conserve les compétences déjà présentes, les classe et ajoute des compétences transversales : analyse documentaire et financière, prévision de trésorerie, gestion de projet, simulation, veille réglementaire, cartographie des acteurs, analyse géospatiale, contrôle de cohérence, rapports décisionnels, audit logiciel, conception de processus, extraction de données et gestion d'incident.

## V4 — Évaluation fondée sur les preuves

- Une compétence n'est évaluée que si elle a été explicitement rattachée à la mission par le moteur V3.
- L'évaluation est déclenchée par la revue explicite d'un responsable via `evaluer_tache` ; aucun score LLM ou score automatique n'est fabriqué.
- La note humaine, le commentaire, le statut de mission, le rapport, les résultats, la durée et le coût sont enregistrés dans `ai_skill_evaluations`.
- La preuve conserve l'identifiant et le contexte de la mission ; les réévaluations mettent à jour la même ligne par couple mission/compétence.
- Une mission non terminée ne peut pas être enregistrée comme réussite de compétence.
- Sans compétence liée ou sans revue humaine, aucune évaluation n'est créée.

## V5 — Durcissement
- Mode abonnement et mode API ne livrent que les compétences `validee` ; la méthode complète n'est injectée que pour les compétences liées à la mission.
- Les agents proposent via l'outil `proposer_competence` ; la direction tranche via l'action `skill_review` (`ai_skill_review_proposal`) : examinateur authentifié distinct du proposant, tests proposés copiés dans `tests_acceptation`, refus tracé.
- `ai_skill_evaluations` et `ai_skill_versions` sont en `on delete restrict` : archiver (`actif = false`) au lieu de supprimer.
- Un rattachement mission/compétence conserve la version d'origine ; les compétences demandées sont validées avant la création de la mission.

## V6 — Plateforme de compétences
- **Affectation intelligente** : `ai_skills_suggest` classe les compétences validées par pertinence (nom > description > méthode). Sans `skill_codes` explicite, `assigner_mission` et `transmettre` rattachent automatiquement (`linked_by = auto:<agent>`) jusqu'à 3 compétences déjà affectées à l'agent destinataire ; une suggestion automatique ne bloque jamais la mission. Le DG et le directeur commercial disposent de `consulter_competences` (besoin → agents, portefeuille et maîtrise d'un agent, lacunes).
- **Lacunes** : `ai_skill_gaps` détecte les compétences pertinentes non affectées à l'agent qui traite ≥ 2 missions du même type, et les missions sans compétence pertinente (candidates à `proposer_competence`). Jarvis les reçoit côté serveur ; la salle de contrôle les affiche (« À acquérir »).
- **Mesure continue** : `ai_skill_stats` (réussite, score, latence, coût) et niveau de maîtrise reproductible : expert (≥ 5 évaluations, moyenne ≥ 80), confirmé (≥ 3, ≥ 65), en apprentissage, non évalué. Les évaluations `non_applicable` sont ignorées.
- **Cerveau** : hémisphère gauche = exécution et opérations (développement, finance, juridique, gestion, data) ; droit = stratégie et intelligence (intelligence, prospection, commercial, marketing, communication, stratégie). Un agent prend le côté de sa famille dominante ; ses souvenirs le suivent ; la fiche d'un agent liste ses compétences, sa maîtrise et celles à acquérir.
- Aucune compétence n'est créée, modifiée ni publiée automatiquement : seules les propositions validées par la direction (`skill_review`) entrent au catalogue.

## V7 — Revue des propositions et conditions d'utilisation
- Chaque compétence porte ses **conditions d'utilisation** (`conditions_usage` : quand l'utiliser, quand s'abstenir, validations requises). Elles sont versionnées avec la méthode, proposées par l'agent (`proposer_competence`), copiées à la publication et affichées dans la fiche.
- **Écran de revue** (Salle de contrôle → Compétences → Propositions) : la direction lit méthode, cas d'usage, tests et conditions, puis approuve ou refuse (`skill_review`). L'examinateur est l'utilisateur authentifié, jamais le proposant ; l'approbation demande une confirmation explicite ; les 10 dernières décisions restent visibles.
- Une seule proposition en attente par code.
