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
function safeEqual(a, b) {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let r = 0;
  for (let i = 0; i < ea.length; i++) r |= ea[i] ^ eb[i];
  return r === 0;
}
var _cron = null;
async function cronSecret() {
  if (_cron && Date.now() - _cron.at < 3e4) return _cron.v;
  let v = "";
  try {
    const { data } = await db().rpc("ai_cron_secret");
    if (typeof data === "string") v = data;
  } catch {
  }
  if (!v) v = env("CRON_SECRET");
  _cron = { v, at: Date.now() };
  return v;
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
async function sendText(d, op, i) {
  const to = normPhone(i.to);
  if (!to) throw new WaError(400, "Num\xE9ro WhatsApp invalide");
  const text = String(i.text ?? "").trim();
  if (!text || text.length > 4096) throw new WaError(400, "Message vide ou trop long (4 096 caract\xE8res maximum)");
  const { token, phoneId } = exigerConfig(d);
  const last = await d.store.lastInboundAt(to);
  if (!last || d.now().getTime() - Date.parse(last) >= FENETRE_MS) throw new WaError(409, "La fen\xEAtre de 24 h est ferm\xE9e (le prospect n'a pas \xE9crit depuis plus de 24 h) : seul un mod\xE8le approuv\xE9 peut \xEAtre envoy\xE9");
  await garde(d, to);
  const base = { client_rid: i.client_rid ?? null, to_phone: to, kind: "text", template: null, body: text, sent_by: op.nom, sent_by_user: op.user_id, consent_by: null, wa_message_id: null, status: "envoye", error: null };
  const r = await poster(d, phoneId, token, { messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body: text } });
  if (!r.ok) {
    await d.store.insertMessage({ ...base, status: "echec", error: r.message });
    throw new WaError(r.status === 401 || r.status === 403 ? 409 : 502, "WhatsApp a refus\xE9 l'envoi : " + r.message);
  }
  const id = await d.store.insertMessage({ ...base, wa_message_id: r.wamid });
  const sentAt = d.now().toISOString();
  if (i.client_rid) await d.store.addInteraction(i.client_rid, { date: sentAt, type: "Message WhatsApp", note: "R\xE9ponse envoy\xE9e", ico: "\u{1F4AC}", source: "whatsapp" }).catch(() => {
  });
  await d.store.syncProspectOutbound?.(i.client_rid ?? null, to, sentAt).catch(() => {
  });
  return { id, wa_message_id: r.wamid };
}

