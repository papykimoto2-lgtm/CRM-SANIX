// Canaux sortants : WhatsApp Business Cloud API, e-mail (Resend, sinon le Gmail connecté au CRM).
// Règles : opt-out bloquant, fenêtre 24 h WhatsApp (hors fenêtre → modèle approuvé Meta uniquement),
// mention IA au premier contact, lien de désinscription e-mail.
import { db, env } from "./core.ts";
import { sendAgentMail } from "./gmail.ts";
import { gmailDeps } from "./gmail_store.ts";
import { construireSms, dansHeuresSms, envoyerSms, normaliserMsisdn, SmsError } from "./sms_at.ts";

export type Prospect = {
  id: string; entreprise: string; decideur: string | null; email: string | null;
  whatsapp: string | null; telephone: string | null; phone_norm: string | null;
  opt_out: boolean; crm_rid?: string | null; last_inbound_at: string | null; last_outbound_at: string | null; consentement: Record<string, unknown>;
};

export const AI_DISCLOSURE =
  "Je suis l'assistant commercial virtuel (IA) de SANIX AFRICA ; un conseiller humain peut prendre le relais à tout moment.";

const WA_WINDOW_MS = 24 * 3600 * 1000;
const GRAPH = "https://graph.facebook.com/" + (Deno.env.get("WHATSAPP_GRAPH_VERSION") || "v27.0");

/** Vrai seulement si les clés de l'API WhatsApp sont posées ; sinon les messages approuvés restent « a_envoyer » et un opérateur les envoie à la main (mode manuel). */
export const whatsappConfigured = (): boolean => !!(env("WHATSAPP_TOKEN", false) && env("WHATSAPP_PHONE_NUMBER_ID", false));

export type SendResult = { ok: boolean; statut: string; detail: string; external_id?: string; template?: boolean };

export async function sendWhatsApp(p: Prospect, text: string): Promise<SendResult> {
  if (p.opt_out) return { ok: false, statut: "echec", detail: "Prospect désinscrit : envoi interdit" };
  if (!p.phone_norm) return { ok: false, statut: "echec", detail: "Aucun numéro WhatsApp" };
  const token = env("WHATSAPP_TOKEN", false), phoneId = env("WHATSAPP_PHONE_NUMBER_ID", false);
  const inWindow = !!p.last_inbound_at && Date.now() - Date.parse(p.last_inbound_at) < WA_WINDOW_MS;

  // Hors fenêtre 24 h : Meta impose un modèle pré-approuvé. Seul le modèle part ; le texte libre
  // n'est jamais envoyé (l'agent poursuivra dès la réponse du prospect).
  const body = inWindow
    ? { messaging_product: "whatsapp", to: p.phone_norm, type: "text", text: { preview_url: true, body: text.slice(0, 4096) } }
    : {
      messaging_product: "whatsapp", to: p.phone_norm, type: "template",
      template: {
        name: env("WHATSAPP_TEMPLATE_FIRST", false) || "sanix_premier_contact",
        language: { code: "fr" },
        components: [{ type: "body", parameters: [{ type: "text", text: (p.decideur || p.entreprise).slice(0, 60) }] }],
      },
    };
  if (!token || !phoneId) return { ok: false, statut: "a_envoyer", detail: "WhatsApp non configuré : message mis en file" };

  const r = await fetch(`${GRAPH}/${phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, statut: "echec", detail: `WhatsApp ${r.status}: ${j?.error?.message ?? "erreur"}` };
  return {
    ok: true,
    statut: "envoye",
    detail: inWindow ? "Envoyé" : "Hors fenêtre 24 h : seul le modèle d'ouverture a été envoyé",
    external_id: j?.messages?.[0]?.id,
    template: !inWindow,
  };
}

/** Texte libre à un numéro précis (message au président, dans la fenêtre de 24 h qu'il vient d'ouvrir). Aucune règle de prospect : appelant responsable de la fenêtre. */
export async function sendWhatsAppText(phone: string, text: string): Promise<SendResult> {
  const token = env("WHATSAPP_TOKEN", false), phoneId = env("WHATSAPP_PHONE_NUMBER_ID", false);
  if (!token || !phoneId) return { ok: false, statut: "a_envoyer", detail: "WhatsApp non configuré" };
  const r = await fetch(`${GRAPH}/${phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: phone.replace(/\D/g, ""), type: "text", text: { preview_url: false, body: text.slice(0, 4096) } }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, statut: "echec", detail: `WhatsApp ${r.status}: ${j?.error?.message ?? "erreur"}` };
  return { ok: true, statut: "envoye", detail: "Envoyé", external_id: j?.messages?.[0]?.id };
}

