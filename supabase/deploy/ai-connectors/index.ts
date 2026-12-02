// functions/_shared/core.ts
import { createClient } from "npm:@supabase/supabase-js@2.110.0";

// functions/_shared/sensible.ts
var INVISIBLE = /[\u200B-\u200F\u2028-\u202F\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB\u00AD\u034F\u061C\u180E\u{E0001}\u{E0020}-\u{E007F}]/gu;
var stripInvisibleUnicode = (text) => String(text ?? "").replace(INVISIBLE, "");

// functions/_shared/core.ts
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
async function audit(row) {
  const { error } = await db().from("ai_actions").insert({ ...row, payload: row.payload ?? {} });
  if (error) console.error("audit", error.message);
}
function errMsg(e) {
  return e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String(e.message) : String(e);
}

// functions/_shared/agenda.ts
var SCOPE_AGENDA_EVENTS = "https://www.googleapis.com/auth/calendar.events";
var SCOPE_AGENDA_FREEBUSY = "https://www.googleapis.com/auth/calendar.freebusy";
var SCOPES_AGENDA = SCOPE_AGENDA_EVENTS + " " + SCOPE_AGENDA_FREEBUSY;
var agendaAutorise = (scopes) => String(scopes ?? "").includes(SCOPE_AGENDA_EVENTS) && String(scopes ?? "").includes(SCOPE_AGENDA_FREEBUSY);
var AgendaError = class extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
var hdr = (token) => ({ Authorization: "Bearer " + token, "Content-Type": "application/json" });
var idEvenement = (demandeId) => "sx" + String(demandeId).replace(/[^0-9a-f]/gi, "").toLowerCase().slice(0, 40);
function corpsEvenement(d) {
  return {
    id: idEvenement(d.id),
    summary: String(d.titre).slice(0, 120),
    description: [String(d.description ?? "").slice(0, 500), "Cr\xE9\xE9 par SANIX AI sur confirmation de la direction."].filter(Boolean).join("\n\n"),
    start: { dateTime: new Date(d.debut).toISOString(), timeZone: "Africa/Abidjan" },
    end: { dateTime: new Date(d.fin).toISOString(), timeZone: "Africa/Abidjan" },
    ...d.invite_email ? { attendees: [{ email: d.invite_email }] } : {},
    reminders: { useDefault: true }
  };
}
async function creerEvenement(f2, token, d) {
  const body = corpsEvenement(d);
  const r = await f2("https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=" + (d.invite_email ? "all" : "none"), { method: "POST", headers: hdr(token), body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 409) return { id: body.id, lien: null, deja: true };
  if (!r.ok) throw new AgendaError(r.status === 403 || r.status === 401 ? 409 : 502, r.status === 403 || r.status === 401 ? "Droit Agenda non accord\xE9 : reconnectez Google avec l'Agenda" : "Cr\xE9ation refus\xE9e par Google Agenda (" + r.status + ")");
  return { id: String(j.id ?? body.id), lien: typeof j.htmlLink === "string" ? j.htmlLink : null, deja: false };
}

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
function fromB64url(s) {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - t.length % 4) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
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
  const base2 = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!base2) return "";
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(base2 + ":crm-gmail-token-key")));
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

