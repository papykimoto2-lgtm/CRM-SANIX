# Connecteur CI-LeGrenier → SANIX CRM

## Fonctionnement livré
- CI-LeGrenier transmet un événement signé lorsqu'un acheteur soumet une demande de contact sur une annonce.
- SANIX CRM vérifie la signature HMAC-SHA256 et l'horodatage (fenêtre de 5 minutes).
- Une inbox durable empêche le retraitement d'un même événement.
- Le prospect est créé dans `ai_prospects` avec la source `ci-legrenier`, le besoin, le téléphone/WhatsApp et le lien de l'annonce.
- Si le téléphone existe déjà, le dossier existant est enrichi au lieu de créer un doublon.
- L'événement `crm.prospect.created` est émis pour déclencher le circuit normal des agents CRM.
- Aucun consentement WhatsApp ou e-mail n'est créé automatiquement.

## Configuration nécessaire (secrets serveur uniquement)
Générer une même clé aléatoire forte (32 octets minimum) et la configurer dans les deux projets Supabase. Ne jamais la placer dans le navigateur ni dans Git.

**Projet Supabase SANIX CRM**
- `LE_GRENIER_WEBHOOK_SECRET` = secret partagé.
- Déployer la fonction Edge `crm-legrenier` avec `verify_jwt=false` (la signature HMAC remplace le JWT pour ce webhook).

**Projet Supabase CI-LeGrenier**
- `SANIX_CRM_WEBHOOK_URL` = `https://izgpvhwhbrgeagjfhfli.supabase.co/functions/v1/crm-legrenier`
- `SANIX_CRM_WEBHOOK_SECRET` = le même secret partagé.

La livraison côté Grenier est non bloquante : si SANIX est indisponible, la demande de contact reste enregistrée sur le Grenier et l'erreur est journalisée. Pour une reprise automatique garantie après incident, ajouter ensuite une outbox/retry côté Grenier.

## Limites de cette première version
Le flux couvre les demandes de contact acheteur (leads), pas encore l'import de tous les comptes vendeurs/acheteurs ni des commandes/paiements. Les deux bases restent indépendantes.
