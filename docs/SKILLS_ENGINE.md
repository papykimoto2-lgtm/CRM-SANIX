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