export async function sendEmail(p: Prospect, subject: string, text: string): Promise<SendResult> {
  if (p.opt_out) return { ok: false, statut: "echec", detail: "Prospect désinscrit : envoi interdit" };
  if (!p.email) return { ok: false, statut: "echec", detail: "Aucune adresse e-mail" };
  const key = env("RESEND_API_KEY", false), from = env("EMAIL_FROM", false);
  const footer = "\n\n—\nPour ne plus recevoir nos messages, répondez simplement « STOP ».";
  if (!key || !from) return await sendEmailViaGmail(p, subject, text + footer);
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [p.email], subject: subject.slice(0, 200), text: text + footer,
      reply_to: env("EMAIL_REPLY_TO", false) || undefined, headers: { "X-Sanix-Prospect": p.id } }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, statut: "echec", detail: `E-mail ${r.status}: ${j?.message ?? "erreur"}` };
  return { ok: true, statut: "envoye", detail: "Envoyé", external_id: j?.id };
}

/** E-mail d'un agent par le Gmail connecté au CRM (voir gmail.ts → sendAgentMail) : il entre dans le journal du CRM, donc dans « Relances ». */
async function sendEmailViaGmail(p: Prospect, subject: string, text: string): Promise<SendResult> {
  try {
    return await sendAgentMail(await gmailDeps(), { client_rid: p.crm_rid ?? null, to: String(p.email), subject, body: text });
  } catch (e) {
    return { ok: false, statut: "echec", detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Premier message sortant du fil ? (pour la mention IA obligatoire) */
export async function isFirstOutbound(prospectId: string): Promise<boolean> {
  const { count } = await db().from("ai_messages").select("id", { count: "exact", head: true })
    .eq("prospect_id", prospectId).eq("sens", "sortant").in("statut", ["envoye", "delivre", "lu", "a_envoyer"]);
  return (count ?? 0) === 0;
}


// ───────── SMS (Africa's Talking) : même gouvernance que WhatsApp et l'e-mail ─────────
export const STOP_SMS = "Répondez STOP pour vous désinscrire.";
/** Prêt = secrets posés (dont le jeton de rappel qui permet d'honorer « STOP ») ET connecteur « sms » activé par la direction. */
export async function smsDisponible(): Promise<{ ok: boolean; raison?: string }> {
  if (!env("AT_USERNAME", false) || !env("AT_API_KEY", false) || !env("AT_CALLBACK_TOKEN", false)) return { ok: false, raison: "SMS non configuré (secrets Africa's Talking absents)" };
  const { data } = await db().from("ai_connectors").select("statut").eq("code", "sms").maybeSingle();
  return data?.statut === "actif" ? { ok: true } : { ok: false, raison: "Connecteur SMS non activé par la direction" };
}

export async function sendSms(p: Prospect, text: string): Promise<SendResult> {
  if (p.opt_out) return { ok: false, statut: "echec", detail: "Prospect désinscrit : envoi interdit" };
  const dispo = await smsDisponible(); if (!dispo.ok) return { ok: false, statut: "a_envoyer", detail: dispo.raison ?? "SMS indisponible" };
  const to = normaliserMsisdn(p.phone_norm ?? p.telephone ?? p.whatsapp);
  if (!to) return { ok: false, statut: "echec", detail: "Aucun numéro de téléphone exploitable" };
  if (!dansHeuresSms(new Date())) return { ok: false, statut: "a_envoyer", detail: "Hors des heures autorisées (7 h–20 h) : le SMS partira à la prochaine heure ouvrée" };
  const avecMention = text.endsWith(AI_DISCLOSURE), corps = avecMention ? text.slice(0, -AI_DISCLOSURE.length).trim() : text;
  const message = construireSms(corps, [avecMention ? AI_DISCLOSURE : "", STOP_SMS].filter(Boolean).join(" "));
  const { error: ue } = await db().rpc("ai_connector_usage", { p_code: "sms", p_agent: null, p_task: null, p_detail: { prospect: p.id } });
  if (ue) return { ok: false, statut: "a_envoyer", detail: ue.message };   // plafond journalier : reste en file
  try {
    const r = await envoyerSms((u, i) => fetch(u, i), { username: env("AT_USERNAME"), apiKey: env("AT_API_KEY"), sender: env("AT_SENDER_ID", false) || undefined, sandbox: env("AT_SANDBOX", false) === "1" }, to, message);
    return { ok: true, statut: "envoye", detail: "SMS envoyé" + (r.cout ? " (" + r.cout + ")" : ""), external_id: r.id || undefined };
  } catch (e) { return { ok: false, statut: "echec", detail: e instanceof SmsError ? e.message : "Envoi SMS impossible" }; }
}
