# Envoi des factures aux clients (e-mail / WhatsApp)

Registre → **📤 Envoyer** (manuel) ou **Envoi automatique** (carte « Envoi des factures aux clients »).

## Fonctionnement
- Le CRM enregistre un **instantané** de la facture officielle (même numéro, montants, QR). Aucun nouveau numéro : si la commande a changé depuis l'émission, l'envoi est refusé.
- Le client reçoit un **lien personnel** `…/facture.html?t=<jeton>` (jeton aléatoire 192 bits, 90 jours, page `noindex`) : consultation, impression, PDF.
- Un lien déjà envoyé reste valable (instantané identique = même jeton). Facture annulée ou lien expiré : lien fermé.

## Premier courrier = procédure complète
Le premier e-mail envoyé pour une facture reprend **mot pour mot le bandeau déjà affiché dans le logiciel du client** : 1. Régulariser (4 étapes) · 2. Étapes à venir, dates calculées (J+15 Avertissement, support suspendu · J+30 Mode lecture seule · J+45 Création de documents bloquée · J+60 Licence suspendue (export seul) · J+90 Recouvrement (injonction de payer)) · 3. Aide (contester sous 5 jours ouvrés, échéancier sur demande écrite) · « Le logiciel reste pleinement utilisable. Aucune donnée n'est supprimée. » Les 5 préavis WhatsApp J+15…J+90 annoncent les mêmes étapes. Les courriers suivants ne la répètent pas. La page `facture.html` (lien WhatsApp compris) affiche la même procédure via le bouton « Régulariser ».

## Parcours = celui de la Messagerie commerciale
Fenêtre « 📤 Envoyer la facture » : **1 · Canal** (WhatsApp / Email) · **2 · Destinataire** (contacts saisissables) · **3 · Message** (aperçu exact : objet + texte). Deux modes, comme dans la Messagerie : **⚡ Envoi direct (API)** (Gmail / API WhatsApp, modèle Meta) ou **👆 Un par un (manuel)** (la messagerie ou WhatsApp s'ouvre avec le message prêt ; « ✅ C'est envoyé » consigne l'envoi). Rien ne part sans clic.

## Automatique avec validation (par défaut)
En mode automatique, le CRM **prépare** le message exact de chaque facture impayée et le place dans « ✉️ Messages à valider » : la Direction le lit, puis **⚡ Envoyer ce message** (texte envoyé tel que lu, jamais recomposé) ou **Rejeter** (jamais re-préparé). Un message devient « périmé » si la facture change entre-temps (paiement). Décocher la validation = envoi direct sans relecture (confirmation demandée).

## Relances de recouvrement adaptées au retard (e-mail ou WhatsApp)
Fenêtre d'envoi → étape 3 : **📄 Envoyer la facture** ou **🔔 Relance de recouvrement**. Le CRM propose le palier dû selon le retard (rien avant J+15 ; le plus élevé atteint, jamais deux fois le même) ; un palier plus ancien reste choisissable, un palier non atteint est grisé. Textes de la Direction, identiques par e-mail et WhatsApp (passage important en gras), plus un lien vers la facture et la procédure :

| Palier | Annonce | Signature |
|---|---|---|
| J+15 | dans 15 jours : mode lecture seule | Service Comptabilité |
| J+30 | dans 15 jours : création de documents bloquée | Service Recouvrement |
| J+45 | dans 15 jours : licence suspendue (export seul) | Service Recouvrement |
| J+60 | dans 30 jours : transmission au contentieux, injonction de payer | Direction Générale |
| J+90 | dernier avis : dossier susceptible d'être transmis au contentieux | Direction Générale |

Le nom du logiciel est lu dans la désignation de la facture (« Client — Logiciel (commande …) »). L'émetteur affiché est **SANIX AFRICA** (constante `EMETTEUR_RELANCE`). Chaque relance envoyée met à jour l'historique et le dernier palier traité. En automatique : même moteur (relances du recouvrement), canal configuré, **avec validation** par défaut (message dans « Messages à valider »).

Modèles WhatsApp Meta à faire approuver (Utility, fr) : `sanix_recouvrement_j15` {{1}} nom {{2}} n° facture {{3}} montant {{4}} lien · `_j30` {{1}} nom {{2}} n° {{3}} lien · `_j45` {{1}} nom {{2}} lien · `_j60` {{1}} nom {{2}} n° {{3}} lien · `_j90` {{1}} nom {{2}} n° {{3}} montant {{4}} lien. Corps = texte du palier (voir `_shared/facture_envoi.ts`).

## Manuel
Aperçu du message → choix du canal → « Envoyer maintenant ». Canal grisé si contact absent. WhatsApp : numéro valide **et** consentement enregistré.

## Automatique (désactivé par défaut)
Canal : e-mail · WhatsApp · e-mail sinon WhatsApp. Chaque facture impayée avec instantané est envoyée **une seule fois** (relance après échec), aux heures d'envoi du recouvrement, 10 par passage. Sans contact exploitable : ignorée. Cron existant `run_due` (secret planificateur).

## Prérequis
- E-mail : Gmail connecté (Paramétrage → e-mail).
- WhatsApp : modèle Meta **`sanix_facture_envoi`** (catégorie Utility, fr) approuvé :
  `Bonjour {{1}}, voici votre facture {{2}} (solde restant : {{3}}, échéance {{4}}). Facture, procédure de règlement et PDF ici : {{5}} — SANIX AFRICA.`
  Texte libre uniquement si le client a écrit il y a moins de 24 h (envoi manuel).
- Édition automatique : activer depuis l'adresse https du CRM (mémorisée dans `crm_recouvrement_config.lien_base`).

## Données
`crm_facture_liens` (instantanés), `crm_facture_envois` (journal : canal, mode, destinataire, statut). RLS fermée ; lecture publique par jeton via la fonction Edge uniquement (`crm_facture_lien_lire`, service_role).
