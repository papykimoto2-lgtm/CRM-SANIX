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

// functions/_shared/agenda.ts
var SCOPE_AGENDA_EVENTS = "https://www.googleapis.com/auth/calendar.events";
var SCOPE_AGENDA_FREEBUSY = "https://www.googleapis.com/auth/calendar.freebusy";
var SCOPES_AGENDA = SCOPE_AGENDA_EVENTS + " " + SCOPE_AGENDA_FREEBUSY;
var agendaAutorise = (scopes) => String(scopes ?? "").includes(SCOPE_AGENDA_EVENTS) && String(scopes ?? "").includes(SCOPE_AGENDA_FREEBUSY);

// functions/_shared/gmail.ts
var SCOPE_LECTURE = "https://www.googleapis.com/auth/gmail.readonly";
var GMAIL_SCOPES = "https://www.googleapis.com/auth/gmail.send " + SCOPE_LECTURE;
var LIMITE_PAR_JOUR = 100;
var JOURS_SUIVI = 45;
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
async function encryptToken(plain, keyB64) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(keyB64), new TextEncoder().encode(plain)));
  return "v1." + b64url(iv) + "." + b64url(ct);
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
async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function signState(p, secret) {
  const body = b64url(JSON.stringify(p));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(body)));
  return body + "." + b64url(sig);
}
async function verifyState(state, secret, nowMs) {
  const [body, sig] = String(state || "").split(".");
  if (!body || !sig) throw new GmailError(400, "Retour Google invalide");
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(sig), new TextEncoder().encode(body)).catch(() => false);
  if (!ok) throw new GmailError(400, "Retour Google invalide");
  let p;
  try {
    p = JSON.parse(new TextDecoder().decode(fromB64url(body)));
  } catch {
    throw new GmailError(400, "Retour Google invalide");
  }
  if (!p.exp || p.exp < nowMs) throw new GmailError(400, "La demande de connexion a expir\xE9 : recommencez");
  return { uid: p.uid };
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
var addressOf = (header) => {
  const m = /<([^>]+)>/.exec(header) ?? /([^\s<>"]+@[^\s<>"]+)/.exec(header);
  return (m ? m[1] : header).trim().toLowerCase();
};
var failedRecipients = (m) => {
  const h = (m?.payload?.headers ?? []).find((x) => String(x.name).toLowerCase() === "x-failed-recipients");
  return h ? String(h.value).split(/[,;\s]+/).map((a) => addressOf(a)).filter(Boolean) : [];
};
function analyseThread(thread, myEmail, destinataire) {
  const me = myEmail.toLowerCase(), dest = destinataire ? destinataire.toLowerCase() : "", msgs = Array.isArray(thread?.messages) ? thread.messages : [];
  const first = msgs.length ? Number(msgs[0].internalDate) || 0 : 0;
  for (const m of msgs.slice(1)) {
    const h = (m?.payload?.headers ?? []).find((x) => String(x.name).toLowerCase() === "from");
    if (!h) continue;
    const from = addressOf(String(h.value));
    if (!from || from === me) continue;
    const t = Number(m.internalDate) || 0;
    if (first && t && t < first) continue;
    const at = t ? new Date(t).toISOString() : void 0;
    if (/^(mailer-daemon|postmaster)@/.test(from)) {
      const cibles = failedRecipients(m);
      if (cibles.length ? dest && !cibles.includes(dest) : msgs.length > 2) continue;
      return { replied: false, bounced: true, from, at };
    }
    return { replied: true, bounced: false, from, at };
  }
  return { replied: false, bounced: false };
}
var decode = (data) => {
  try {
    return new TextDecoder().decode(fromB64url(String(data ?? "")));
  } catch {
    return "";
  }
};
var findPart = (p, mime) => {
  if (!p) return null;
  if (String(p.mimeType).toLowerCase() === mime && p.body?.data) return decode(p.body.data);
  for (const c of Array.isArray(p.parts) ? p.parts : []) {
    const r = findPart(c, mime);
    if (r !== null) return r;
  }
  return null;
};
var htmlToText = (h) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/(p|div|tr|li)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
function textOf(payload) {
  let t = findPart(payload, "text/plain");
  if (t === null) {
    const h = findPart(payload, "text/html");
    t = h === null ? "" : htmlToText(h);
  }
  return t.replace(/\r\n?/g, "\n");
}
function retirerCitations(texte) {
  const lignes = String(texte ?? "").replace(/\r\n?/g, "\n").split("\n"), out = [];
  const coupe = /^\s*(Le\s.{3,300}(a\s)?écrit\s*:\s*$|On\s.{3,300}wrote:\s*$|-{2,}\s*(Original Message|Message d.origine|Forwarded message|Message transmis)|_{8,}\s*$|De\s*:\s.+@|From\s*:\s.+@)/i;
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    if (coupe.test(l) || /^\s*(Le|On)\s/i.test(l) && coupe.test(l + " " + (lignes[i + 1] ?? "").trim())) break;
    if (/^\s*>/.test(l)) continue;
    out.push(l);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 2e4);
}
function extractReplies(thread, myEmail) {
  const me = myEmail.toLowerCase(), msgs = Array.isArray(thread?.messages) ? thread.messages : [], first = msgs.length ? Number(msgs[0].internalDate) || 0 : 0, out = [];
  for (const m of msgs.slice(1)) {
    const h = (m?.payload?.headers ?? []).find((x) => String(x.name).toLowerCase() === "from");
    if (!h || !m.id) continue;
    const from = addressOf(String(h.value));
    if (!from || from === me || /^(mailer-daemon|postmaster)@/.test(from)) continue;
    const t = Number(m.internalDate) || 0;
    if (first && t && t < first) continue;
    const brut = textOf(m.payload), body = retirerCitations(brut) || brut.trim().slice(0, 2e4);
    out.push({ gmail_message_id: String(m.id), from_email: from, received_at: t ? new Date(t).toISOString() : (/* @__PURE__ */ new Date()).toISOString(), body: body || "(message sans texte)" });
  }
  return out;
}
function estDesinscription(texte) {
  const t = String(texte ?? "").replace(/^[\s"'«»>*_-]+/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return /^(stop\b|unsubscribe\b|desinscri|desabonn|ne plus recevoir|ne m'?envoyez plus|arretez\b|merci de ne plus)/.test(t);
}
var lecturePermise = (acc) => String(acc.scopes ?? "").includes(SCOPE_LECTURE);
async function lireReponses(d, token, m, email) {
  try {
    const r = await d.fetch(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(String(m.gmail_thread_id))}?format=full`, { headers: { Authorization: "Bearer " + token } });
    if (!r.ok) return 0;
    const reps = extractReplies(await r.json(), email);
    if (reps.length) {
      await d.store.saveReplies(m.id, reps);
      await d.store.onProspectReply?.(m, reps.map((r2) => r2.body)).catch(() => {
      });
    }
    return reps.length;
  } catch {
    return 0;
  }
}
async function formPost(d, url, form) {
  return d.fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
}
var redirectUri = (d) => d.env("SUPABASE_URL").replace(/\/$/, "") + "/functions/v1/crm-gmail";
async function connectUrl(d, uid, avecAgenda = false) {
  const state = await signState({ uid, exp: d.now().getTime() + 10 * 6e4 }, d.env("GMAIL_TOKEN_KEY"));
  const q = new URLSearchParams({
    client_id: d.env("GOOGLE_CLIENT_ID"),
    redirect_uri: redirectUri(d),
    response_type: "code",
    scope: GMAIL_SCOPES + (avecAgenda ? " " + SCOPES_AGENDA : ""),
    access_type: "offline",
    prompt: "consent",
    state
  });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + q.toString();
}
async function handleCallback(d, params) {
  const app = (d.env("APP_URL") || "https://crm-sanix.vercel.app").replace(/\/$/, "");
  const back = (ok, m = "") => app + "/?gmail=" + (ok ? "ok" : "erreur") + (m ? "&m=" + encodeURIComponent(m.slice(0, 200)) : "");
  try {
    if (params.get("error")) return back(false, params.get("error") === "access_denied" ? "Connexion refus\xE9e sur Google" : String(params.get("error")));
    const { uid } = await verifyState(params.get("state") ?? "", d.env("GMAIL_TOKEN_KEY"), d.now().getTime());
    const code = params.get("code");
    if (!code) return back(false, "Code Google absent");
    const r = await formPost(d, "https://oauth2.googleapis.com/token", {
      code,
      client_id: d.env("GOOGLE_CLIENT_ID"),
      client_secret: d.env("GOOGLE_CLIENT_SECRET"),
      redirect_uri: redirectUri(d),
      grant_type: "authorization_code"
    });
    const t = await r.json().catch(() => ({}));
    if (!r.ok || !t.access_token) return back(false, "Google a refus\xE9 le code (" + (t.error_description || t.error || r.status) + ")");
    const granted = String(t.scope || "");
    for (const need2 of GMAIL_SCOPES.split(" ")) if (!granted.includes(need2)) return back(false, "Il faut accepter les deux autorisations demand\xE9es (envoi et lecture des r\xE9ponses)");
    if (!t.refresh_token) return back(false, "Google n'a pas remis de jeton durable : retirez l'acc\xE8s du CRM dans votre compte Google puis recommencez");
    const p = await d.fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { Authorization: "Bearer " + t.access_token } });
    const prof = await p.json().catch(() => ({}));
    if (!p.ok || !prof.emailAddress) return back(false, "Impossible de lire l'adresse Gmail connect\xE9e");
    await d.store.saveAccount({ email: String(prof.emailAddress).toLowerCase(), token_enc: await encryptToken(t.refresh_token, d.env("GMAIL_TOKEN_KEY")), scopes: granted, connected_by: uid });
    return back(true);
  } catch (e) {
    return back(false, e instanceof GmailError ? e.message : "Erreur inattendue");
  }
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
  if (await d.store.countSentSince(new Date(now.getTime() - 24 * 36e5).toISOString()) >= LIMITE_PAR_JOUR) throw new GmailError(429, `Plafond de ${LIMITE_PAR_JOUR} e-mails par 24 h atteint`);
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
var ADRESSE_GENERIQUE = /^(info|infos|contact|contacts|admin|direction|commercial|accueil|secretariat|hello|bonjour|service)\d*@/i;
async function classerAdresse(d, email) {
  const e = String(email ?? "").trim();
  if (!validEmail(e)) return { statut: "invalide", detail: "Adresse invalide (syntaxe)" };
  const v = await verifierDomaine(d, e);
  if (!v.ok) return { statut: "invalide", detail: `Adresse invalide : ${v.raison}` };
  if (ADRESSE_GENERIQUE.test(e)) return { statut: "a_confirmer", detail: "Domaine valide ; adresse g\xE9n\xE9rique : la bo\xEEte n'est pas garantie" };
  return { statut: "a_confirmer", detail: "Domaine valide ; la bo\xEEte n'est confirm\xE9e que par une r\xE9ponse du prospect" };
}
async function verifierAdressesEnLot(d, limite = 150) {
  const adresses = await d.store.adressesAVerifier?.(limite + 1) ?? [];
  const lot = adresses.slice(0, limite);
  const parDomaine = /* @__PURE__ */ new Map();
  for (const a of lot) {
    const dom = a.slice(a.lastIndexOf("@") + 1).toLowerCase();
    parDomaine.set(dom, [...parDomaine.get(dom) ?? [], a]);
  }
  let a_confirmer = 0, invalides = 0;
  const domaines = [...parDomaine.keys()];
  for (let i = 0; i < domaines.length; i += 8) {
    await Promise.all(domaines.slice(i, i + 8).map(async (dom) => {
      const mails = parDomaine.get(dom);
      const v = await verifierDomaine(d, mails[0]);
      for (const m of mails) {
        const statut = !validEmail(m.trim()) || !v.ok ? "invalide" : "a_confirmer";
        const detail = statut === "invalide" ? validEmail(m.trim()) ? `Adresse invalide : ${v.raison}` : "Adresse invalide (syntaxe)" : ADRESSE_GENERIQUE.test(m) ? "Domaine valide ; adresse g\xE9n\xE9rique : la bo\xEEte n'est pas garantie" : "Domaine valide ; la bo\xEEte n'est confirm\xE9e que par une r\xE9ponse du prospect";
        await d.store.marquerAdresse?.(m, statut, detail).catch(() => {
        });
        if (statut === "invalide") invalides++;
        else a_confirmer++;
      }
    }));
  }
  return { traitees: lot.length, a_confirmer, invalides, restantes: Math.max(0, adresses.length - lot.length) };
}
async function verifierDomaine(d, email) {
  const domaine = email.slice(email.lastIndexOf("@") + 1).toLowerCase().trim();
  if (!domaine || !/^[a-z0-9.-]+$/.test(domaine) || !domaine.includes(".")) return { ok: false, raison: "domaine invalide" };
  if (/(^|\.)(example\.(com|org|net)|test|invalid|localhost)$/.test(domaine)) return { ok: false, raison: "domaine factice" };
  const interroge = async (type) => {
    try {
      const r = await d.fetch(`https://dns.google/resolve?name=${encodeURIComponent(domaine)}&type=${type}`, { headers: { accept: "application/dns-json" } });
      if (!r.ok) return null;
      const j = await r.json();
      if (typeof j?.Status !== "number") return null;
      return { status: j.Status, reponses: Array.isArray(j.Answer) ? j.Answer.length : 0 };
    } catch {
      return null;
    }
  };
  const mx = await interroge("MX");
  if (!mx) return { ok: true };
  if (mx.status === 3) return { ok: false, raison: "le domaine n'existe pas" };
  if (mx.reponses > 0) return { ok: true };
  const a = await interroge("A");
  if (!a) return { ok: true };
  return a.reponses > 0 ? { ok: true } : { ok: false, raison: "le domaine ne re\xE7oit pas de courrier (aucun serveur de messagerie)" };
}
async function syncReplies(d) {
  const acc = await d.store.getAccount();
  if (!acc || acc.status !== "connecte") return { verifies: 0, reponses: 0, echecs: 0, lues: 0 };
  const since = new Date(d.now().getTime() - JOURS_SUIVI * 864e5).toISOString(), lecture = lecturePermise(acc);
  const pending = (await d.store.pendingMails(since, 60)).filter((m) => m.gmail_thread_id);
  const rattrapage = lecture ? (await d.store.repliedWithoutText(since, new Date(d.now().getTime() - 6 * 36e5).toISOString(), 20)).filter((m) => m.gmail_thread_id) : [];
  if (!pending.length && !rattrapage.length) return { verifies: 0, reponses: 0, echecs: 0, lues: 0 };
  const { token, email } = await accessToken(d);
  let verifies = 0, reponses = 0, echecs = 0, lues = 0;
  for (const m of rattrapage) {
    lues += await lireReponses(d, token, m, email);
    await d.store.updateMail(m.id, { last_checked_at: d.now().toISOString() }).catch(() => {
    });
  }
  for (const m of pending) {
    try {
      const r = await d.fetch(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(String(m.gmail_thread_id))}?format=metadata&metadataHeaders=From&metadataHeaders=Date&metadataHeaders=X-Failed-Recipients`, { headers: { Authorization: "Bearer " + token } });
      if (r.status === 404) {
        await d.store.updateMail(m.id, { last_checked_at: d.now().toISOString() });
        continue;
      }
      if (!r.ok) continue;
      const a = analyseThread(await r.json(), email, m.to_email);
      verifies++;
      if (a.replied) {
        await d.store.updateMail(m.id, { status: "repondu", replied_at: a.at ?? d.now().toISOString(), reply_from: a.from ?? null, last_checked_at: d.now().toISOString() });
        reponses++;
        await d.store.onProspectReply?.(m, null).catch(() => {
        });
        if (lecture) lues += await lireReponses(d, token, m, email);
        if (m.client_rid) await d.store.addInteraction(m.client_rid, { date: a.at ?? d.now().toISOString(), type: "R\xE9ponse re\xE7ue par e-mail", note: "R\xE9ponse de " + (a.from ?? "le prospect") + " \xE0 : " + m.subject, etape: 1, ico: "\u{1F4E9}", source: "gmail" }).catch(() => {
        });
      } else if (a.bounced) {
        await d.store.updateMail(m.id, { status: "echec", error: "Non distribu\xE9 (retour Gmail) : adresse inexistante ou bo\xEEte pleine", last_checked_at: d.now().toISOString() });
        echecs++;
        await d.store.onBounce?.(m).catch(() => {
        });
        if (m.client_rid) await d.store.addInteraction(m.client_rid, { date: a.at ?? d.now().toISOString(), type: "E-mail non distribu\xE9", note: "L'adresse " + m.to_email + " semble incorrecte : \xE0 v\xE9rifier", ico: "\u26A0\uFE0F", source: "gmail" }).catch(() => {
        });
      } else await d.store.updateMail(m.id, { last_checked_at: d.now().toISOString() });
    } catch {
    }
  }
  return { verifies, reponses, echecs, lues };
}
async function disconnect(d) {
  const acc = await d.store.getAccount();
  if (acc) {
    try {
      const refresh = await decryptToken(acc.token_enc, d.env("GMAIL_TOKEN_KEY"));
      await formPost(d, "https://oauth2.googleapis.com/revoke", { token: refresh });
    } catch {
    }
  }
  await d.store.deleteAccount();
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

// functions/_shared/relance_auto.ts
var SIGNATAIRE_RELANCE = "Relance auto";
var NOM_EXPEDITEUR = "SANIX AFRICA";
var LOT_PAR_PASSAGE = 5;
function fenetreOuverte(now, c) {
  const j = now.getUTCDay(), h = now.getUTCHours();
  return j >= 1 && j <= 5 && h >= c.heure_debut && h < c.heure_fin;
}
function modeleRelance(objetInitial) {
  const objet = String(objetInitial ?? "").replace(/^\s*((re|relance)\s*:\s*)+/i, "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  return {
    subject: ("Relance : " + objet).slice(0, 300),
    body: `Bonjour,

Je me permets de revenir vers vous au sujet de mon pr\xE9c\xE9dent message (\xAB ${objet} \xBB). Auriez-vous quelques minutes cette semaine pour en \xE9changer ?

Si ce n'est pas le bon moment ou si vous ne souhaitez plus \xEAtre contact\xE9, r\xE9pondez simplement \xAB STOP \xBB : nous n'insisterons pas.

Cordialement,
L'\xE9quipe ${NOM_EXPEDITEUR}`
  };
}
async function relanceAuto(d, io) {
  const bilan = { statut: "ok", envoyees: 0, ignorees: 0, erreurs: 0 };
  const cfg = await io.config();
  if (!cfg || !cfg.actif) return { ...bilan, statut: "desactivee" };
  if (!fenetreOuverte(d.now(), cfg)) return { ...bilan, statut: "hors_fenetre" };
  const acc = await d.store.getAccount();
  if (!acc || acc.status !== "connecte") return { ...bilan, statut: "gmail_non_connecte" };
  const restant = cfg.plafond_jour - cfg.envoyes_24h;
  if (restant <= 0) return { ...bilan, statut: "plafond_atteint", restant: 0 };
  for (const c of await io.candidats(Math.min(restant, LOT_PAR_PASSAGE))) {
    const to = c.to_email.trim();
    const v = await classerAdresse(d, to);
    if (v.statut === "invalide") {
      await d.store.marquerAdresse?.(to, v.statut, v.detail).catch(() => {
      });
      await d.store.insertMail({
        client_rid: c.client_rid,
        to_email: to,
        subject: c.subject,
        body: "(relance non envoy\xE9e)",
        sent_by: SIGNATAIRE_RELANCE,
        sent_by_user: null,
        gmail_message_id: null,
        gmail_thread_id: null,
        status: "echec",
        error: "Adresse non v\xE9rifi\xE9e : " + v.detail,
        replied_at: null,
        reply_from: null,
        relance_apres_jours: 4,
        last_checked_at: null
      }).catch(() => {
      });
      bilan.ignorees++;
      continue;
    }
    const m = modeleRelance(c.subject);
    try {
      await sendMail(d, { user_id: null, nom: SIGNATAIRE_RELANCE }, { client_rid: c.client_rid, to, subject: m.subject, body: m.body, from_name: NOM_EXPEDITEUR, relance_jours: 4 });
      bilan.envoyees++;
    } catch (e) {
      if (e instanceof GmailError && (e.status === 429 || e.status === 502 || e.status === 409 && /Gmail|connect/i.test(e.message))) {
        bilan.erreurs++;
        break;
      }
      bilan.ignorees++;
    }
  }
  bilan.restant = Math.max(0, restant - bilan.envoyees);
  return bilan;
}

// functions/crm-gmail/index.ts
var deps = await gmailDeps();
function fail(req, e) {
  if (e instanceof HttpError || e instanceof GmailError) return json(req, { error: e.message }, e.status);
  console.error("crm-gmail", errMsg(e));
  return json(req, { error: "Erreur interne" }, 500);
}
var need = (n) => {
  if (!deps.env(n)) throw new HttpError(503, `Configuration incompl\xE8te : secret \xAB ${n} \xBB absent (voir supabase/GMAIL.md)`);
};
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method === "GET") {
    const dest = await handleCallback(deps, new URL(req.url).searchParams);
    return new Response(null, { status: 302, headers: { Location: dest, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  }
  if (req.method !== "POST") return json(req, { error: "M\xE9thode non autoris\xE9e" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");
    if (action === "sync" && req.headers.get("x-cron-secret")) {
      if (!safeEqual(req.headers.get("x-cron-secret") ?? "", await cronSecret())) throw new HttpError(401, "Non autoris\xE9");
      return json(req, { ok: true, ...await syncReplies(deps) });
    }
    if (action === "relance_auto") {
      if (!safeEqual(req.headers.get("x-cron-secret") ?? "", await cronSecret())) throw new HttpError(401, "Non autoris\xE9");
      need("GOOGLE_CLIENT_ID");
      need("GOOGLE_CLIENT_SECRET");
      const bilan = await relanceAuto(deps, {
        config: async () => {
          const { data, error } = await db().rpc("crm_relance_auto_cfg");
          if (error) throw new Error(error.message);
          return data;
        },
        candidats: async (n) => {
          const { data, error } = await db().rpc("crm_relance_auto_candidats", { p_n: n });
          if (error) throw new Error(error.message);
          return data ?? [];
        }
      });
      return json(req, { ok: true, ...bilan });
    }
    const op = await requireOperator(req);
    const direction = op.role === "direction" || op.role === "admin";
    if (action === "status") {
      const { data } = await db().from("crm_mail_account").select("email, status, last_error, connected_at, scopes").eq("id", 1).maybeSingle();
      return json(req, { connecte: !!data && data.status === "connecte", agenda: !!data && agendaAutorise(data.scopes), email: data?.email ?? null, erreur: data?.last_error ?? null, peut_connecter: direction });
    }
    if (action === "connect_url") {
      if (!direction) throw new HttpError(403, "R\xE9serv\xE9 \xE0 la direction");
      need("GOOGLE_CLIENT_ID");
      need("GOOGLE_CLIENT_SECRET");
      need("GMAIL_TOKEN_KEY");
      return json(req, { url: await connectUrl(deps, op.user_id, body.agenda === true) });
    }
    if (action === "disconnect") {
      if (!direction) throw new HttpError(403, "R\xE9serv\xE9 \xE0 la direction");
      await disconnect(deps);
      return json(req, { ok: true });
    }
    if (action === "sync") return json(req, { ok: true, ...await syncReplies(deps) });
    if (action === "verifier_adresses") return json(req, { ok: true, ...await verifierAdressesEnLot(deps) });
    if (action === "send") {
      need("GOOGLE_CLIENT_ID");
      need("GOOGLE_CLIENT_SECRET");
      need("GMAIL_TOKEN_KEY");
      const r = await sendMail(deps, op, {
        client_rid: typeof body.client_rid === "string" ? body.client_rid.slice(0, 80) : null,
        to: String(body.to ?? ""),
        subject: String(body.subject ?? ""),
        body: String(body.body ?? ""),
        image_url: typeof body.image_url === "string" ? body.image_url : void 0,
        from_name: typeof body.from_name === "string" ? body.from_name : void 0,
        relance_jours: Number(body.relance_jours) || void 0
      });
      return json(req, { ok: true, ...r });
    }
    throw new HttpError(400, "Action inconnue");
  } catch (e) {
    return fail(req, e);
  }
});
