// functions/_shared/core.ts
import { createClient } from "npm:@supabase/supabase-js@2.110.0";
function env(name, required = true) {
  const v = Deno.env.get(name) ?? "";
  if (required && !v) throw new Error(`Variable d'environnement manquante : ${name}`);
  return v;
}
var ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "https://crm-sanix.vercel.app").split(",").map((s) => s.trim()).filter(Boolean);
function cors(req) {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-secret, x-supabase-api-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };
}
function json(req, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors(req),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
var _db = null;
function db() {
  _db ??= createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  return _db;
}
async function requireOperator(req) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Authentification requise");
  const { data, error } = await db().auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Session invalide");
  const { data: op } = await db().from("ai_operators").select("user_id, nom, role, remise_max_pct").eq("user_id", data.user.id).eq("actif", true).maybeSingle();
  if (!op) throw new HttpError(403, "Acc\xE8s r\xE9serv\xE9 aux op\xE9rateurs commerciaux");
  return op;
}
var HttpError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
function errMsg(e) {
  return e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String(e.message) : String(e);
}

// functions/_shared/agenda.ts
var SCOPE_AGENDA_EVENTS = "https://www.googleapis.com/auth/calendar.events";
var SCOPE_AGENDA_FREEBUSY = "https://www.googleapis.com/auth/calendar.freebusy";
var SCOPES_AGENDA = SCOPE_AGENDA_EVENTS + " " + SCOPE_AGENDA_FREEBUSY;

