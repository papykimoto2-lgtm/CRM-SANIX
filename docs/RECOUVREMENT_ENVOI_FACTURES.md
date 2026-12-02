# Envoi des factures aux clients (e-mail / WhatsApp)

Registre → **📤 Envoyer** (manuel) ou **Envoi automatique** (carte « Envoi des factures aux clients »).

## Fonctionnement
- Le CRM enregistre un **instantané** de la facture officielle (même numéro, montants, QR). Aucun nouveau numéro : si la commande a changé depuis l'émission, l'envoi est refusé.
- Le client reçoit un **lien personnel** `…/facture.html?t=<jeton>` (jeton aléatoire 192 bits, 90 jours, page `noindex`) : consultation, impression, PDF.
- Un lien déjà envoyé reste valable (instantané identique = même jeton). Facture annulée ou lien expiré : lien fermé.

## Manuel
Aperçu du message → choix du canal → « Envoyer maintenant ». Canal grisé si contact absent. WhatsApp : numéro valide **et** consentement enregistré.

## Automatique (désactivé par défaut)
Canal : e-mail · WhatsApp · e-mail sinon WhatsApp. Chaque facture impayée avec instantané est envoyée **une seule fois** (relance après échec), aux heures d'envoi du recouvrement, 10 par passage. Sans contact exploitable : ignorée. Cron existant `run_due` (secret planificateur).

## Prérequis
- E-mail : Gmail connecté (Paramétrage → e-mail).
- WhatsApp : modèle Meta **`sanix_facture_envoi`** (catégorie Utility, fr) approuvé :
  `Bonjour {{1}}, voici votre facture {{2}} (solde restant : {{3}}, échéance {{4}}). Consultez-la et enregistrez-la en PDF ici : {{5}} — SANIX AFRICA.`
  Texte libre uniquement si le client a écrit il y a moins de 24 h (envoi manuel).
- Édition automatique : activer depuis l'adresse https du CRM (mémorisée dans `crm_recouvrement_config.lien_base`).

## Données
`crm_facture_liens` (instantanés), `crm_facture_envois` (journal : canal, mode, destinataire, statut). RLS fermée ; lecture publique par jeton via la fonction Edge uniquement (`crm_facture_lien_lire`, service_role).