// functions/_shared/wacrm_store.ts
var store = {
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
var deps = { fetch: (u, i) => fetch(u, { signal: AbortSignal.timeout(2e4), ...i }), now: () => /* @__PURE__ */ new Date(), env: (n) => Deno.env.get(n) ?? "", store };

// functions/_shared/agenda.ts
var SCOPE_AGENDA_EVENTS = "https://www.googleapis.com/auth/calendar.events";
var SCOPE_AGENDA_FREEBUSY = "https://www.googleapis.com/auth/calendar.freebusy";
var SCOPES_AGENDA = SCOPE_AGENDA_EVENTS + " " + SCOPE_AGENDA_FREEBUSY;

// functions/_shared/gmail.ts
var SCOPE_LECTURE = "https://www.googleapis.com/auth/gmail.readonly";
var GMAIL_SCOPES = "https://www.googleapis.com/auth/gmail.send " + SCOPE_LECTURE;
var LIMITE_PAR_JOUR2 = 100;
var JOURS_ADRESSE_MORTE = 30;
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
async function sendMail(d, op, i) {
  const to = String(i.to ?? "").trim(), subject = String(i.subject ?? "").trim(), body = String(i.body ?? "");
  if (!validEmail(to)) throw new GmailError(400, "Adresse du destinataire invalide");
  if (!subject || subject.length > 300) throw new GmailError(400, "Objet vide ou trop long (300 caract\xE8res maximum)");
  if (!body.trim() || body.length > 2e4) throw new GmailError(400, "Message vide ou trop long (20 000 caract\xE8res maximum)");
  const jours = Math.min(60, Math.max(1, Math.round(Number(i.relance_jours) || 4)));
  const now = d.now();
  if (await d.store.countSentSince(new Date(now.getTime() - 24 * 36e5).toISOString()) >= LIMITE_PAR_JOUR2) throw new GmailError(429, `Plafond de ${LIMITE_PAR_JOUR2} e-mails par 24 h atteint`);
  if (await d.store.recentDuplicate(to, subject, new Date(now.getTime() - 12e4).toISOString())) throw new GmailError(409, "Cet e-mail vient d\xE9j\xE0 d'\xEAtre envoy\xE9 \xE0 ce destinataire");
  if (await d.store.recentBounce(to, new Date(now.getTime() - JOURS_ADRESSE_MORTE * 864e5).toISOString())) throw new GmailError(409, "Cette adresse a d\xE9j\xE0 renvoy\xE9 une erreur de distribution (adresse inexistante ou bo\xEEte pleine) : corrigez-la avant de r\xE9\xE9crire");
  const { token, email } = await accessToken(d);
  const fromName = String(i.from_name ?? "").replace(/[\r\n"\\]/g, " ").trim().slice(0, 80) || void 0;
  const imageUrl = String(i.image_url ?? "").trim();
  let attachments = [];
  if (imageUrl) {
    let photo;
    try {
      photo = new URL(imageUrl);
    } catch {
      throw new GmailError(400, "URL de photo invalide");
    }
    if (photo.protocol !== "https:" || photo.hostname !== "images.unsplash.com" || imageUrl.length > 2048) throw new GmailError(400, "Source de photo non autoris\xE9e");
    const ir = await d.fetch(photo.toString(), { method: "GET" });
    if (!ir.ok) throw new GmailError(502, "Impossible de r\xE9cup\xE9rer la photo du mod\xE8le");
    const bytes = new Uint8Array(await ir.arrayBuffer());
    if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new GmailError(413, "Photo du mod\xE8le trop volumineuse");
    attachments = [{ filename: "photo-modele.jpg", content: bytes }];
  }
  const htmlBody = '<div style="font-family:Arial,sans-serif;white-space:pre-wrap">' + body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>") + (imageUrl ? '<br><br><img src="' + imageUrl.replace(/&/g, "&amp;").replace(/\\/g, "&#92;").replace(/\\\"/g, "&quot;") + '" alt="Photo" style="max-width:600px;width:100%;height:auto">' : "") + "</div>";
  const raw = b64url(buildMimeHtml({ from: email, fromName, to, subject, html: htmlBody, attachments }));
  const base = {
    client_rid: i.client_rid ?? null,
    to_email: to,
    subject,
    body,
    sent_by: op.nom,
    sent_by_user: op.user_id,
    gmail_message_id: null,
    gmail_thread_id: null,
    status: "envoye",
    error: null,
    replied_at: null,
    reply_from: null,
    relance_apres_jours: jours,
    last_checked_at: null
  };
  const r = await d.fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ raw }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) {
    const msg = String(j?.error?.message || r.status).slice(0, 300);
    await d.store.insertMail({ ...base, status: "echec", error: msg });
    throw new GmailError(r.status === 401 || r.status === 403 ? 409 : 502, "Gmail a refus\xE9 l'envoi : " + msg);
  }
  const id = await d.store.insertMail({ ...base, gmail_message_id: String(j.id), gmail_thread_id: j.threadId ? String(j.threadId) : null });
  if (i.client_rid) await d.store.addInteraction(i.client_rid, { date: now.toISOString(), type: "E-mail envoy\xE9", note: subject + " \u2192 " + to, ico: "\u{1F4E7}", source: "gmail" }).catch(() => {
  });
  await d.store.syncProspectOutbound?.(i.client_rid ?? null, to, now.toISOString()).catch(() => {
  });
  return { id, thread_id: j.threadId ? String(j.threadId) : null };
}

// functions/_shared/gmail_store.ts
var store2 = {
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
      if (m.client_rid) await store2.addInteraction(m.client_rid, { date: (/* @__PURE__ */ new Date()).toISOString(), type: "D\xE9sinscription (STOP)", note: "Le prospect demande de ne plus \xEAtre contact\xE9 : plus aucun message automatique", ico: "\u{1F6AB}", source: "gmail" }).catch(() => {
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
    await store2.marquerAdresse(m.to_email, "invalide", "Retour \xAB non distribu\xE9 \xBB de Gmail").catch(() => {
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
    _deps = { fetch: (u, i) => fetch(u, i), now: () => /* @__PURE__ */ new Date(), env: (n) => n === "GMAIL_TOKEN_KEY" ? key : Deno.env.get(n) ?? "", store: store2 };
  }
  return _deps;
}

// functions/_shared/facture_envoi.ts
var MODELE_WA_FACTURE = "sanix_facture_envoi";
var EMAIL = /^[^@\s<>()",;:\\]+@[^@\s<>()",;:\\]+\.[^@\s<>()",;:\\]{2,}$/;
var fcfa = (n) => Math.round(n).toLocaleString("fr-FR").replace(/[  ]/g, " ") + " FCFA";
var dateFr = (iso) => iso.split("-").reverse().join("/");
var emailValide = (s) => typeof s === "string" && s.length <= 254 && EMAIL.test(s.trim());
var telValide = (s) => /^[0-9]{8,15}$/.test(String(s ?? "").replace(/\D/g, ""));
var lienFacture = (base, token) => `${base.replace(/\/$/, "")}/facture.html?t=${token}`;
function canauxDisponibles(c) {
  const r = [];
  if (emailValide(c.email)) r.push("email");
  if (c.whatsapp_consent === true && telValide(c.phone)) r.push("whatsapp");
  return r;
}
function canalAuto(cfg, c) {
  const d = canauxDisponibles(c);
  if (cfg === "email") return d.includes("email") ? "email" : null;
  if (cfg === "whatsapp") return d.includes("whatsapp") ? "whatsapp" : null;
  return d.includes("email") ? "email" : d.includes("whatsapp") ? "whatsapp" : null;
}
var LIBELLE_NIVEAU = { avant: "Envoi de la facture (avant \xE9ch\xE9ance)", rappel: "Rappel courtois", relance: "Relance", ferme: "Relance ferme", dernier: "Dernier avis avant contentieux" };
var retardJours = (echeance, now = Date.now()) => Math.floor((now - Date.parse(echeance + "T00:00:00Z")) / 864e5);
var niveauRetard = (j) => j < 0 ? "avant" : j <= 7 ? "rappel" : j < 30 ? "relance" : j < 60 ? "ferme" : "dernier";
var ETAPES = [[15, "Avertissement, support suspendu"], [30, "Mode lecture seule"], [45, "Cr\xE9ation de documents bloqu\xE9e"], [60, "Licence suspendue (export seul)"], [90, "Recouvrement (injonction de payer)"]];
var ajouterJours = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
function procedureTexte(v) {
  return [
    "1. R\xC9GULARISER",
    `1. Retrouver la facture ${v.numero} (lien ci-dessus) aupr\xE8s de la comptabilit\xE9.`,
    "2. Payer par virement, Mobile Money ou ch\xE8que.",
    `3. Indiquer la r\xE9f\xE9rence de la facture : ${v.numero}.`,
    "4. Envoyer la preuve \xE0 la comptabilit\xE9 (en r\xE9pondant \xE0 ce message).",
    "",
    `2. \xC9TAPES \xC0 VENIR (\xE0 compter de l'\xE9ch\xE9ance du ${dateFr(v.echeance)})`,
    ...ETAPES.map(([j, t]) => `J+${j} (${dateFr(ajouterJours(v.echeance, j))}) : ${t}`),
    "",
    "3. AIDE",
    "- Erreur ou litige : contester sous 5 jours ouvr\xE9s.",
    "- \xC9ch\xE9ancier : demande \xE9crite \xE0 la comptabilit\xE9.",
    "",
    "Le logiciel reste pleinement utilisable. Aucune donn\xE9e n'est supprim\xE9e."
  ].join("\n");
}
function messageEmail(v, now = Date.now(), premier = true) {
  const j = retardJours(v.echeance, now), niveau = niveauRetard(j), ech = dateFr(v.echeance), solde = fcfa(v.reste);
  const lien = `Consulter, imprimer ou enregistrer la facture en PDF :
${v.lien}`;
  const fin = "\n\nCordialement,\nSANIX AFRICA \u2014 Comptabilit\xE9";
  const T = {
    avant: { subject: `Facture ${v.numero} \u2014 SANIX AFRICA`, corps: `Veuillez trouver votre facture ${v.numero}, d'un solde de ${solde}, payable avant le ${ech}.

${lien}

Pour tout r\xE8glement ou question, r\xE9pondez simplement \xE0 ce message.` },
    rappel: { subject: `Rappel : facture ${v.numero} \xE0 r\xE9gler`, corps: `Sauf erreur de notre part, votre facture ${v.numero} (solde ${solde}) est arriv\xE9e \xE0 \xE9ch\xE9ance le ${ech}. Si le r\xE8glement est en cours, merci de ne pas tenir compte de ce message.

${lien}

Une question ou une difficult\xE9 ? R\xE9pondez \xE0 ce message.` },
    relance: { subject: `Relance : facture ${v.numero} impay\xE9e (${j} jours de retard)`, corps: `Votre facture ${v.numero} d'un solde de ${solde}, \xE9chue le ${ech}, reste impay\xE9e (${j} jours de retard). Merci de la r\xE9gler dans les meilleurs d\xE9lais, ou de nous indiquer la date de paiement pr\xE9vue.

${lien}

Si vous rencontrez une difficult\xE9, contactez-nous : nous pouvons convenir d'un \xE9ch\xE9ancier.` },
    ferme: { subject: `Facture ${v.numero} impay\xE9e depuis ${j} jours \u2014 r\xE8glement attendu`, corps: `Malgr\xE9 nos pr\xE9c\xE9dents messages, la facture ${v.numero} (solde ${solde}, \xE9chue le ${ech}) reste impay\xE9e depuis ${j} jours. Nous vous demandons de r\xE9gulariser cette semaine, ou de nous proposer un \xE9ch\xE9ancier \xE9crit.

${lien}

\xC0 d\xE9faut de r\xE9ponse, nous serons contraints de suspendre certains de vos services.` },
    dernier: { subject: `Dernier avis : facture ${v.numero} impay\xE9e depuis ${j} jours`, corps: `Dernier avis amiable : la facture ${v.numero} (solde ${solde}, \xE9chue le ${ech}) demeure impay\xE9e depuis ${j} jours. Sans r\xE8glement ou \xE9ch\xE9ancier convenu sous 8 jours, votre dossier pourra \xEAtre transmis au service contentieux.

${lien}

Contactez imm\xE9diatement notre Direction pour une derni\xE8re tentative de r\xE8glement amiable.` }
  };
  return { niveau, subject: T[niveau].subject, body: `Bonjour ${v.nom},

${T[niveau].corps}${premier ? "\n\n" + procedureTexte(v) : ""}${fin}` };
}
var varsWhatsapp = (v) => [v.nom, v.numero, fcfa(v.reste), dateFr(v.echeance), v.lien];
var texteWhatsapp = (v) => `Bonjour ${v.nom}, voici votre facture ${v.numero} (solde restant : ${fcfa(v.reste)}, \xE9ch\xE9ance ${dateFr(v.echeance)}). Facture, proc\xE9dure de r\xE8glement et PDF ici : ${v.lien} \u2014 SANIX AFRICA.`;
var PALIERS_RELANCE = [15, 30, 45, 60, 90];
var EMETTEUR_RELANCE = "SANIX AFRICA";
var MODELES_RELANCE = { 15: "sanix_recouvrement_j15", 30: "sanix_recouvrement_j30", 45: "sanix_recouvrement_j45", 60: "sanix_recouvrement_j60", 90: "sanix_recouvrement_j90" };
var LIBELLE_RELANCE = {
  15: "J+15 \xB7 avant le passage en lecture seule",
  30: "J+30 \xB7 avant le blocage de cr\xE9ation de documents",
  45: "J+45 \xB7 avant la suspension de licence",
  60: "J+60 \xB7 avant le recouvrement contentieux",
  90: "J+90 \xB7 dernier avis avant transmission contentieuse"
};
function logicielDe(designation) {
  const m = /—\s*([^()]+?)\s*(?:\(|$)/.exec(String(designation ?? ""));
  return m && m[1].trim() ? m[1].trim() : "";
}
var palierDu = (retard, dernier) => [...PALIERS_RELANCE].reverse().find((p) => retard >= p && p > dernier) ?? null;
var palierEnvoyable = (p, retard, dernier) => PALIERS_RELANCE.includes(p) && retard >= p && p > dernier;
var R = {
  15: {
    subject: "Facture {n} impay\xE9e \u2014 passage en lecture seule dans 15 jours",
    service: "Service Comptabilit\xE9",
    vars: (v) => [v.nom, v.numero, fcfa(v.reste)],
    corps: (b, lg) => `Nous vous rappelons que votre facture n\xB0 {n}, d'un montant de {m}, demeure impay\xE9e.

${b(`Nous vous informons que dans 15 jours, votre compte ${lg} passera en mode lecture seule`)}, conform\xE9ment \xE0 notre proc\xE9dure de recouvrement.

Afin d'\xE9viter cette restriction, nous vous invitons \xE0 r\xE9gulariser votre facture d\xE8s maintenant ou \xE0 contacter notre comptabilit\xE9 pour convenir d'un \xE9ch\xE9ancier.`
  },
  30: {
    subject: "Facture {n} impay\xE9e \u2014 blocage de la cr\xE9ation de documents dans 15 jours",
    service: "Service Recouvrement",
    vars: (v) => [v.nom, v.numero],
    corps: (b, lg) => `Malgr\xE9 nos pr\xE9c\xE9dentes relances, votre facture n\xB0 {n} reste impay\xE9e.

${b(`Nous vous informons que dans 15 jours, la cr\xE9ation de nouveaux documents dans ${lg} sera bloqu\xE9e.`)}

Pour conserver toutes les fonctionnalit\xE9s de votre logiciel, nous vous invitons \xE0 r\xE9gulariser votre situation avant cette \xE9ch\xE9ance.

Notre service comptabilit\xE9 reste \xE0 votre disposition.`
  },
  45: {
    subject: "Facture {n} impay\xE9e \u2014 suspension de licence dans 15 jours",
    service: "Service Recouvrement",
    vars: (v) => [v.nom],
    corps: (b, lg) => `Votre situation de paiement demeure irr\xE9guli\xE8re malgr\xE9 nos pr\xE9c\xE9dentes notifications.

${b(`Nous vous informons que dans 15 jours, votre licence ${lg} sera suspendue. Seules les op\xE9rations d'exportation de vos donn\xE9es resteront accessibles.`)}

Nous vous invitons \xE0 effectuer votre r\xE8glement avant cette date afin d'\xE9viter cette suspension.

Pour toute demande d'\xE9ch\xE9ancier, contactez notre service comptabilit\xE9.`
  },
  60: {
    subject: "Facture {n} impay\xE9e \u2014 transmission au contentieux possible dans 30 jours",
    service: "Direction G\xE9n\xE9rale",
    vars: (v) => [v.nom, v.numero],
    corps: (b) => `Nous constatons qu'\xE0 ce jour, votre facture n\xB0 {n} demeure impay\xE9e malgr\xE9 les diff\xE9rentes mesures de restriction appliqu\xE9es \xE0 votre compte.

${b("Nous vous informons que dans 30 jours, votre dossier pourra \xEAtre transmis au service contentieux en vue d'engager une proc\xE9dure de recouvrement, notamment une injonction de payer.")}

Nous vous invitons \xE0 r\xE9gulariser votre situation ou \xE0 prendre contact avec notre Direction Administrative et Financi\xE8re avant cette \xE9ch\xE9ance.`
  },
  90: {
    subject: "Dernier avis : facture {n} impay\xE9e \u2014 transmission au contentieux",
    service: "Direction G\xE9n\xE9rale",
    vars: (v) => [v.nom, v.numero, fcfa(v.reste)],
    corps: (b) => `Malgr\xE9 nos multiples relances et les mesures pr\xE9c\xE9demment annonc\xE9es, votre facture n\xB0 {n}, d'un montant de {m}, reste impay\xE9e.

${b("Nous vous informons que votre dossier est d\xE9sormais susceptible d'\xEAtre transmis au service contentieux pour engagement de la proc\xE9dure de recouvrement.")}

Nous vous invitons \xE0 prendre imm\xE9diatement contact avec notre Direction pour une derni\xE8re possibilit\xE9 de r\xE9gularisation amiable.`
  }
};
function messageRelance(p, v, canal) {
  const c = R[p], lg = v.logiciel?.trim() || "SANIX", wa = canal === "whatsapp";
  const gras = (s) => wa ? `*${s}*` : s;
  const fill = (s) => s.replaceAll("{n}", v.numero).replaceAll("{m}", fcfa(v.reste));
  const body = `Bonjour ${v.nom},

${fill(c.corps(gras, lg))}

Facture et proc\xE9dure de r\xE9gularisation : ${v.lien}

${EMETTEUR_RELANCE} \u2013 ${c.service}.`;
  return { subject: fill(c.subject), body, vars: [...c.vars(v), v.lien] };
}

// functions/crm-recouvrement/index.ts
var fail = (req, e) => e instanceof HttpError || e instanceof WaError || e instanceof GmailError ? json(req, { error: e.message }, e.status) : (console.error("crm-recouvrement", errMsg(e)), json(req, { error: "Erreur interne" }, 500));
var clean = (v, n = 180) => String(v ?? "").trim().slice(0, n);
var day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
async function listFactures() {
  const { data, error } = await db().from("crm_recouvrement_factures").select("*").order("date_echeance", { ascending: true }).limit(500);
  if (error) throw new Error(error.message);
  const ids = (data ?? []).map((x) => x.client_rid).filter(Boolean);
  const clients = ids.length ? await db().from("crm_records").select("rid,data").eq("entity", "clients").in("rid", [...new Set(ids)]).is("deleted_at", null) : { data: [] };
  const map = new Map((clients.data ?? []).map((x) => [x.rid, x.data]));
  return (data ?? []).map((x) => ({ ...x, client: map.get(x.client_rid) ?? {} }));
}
async function createFacture(b, op) {
  const client_rid = clean(b.client_rid, 100), numero = clean(b.numero, 80), designation = clean(b.designation, 240);
  const montant_ttc = Math.round(Number(b.montant_ttc)), date_echeance = clean(b.date_echeance, 10);
  if (!client_rid || !numero || !Number.isSafeInteger(montant_ttc) || montant_ttc <= 0 || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date_echeance)) throw new HttpError(400, "Client, num\xE9ro, montant et \xE9ch\xE9ance valides obligatoires.");
  const { data: client } = await db().from("crm_records").select("rid,data").eq("entity", "clients").eq("rid", client_rid).is("deleted_at", null).maybeSingle();
  if (!client) throw new HttpError(404, "Fiche client introuvable.");
  const phone = clean(b.whatsapp_phone || client.data?.phone, 30).replace(/\D/g, "");
  if (b.whatsapp_consent === true && !/^[0-9]{8,15}$/.test(phone)) throw new HttpError(400, "Num\xE9ro WhatsApp international valide requis pour enregistrer le consentement.");
  if (b.date_emission && b.date_emission > date_echeance) throw new HttpError(400, "La date d'\xE9mission ne peut pas \xEAtre post\xE9rieure \xE0 l'\xE9ch\xE9ance.");
  const { data, error } = await db().from("crm_recouvrement_factures").insert({
    numero,
    client_rid,
    designation,
    montant_ttc,
    date_emission: b.date_emission || day(0),
    date_echeance,
    whatsapp_consent: b.whatsapp_consent === true,
    whatsapp_phone: phone || null,
    created_by: op.user_id
  }).select("*").single();
  if (error) throw new HttpError(error.code === "23505" ? 409 : 400, error.message);
  return data;
}
async function payment(b, op) {
  const id = clean(b.facture_id, 60), montant = Math.round(Number(b.montant)), mode = clean(b.mode, 30);
  if (!id || !Number.isSafeInteger(montant) || montant <= 0 || !["especes", "mobile_money", "virement", "cheque", "autre"].includes(mode)) throw new HttpError(400, "Paiement invalide.");
  const { data, error } = await db().rpc("crm_recouvrement_enregistrer_paiement", {
    p_facture_id: id,
    p_montant: montant,
    p_date_paiement: b.date_paiement || day(0),
    p_mode: mode,
    p_reference: clean(b.reference, 100) || null,
    p_note: clean(b.note, 500) || null,
    p_user_id: op.user_id
  });
  if (error) throw new HttpError(409, error.message);
  return data;
}
var BASE_OK = /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/;
async function baseLien(b) {
  const { data: cfg } = await db().from("crm_recouvrement_config").select("lien_base").eq("id", 1).single();
  if (b && BASE_OK.test(b) && b !== cfg?.lien_base) {
    await db().from("crm_recouvrement_config").update({ lien_base: b, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", 1);
    return b;
  }
  return cfg?.lien_base || Deno.env.get("APP_URL")?.replace(/\/$/, "") || "";
}
async function chargerFacture(id) {
  const { data: f, error } = await db().from("crm_recouvrement_factures").select("*").eq("id", id).maybeSingle();
  if (error || !f) throw new HttpError(404, "Facture introuvable.");
  const { data: client } = await db().from("crm_records").select("rid,data").eq("entity", "clients").eq("rid", f.client_rid).is("deleted_at", null).maybeSingle();
  return { f, client, contact: { email: String(client?.data?.email || ""), phone: String(f.whatsapp_phone || client?.data?.phone || ""), whatsapp_consent: f.whatsapp_consent === true } };
}
async function dernierLien(fid) {
  const { data } = await db().from("crm_facture_liens").select("id,token,expire_at").eq("facture_id", fid).gt("expire_at", new Date(Date.now() + 7 * 864e5).toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data;
}
var msgVars = (f, client, url) => ({ nom: clean(client?.data?.nom || "Client", 100), numero: f.numero, reste: Number(f.montant_ttc) - Number(f.montant_regle), echeance: String(f.date_echeance), lien: url, logiciel: logicielDe(f.designation) });
async function enregistrerContacts(b, op) {
  const { f } = await chargerFacture(clean(b.facture_id, 60));
  const email = clean(b.email, 254).toLowerCase(), phone = clean(b.phone, 30).replace(/[^\d]/g, "");
  if (email && !emailValide(email)) throw new HttpError(400, "Adresse e-mail invalide.");
  if (phone && !telValide(phone)) throw new HttpError(400, "Num\xE9ro invalide : format international, 8 \xE0 15 chiffres (ex. 2250700000000).");
  if (b.whatsapp_consent === true && !phone) throw new HttpError(400, "Le consentement WhatsApp exige un num\xE9ro.");
  const patch = {};
  if (email) patch.email = email;
  if (phone) patch.phone = "+" + phone;
  if (Object.keys(patch).length) {
    const { error } = await db().rpc("crm_put", { p_entity: "clients", p_rid: f.client_rid, p_patch: patch, p_origin: "crm", p_actor: op.nom || "recouvrement", p_protect: false, p_base: null, p_client_ts: null, p_natural: false });
    if (error) throw new HttpError(409, "Fiche client non modifi\xE9e : " + error.message);
  }
  const maj = { updated_at: (/* @__PURE__ */ new Date()).toISOString() };
  if (phone) maj.whatsapp_phone = phone;
  if (typeof b.whatsapp_consent === "boolean") maj.whatsapp_consent = b.whatsapp_consent && !!phone;
  await db().from("crm_recouvrement_factures").update(maj).eq("client_rid", f.client_rid).in("statut", ["impayee", "partielle"]);
  const { contact } = await chargerFacture(f.id);
  return { ok: true, canaux: canauxDisponibles(contact) };
}
async function preparerFacture(b, op) {
  const { f, client, contact } = await chargerFacture(clean(b.facture_id, 60));
  const html = String(b.html || "");
  if (!/^<!DOCTYPE html>/i.test(html) || html.length < 1e3 || html.length > 8e5 || !html.includes(f.numero)) throw new HttpError(400, "Instantan\xE9 de facture invalide ou ne correspondant pas \xE0 la facture.");
  const base = await baseLien(clean(b.base, 120));
  if (!base) throw new HttpError(409, "Adresse publique du CRM inconnue : ouvrez le registre depuis l'adresse https du CRM.");
  const { data: last } = await db().from("crm_facture_liens").select("id,token,html,expire_at").eq("facture_id", f.id).gt("expire_at", new Date(Date.now() + 7 * 864e5).toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
  let lien = last && last.html === html ? last : null;
  if (!lien) {
    const raw = crypto.getRandomValues(new Uint8Array(24));
    const token = [...raw].map((x) => x.toString(16).padStart(2, "0")).join("");
    const { data, error } = await db().from("crm_facture_liens").insert({ facture_id: f.id, token, html, cree_par: op?.user_id ?? null }).select("id,token,expire_at").single();
    if (error) throw new Error(error.message);
    lien = data;
  }
  const url = lienFacture(base, lien.token), v = msgVars(f, client, url);
  const em = messageEmail(v, Date.now(), await premierEnvoi(f.id));
  const retard = retardJours(f.date_echeance), dernier = Number(f.dernier_palier || 0);
  const relances = PALIERS_RELANCE.map((p) => ({ palier: p, libelle: LIBELLE_RELANCE[p], envoyable: palierEnvoyable(p, retard, dernier), deja: p <= dernier, email: { subject: messageRelance(p, v, "email").subject, body: messageRelance(p, v, "email").body }, whatsapp: { texte: messageRelance(p, v, "whatsapp").body, modele: MODELES_RELANCE[p] } }));
  return { lien_id: lien.id, url, relances, palier_du: palierDu(retard, dernier), dernier_palier: dernier, niveau: em.niveau, niveau_libelle: LIBELLE_NIVEAU[em.niveau], retard: retardJours(v.echeance), canaux: canauxDisponibles(contact), contact: { email: contact.email, phone: contact.phone, consent: contact.whatsapp_consent }, email: { to: contact.email, subject: em.subject, body: em.body }, whatsapp: { to: contact.phone, texte: texteWhatsapp(v), modele: MODELE_WA_FACTURE } };
}
async function composer(factureId, canal, palier) {
  const { f, client, contact } = await chargerFacture(factureId);
  if (!["impayee", "partielle"].includes(f.statut)) throw new HttpError(409, "Cette facture n'est plus \xE0 r\xE9gler : rien \xE0 envoyer.");
  if (!canauxDisponibles(contact).includes(canal)) throw new HttpError(409, canal === "email" ? "Aucune adresse e-mail valide sur la fiche client." : "WhatsApp : num\xE9ro valide et consentement du client requis.");
  const lien = await dernierLien(f.id);
  if (!lien) throw new HttpError(409, "Aucun instantan\xE9 valide de la facture : ouvrez le registre pour le g\xE9n\xE9rer.");
  const base = await baseLien();
  if (!base) throw new HttpError(409, "Adresse publique du CRM inconnue.");
  const v = msgVars(f, client, lienFacture(base, lien.token)), dest = canal === "email" ? contact.email.trim() : normPhone(contact.phone);
  let msg;
  if (palier) {
    const retard = retardJours(f.date_echeance), dernier = Number(f.dernier_palier || 0);
    if (!palierEnvoyable(palier, retard, dernier)) throw new HttpError(409, `La relance J+${palier} n'est pas envoyable : retard de ${retard} jour(s), dernier palier trait\xE9 J+${dernier}.`);
    const r = messageRelance(palier, v, canal);
    msg = canal === "email" ? { objet: r.subject, corps: r.body, params: null, modele: null, palier } : { objet: null, corps: r.body, params: r.vars, modele: MODELES_RELANCE[palier], palier };
  } else msg = canal === "email" ? (() => {
    const m = messageEmail(v, Date.now(), true);
    return { objet: m.subject, corps: m.body, params: null, modele: null, palier: null };
  })() : { objet: null, corps: texteWhatsapp(v), params: varsWhatsapp(v), modele: MODELE_WA_FACTURE, palier: null };
  return { f, lien, dest, msg };
}
async function expedier(f, lienId, canal, dest, msg, mode, op) {
  const actor = { user_id: op?.user_id ?? null, nom: op?.nom || "Envoi automatique des factures" };
  try {
    if (canal === "email") await sendMail(await gmailDeps(), actor, { client_rid: f.client_rid, to: dest, subject: msg.objet || "", body: msg.corps, from_name: "SANIX AFRICA", relance_jours: 7 });
    else {
      const last = await deps.store.lastInboundAt(dest);
      if (op?.user_id && last && Date.now() - Date.parse(last) < FENETRE_MS) await sendText(deps, { user_id: op.user_id, nom: actor.nom }, { client_rid: f.client_rid, to: dest, text: msg.corps });
      else await sendTemplate(deps, actor, { client_rid: f.client_rid, to: dest, template: msg.modele || MODELE_WA_FACTURE, lang: "fr", params: msg.params || [], preview: msg.corps, consent: true });
    }
  } catch (e) {
    await db().from("crm_facture_envois").insert({ facture_id: f.id, lien_id: lienId, canal, mode, destinataire: dest, statut: "echec", erreur: errMsg(e).slice(0, 300), envoye_par: op?.user_id ?? null, palier: msg.palier });
    throw e;
  }
  await db().from("crm_facture_envois").insert({ facture_id: f.id, lien_id: lienId, canal, mode, destinataire: dest, statut: "envoye", envoye_par: op?.user_id ?? null, palier: msg.palier });
  return { ok: true, canal, destinataire: dest };
}
var prochaine = (p) => p === 90 ? null : day(p === 60 ? 30 : 15);
async function envoyerMessage(f, lienId, canal, dest, msg, mode, op) {
  let rid = null;
  if (msg.palier) {
    const { data, error } = await db().rpc("crm_recouvrement_reserver_relance", { p_facture_id: f.id, p_palier: msg.palier, p_modele: msg.modele || MODELES_RELANCE[msg.palier], p_user_id: op?.user_id ?? null });
    if (error) throw new HttpError(409, error.message);
    rid = data;
  }
  try {
    const r = await expedier(f, lienId, canal, dest, msg, mode, op);
    if (rid) await terminerPalier(f, msg.palier, rid, canal, msg.corps, op);
    return r;
  } catch (e) {
    if (rid) await db().from("crm_recouvrement_relances").update({ statut: "echec", erreur: errMsg(e).slice(0, 300), contenu: msg.corps }).eq("id", rid);
    throw e;
  }
}
async function terminerPalier(f, palier, rid, canal, corps, op) {
  const next = prochaine(palier);
  await db().from("crm_recouvrement_relances").update({ canal, contenu: corps, statut: "envoye", date_prochaine_etape: next, envoye_par: op?.user_id || null, sent_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", rid);
  await db().from("crm_recouvrement_factures").update({ dernier_palier: palier, prochaine_relance_at: next ? (/* @__PURE__ */ new Date(next + "T09:00:00Z")).toISOString() : null, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", f.id);
}
async function envoyerFacture(factureId, canal, mode, op, palier) {
  const c = await composer(factureId, canal, palier);
  return envoyerMessage(c.f, c.lien.id, canal, c.dest, c.msg, mode, op);
}
async function consignerManuel(factureId, canal, palier, op) {
  const c = await composer(factureId, canal, palier);
  let rid = null;
  if (c.msg.palier) {
    const { data, error } = await db().rpc("crm_recouvrement_reserver_relance", { p_facture_id: c.f.id, p_palier: c.msg.palier, p_modele: c.msg.modele || MODELES_RELANCE[c.msg.palier], p_user_id: op.user_id });
    if (error) throw new HttpError(409, error.message);
    rid = data;
  }
  await db().from("crm_facture_envois").insert({ facture_id: c.f.id, lien_id: c.lien.id, canal, mode: "manuel", destinataire: c.dest, statut: "envoye", envoye_par: op.user_id, palier: c.msg.palier });
  if (rid) await terminerPalier(c.f, c.msg.palier, rid, "manuel", c.msg.corps, op);
}
async function mettreEnFile(factureId, canal, palier) {
  const c = await composer(factureId, canal, palier);
  const { error } = await db().from("crm_facture_file").insert({ facture_id: c.f.id, lien_id: c.lien.id, canal, destinataire: c.dest, objet: c.msg.objet, corps: c.msg.corps, params: c.msg.params, reste: Number(c.f.montant_ttc) - Number(c.f.montant_regle), type_message: palier ? "relance" : "facture", palier: palier || null, modele: c.msg.modele });
  if (error && error.code !== "23505") throw new Error(error.message);
}
async function envoyerDeLaFile(id, op) {
  const { data: q } = await db().from("crm_facture_file").select("*").eq("id", id).maybeSingle();
  if (!q) throw new HttpError(404, "Message introuvable.");
  if (q.statut !== "a_valider") throw new HttpError(409, "Ce message n'est plus en attente.");
  const { f } = await chargerFacture(q.facture_id);
  const maj = (patch) => db().from("crm_facture_file").update({ ...patch, decide_par: op.user_id, decide_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", id);
  const perime = !["impayee", "partielle"].includes(f.statut) || Number(f.montant_ttc) - Number(f.montant_regle) !== Number(q.reste) || q.palier && !palierEnvoyable(q.palier, retardJours(f.date_echeance), Number(f.dernier_palier || 0));
  if (perime) {
    await maj({ statut: "periime" });
    throw new HttpError(409, "La facture a chang\xE9 depuis la pr\xE9paration du message (paiement, statut ou relance d\xE9j\xE0 envoy\xE9e) : message annul\xE9, un nouveau sera pr\xE9par\xE9.");
  }
  try {
    const r = await envoyerMessage(f, q.lien_id, q.canal, q.destinataire, { objet: q.objet, corps: q.corps, params: q.params, modele: q.modele, palier: q.palier }, "automatique", op);
    await maj({ statut: "envoye", erreur: null });
    return r;
  } catch (e) {
    await db().from("crm_facture_file").update({ erreur: errMsg(e).slice(0, 300) }).eq("id", id);
    throw e;
  }
}
async function relancesAuto(canalCfg, validation) {
  let envoyees = 0, ignorees = 0, erreurs = 0, preparees = 0;
  for (const f of await listFactures()) {
    if (!["impayee", "partielle"].includes(f.statut) || Number(f.montant_regle) >= Number(f.montant_ttc)) continue;
    const palier = palierDu(retardJours(f.date_echeance), Number(f.dernier_palier || 0));
    if (!palier) continue;
    try {
      const { count } = await db().from("crm_facture_file").select("id", { count: "exact", head: true }).eq("facture_id", f.id).eq("palier", palier).in("statut", ["a_valider", "rejete", "envoye"]);
      if ((count ?? 0) > 0) {
        ignorees++;
        continue;
      }
      const { contact } = await chargerFacture(f.id);
      const canal = canalAuto(canalCfg, contact);
      if (!canal) {
        ignorees++;
        continue;
      }
      if (validation) {
        await mettreEnFile(f.id, canal, palier);
        preparees++;
      } else {
        await envoyerFacture(f.id, canal, "automatique", null, palier);
        envoyees++;
      }
    } catch (e) {
      erreurs++;
      console.error("relance auto", f.id, errMsg(e));
    }
  }
  return { envoyees, ignorees, erreurs, preparees };
}
async function envoiAutoFactures(canalCfg, validation) {
  let envoyees = 0, ignorees = 0, erreurs = 0, preparees = 0;
  const { data } = await db().rpc("crm_facture_a_envoyer", { p_n: 10 });
  for (const r of data ?? []) {
    try {
      const { contact } = await chargerFacture(r.facture_id);
      const canal = canalAuto(canalCfg, contact);
      if (!canal) {
        ignorees++;
        continue;
      }
      if (validation) {
        await mettreEnFile(r.facture_id, canal);
        preparees++;
      } else {
        await envoyerFacture(r.facture_id, canal, "automatique", null);
        envoyees++;
      }
    } catch (e) {
      erreurs++;
      console.error("envoi facture auto", r.facture_id, errMsg(e));
    }
  }
  return { factures_a_valider: preparees, factures_envoyees: envoyees, factures_ignorees: ignorees, factures_erreurs: erreurs };
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "M\xE9thode non autoris\xE9e" }, 405);
  try {
    const b = await req.json().catch(() => ({})), action = String(b.action || "");
    if (action === "facture_publique") {
      const { data, error } = await db().rpc("crm_facture_lien_lire", { p_token: clean(b.token, 60) });
      if (error) throw new Error(error.message);
      if (!data) throw new HttpError(404, "Lien invalide ou expir\xE9.");
      return json(req, data);
    }
    if (action === "run_due") {
      const expected = await cronSecret();
      if (!expected || !safeEqual(req.headers.get("x-cron-secret") || "", expected)) throw new HttpError(401, "Secret planificateur invalide.");
      const { data: cfg } = await db().from("crm_recouvrement_config").select("actif,mode_envoi,heure_envoi,facture_auto,facture_canal,facture_validation").eq("id", 1).single();
      const h = (/* @__PURE__ */ new Date()).getUTCHours(), debut = Number(cfg?.heure_envoi || 9);
      if (h < debut || h >= debut + 8) return json(req, { ok: true, statut: "hors_horaire", sent: 0, skipped: 0, errors: 0 });
      const auto = cfg?.facture_auto === true ? await envoiAutoFactures(cfg.facture_canal || "email", cfg.facture_validation !== false) : { factures_a_valider: 0, factures_envoyees: 0, factures_ignorees: 0, factures_erreurs: 0 };
      if (!cfg?.actif || cfg.mode_envoi !== "automatique") return json(req, { ok: true, statut: "pause", sent: 0, skipped: 0, errors: 0, ...auto });
      const rel = await relancesAuto(cfg.facture_canal || "email", cfg.facture_validation !== false);
      const sent = rel.envoyees, skipped = rel.ignorees, errors = rel.erreurs;
      return json(req, { ok: true, sent, skipped, errors, relances_a_valider: rel.preparees, ...auto });
    }
    const op = await requireOperator(req);
    if (!["direction", "admin"].includes(op.role)) throw new HttpError(403, "Acc\xE8s au recouvrement r\xE9serv\xE9 \xE0 la Direction et \xE0 l administration.");
    if (action === "config") {
      const patch = {};
      if (typeof b.actif === "boolean") patch.actif = b.actif;
      if (["validation", "automatique"].includes(String(b.mode_envoi))) patch.mode_envoi = b.mode_envoi;
      if (["email", "whatsapp", "email_puis_whatsapp"].includes(String(b.facture_canal))) patch.facture_canal = b.facture_canal;
      if (typeof b.facture_validation === "boolean") patch.facture_validation = b.facture_validation;
      if (typeof b.facture_auto === "boolean") {
        if (b.facture_auto && !await baseLien(clean(b.base, 120))) throw new HttpError(409, "Adresse publique du CRM inconnue : activez depuis l'adresse https du CRM.");
        patch.facture_auto = b.facture_auto;
      }
      if (b.update === true) {
        const { data: data2, error: error2 } = await db().from("crm_recouvrement_config").update({ ...patch, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", 1).select("*").single();
        if (error2) throw new Error(error2.message);
        return json(req, { config: data2 });
      }
      const { data, error } = await db().from("crm_recouvrement_config").select("*").eq("id", 1).single();
      if (error) throw new Error(error.message);
      return json(req, { config: data });
    }
    if (action === "list") {
      const factures = await listFactures();
      const ids = factures.map((x) => x.id);
      const [lk, ev] = ids.length ? await Promise.all([db().from("crm_facture_liens").select("facture_id").in("facture_id", ids).gt("expire_at", new Date(Date.now() + 7 * 864e5).toISOString()), db().from("crm_facture_envois").select("facture_id,canal,mode,statut,created_at").in("facture_id", ids).order("created_at", { ascending: false }).limit(500)]) : [{ data: [] }, { data: [] }];
      const avecLien = new Set((lk.data ?? []).map((x) => x.facture_id));
      const dernier = /* @__PURE__ */ new Map();
      for (const e of ev.data ?? []) if (!dernier.has(e.facture_id)) dernier.set(e.facture_id, e);
      for (const x of factures) {
        x.a_lien = avecLien.has(x.id);
        x.dernier_envoi = dernier.get(x.id) ?? null;
      }
      const { data: file } = await db().from("crm_facture_file").select("id,facture_id,canal,destinataire,objet,corps,reste,erreur,created_at,type_message,palier").eq("statut", "a_valider").order("created_at", { ascending: true }).limit(100);
      const { data: rows, error } = await db().from("crm_records").select("rid,data").eq("entity", "clients").is("deleted_at", null).order("updated_at", { ascending: false }).limit(1500);
      if (error) throw new Error(error.message);
      const clients = (rows ?? []).map((x) => ({ rid: x.rid, nom: String(x.data?.nom || ""), phone: String(x.data?.phone || ""), email: String(x.data?.email || "") })).filter((x) => x.nom);
      return json(req, { factures, clients, file: file ?? [] });
    }
    if (action === "contact_save") return json(req, await enregistrerContacts(b, op));
    if (action === "invoice_manual_log") {
      if (!["email", "whatsapp"].includes(String(b.canal))) throw new HttpError(400, "Canal inconnu.");
      await consignerManuel(clean(b.facture_id, 60), b.canal, Number(b.palier) || null, op);
      return json(req, { ok: true });
    }
    if (action === "queue_send") return json(req, await envoyerDeLaFile(clean(b.id, 60), op));
    if (action === "queue_reject") {
      const { error } = await db().from("crm_facture_file").update({ statut: "rejete", decide_par: op.user_id, decide_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", clean(b.id, 60)).eq("statut", "a_valider");
      if (error) throw new Error(error.message);
      return json(req, { ok: true });
    }
    if (action === "invoice_prepare") return json(req, await preparerFacture(b, op));
    if (action === "invoice_send") {
      if (!["email", "whatsapp"].includes(String(b.canal))) throw new HttpError(400, "Canal inconnu.");
      return json(req, await envoyerFacture(clean(b.facture_id, 60), b.canal, "manuel", op, Number(b.palier) || null));
    }
    if (action === "create") return json(req, { facture: await createFacture(b, op) });
    if (action === "payment") return json(req, { facture: await payment(b, op) });
    if (action === "send_stage") return json(req, await envoyerFacture(clean(b.facture_id, 60), "whatsapp", "manuel", op, Number(b.palier)));
    throw new HttpError(400, "Action inconnue.");
  } catch (e) {
    return fail(req, e);
  }
});