// functions/_shared/gmail.ts
var SCOPE_LECTURE = "https://www.googleapis.com/auth/gmail.readonly";
var GMAIL_SCOPES = "https://www.googleapis.com/auth/gmail.send " + SCOPE_LECTURE;
var GmailError = class extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
function b64url(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(s) {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - t.length % 4) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
var std64 = (bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
};
async function aesKey(keyB64) {
  const raw = fromB64url(keyB64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
  if (raw.length !== 32) throw new GmailError(500, "GMAIL_TOKEN_KEY doit contenir 32 octets (base64)");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function decryptToken(enc, keyB64) {
  const [v, iv, ct] = enc.split(".");
  if (v !== "v1" || !iv || !ct) throw new GmailError(500, "Jeton illisible");
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv) }, await aesKey(keyB64), fromB64url(ct)));
  } catch {
    throw new GmailError(500, "Jeton illisible : la cl\xE9 de chiffrement a chang\xE9, reconnectez Gmail");
  }
}
var validEmail = (s) => /^[^@\s<>()",;:\\]+@[^@\s<>()",;:\\]+\.[^@\s<>()",;:\\]{2,}$/.test(s) && s.length <= 254;
var headerSafe = (s) => !/[\r\n\0]/.test(s);
function encodeWord(s) {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const parts = [];
  let cur = "";
  for (const ch of s) {
    if (new TextEncoder().encode(cur + ch).length > 42) {
      parts.push(cur);
      cur = "";
    }
    cur += ch;
  }
  if (cur) parts.push(cur);
  return parts.map((p) => "=?UTF-8?B?" + std64(new TextEncoder().encode(p)) + "?=").join("\r\n ");
}
var wrap76 = (b64) => b64.replace(/(.{76})/g, "$1\r\n");
var safeFile = (n) => String(n ?? "").split(/[\\/]/).pop().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 80) || "piece-jointe";
function buildMimeHtml(o) {
  for (const v of [o.from, o.fromName ?? "", o.to, o.subject]) if (!headerSafe(v)) throw new GmailError(400, "Caract\xE8re interdit dans l'en-t\xEAte");
  if (!validEmail(o.to)) throw new GmailError(400, "Adresse du destinataire invalide");
  const name = o.fromName ? `"${encodeWord(o.fromName.replace(/["\\]/g, ""))}" <${o.from}>` : o.from;
  const head = [`From: ${name}`, `To: ${o.to}`, `Subject: ${encodeWord(o.subject)}`, "MIME-Version: 1.0"];
  const html = wrap76(std64(new TextEncoder().encode(o.html)));
  const atts = o.attachments ?? [];
  if (!atts.length) return [...head, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", html].join("\r\n");
  const b = o.boundary ?? "sx" + b64url(crypto.getRandomValues(new Uint8Array(12)));
  const parts = [`--${b}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", html];
  for (const a of atts) {
    const f = safeFile(a.filename);
    parts.push(`--${b}`, `Content-Type: application/octet-stream; name="${f}"`, `Content-Disposition: attachment; filename="${f}"`, "Content-Transfer-Encoding: base64", "", wrap76(std64(a.content)));
  }
  parts.push(`--${b}--`, "");
  return [...head, `Content-Type: multipart/mixed; boundary="${b}"`, "", ...parts].join("\r\n");
}
var MAX_MAIL_OCTETS = 20 * 1024 * 1024;
async function sendSystemMail(d, m) {
  const to = String(m.to ?? "").trim(), subject = String(m.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 300);
  if (!validEmail(to)) throw new GmailError(400, "Adresse du destinataire invalide");
  if (!subject) throw new GmailError(400, "Objet vide");
  if ((m.attachments ?? []).reduce((t, a) => t + a.content.length, 0) + m.html.length > MAX_MAIL_OCTETS) throw new GmailError(413, "Message trop volumineux pour Gmail");
  const { token, email } = await accessToken(d);
  const fromName = String(m.from_name ?? "").replace(/[\r\n"\\]/g, " ").trim().slice(0, 80) || void 0;
  const raw = b64url(buildMimeHtml({ from: email, fromName, to, subject, html: m.html, attachments: m.attachments }));
  const r = await d.fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ raw }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new GmailError(r.status === 401 || r.status === 403 ? 409 : 502, "Gmail a refus\xE9 l'envoi : " + String(j?.error?.message || r.status).slice(0, 300));
  return { id: String(j.id) };
}
function estDesinscription(texte) {
  const t = String(texte ?? "").replace(/^[\s"'«»>*_-]+/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return /^(stop\b|unsubscribe\b|desinscri|desabonn|ne plus recevoir|ne m'?envoyez plus|arretez\b|merci de ne plus)/.test(t);
}
async function formPost(d, url, form) {
  return d.fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
}
async function accessToken(d) {
  const acc = await d.store.getAccount();
  if (!acc) throw new GmailError(409, "Gmail n'est pas connect\xE9");
  const refresh = await decryptToken(acc.token_enc, d.env("GMAIL_TOKEN_KEY"));
  const r = await formPost(d, "https://oauth2.googleapis.com/token", { client_id: d.env("GOOGLE_CLIENT_ID"), client_secret: d.env("GOOGLE_CLIENT_SECRET"), refresh_token: refresh, grant_type: "refresh_token" });
  const t = await r.json().catch(() => ({}));
  if (!r.ok || !t.access_token) {
    if (t.error === "invalid_grant") {
      await d.store.markAccountError("Acc\xE8s Gmail retir\xE9 ou expir\xE9 : reconnectez Gmail");
      throw new GmailError(409, "Acc\xE8s Gmail retir\xE9 ou expir\xE9 : reconnectez Gmail");
    }
    throw new GmailError(502, "Google indisponible (" + (t.error || r.status) + ")");
  }
  if (acc.status !== "connecte") await d.store.markAccountError(null);
  return { token: t.access_token, email: acc.email };
}

// functions/_shared/gmail_store.ts
var store = {
  async getAccount() {
    const { data } = await db().from("crm_mail_account").select("email, token_enc, status, scopes").eq("id", 1).maybeSingle();
    return data ?? null;
  },
  async saveAccount(a) {
    const { error } = await db().from("crm_mail_account").upsert({ id: 1, email: a.email, token_enc: a.token_enc, scopes: a.scopes, connected_by: a.connected_by, status: "connecte", last_error: null, connected_at: (/* @__PURE__ */ new Date()).toISOString(), updated_at: (/* @__PURE__ */ new Date()).toISOString() });
    if (error) throw new GmailError(500, "Enregistrement impossible : " + error.message);
  },
  async markAccountError(msg) {
    await db().from("crm_mail_account").update({ status: msg ? "erreur" : "connecte", last_error: msg, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", 1);
  },
  async deleteAccount() {
    await db().from("crm_mail_account").delete().eq("id", 1);
  },
  async insertMail(m) {
    const { data, error } = await db().from("crm_mails").insert(m).select("id").single();
    if (error) throw new GmailError(500, "Journal des e-mails indisponible : " + error.message);
    return data.id;
  },
  async pendingMails(sinceIso, limit) {
    const { data } = await db().from("crm_mails").select("*").eq("status", "envoye").not("gmail_thread_id", "is", null).gte("sent_at", sinceIso).order("last_checked_at", { ascending: true, nullsFirst: true }).limit(limit);
    return data ?? [];
  },
  async updateMail(id, patch) {
    await db().from("crm_mails").update(patch).eq("id", id);
  },
  async countSentSince(sinceIso) {
    const { count } = await db().from("crm_mails").select("id", { count: "exact", head: true }).neq("status", "echec").gte("sent_at", sinceIso);
    return count ?? 0;
  },
  async countSentBy(sentBy, sinceIso) {
    const { count } = await db().from("crm_mails").select("id", { count: "exact", head: true }).eq("sent_by", sentBy).neq("status", "echec").gte("sent_at", sinceIso);
    return count ?? 0;
  },
  async recentDuplicate(toEmail, subject, sinceIso) {
    const { count } = await db().from("crm_mails").select("id", { count: "exact", head: true }).eq("to_email", toEmail).eq("subject", subject).neq("status", "echec").gte("sent_at", sinceIso);
    return (count ?? 0) > 0;
  },
  async recentBounce(toEmail, sinceIso) {
    const { count } = await db().from("crm_mails").select("id", { count: "exact", head: true }).eq("to_email", toEmail).eq("status", "echec").ilike("error", "%distribu%").gte("sent_at", sinceIso);
    return (count ?? 0) > 0;
  },
  async saveReplies(mailId, replies) {
    if (!replies.length) return;
    const { error } = await db().from("crm_mail_replies").upsert(replies.map((r) => ({ mail_id: mailId, ...r })), { onConflict: "gmail_message_id", ignoreDuplicates: true });
    if (error) throw new GmailError(500, "R\xE9ponses non enregistr\xE9es : " + error.message);
  },
  async repliedWithoutText(sinceIso, checkedBeforeIso, limit) {
    const { data } = await db().from("crm_mails").select("*, crm_mail_replies(id)").eq("status", "repondu").not("gmail_thread_id", "is", null).gte("sent_at", sinceIso).order("sent_at", { ascending: false }).limit(200);
    return (data ?? []).filter((m) => !(m.crm_mail_replies ?? []).length && (!m.last_checked_at || m.last_checked_at < checkedBeforeIso)).slice(0, limit).map(({ crm_mail_replies: _r, ...m }) => m);
  },
  async onProspectReply(m, textes) {
    const q = db().from("ai_prospects").select("id, opt_out, relances_sans_reponse, stage");
    const { data } = m.client_rid ? await q.eq("crm_rid", m.client_rid).limit(1) : await q.ilike("email", m.to_email.replace(/[\\%_]/g, "\\$&")).limit(1);
    const p = data?.[0];
    if (!p) return;
    const quand = m.replied_at ?? (/* @__PURE__ */ new Date()).toISOString();
    await db().from("ai_prospects").update({ last_inbound_at: quand, relances_sans_reponse: 0, email_statut: "verifiee", email_verifie_at: quand, email_verif_detail: "Le prospect a r\xE9pondu depuis cette adresse", ...p.stage === "premier_contact" && !p.opt_out && !(textes && textes.some((t) => estDesinscription(t))) ? { stage: "conversation" } : {} }).eq("id", p.id);
    if (textes && !p.opt_out && textes.some((t) => estDesinscription(t))) {
      await db().from("ai_prospects").update({ opt_out: true, opt_out_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", p.id);
      await db().from("ai_actions").insert({ agent: "gmail", action: "desinscription_stop", prospect_id: p.id, ok: true, payload: { canal: "email" } });
      if (m.client_rid) await store.addInteraction(m.client_rid, { date: (/* @__PURE__ */ new Date()).toISOString(), type: "D\xE9sinscription (STOP)", note: "Le prospect demande de ne plus \xEAtre contact\xE9 : plus aucun message automatique", ico: "\u{1F6AB}", source: "gmail" }).catch(() => {
      });
    }
  },
  async adressesAVerifier(limite) {
    const { data } = await db().from("ai_prospects").select("email").eq("email_statut", "inconnu").neq("email", "").not("email", "is", null).limit(limite);
    return [...new Set((data ?? []).map((r) => String(r.email).trim()).filter(Boolean))];
  },
  async adresseStatut(email) {
    const { data } = await db().from("ai_prospects").select("email_statut").ilike("email", email.replace(/[\\%_]/g, "\\$&")).limit(1);
    return String(data?.[0]?.email_statut ?? "inconnu");
  },
  async marquerAdresse(email, statut, detail) {
    const q = db().from("ai_prospects").update({ email_statut: statut, email_verifie_at: (/* @__PURE__ */ new Date()).toISOString(), email_verif_detail: detail.slice(0, 300) }).ilike("email", email.replace(/[\\%_]/g, "\\$&"));
    await (statut === "invalide" ? q : q.neq("email_statut", "verifiee"));
  },
  async onBounce(m) {
    await store.marquerAdresse(m.to_email, "invalide", "Retour \xAB non distribu\xE9 \xBB de Gmail").catch(() => {
    });
    const q = db().from("ai_prospects").select("id");
    const { data } = m.client_rid ? await q.eq("crm_rid", m.client_rid).limit(1) : await q.ilike("email", m.to_email.replace(/[\\%_]/g, "\\$&")).limit(1);
    const p = data?.[0];
    if (!p) return;
    const { data: annulees } = await db().from("ai_followups").update({ statut: "annulee" }).eq("prospect_id", p.id).eq("statut", "planifiee").select("id");
    if (annulees?.length) await db().from("ai_actions").insert({ agent: "gmail", action: "relances_annulees_adresse_invalide", prospect_id: p.id, ok: true, payload: { relances: annulees.length } });
  },
  async syncProspectOutbound(clientRid, email, at) {
    let rows = [];
    if (clientRid) {
      const r = await db().from("ai_prospects").select("id,stage").eq("crm_rid", clientRid).limit(2);
      rows = r.data ?? [];
    }
    if (rows.length === 0 && email) {
      const safe = String(email).trim().replace(/[\\%_]/g, (c) => "\\" + c);
      const r = await db().from("ai_prospects").select("id,stage").ilike("email", safe).limit(2);
      rows = r.data ?? [];
    }
    if (rows.length !== 1) return;
    const p = rows[0];
    await db().from("ai_prospects").update({ last_outbound_at: at, ...["identifie", "enregistre", "qualifie"].includes(p.stage) ? { stage: "premier_contact" } : {} }).eq("id", p.id);
  },
  async addInteraction(clientRid, interaction) {
    const { data } = await db().from("crm_records").select("rid").eq("entity", "clients").eq("rid", clientRid).is("deleted_at", null).maybeSingle();
    if (!data) return;
    await db().rpc("crm_put", { p_entity: "clients", p_rid: clientRid, p_patch: { interactions: [interaction] }, p_origin: "ia", p_actor: "gmail", p_protect: false, p_base: null, p_client_ts: null, p_natural: false });
  }
};
async function tokenKey() {
  const explicit = Deno.env.get("GMAIL_TOKEN_KEY");
  if (explicit) return explicit;
  const base = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!base) return "";
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(base + ":crm-gmail-token-key")));
  let bin = "";
  for (const b of h) bin += String.fromCharCode(b);
  return btoa(bin);
}
var _deps = null;
async function gmailDeps() {
  if (!_deps) {
    const key = await tokenKey();
    _deps = { fetch: (u, i) => fetch(u, i), now: () => /* @__PURE__ */ new Date(), env: (n) => n === "GMAIL_TOKEN_KEY" ? key : Deno.env.get(n) ?? "", store };
  }
  return _deps;
}

// functions/_shared/wacrm.ts
var LIMITE_PAR_JOUR = 150;
var FENETRE_MS = 24 * 36e5;
var VERSION_GRAPH = "v27.0";
var WaError = class extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
function normPhone(raw) {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  return /^[0-9]{8,15}$/.test(d) ? d : "";
}
function paramTexte(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 1024);
}
var graph = (d) => "https://graph.facebook.com/" + (d.env("WHATSAPP_GRAPH_VERSION") || VERSION_GRAPH);
function etat(d) {
  const manquants = ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"].filter((n) => !d.env(n));
  return { configure: manquants.length === 0, manquants, webhook: !!(d.env("WHATSAPP_VERIFY_TOKEN") && d.env("WHATSAPP_APP_SECRET")) };
}
function exigerConfig(d) {
  const e = etat(d);
  if (!e.configure) throw new WaError(503, "WhatsApp n'est pas configur\xE9 : secret(s) absent(s) \u2014 " + e.manquants.join(", ") + " (voir supabase/WHATSAPP.md)");
  return { token: d.env("WHATSAPP_TOKEN"), phoneId: d.env("WHATSAPP_PHONE_NUMBER_ID") };
}
async function garde(d, phone, sinceDup) {
  const now = d.now();
  if (await d.store.isOptedOut(phone)) throw new WaError(409, "Ce num\xE9ro a demand\xE9 \xE0 ne plus \xEAtre contact\xE9 (STOP) : envoi interdit");
  if (await d.store.countSentSince(new Date(now.getTime() - 24 * 36e5).toISOString()) >= LIMITE_PAR_JOUR) throw new WaError(429, `Plafond de ${LIMITE_PAR_JOUR} messages WhatsApp par 24 h atteint`);
  if (sinceDup && await d.store.recentDuplicate(phone, sinceDup.template, new Date(now.getTime() - 24 * 36e5).toISOString())) throw new WaError(409, "Ce mod\xE8le a d\xE9j\xE0 \xE9t\xE9 envoy\xE9 \xE0 ce num\xE9ro dans les derni\xE8res 24 h");
}
async function poster(d, phoneId, token, payload) {
  const r = await d.fetch(`${graph(d)}/${encodeURIComponent(phoneId)}/messages`, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  const wamid = j?.messages?.[0]?.id;
  if (!r.ok || !wamid) return { ok: false, status: r.status, message: String(j?.error?.error_data?.details || j?.error?.message || r.status).slice(0, 300) };
  return { ok: true, wamid: String(wamid) };
}
async function sendTemplate(d, op, i) {
  if (i.consent !== true) throw new WaError(400, "Confirmez que le destinataire a accept\xE9 d'\xEAtre contact\xE9 sur WhatsApp");
  const to = normPhone(i.to);
  if (!to) throw new WaError(400, "Num\xE9ro WhatsApp invalide");
  const template = String(i.template ?? "").trim();
  if (!/^[a-z0-9_]{1,512}$/.test(template)) throw new WaError(400, "Nom de mod\xE8le invalide (minuscules, chiffres et _ uniquement)");
  const lang = String(i.lang ?? "fr").trim();
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(lang)) throw new WaError(400, "Langue du mod\xE8le invalide");
  const params = (Array.isArray(i.params) ? i.params : []).slice(0, 10).map(paramTexte);
  if (params.some((p) => !p)) throw new WaError(400, "Une variable du mod\xE8le est vide : le message n'est pas pr\xEAt");
  const preview = String(i.preview ?? "").trim();
  if (!preview || preview.length > 4096) throw new WaError(400, "Texte du message vide ou trop long");
  const { token, phoneId } = exigerConfig(d);
  await garde(d, to, i.allowRepeat ? void 0 : { template });
  const bouton = i.buttonCode === void 0 ? null : String(i.buttonCode);
  if (bouton !== null && !/^[A-Za-z0-9]{1,15}$/.test(bouton)) throw new WaError(400, "Code du bouton invalide (15 caract\xE8res alphanum\xE9riques maximum)");
  const imageUrl = String(i.imageUrl ?? "").trim();
  if (imageUrl && (!/^https:\/\//i.test(imageUrl) || imageUrl.length > 2048)) throw new WaError(400, "URL de photo invalide");
  const components = [
    ...imageUrl ? [{ type: "header", parameters: [{ type: "image", image: { link: imageUrl } }] }] : [],
    ...params.length ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] : [],
    ...bouton !== null ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: bouton }] }] : []
  ];
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: { name: template, language: { code: lang }, ...components.length ? { components } : {} }
  };
  const base = { client_rid: i.client_rid ?? null, to_phone: to, kind: "template", template, body: preview, sent_by: op.nom, sent_by_user: op.user_id ?? null, consent_by: op.nom, wa_message_id: null, status: "envoye", error: null };
  const r = await poster(d, phoneId, token, payload);
  if (!r.ok) {
    await d.store.insertMessage({ ...base, status: "echec", error: r.message });
    throw new WaError(r.status === 401 || r.status === 403 ? 409 : 502, "WhatsApp a refus\xE9 l'envoi : " + r.message);
  }
  const id = await d.store.insertMessage({ ...base, wa_message_id: r.wamid });
  const sentAt = d.now().toISOString();
  if (i.client_rid) await d.store.addInteraction(i.client_rid, { date: sentAt, type: "Message WhatsApp", note: "Mod\xE8le \xAB " + template + " \xBB envoy\xE9", ico: "\u{1F4AC}", source: "whatsapp" }).catch(() => {
  });
  await d.store.syncProspectOutbound?.(i.client_rid ?? null, to, sentAt).catch(() => {
  });
  return { id, wa_message_id: r.wamid };
}

// functions/_shared/wacrm_store.ts
var store2 = {
  async countSentSince(sinceIso) {
    const { count } = await db().from("crm_wa_messages").select("id", { count: "exact", head: true }).neq("status", "echec").gte("sent_at", sinceIso);
    return count ?? 0;
  },
  async recentDuplicate(phone, template, sinceIso) {
    const { count } = await db().from("crm_wa_messages").select("id", { count: "exact", head: true }).eq("to_phone", phone).eq("template", template).neq("status", "echec").gte("sent_at", sinceIso);
    return (count ?? 0) > 0;
  },
  async isOptedOut(phone) {
    const a = await db().from("crm_wa_optout").select("phone", { count: "exact", head: true }).eq("phone", phone);
    if ((a.count ?? 0) > 0) return true;
    const b = await db().from("ai_prospects").select("id", { count: "exact", head: true }).eq("phone_norm", phone).eq("opt_out", true);
    return (b.count ?? 0) > 0;
  },
  async lastInboundAt(phone) {
    const { data } = await db().from("crm_wa_inbound").select("received_at").eq("from_phone", phone).order("received_at", { ascending: false }).limit(1).maybeSingle();
    return data?.received_at ?? null;
  },
  async insertMessage(m) {
    const { data, error } = await db().from("crm_wa_messages").insert(m).select("id").single();
    if (error) throw new WaError(500, "Journal des messages indisponible : " + error.message);
    return data.id;
  },
  async getByWamid(wamid) {
    const { data } = await db().from("crm_wa_messages").select("*").eq("wa_message_id", wamid).maybeSingle();
    return data ?? null;
  },
  async updateById(id, patch) {
    await db().from("crm_wa_messages").update(patch).eq("id", id);
  },
  async recentOutbound(phone, sinceIso) {
    const { data } = await db().from("crm_wa_messages").select("client_rid").eq("to_phone", phone).neq("status", "echec").gte("sent_at", sinceIso).order("sent_at", { ascending: false }).limit(1).maybeSingle();
    return data ? { client_rid: data.client_rid ?? null } : null;
  },
  async insertInbound(r) {
    const { error } = await db().from("crm_wa_inbound").insert(r);
    if (error?.code === "23505") return false;
    if (error) throw new WaError(500, "Enregistrement de la r\xE9ponse impossible : " + error.message);
    return true;
  },
  async setOptOut(phone, source) {
    await db().from("crm_wa_optout").upsert({ phone, source, since: (/* @__PURE__ */ new Date()).toISOString() });
  },
  async syncProspectOutbound(clientRid, phone, at) {
    let rows = [];
    if (clientRid) {
      const r = await db().from("ai_prospects").select("id,stage").eq("crm_rid", clientRid).limit(2);
      rows = r.data ?? [];
    }
    if (rows.length === 0 && phone) {
      const r = await db().from("ai_prospects").select("id,stage").eq("phone_norm", phone).limit(2);
      rows = r.data ?? [];
    }
    if (rows.length !== 1) return;
    const p = rows[0];
    await db().from("ai_prospects").update({ last_outbound_at: at, ...["identifie", "enregistre", "qualifie"].includes(p.stage) ? { stage: "premier_contact" } : {} }).eq("id", p.id);
  },
  async syncProspectInbound(clientRid, phone, at, optOut = false) {
    let rows = [];
    if (clientRid) {
      const r = await db().from("ai_prospects").select("id,stage").eq("crm_rid", clientRid).limit(2);
      rows = r.data ?? [];
    }
    if (rows.length === 0 && phone) {
      const r = await db().from("ai_prospects").select("id,stage").eq("phone_norm", phone).limit(2);
      rows = r.data ?? [];
    }
    if (rows.length !== 1) return;
    const p = rows[0];
    await db().from("ai_prospects").update({ last_inbound_at: at, relances_sans_reponse: 0, ...optOut ? { opt_out: true, opt_out_at: at } : p.stage === "premier_contact" ? { stage: "conversation" } : {} }).eq("id", p.id);
  },
  async addInteraction(clientRid, interaction) {
    const { data } = await db().from("crm_records").select("rid").eq("entity", "clients").eq("rid", clientRid).is("deleted_at", null).maybeSingle();
    if (!data) return;
    await db().rpc("crm_put", { p_entity: "clients", p_rid: clientRid, p_patch: { interactions: [interaction] }, p_origin: "ia", p_actor: "whatsapp", p_protect: false, p_base: null, p_client_ts: null, p_natural: false });
  }
};
var deps = { fetch: (u, i) => fetch(u, { signal: AbortSignal.timeout(2e4), ...i }), now: () => /* @__PURE__ */ new Date(), env: (n) => Deno.env.get(n) ?? "", store: store2 };

// functions/demo-activation/index.ts
var hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
var sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
async function hmac(cle, msg) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(cle), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)));
}
function code6() {
  const a = new Uint32Array(1);
  let n;
  do {
    crypto.getRandomValues(a);
    n = a[0];
  } while (n >= 4294e6);
  return String(n % 1e6).padStart(6, "0");
}
var SLUG = /^[a-z0-9][a-z0-9-]{1,60}$/;
var propre = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
var TTL_MIN = 15;
async function authentifier(req, logiciel) {
  const cle = req.headers.get("x-demo-key") ?? "";
  if (!SLUG.test(logiciel) || !/^sdk_[0-9a-f]{64}$/.test(cle)) throw new HttpError(401, "Cl\xE9 ou logiciel invalide");
  const { data } = await db().rpc("crm_demo_cle_verifier", { p_logiciel: logiciel, p_cle_hash: await sha256(cle) });
  if (data !== true) throw new HttpError(401, "Cl\xE9 ou logiciel invalide");
}
var sel = () => hmac(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", "sanix-demo-code-v1");
async function envoyer(canal, dest, code, nomLogiciel) {
  if (canal === "email") {
    const html = `<p>Bonjour,</p><p>Votre code d'activation pour la d\xE9mo de <b>${nomLogiciel.replace(/[<>&"]/g, "")}</b> :</p><p style="font-size:28px;letter-spacing:6px;font-weight:700">${code}</p><p>Il est valable ${TTL_MIN} minutes. Si vous n'\xEAtes pas \xE0 l'origine de cette demande, ignorez ce message.</p><p>SANIX AFRICA</p>`;
    await sendSystemMail(await gmailDeps(), { to: dest, subject: `Votre code d'activation : ${code}`, html, from_name: "SANIX AFRICA" });
    return;
  }
  const preview = `Votre code d'activation pour la d\xE9mo ${nomLogiciel} : ${code}. Valable ${TTL_MIN} minutes.`;
  const auth = Deno.env.get("DEMO_WA_AUTH") === "1";
  await sendTemplate(deps, { user_id: null, nom: "Activation d\xE9mo" }, { to: dest, template: Deno.env.get("DEMO_WA_TEMPLATE") || "code_activation_demo", lang: Deno.env.get("DEMO_WA_LANG") || "fr", params: auth ? [code] : [code, nomLogiciel], ...auth ? { buttonCode: code } : {}, preview, consent: true, allowRepeat: true });
}
var BASE = () => (Deno.env.get("DEMO_BASE_URL") || "https://crm-sanix.vercel.app").replace(/\/$/, "");
var ESC = (v) => v.replace(/[<>&"]/g, "");
var PUBLIC_REF = /^[a-f0-9-]{16,64}$/;
async function alerter(nom, ent, logiciel, canal, contact) {
  const mail = Deno.env.get("DEMO_NOTIF_EMAIL") ?? "", wa = normPhone(Deno.env.get("DEMO_NOTIF_WHATSAPP") ?? "");
  const qui = nom || ent || "Un prospect";
  if (validEmail(mail)) {
    try {
      const html = `<p><b>${ESC(qui)}</b>${ent && nom ? ` (${ESC(ent)})` : ""} vient de cr\xE9er un compte d\xE9mo <b>${ESC(logiciel)}</b>.</p><p>Contact (${canal === "email" ? "e-mail" : "WhatsApp"}) : <b>${ESC(contact)}</b></p><p>\xC0 activer : ouvrez le CRM \u2192 Campagnes &amp; D\xE9mos \u2192 D\xE9mos \u2192 \xAB Comptes d\xE9mo \xBB, puis cliquez sur \xAB Activer \xBB.</p><p><a href="${BASE()}">${BASE()}</a></p>`;
      await sendSystemMail(await gmailDeps(), { to: mail, subject: `Nouveau compte d\xE9mo \xE0 activer : ${logiciel}`, html, from_name: "SANIX CRM" });
    } catch (e) {
      console.error("demo-activation alerte e-mail", errMsg(e));
    }
  }
  const tpl = Deno.env.get("DEMO_NOTIF_WA_TEMPLATE");
  if (wa && tpl) {
    try {
      await sendTemplate(deps, { user_id: null, nom: "Alerte d\xE9mo" }, { to: wa, template: tpl, lang: Deno.env.get("DEMO_WA_LANG") || "fr", params: [qui, logiciel], preview: `${qui} a cr\xE9\xE9 un compte d\xE9mo ${logiciel} : \xE0 activer dans le CRM.`, consent: true, allowRepeat: true });
    } catch (e) {
      console.error("demo-activation alerte WhatsApp", errMsg(e));
    }
  }
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "M\xE9thode non autoris\xE9e" }, 405);
  try {
    const raw = await req.text();
    if (raw.length > 4096) throw new HttpError(413, "Requ\xEAte trop volumineuse");
    let b = {};
    try {
      b = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "JSON invalide");
    }
    const action = String(b.action ?? "");
    if (action === "approuver") {
      await requireOperator(req);
      const id = propre(b.id, 40);
      if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, "Compte invalide");
      const code = code6(), { data: cur } = await db().from("crm_demo_comptes").select("logiciel, erp_ref").eq("id", id).maybeSingle();
      if (!cur) throw new HttpError(404, "Compte d\xE9mo introuvable");
      const { data, error } = await db().rpc("crm_demo_approuver", { p_id: id, p_code_hash: await hmac(await sel(), `${cur.logiciel}|${cur.erp_ref}|${code}`), p_ttl_min: 1440 });
      if (error) {
        if (error.code === "P0409") throw new HttpError(409, "Compte d\xE9j\xE0 activ\xE9");
        throw error;
      }
      const c = data[0];
      const lien = `${BASE()}/demo/${c.logiciel}.html?a=${c.erp_ref}.${code}`;
      const message = `Bonjour${c.nom ? " " + c.nom : ""}, votre compte d\xE9mo ${c.logiciel} est valid\xE9. Activez-le ici : ${lien} (code : ${code}, valable 24 h). SANIX AFRICA`;
      let envoye = false;
      if (b.envoi === "auto") {
        try {
          if (c.canal === "email" && c.email) {
            const html = `<p>Bonjour${c.nom ? " " + ESC(c.nom) : ""},</p><p>Votre compte d\xE9mo <b>${ESC(c.logiciel)}</b> est valid\xE9.</p><p><a href="${lien}" style="background:#0e7490;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:700">Activer ma d\xE9mo</a></p><p>Ou saisissez ce code : <b style="font-size:24px;letter-spacing:5px">${code}</b> (valable 24 h).</p><p>SANIX AFRICA</p>`;
            await sendSystemMail(await gmailDeps(), { to: c.email, subject: `Votre d\xE9mo est valid\xE9e \u2014 code ${code}`, html, from_name: "SANIX AFRICA" });
          } else if (c.telephone) await envoyer("whatsapp", c.telephone, code, c.logiciel);
          else throw new HttpError(400, "Aucun contact pour ce canal");
          envoye = true;
        } catch (e) {
          if (e instanceof HttpError) throw e;
          throw new HttpError(502, "Envoi automatique impossible : " + (e instanceof GmailError || e instanceof WaError ? e.message : "erreur") + ". Utilisez \xAB Envoyer moi-m\xEAme \xBB.");
        }
      }
      const wa_url = c.telephone ? `https://wa.me/${c.telephone}?text=${encodeURIComponent(message)}` : null;
      const mail_url = c.email ? `mailto:${c.email}?subject=${encodeURIComponent("Votre d\xE9mo " + c.logiciel + " est valid\xE9e")}&body=${encodeURIComponent(message)}` : null;
      return json(req, { ok: true, code, lien, message, envoye, canal: c.canal, wa_url, mail_url });
    }
    const logiciel = propre(b.logiciel, 61), erpRef = propre(b.erp_ref, 120);
    const sansCle = !req.headers.get("x-demo-key") && ["demander", "activate", "status"].includes(action);
    if (sansCle) {
      if (!SLUG.test(logiciel) || !PUBLIC_REF.test(erpRef)) throw new HttpError(400, "Logiciel ou session invalide");
    } else await authentifier(req, logiciel);
    if (!erpRef) throw new HttpError(400, "erp_ref requis (identifiant du compte c\xF4t\xE9 ERP)");
    if (action === "demander") {
      const email = propre(b.email, 254).toLowerCase(), tel = normPhone(b.telephone);
      const canal = b.canal === "email" ? "email" : "whatsapp";
      if (canal === "email" && !validEmail(email)) throw new HttpError(400, "E-mail valide requis");
      if (canal === "whatsapp" && !tel) throw new HttpError(400, "Num\xE9ro WhatsApp valide requis");
      const nom = propre(b.nom, 200), ent = propre(b.entreprise, 200);
      const { data, error } = await db().rpc("crm_demo_demander", { p_logiciel: logiciel, p_erp_ref: erpRef, p_nom: nom || null, p_entreprise: ent || null, p_email: validEmail(email) ? email : null, p_telephone: tel || null, p_canal: canal });
      if (error) {
        if (error.code === "P0429") throw new HttpError(429, error.message);
        throw error;
      }
      const c = data[0];
      if (c.nouveau) await alerter(nom, ent, propre(b.logiciel_nom, 80) || logiciel, canal, canal === "email" ? email : tel);
      return json(req, { ok: true, statut: c.statut });
    }
    if (action === "status") {
      const { data, error } = await db().rpc("crm_demo_etat", { p_logiciel: logiciel, p_erp_ref: erpRef });
      if (error) throw error;
      return json(req, { ok: true, ...data });
    }
    if (action === "register") {
      const email = propre(b.email, 254).toLowerCase(), tel = normPhone(b.telephone);
      const canal = b.canal === "email" ? "email" : b.canal === "whatsapp" ? "whatsapp" : tel ? "whatsapp" : "email";
      if (canal === "email" && !validEmail(email)) throw new HttpError(400, "E-mail valide requis pour recevoir le code");
      if (canal === "whatsapp" && !tel) throw new HttpError(400, "Num\xE9ro WhatsApp valide requis pour recevoir le code");
      const code = code6(), s = await sel();
      const { data, error } = await db().rpc("crm_demo_enregistrer", {
        p_logiciel: logiciel,
        p_erp_ref: erpRef,
        p_nom: propre(b.nom, 200) || null,
        p_entreprise: propre(b.entreprise, 200) || null,
        p_email: validEmail(email) ? email : null,
        p_telephone: tel || null,
        p_canal: canal,
        p_code_hash: await hmac(s, `${logiciel}|${erpRef}|${code}`),
        p_ttl_min: TTL_MIN,
        p_tenant_ref: propre(b.tenant_ref, 120) || null
      });
      if (error) {
        if (error.code === "P0429") throw new HttpError(429, error.message);
        throw error;
      }
      const c = data[0];
      if (c.statut === "active" || c.statut === "converti") return json(req, { ok: true, statut: c.statut, deja: true });
      const { data: cpt } = await db().from("crm_demo_comptes").select("email, telephone").eq("id", c.id).single();
      const dest = c.canal === "email" ? cpt?.email : cpt?.telephone;
      try {
        await envoyer(c.canal, String(dest ?? ""), code, propre(b.logiciel_nom, 80) || logiciel);
      } catch (e) {
        const m = e instanceof GmailError || e instanceof WaError ? e.message : "envoi impossible";
        console.error("demo-activation envoi", errMsg(e));
        throw new HttpError(502, "Code non envoy\xE9 : " + m);
      }
      await db().rpc("crm_demo_code_envoye", { p_id: c.id });
      return json(req, { ok: true, statut: "code_envoye", canal: c.canal, expire_min: TTL_MIN });
    }
    if (action === "activate") {
      const code = propre(b.code, 12).replace(/\s/g, "");
      if (!/^\d{6}$/.test(code)) throw new HttpError(400, "Code \xE0 6 chiffres requis");
      const { data, error } = await db().rpc("crm_demo_activer", { p_logiciel: logiciel, p_erp_ref: erpRef, p_code_hash: await hmac(await sel(), `${logiciel}|${erpRef}|${code}`) });
      if (error) throw error;
      const r = data;
      return json(req, r, r.ok ? 200 : r.erreur === "introuvable" ? 404 : r.erreur === "trop_essais" ? 429 : 400);
    }
    throw new HttpError(400, "Action inconnue");
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status);
    console.error("demo-activation", errMsg(e));
    return json(req, { error: "Erreur interne" }, 500);
  }
});