// functions/_shared/alertes.ts
var TELEGRAM_TOKEN_RE = /^\d{6,12}:[A-Za-z0-9_-]{30,}$/;
var TELEGRAM_CHAT_RE = /^-?\d{5,20}$/;
var SLACK_URL_RE = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/;
var AlerteError = class extends Error {
  constructor(message) {
    super(message);
  }
};
function formaterAlerte(texte, appUrl2) {
  const t = String(texte ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 3500);
  const lien = /^https:\/\//.test(appUrl2) ? "\n\n\u2192 " + appUrl2.replace(/\/$/, "") : "";
  return t + lien;
}
var sansSecret = (m, secrets) => secrets.filter(Boolean).reduce((s, x) => s.split(x).join("[secret]"), m).slice(0, 160);
async function envoyerTelegram(f2, c, texte) {
  if (!TELEGRAM_TOKEN_RE.test(c.token) || !TELEGRAM_CHAT_RE.test(c.chatId)) throw new AlerteError("Telegram : jeton ou identifiant de conversation au format invalide");
  let r;
  try {
    r = await f2(`https://api.telegram.org/bot${c.token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: c.chatId, text: texte, disable_web_page_preview: true }), signal: AbortSignal.timeout?.(15e3) });
  } catch (e) {
    throw new AlerteError("Telegram injoignable : " + sansSecret(String(e?.message ?? e), [c.token]));
  }
  const txt = await r.text();
  let j = {};
  try {
    j = JSON.parse(txt);
  } catch {
  }
  if (!r.ok || j?.ok !== true) throw new AlerteError("Telegram a refus\xE9 l'envoi : " + sansSecret(String(j?.description ?? r.status), [c.token]));
}
async function envoyerSlack(f2, url, texte) {
  if (!SLACK_URL_RE.test(url)) throw new AlerteError("Slack : l'URL doit \xEAtre un webhook entrant https://hooks.slack.com/services/\u2026");
  let r;
  try {
    r = await f2(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: texte }), signal: AbortSignal.timeout?.(15e3) });
  } catch (e) {
    throw new AlerteError("Slack injoignable : " + sansSecret(String(e?.message ?? e), [url]));
  }
  const txt = (await r.text()).trim();
  if (!r.ok || txt !== "ok") throw new AlerteError("Slack a refus\xE9 l'envoi : " + sansSecret(txt || String(r.status), [url]));
}

// functions/_shared/firecrawl.ts
function validatePublicWebUrl(raw) {
  if (typeof raw !== "string" || raw.length > 2048) throw new Error("URL invalide ou trop longue");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("URL non valide");
  }
  if (url.protocol !== "https:") throw new Error("Seules les URL HTTPS sont autoris\xE9es");
  if (url.username || url.password) throw new Error("Les identifiants int\xE9gr\xE9s dans l'URL sont interdits");
  if (url.port && url.port !== "443") throw new Error("Port non standard interdit");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "metadata.google.internal" || host.endsWith(".internal") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
    throw new Error("H\xF4te local ou adresse IP interdits");
  }
  url.hash = "";
  return url;
}

// functions/_shared/mcp.ts
var McpError = class extends Error {
  constructor(message) {
    super(message);
  }
};
var MAX_SORTIE = 4e3;
function validerUrlMcp(raw) {
  return validatePublicWebUrl(raw).toString();
}
function nettoyerSortie(s, max = MAX_SORTIE) {
  return stripInvisibleUnicode(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}
function lireReponseRpc(contentType, corps, id) {
  const brut = corps.trim();
  if (!brut) return null;
  if (!/text\/event-stream/i.test(contentType ?? "") && !brut.startsWith("event:") && !brut.startsWith("data:")) {
    try {
      const j = JSON.parse(brut);
      return Array.isArray(j) ? j.find((m) => m?.id === id) ?? null : j;
    } catch {
      return null;
    }
  }
  for (const bloc of brut.split(/\n\n+/)) {
    const data = bloc.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
    if (!data) continue;
    try {
      const j = JSON.parse(data);
      if (j?.id === id) return j;
    } catch {
    }
  }
  return null;
}
async function rpc(f2, url, h, body, attendu) {
  const r = await f2(url, { method: "POST", headers: h, body: JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout?.(2e4) });
  if (r.status >= 300 && r.status < 400) throw new McpError("Redirection refus\xE9e par la passerelle");
  const corps = await r.text();
  if (!r.ok && attendu !== void 0) throw new McpError("Serveur MCP : HTTP " + r.status);
  return { r, msg: attendu !== void 0 ? lireReponseRpc(r.headers.get("content-type"), corps, attendu) : null };
}
async function ouvrir(f2, url, token) {
  const h = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...token ? { Authorization: "Bearer " + token } : {} };
  const init = await rpc(f2, url, h, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "sanix-crm", version: "1" } } }, 1);
  if (init.msg?.error) throw new McpError("Initialisation refus\xE9e : " + nettoyerSortie(init.msg.error.message, 120));
  const sid = init.r.headers.get("mcp-session-id");
  if (sid) h["Mcp-Session-Id"] = sid.slice(0, 200);
  await rpc(f2, url, h, { jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => {
  });
  return h;
}
async function decouvrirOutilsMcp(f2, o) {
  const url = validerUrlMcp(o.url), h = await ouvrir(f2, url, o.token ?? null);
  const { msg } = await rpc(f2, url, h, { jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }, 3);
  const liste = Array.isArray(msg?.result?.tools) ? msg.result.tools : [];
  return liste.slice(0, 50).map((t) => ({ nom: String(t?.name ?? "").slice(0, 60), description: nettoyerSortie(t?.description, 160), lecture_seule: typeof t?.annotations?.readOnlyHint === "boolean" ? t.annotations.readOnlyHint : null })).filter((t) => /^[A-Za-z0-9_.-]{1,60}$/.test(t.nom));
}

// functions/_shared/sms_at.ts
function lireSmsEntrant(raw) {
  const p = new URLSearchParams(raw), from = p.get("from") ?? "", text = p.get("text") ?? "";
  return from && /^\+?\d{8,15}$/.test(from) && text ? { from, text: text.slice(0, 1e3), id: (p.get("id") ?? "").slice(0, 80) } : null;
}

// functions/_shared/cinetpay.ts
var CinetPayError = class extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
var MONTANT_MIN = 100;
var MONTANT_MAX = 5e6;
var montantValide = (n) => typeof n === "number" && Number.isInteger(n) && n >= MONTANT_MIN && n <= MONTANT_MAX && n % 5 === 0;
var TX_RE = /^SX[a-z0-9]{6,30}$/;
function nouvelleTransaction(now = Date.now(), rnd = () => Math.random()) {
  return "SX" + now.toString(36) + Array.from({ length: 6 }, () => Math.floor(rnd() * 36).toString(36)).join("");
}
var API = "https://api-checkout.cinetpay.com/v2";
var post = async (f2, url, body) => {
  const r = await f2(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout?.(2e4) });
  const txt = await r.text();
  let j = {};
  try {
    j = JSON.parse(txt);
  } catch {
  }
  return { ok: r.ok, status: r.status, j };
};
function corpsInitialisation(c, i) {
  if (!TX_RE.test(i.transaction_id)) throw new CinetPayError(400, "Identifiant de transaction invalide");
  if (!montantValide(i.montant)) throw new CinetPayError(400, `Montant invalide : entier en FCFA, ${MONTANT_MIN} \xE0 ${MONTANT_MAX}, multiple de 5`);
  return {
    apikey: c.apikey,
    site_id: c.siteId,
    transaction_id: i.transaction_id,
    amount: i.montant,
    currency: "XOF",
    description: String(i.objet).replace(/[^\p{L}\p{N} ,.'’()-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120),
    notify_url: c.notifyUrl,
    return_url: c.returnUrl,
    channels: "ALL",
    lang: "fr",
    customer_name: (i.nom || "Client SANIX").slice(0, 60)
  };
}
async function initierPaiement(f2, c, i) {
  const { status, j } = await post(f2, API + "/payment", corpsInitialisation(c, i));
  const lien = j?.data?.payment_url;
  if (String(j?.code) !== "201" || typeof lien !== "string" || !/^https:\/\//i.test(lien)) throw new CinetPayError(status >= 400 ? 502 : 422, "CinetPay a refus\xE9 la cr\xE9ation du lien : " + String(j?.message ?? j?.description ?? status).slice(0, 160));
  return { lien, token: String(j.data.payment_token ?? "") };
}
function lireVerification(j) {
  const d = j?.data ?? {}, s = String(d.status ?? "").toUpperCase(), code = String(j?.code ?? "");
  const statut = s === "ACCEPTED" ? "accepte" : s === "REFUSED" || code === "600" ? "refuse" : s === "WAITING_FOR_CUSTOMER" || s === "PENDING" || code === "662" ? "attente" : "inconnu";
  const montant = Number(d.amount), brut = typeof d.payment_date === "string" ? d.payment_date.trim().replace(" ", "T") : "";
  const iso = brut ? /* @__PURE__ */ new Date(brut + (/[zZ]|[+-]\d\d:?\d\d$/.test(brut) ? "" : "Z")) : null;
  return { statut, montant: Number.isFinite(montant) ? montant : null, devise: typeof d.currency === "string" ? d.currency : null, methode: typeof d.payment_method === "string" ? d.payment_method : null, paye_at: iso && !Number.isNaN(iso.getTime()) ? iso.toISOString() : null };
}
async function verifierPaiement(f2, c, tx) {
  if (!TX_RE.test(tx)) throw new CinetPayError(400, "Identifiant de transaction invalide");
  const { j } = await post(f2, API + "/payment/check", { apikey: c.apikey, site_id: c.siteId, transaction_id: tx });
  return lireVerification(j);
}

// functions/ai-connectors/index.ts
var env2 = (n) => Deno.env.get(n) ?? "";
var base = () => env2("SUPABASE_URL").replace(/\/$/, "");
var cinetCfg = () => env2("CINETPAY_API_KEY") && env2("CINETPAY_SITE_ID") ? { apikey: env2("CINETPAY_API_KEY"), siteId: env2("CINETPAY_SITE_ID"), notifyUrl: base() + "/functions/v1/ai-connectors", returnUrl: (env2("APP_URL") || "https://crm-sanix.vercel.app").replace(/\/$/, "") + "/" } : null;
var f = (u, i) => fetch(u, i);
async function majPaiement(cfg, tx) {
  const v = await verifierPaiement(f, cfg, tx);
  if (v.statut === "inconnu") return { ok: false, statut: "inconnu" };
  const { data, error } = await db().rpc("ai_paiement_maj", { p_tx: tx, p_statut: v.statut, p_montant: v.montant, p_devise: v.devise, p_methode: v.methode, p_paye_at: v.paye_at });
  if (error) throw new Error(error.message);
  return data;
}
async function webhook(raw) {
  try {
    let tx = "";
    try {
      tx = String(JSON.parse(raw).cpm_trans_id ?? "");
    } catch {
      tx = new URLSearchParams(raw).get("cpm_trans_id") ?? "";
    }
    const cfg = cinetCfg();
    if (cfg && TX_RE.test(tx)) {
      const { data: attendu } = await db().rpc("ai_paiement_existe", { p_tx: tx });
      if (attendu === true) await majPaiement(cfg, tx);
    }
  } catch (e) {
    await audit({ agent: "connecteur", action: "paiement_webhook_erreur", ok: false, payload: { e: errMsg(e).slice(0, 200) } }).catch(() => {
    });
  }
  return new Response("OK", { status: 200 });
}
async function etat() {
  const acc = await store.getAccount();
  const agenda = { pret: !!acc && acc.status === "connecte" && agendaAutorise(acc.scopes), manque: !acc || acc.status !== "connecte" ? ["Connecter Gmail"] : !agendaAutorise(acc.scopes) ? ["Reconnecter Google avec l'Agenda"] : [] };
  const manque = ["CINETPAY_API_KEY", "CINETPAY_SITE_ID"].filter((n) => !env2(n));
  const mm = { pret: manque.length === 0, manque, notify_url: base() + "/functions/v1/ai-connectors" };
  const tg = { manque: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"].filter((n) => !env2(n)) }, sl = { manque: ["SLACK_WEBHOOK_URL"].filter((n) => !env2(n)) };
  const sm = { manque: ["AT_USERNAME", "AT_API_KEY", "AT_CALLBACK_TOKEN"].filter((n) => !env2(n)), rappel_url: base() + "/functions/v1/ai-connectors?token=<AT_CALLBACK_TOKEN>" };
  const { data: serveurs } = await db().rpc("ai_mcp_serveurs_liste"), nbMcp = Array.isArray(serveurs) ? serveurs.length : 0;
  const prets = { alertes_telegram: tg.manque.length === 0, alertes_slack: sl.manque.length === 0, sms: sm.manque.length === 0, mcp_generique: nbMcp > 0 };
  const sync = {};
  await Promise.all(Object.entries(prets).map(async ([code, pret]) => {
    const { data } = await db().rpc("ai_connector_sync_statut", { p_code: code, p_pret: pret });
    sync[code] = data ?? null;
  }));
  const [a, m] = await Promise.all([db().rpc("ai_connector_sync_statut", { p_code: "google_calendar", p_pret: agenda.pret }), db().rpc("ai_connector_sync_statut", { p_code: "mobile_money", p_pret: mm.pret })]);
  return {
    google_calendar: { ...agenda, statut: a.data ?? null },
    mobile_money: { ...mm, statut: m.data ?? null },
    alertes_telegram: { pret: prets.alertes_telegram, manque: tg.manque, statut: sync.alertes_telegram },
    alertes_slack: { pret: prets.alertes_slack, manque: sl.manque, statut: sync.alertes_slack },
    sms: { pret: prets.sms, manque: sm.manque, rappel_url: sm.rappel_url, statut: sync.sms },
    mcp_generique: { pret: prets.mcp_generique, manque: nbMcp ? [] : ["D\xE9clarer un serveur MCP"], statut: sync.mcp_generique }
  };
}
async function executer(demandeId) {
  const { data: d, error } = await db().rpc("ai_connector_demande_prendre", { p_id: demandeId });
  if (error) throw new HttpError(409, error.message.replace(/^.*?:\s*/, ""));
  const dem = d;
  try {
    let resultat;
    if (dem.connecteur === "google_calendar") {
      const { token } = await accessToken(await gmailDeps());
      const e = await creerEvenement(f, token, { id: dem.id, titre: dem.payload.titre, debut: dem.payload.debut, fin: dem.payload.fin, description: dem.payload.description, invite_email: dem.payload.invite_email });
      resultat = { evenement: e.id, lien: e.lien, deja: e.deja };
    } else if (dem.connecteur === "mobile_money") {
      const cfg = cinetCfg();
      if (!cfg) throw new HttpError(503, "Mobile Money non configur\xE9 (secrets CinetPay absents)");
      const tx = nouvelleTransaction();
      const p = await initierPaiement(f, cfg, { transaction_id: tx, montant: Number(dem.payload.montant), objet: String(dem.payload.objet) });
      const { error: pe } = await db().rpc("ai_paiement_creer", { p_demande: dem.id, p_tx: tx, p_lien: p.lien, p_montant: Number(dem.payload.montant), p_objet: String(dem.payload.objet), p_client_rid: dem.payload.client_rid ?? null, p_prospect: dem.payload.prospect_id ?? null });
      if (pe) throw new Error(pe.message);
      resultat = { transaction_id: tx, lien: p.lien, montant: Number(dem.payload.montant) };
    } else throw new HttpError(400, "Connecteur sans ex\xE9cution");
    await db().rpc("ai_connector_demande_resultat", { p_id: dem.id, p_ok: true, p_resultat: resultat });
    return { ok: true, ...resultat };
  } catch (e) {
    const msg = e instanceof HttpError || e instanceof GmailError || e instanceof AgendaError || e instanceof CinetPayError ? e.message : "Erreur d'ex\xE9cution";
    await db().rpc("ai_connector_demande_resultat", { p_id: dem.id, p_ok: false, p_resultat: { erreur: msg } }).catch(() => {
    });
    if (!(e instanceof HttpError || e instanceof GmailError || e instanceof AgendaError || e instanceof CinetPayError)) console.error("ai-connectors", errMsg(e));
    throw e instanceof HttpError ? e : new HttpError(e instanceof GmailError || e instanceof AgendaError || e instanceof CinetPayError ? 502 : 500, msg);
  }
}
var appUrl = () => (env2("APP_URL") || "https://crm-sanix.vercel.app").replace(/\/$/, "");
async function pousser(canal, texte) {
  if (canal === "telegram") return await envoyerTelegram(f, { token: env2("TELEGRAM_BOT_TOKEN"), chatId: env2("TELEGRAM_CHAT_ID") }, texte);
  if (canal === "slack") return await envoyerSlack(f, env2("SLACK_WEBHOOK_URL"), texte);
  throw new AlerteError("Canal inconnu");
}
async function flushAlertes() {
  const { data, error } = await db().rpc("ai_alertes_reserver", { p_n: 10 });
  if (error) throw new Error(error.message);
  let envoyees = 0, echecs = 0;
  for (const a of data ?? []) {
    try {
      await pousser(a.canal, formaterAlerte(a.texte, appUrl()));
      await db().rpc("ai_alerte_resultat", { p_id: a.id, p_ok: true });
      envoyees++;
    } catch (e) {
      echecs++;
      await db().rpc("ai_alerte_resultat", { p_id: a.id, p_ok: false, p_detail: e instanceof AlerteError ? e.message : "Envoi impossible" });
    }
  }
  return { envoyees, echecs };
}
async function testAlerte() {
  const { data } = await db().from("ai_connectors").select("code, statut").in("code", ["alertes_telegram", "alertes_slack"]);
  const out = {};
  for (const c of data ?? []) {
    const canal = c.code.slice(8);
    if (c.statut !== "actif") {
      out[canal] = "non activ\xE9";
      continue;
    }
    try {
      await pousser(canal, formaterAlerte("\u2705 Test des alertes SANIX : si vous lisez ce message, le canal fonctionne.", appUrl()));
      out[canal] = "envoy\xE9";
    } catch (e) {
      out[canal] = e instanceof AlerteError ? e.message : "\xE9chec";
    }
  }
  return out;
}
async function smsEntrant(req, raw) {
  const attendu = env2("AT_CALLBACK_TOKEN"), recu = new URL(req.url).searchParams.get("token") ?? "";
  if (!attendu || !safeEqual(recu, attendu)) return new Response("Non autoris\xE9", { status: 401 });
  const m = lireSmsEntrant(raw);
  if (m) {
    const { error } = await db().rpc("ai_sms_entrant", { p_phone: m.from, p_texte: m.text, p_ext_id: m.id });
    if (error) console.error("ai-connectors sms", error.message);
  }
  return new Response("OK", { status: 200 });
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "M\xE9thode non autoris\xE9e" }, 405);
  try {
    const raw = await req.text();
    if (raw.length > 2e4) throw new HttpError(413, "Requ\xEAte trop volumineuse");
    if (raw.includes("cpm_trans_id")) return await webhook(raw);
    if (new URL(req.url).searchParams.has("token") && /(^|&)from=/.test(raw)) return await smsEntrant(req, raw);
    const cronOk = !!req.headers.get("x-cron-secret") && safeEqual(req.headers.get("x-cron-secret") ?? "", await cronSecret());
    if (cronOk) {
      const b = (() => {
        try {
          return JSON.parse(raw);
        } catch {
          return {};
        }
      })();
      if (b.action === "flush_alertes") return json(req, { ok: true, ...await flushAlertes() }, 200);
      throw new HttpError(400, "Action inconnue");
    }
    const op = await requireOperator(req);
    if (op.role !== "direction" && op.role !== "admin") throw new HttpError(403, "R\xE9serv\xE9 \xE0 la direction");
    const body = (() => {
      try {
        return JSON.parse(raw);
      } catch {
        return {};
      }
    })();
    const action = String(body.action ?? "");
    if (action === "status") return json(req, await etat(), 200);
    if (action === "flush_alertes") return json(req, { ok: true, ...await flushAlertes() }, 200);
    if (action === "alerte_test") return json(req, await testAlerte(), 200);
    if (action === "mcp_decouvrir") {
      const code = String(body.code ?? "");
      const { data: liste } = await db().rpc("ai_mcp_serveurs_liste");
      const srv = (liste ?? []).find((x) => x.code === code);
      if (!srv) throw new HttpError(404, "Serveur introuvable");
      try {
        return json(req, { outils: await decouvrirOutilsMcp(f, { url: srv.url, token: srv.secret_nom ? env2(srv.secret_nom) || null : null }) }, 200);
      } catch (e) {
        throw new HttpError(502, e instanceof McpError ? e.message : "Serveur MCP injoignable");
      }
    }
    if (action === "executer") {
      const id = String(body.demande_id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "demande_id invalide");
      return json(req, await executer(id), 200);
    }
    if (action === "verifier_paiement") {
      const tx = String(body.transaction_id ?? ""), cfg = cinetCfg();
      if (!TX_RE.test(tx)) throw new HttpError(400, "transaction_id invalide");
      if (!cfg) throw new HttpError(503, "Mobile Money non configur\xE9");
      return json(req, await majPaiement(cfg, tx), 200);
    }
    throw new HttpError(400, "Action inconnue");
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status);
    console.error("ai-connectors", errMsg(e));
    return json(req, { error: "Erreur interne" }, 500);
  }
});
