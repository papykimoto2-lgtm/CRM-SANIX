// SANIX CRM — textes et règles d'envoi d'une facture au client (e-mail / WhatsApp). Pur : aucune entrée-sortie.
export type Canal = "email" | "whatsapp";
export type CanalCfg = "email" | "whatsapp" | "email_puis_whatsapp";
export type Contact = { email?: string; phone?: string; whatsapp_consent?: boolean };
export const MODELE_WA_FACTURE = "sanix_facture_envoi";
const EMAIL = /^[^@\s<>()",;:\\]+@[^@\s<>()",;:\\]+\.[^@\s<>()",;:\\]{2,}$/;
const fcfa = (n: number) => Math.round(n).toLocaleString("fr-FR").replace(/[  ]/g, " ") + " FCFA";
const dateFr = (iso: string) => iso.split("-").reverse().join("/");

export const emailValide = (s: unknown) => typeof s === "string" && s.length <= 254 && EMAIL.test(s.trim());
export const telValide = (s: unknown) => /^[0-9]{8,15}$/.test(String(s ?? "").replace(/\D/g, ""));
export const lienFacture = (base: string, token: string) => `${base.replace(/\/$/, "")}/facture.html?t=${token}`;

/** Canaux utilisables pour ce client : e-mail si adresse valide ; WhatsApp seulement avec numéro valide ET consentement enregistré. */
export function canauxDisponibles(c: Contact): Canal[] {
  const r: Canal[] = [];
  if (emailValide(c.email)) r.push("email");
  if (c.whatsapp_consent === true && telValide(c.phone)) r.push("whatsapp");
  return r;
}
/** Canal de l'envoi automatique selon la configuration ; null si aucun canal utilisable (rien n'est envoyé). */
export function canalAuto(cfg: CanalCfg, c: Contact): Canal | null {
  const d = canauxDisponibles(c);
  if (cfg === "email") return d.includes("email") ? "email" : null;
  if (cfg === "whatsapp") return d.includes("whatsapp") ? "whatsapp" : null;
  return d.includes("email") ? "email" : d.includes("whatsapp") ? "whatsapp" : null;
}
export type FactureMsg = { nom: string; numero: string; reste: number; echeance: string; lien: string };
export type Niveau = "avant" | "rappel" | "relance" | "ferme" | "dernier";
export const LIBELLE_NIVEAU: Record<Niveau, string> = { avant: "Envoi de la facture (avant échéance)", rappel: "Rappel courtois", relance: "Relance", ferme: "Relance ferme", dernier: "Dernier avis avant contentieux" };
/** Jours de retard (négatif = avant l'échéance). */
export const retardJours = (echeance: string, now = Date.now()) => Math.floor((now - Date.parse(echeance + "T00:00:00Z")) / 864e5);
/** Niveau du message selon le retard : avant l'échéance · 0-7 j · 8-29 j · 30-59 j · 60 j et plus. */
export const niveauRetard = (j: number): Niveau => j < 0 ? "avant" : j <= 7 ? "rappel" : j < 30 ? "relance" : j < 60 ? "ferme" : "dernier";
// Libellés identiques au bandeau déjà affiché dans le logiciel du client (ImmoSuite) : le courrier et le bandeau disent exactement la même chose.
export const ETAPES = [[15, "Avertissement, support suspendu"], [30, "Mode lecture seule"], [45, "Création de documents bloquée"], [60, "Licence suspendue (export seul)"], [90, "Recouvrement (injonction de payer)"]] as const;
const ajouterJours = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
/** Procédure communiquée au client dans le PREMIER courrier : mêmes 3 rubriques et mêmes mots que le bandeau du logiciel (dates calculées sur l'échéance). */
export function procedureTexte(v: FactureMsg): string {
  return [
    "1. RÉGULARISER",
    `1. Retrouver la facture ${v.numero} (lien ci-dessus) auprès de la comptabilité.`,
    "2. Payer par virement, Mobile Money ou chèque.",
    `3. Indiquer la référence de la facture : ${v.numero}.`,
    "4. Envoyer la preuve à la comptabilité (en répondant à ce message).",
    "",
    `2. ÉTAPES À VENIR (à compter de l'échéance du ${dateFr(v.echeance)})`,
    ...ETAPES.map(([j, t]) => `J+${j} (${dateFr(ajouterJours(v.echeance, j))}) : ${t}`),
    "",
    "3. AIDE",
    "- Erreur ou litige : contester sous 5 jours ouvrés.",
    "- Échéancier : demande écrite à la comptabilité.",
    "",
    "Le logiciel reste pleinement utilisable. Aucune donnée n'est supprimée.",
  ].join("\n");
}
/** `premier` : premier courrier envoyé pour cette facture (par défaut oui) : il porte la procédure complète. */
export function messageEmail(v: FactureMsg, now = Date.now(), premier = true): { niveau: Niveau; subject: string; body: string } {
  const j = retardJours(v.echeance, now), niveau = niveauRetard(j), ech = dateFr(v.echeance), solde = fcfa(v.reste);
  const lien = `Consulter, imprimer ou enregistrer la facture en PDF :\n${v.lien}`;
  const fin = "\n\nCordialement,\nSANIX AFRICA — Comptabilité";
  const T: Record<Niveau, { subject: string; corps: string }> = {
    avant: { subject: `Facture ${v.numero} — SANIX AFRICA`, corps: `Veuillez trouver votre facture ${v.numero}, d'un solde de ${solde}, payable avant le ${ech}.\n\n${lien}\n\nPour tout règlement ou question, répondez simplement à ce message.` },
    rappel: { subject: `Rappel : facture ${v.numero} à régler`, corps: `Sauf erreur de notre part, votre facture ${v.numero} (solde ${solde}) est arrivée à échéance le ${ech}. Si le règlement est en cours, merci de ne pas tenir compte de ce message.\n\n${lien}\n\nUne question ou une difficulté ? Répondez à ce message.` },
    relance: { subject: `Relance : facture ${v.numero} impayée (${j} jours de retard)`, corps: `Votre facture ${v.numero} d'un solde de ${solde}, échue le ${ech}, reste impayée (${j} jours de retard). Merci de la régler dans les meilleurs délais, ou de nous indiquer la date de paiement prévue.\n\n${lien}\n\nSi vous rencontrez une difficulté, contactez-nous : nous pouvons convenir d'un échéancier.` },
    ferme: { subject: `Facture ${v.numero} impayée depuis ${j} jours — règlement attendu`, corps: `Malgré nos précédents messages, la facture ${v.numero} (solde ${solde}, échue le ${ech}) reste impayée depuis ${j} jours. Nous vous demandons de régulariser cette semaine, ou de nous proposer un échéancier écrit.\n\n${lien}\n\nÀ défaut de réponse, nous serons contraints de suspendre certains de vos services.` },
    dernier: { subject: `Dernier avis : facture ${v.numero} impayée depuis ${j} jours`, corps: `Dernier avis amiable : la facture ${v.numero} (solde ${solde}, échue le ${ech}) demeure impayée depuis ${j} jours. Sans règlement ou échéancier convenu sous 8 jours, votre dossier pourra être transmis au service contentieux.\n\n${lien}\n\nContactez immédiatement notre Direction pour une dernière tentative de règlement amiable.` },
  };
  return { niveau, subject: T[niveau].subject, body: `Bonjour ${v.nom},\n\n${T[niveau].corps}${premier ? "\n\n" + procedureTexte(v) : ""}${fin}` };
}
/** Variables du modèle Meta « sanix_facture_envoi » : {{1}} nom, {{2}} numéro, {{3}} solde, {{4}} échéance, {{5}} lien. */
export const varsWhatsapp = (v: FactureMsg) => [v.nom, v.numero, fcfa(v.reste), dateFr(v.echeance), v.lien];
export const texteWhatsapp = (v: FactureMsg) =>
  `Bonjour ${v.nom}, voici votre facture ${v.numero} (solde restant : ${fcfa(v.reste)}, échéance ${dateFr(v.echeance)}). Facture, procédure de règlement et PDF ici : ${v.lien} — SANIX AFRICA.`;
