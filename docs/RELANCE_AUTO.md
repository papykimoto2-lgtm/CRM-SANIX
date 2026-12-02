# Relance automatique des e-mails sans réponse

Écran **Commercial → Relances**. Toutes les 30 minutes (`crm-relance-auto`), la fonction `crm-gmail` (action `relance_auto`, `x-cron-secret`) relance les contacts « À relancer ».

| Règle | Valeur |
|---|---|
| Fenêtre | lundi–vendredi, 9 h–17 h (Abidjan) |
| Plafond | 25 relances / 24 h (réglable par la direction), 5 par passage, du plus en retard au moins en retard |
| Contact éligible | dernier e-mail sans réponse au-delà du délai choisi (4 j), de moins de 45 j, moins de 3 e-mails au total |
| Jamais | contact ayant répondu, désinscrit (`opt_out`), adresse invalide, dossier perdu / en veille / gagné |
| Texte | fixe (`modeleRelance`) : rappel du premier objet, sortie « STOP », signature « L'équipe SANIX AFRICA » |
| Adresse morte | domaine inexistant : relance non envoyée, contact sorti de la file, visible « Adresse à corriger » |
| Arrêt | refus ou plafond Gmail : le passage s'arrête, reprise 30 min plus tard |
| Traçabilité | chaque envoi est dans `crm_mails` (`sent_by = 'Relance auto'`) ; réglages journalisés (`relance_auto_reglage`) |

Un « STOP » reçu désinscrit le contact (lecture des réponses existante). Interrupteur : carte en haut de l'écran Relances (direction) ou `select crm_relance_auto_regler(false)`. Arrêt total : `select cron.unschedule('crm-relance-auto')`.
Tests : `supabase/functions/tests/relance_auto_test.sql`, `tests/relance_auto_test.js`.
