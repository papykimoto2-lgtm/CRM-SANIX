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
export function messageEmail(v: FactureMsg): { subject: string; body: string } {
  const retard = Date.parse(v.echeance + "T00:00:00Z") < Date.now();
  return {
    subject: `Facture ${v.numero} — SANIX AFRICA`,
    body: `Bonjour ${v.nom},\n\nVeuillez trouver votre facture ${v.numero} d'un solde restant dû de ${fcfa(v.reste)}, ${retard ? "échue depuis le" : "payable avant le"} ${dateFr(v.echeance)}.\n\nConsulter, imprimer ou enregistrer la facture en PDF :\n${v.lien}\n\nPour tout règlement ou question, répondez simplement à ce message.\n\nCordialement,\nSANIX AFRICA — Comptabilité`,
  };
}
/** Variables du modèle Meta « sanix_facture_envoi » : {{1}} nom, {{2}} numéro, {{3}} solde, {{4}} échéance, {{5}} lien. */
export const varsWhatsapp = (v: FactureMsg) => [v.nom, v.numero, fcfa(v.reste), dateFr(v.echeance), v.lien];
export const texteWhatsapp = (v: FactureMsg) =>
  `Bonjour ${v.nom}, voici votre facture ${v.numero} (solde restant : ${fcfa(v.reste)}, échéance ${dateFr(v.echeance)}). Consultez-la et enregistrez-la en PDF ici : ${v.lien} — SANIX AFRICA.`;
