# SANIX CRM — Facturation et recouvrement préventif

## Périmètre

Le module **Finance → Recouvrement** ajoute un registre de factures clients, le calcul du solde, l'enregistrement des règlements, les préavis WhatsApp et l'historique par facture.

Les factures ne sont pas créées automatiquement à partir des commandes dans cette première version : l'opérateur enregistre la facture émise et la rattache à une fiche client CRM existante. Cette séparation évite de transformer une commande ou un contrat en facture sans validation comptable.

## Calendrier des préavis

Les jours sont calculés depuis la date d'échéance de la facture :

| Retard | Message envoyé | Mesure annoncée pour la suite |
|---|---|---|
| J+15 | Préavis 1 | Passage en lecture seule à J+30 |
| J+30 | Préavis 2 | Blocage de création de documents à J+45 |
| J+45 | Préavis 3 | Suspension de licence à J+60 |
| J+60 | Préavis 4 | Transmission possible au contentieux à J+90 |
| J+90 | Dernier avis | Dossier à examiner par la Direction |

Les notifications sont des **préavis**. Cette version n'applique pas automatiquement les restrictions de licence, le blocage documentaire ou une procédure judiciaire. La transmission contentieuse reste une décision humaine.

## Modèles WhatsApp à faire approuver dans Meta

Créer les cinq modèles suivants en français, de préférence dans la catégorie Utility (Meta décide de la catégorie finale). Les noms et le nombre de variables doivent correspondre exactement au code.

### sanix_recouvrement_j15 — 4 variables

Bonjour {{1}}, votre facture {{2}} présente un solde impayé de {{3}} FCFA. Nous vous prévenons que dans 15 jours, votre compte SANIX CRM passera en mode lecture seule. Régularisez avant le {{4}} pour éviter cette mesure. Comptabilité SANIX AFRICA.

### sanix_recouvrement_j30 — 4 variables

Bonjour {{1}}, malgré nos précédentes relances, la facture {{2}} présente un solde impayé de {{3}} FCFA. Dans 15 jours, la création de nouveaux documents dans SANIX CRM sera bloquée. Merci de régulariser avant le {{4}} ou de contacter notre comptabilité. SANIX AFRICA.

### sanix_recouvrement_j45 — 4 variables

Bonjour {{1}}, votre facture {{2}} présente un solde impayé de {{3}} FCFA. Dans 15 jours, votre licence SANIX CRM sera suspendue, avec accès limité à l'export de vos données. Régularisez avant le {{4}}. SANIX AFRICA.

### sanix_recouvrement_j60 — 4 variables

Bonjour {{1}}, votre facture {{2}} présente un solde impayé de {{3}} FCFA. Dans 30 jours, votre dossier pourra être transmis au service contentieux pour recouvrement. Merci de régulariser ou de convenir d'un échéancier avant le {{4}}. SANIX AFRICA.

### sanix_recouvrement_j90 — 3 variables

Bonjour {{1}}, dernier avis concernant la facture {{2}}, dont le solde impayé est de {{3}} FCFA. Votre dossier est désormais susceptible d'être transmis à la Direction pour examen d'une procédure de recouvrement. Contactez immédiatement notre service comptabilité pour une dernière tentative amiable. SANIX AFRICA.

**Important :** les messages ne peuvent partir qu'après approbation des modèles Meta, configuration de l'API WhatsApp et consentement client enregistré. Les règles STOP / opt-out existantes du CRM restent appliquées côté serveur.

## Déploiement

1. Appliquer la migration `20261202090000_crm_recouvrement_v1.sql`.
2. Exécuter `supabase/schedule_cron.sql` si le planificateur SANIX n'est pas déjà installé. Le job `crm-recouvrement` appelle la fonction toutes les 30 minutes.
3. Déployer la fonction `crm-recouvrement` avec le workflow GitHub Actions « Déployer SANIX AI (Supabase) ».
4. Vérifier les cinq modèles dans WhatsApp Manager.
5. Tester avec une facture et un numéro interne consentant.
6. Activer les relances automatiques depuis Finance → Recouvrement. Le réglage est réservé à la Direction / administration et reste désactivé par défaut.

## Sécurité et arrêt

- Les écritures en base passent par l'Edge Function avec vérification de l'opérateur.
- Les tables sont en RLS ; la lecture est réservée aux opérateurs.
- Les secrets Meta ne sont jamais exposés au navigateur.
- Le worker planifié vérifie le secret Vault et l'interrupteur global.
- Une facture réglée ou annulée sort du circuit ; les relances préparées sont annulées lors du règlement.
- Un même palier ne peut être envoyé deux fois pour une facture si son premier envoi a été préparé ou transmis.
