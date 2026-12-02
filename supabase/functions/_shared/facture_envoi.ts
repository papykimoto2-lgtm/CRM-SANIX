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

// ───────────── Relances de recouvrement (J+15 … J+90) : texte de la Direction, identique par e-mail et WhatsApp ─────────────
export const PALIERS_RELANCE = [15, 30, 45, 60, 90] as const;
export type Palier = typeof PALIERS_RELANCE[number];
export const EMETTEUR_RELANCE = "SANIX AFRICA";
export const MODELES_RELANCE: Record<Palier, string> = { 15: "sanix_recouvrement_j15", 30: "sanix_recouvrement_j30", 45: "sanix_recouvrement_j45", 60: "sanix_recouvrement_j60", 90: "sanix_recouvrement_j90" };
export const LIBELLE_RELANCE: Record<Palier, string> = {
  15: "J+15 · avant le passage en lecture seule", 30: "J+30 · avant le blocage de création de documents", 45: "J+45 · avant la suspension de licence",
  60: "J+60 · avant le recouvrement contentieux", 90: "J+90 · dernier avis avant transmission contentieuse",
};
export type RelanceMsg = FactureMsg & { logiciel?: string };
/** Logiciel facturé, lu dans la désignation « Client — Logiciel (commande …) » ; à défaut : « votre logiciel SANIX ». */
export function logicielDe(designation: string): string {
  const m = /—\s*([^()]+?)\s*(?:\(|$)/.exec(String(designation ?? ""));
  return m && m[1].trim() ? m[1].trim() : "";
}
/** Palier à envoyer maintenant : le plus élevé atteint par le retard et pas encore traité ; null si aucun n'est dû. */
export const palierDu = (retard: number, dernier: number): Palier | null => [...PALIERS_RELANCE].reverse().find((p) => retard >= p && p > dernier) ?? null;
/** Palier `p` envoyable : atteint par le retard ET postérieur au dernier palier traité. */
export const palierEnvoyable = (p: number, retard: number, dernier: number) => (PALIERS_RELANCE as readonly number[]).includes(p) && retard >= p && p > dernier;

type Contenu = { subject: string; corps: (b: (s: string) => string, lg: string) => string; service: string; vars: (v: RelanceMsg) => string[] };
const R: Record<Palier, Contenu> = {
  15: {
    subject: "Facture {n} impayée — passage en lecture seule dans 15 jours", service: "Service Comptabilité", vars: (v) => [v.nom, v.numero, fcfa(v.reste)],
    corps: (b, lg) => `Nous vous rappelons que votre facture n° {n}, d'un montant de {m}, demeure impayée.\n\n${b(`Nous vous informons que dans 15 jours, votre compte ${lg} passera en mode lecture seule`)}, conformément à notre procédure de recouvrement.\n\nAfin d'éviter cette restriction, nous vous invitons à régulariser votre facture dès maintenant ou à contacter notre comptabilité pour convenir d'un échéancier.`,
  },
  30: {
    subject: "Facture {n} impayée — blocage de la création de documents dans 15 jours", service: "Service Recouvrement", vars: (v) => [v.nom, v.numero],
    corps: (b, lg) => `Malgré nos précédentes relances, votre facture n° {n} reste impayée.\n\n${b(`Nous vous informons que dans 15 jours, la création de nouveaux documents dans ${lg} sera bloquée.`)}\n\nPour conserver toutes les fonctionnalités de votre logiciel, nous vous invitons à régulariser votre situation avant cette échéance.\n\nNotre service comptabilité reste à votre disposition.`,
  },
  45: {
    subject: "Facture {n} impayée — suspension de licence dans 15 jours", service: "Service Recouvrement", vars: (v) => [v.nom],
    corps: (b, lg) => `Votre situation de paiement demeure irrégulière malgré nos précédentes notifications.\n\n${b(`Nous vous informons que dans 15 jours, votre licence ${lg} sera suspendue. Seules les opérations d'exportation de vos données resteront accessibles.`)}\n\nNous vous invitons à effectuer votre règlement avant cette date afin d'éviter cette suspension.\n\nPour toute demande d'échéancier, contactez notre service comptabilité.`,
  },
  60: {
    subject: "Facture {n} impayée — transmission au contentieux possible dans 30 jours", service: "Direction Générale", vars: (v) => [v.nom, v.numero],
    corps: (b) => `Nous constatons qu'à ce jour, votre facture n° {n} demeure impayée malgré les différentes mesures de restriction appliquées à votre compte.\n\n${b("Nous vous informons que dans 30 jours, votre dossier pourra être transmis au service contentieux en vue d'engager une procédure de recouvrement, notamment une injonction de payer.")}\n\nNous vous invitons à régulariser votre situation ou à prendre contact avec notre Direction Administrative et Financière avant cette échéance.`,
  },
  90: {
    subject: "Dernier avis : facture {n} impayée — transmission au contentieux", service: "Direction Générale", vars: (v) => [v.nom, v.numero, fcfa(v.reste)],
    corps: (b) => `Malgré nos multiples relances et les mesures précédemment annoncées, votre facture n° {n}, d'un montant de {m}, reste impayée.\n\n${b("Nous vous informons que votre dossier est désormais susceptible d'être transmis au service contentieux pour engagement de la procédure de recouvrement.")}\n\nNous vous invitons à prendre immédiatement contact avec notre Direction pour une dernière possibilité de régularisation amiable.`,
  },
};
/** Relance du palier `p` : e-mail (objet + texte brut) ou WhatsApp (gras `*…*`). Même texte, plus un lien vers la facture et la procédure de régularisation. */
export function messageRelance(p: Palier, v: RelanceMsg, canal: Canal): { subject: string; body: string; vars: string[] } {
  const c = R[p], lg = v.logiciel?.trim() || "SANIX", wa = canal === "whatsapp";
  const gras = (s: string) => (wa ? `*${s}*` : s);
  const fill = (s: string) => s.replaceAll("{n}", v.numero).replaceAll("{m}", fcfa(v.reste));
  const body = `Bonjour ${v.nom},\n\n${fill(c.corps(gras, lg))}\n\nFacture et procédure de régularisation : ${v.lien}\n\n${EMETTEUR_RELANCE} – ${c.service}.`;
  return { subject: fill(c.subject), body, vars: [...c.vars(v), v.lien] };
}
