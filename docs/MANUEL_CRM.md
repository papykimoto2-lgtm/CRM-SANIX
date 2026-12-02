# Manuel de procédures du CRM — lu par Jarvis

Table `ai_manuel` (migration `20270123000000`) : 35 notes d'onglets (extraites de `NOTES_VUES`) + 7 procédures (parcours commercial, étapes du pipeline, terrain, accès, sauvegarde, encaissement/commission, renouvellements).

- **Lecture** : `ai_manuel_chercher(question, onglet, n)` — plein texte français, jusqu'à 8 sections ; réservé au serveur (Jarvis) et à la direction. La table n'est pas lisible en direct.
- **Jarvis** : à chaque demande, les 4 sections les plus pertinentes sont injectées (« MANUEL DE PROCÉDURES DU CRM »). Il guide pas à pas à partir de ce texte seul ; si le manuel ne couvre pas la question, il le dit.
- **Compléter** : direction uniquement, `select ai_manuel_ecrire('proc_code', 'Titre', 'Étape 1 … Étape 2 …', 'procedure')` ; journalisé (`manuel_ecrit`).
- Test : `supabase/functions/tests/manuel_crm_test.sql`.
