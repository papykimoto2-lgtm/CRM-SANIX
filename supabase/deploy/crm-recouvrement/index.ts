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
  await garde(d, to, { template });
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: { name: template, language: { code: lang }, ...params.length ? { components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] } : {} }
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

// functions/crm-recouvrement/index.ts
var PALIERS = [15, 30, 45, 60, 90];
var MODELES = {
  15: "sanix_recouvrement_j15",
  30: "sanix_recouvrement_j30",
  45: "sanix_recouvrement_j45",
  60: "sanix_recouvrement_j60",
  90: "sanix_recouvrement_j90"
};
var FR = {
  15: (v) => `Bonjour ${v.nom}, votre facture ${v.numero} de ${v.reste} FCFA reste impay\xE9e. Nous vous pr\xE9venons que dans 15 jours, votre compte SANIX CRM passera en mode lecture seule. R\xE9gularisez avant le ${v.prochaine} pour \xE9viter cette mesure. Comptabilit\xE9 SANIX.`,
  30: (v) => `Bonjour ${v.nom}, malgr\xE9 nos pr\xE9c\xE9dentes relances, la facture ${v.numero} reste impay\xE9e. Dans 15 jours, la cr\xE9ation de nouveaux documents dans SANIX CRM sera bloqu\xE9e. Merci de r\xE9gulariser avant le ${v.prochaine} ou de contacter notre comptabilit\xE9. SANIX AFRICA.`,
  45: (v) => `Bonjour ${v.nom}, votre facture ${v.numero} reste impay\xE9e. Dans 15 jours, votre licence SANIX CRM sera suspendue, avec acc\xE8s limit\xE9 \xE0 l'export de vos donn\xE9es. R\xE9gularisez avant le ${v.prochaine}. SANIX AFRICA.`,
  60: (v) => `Bonjour ${v.nom}, votre facture ${v.numero} demeure impay\xE9e. Dans 30 jours, votre dossier pourra \xEAtre transmis au service contentieux pour recouvrement. Merci de r\xE9gulariser ou de convenir d'un \xE9ch\xE9ancier avant le ${v.prochaine}. SANIX AFRICA.`,
  90: (v) => `Bonjour ${v.nom}, dernier avis concernant la facture ${v.numero}, toujours impay\xE9e. Votre dossier est d\xE9sormais susceptible d'\xEAtre transmis au service contentieux pour examen d'une proc\xE9dure de recouvrement. Contactez imm\xE9diatement notre Direction pour une derni\xE8re tentative amiable. SANIX AFRICA.`
};
var fail = (req, e) => e instanceof HttpError || e instanceof WaError ? json(req, { error: e.message }, e.status) : (console.error("crm-recouvrement", errMsg(e)), json(req, { error: "Erreur interne" }, 500));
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
async function sendStage(f, palier, op) {
  if (!PALIERS.includes(palier)) throw new HttpError(400, "Palier inconnu.");
  const joursRetard = Math.floor((Date.now() - Date.parse(f.date_echeance + "T00:00:00Z")) / 864e5);
  if (joursRetard < palier || palier <= Number(f.dernier_palier || 0)) throw new HttpError(409, "Ce palier n'est pas encore d\xFB ou a d\xE9j\xE0 \xE9t\xE9 trait\xE9.");
  if (!f.whatsapp_consent || !f.whatsapp_phone) throw new HttpError(409, "Consentement WhatsApp ou num\xE9ro manquant.");
  const { data: client } = await db().from("crm_records").select("rid,data").eq("entity", "clients").eq("rid", f.client_rid).is("deleted_at", null).maybeSingle();
  if (!client) throw new HttpError(404, "Fiche client introuvable.");
  const { data: reservation, error: reserveError } = await db().rpc("crm_recouvrement_reserver_relance", { p_facture_id: f.id, p_palier: palier, p_modele: MODELES[palier], p_user_id: op?.user_id ?? null });
  if (reserveError) throw new HttpError(409, reserveError.message);
  const nom = clean(client.data?.nom || "Client", 100), reste = Number(f.montant_ttc) - Number(f.montant_regle);
  const next = palier === 90 ? null : day(palier === 60 ? 30 : 15);
  const vars = [nom, f.numero, String(reste), next || ""].filter(Boolean);
  const preview = FR[palier]({ nom, numero: f.numero, reste: reste.toLocaleString("fr-FR"), prochaine: next || "imm\xE9diatement" });
  let result;
  try {
    result = await sendTemplate(deps, { user_id: op?.user_id ?? null, nom: op?.nom || "SANIX Recouvrement" }, { client_rid: f.client_rid, to: f.whatsapp_phone, template: MODELES[palier], lang: "fr", params: vars, preview, consent: true });
  } catch (e) {
    await db().from("crm_recouvrement_relances").update({ statut: "echec", erreur: errMsg(e), contenu: preview }).eq("id", reservation);
    throw e;
  }
  const { error } = await db().from("crm_recouvrement_relances").update({ contenu: preview, statut: "envoye", wa_message_id: result.wa_message_id, date_prochaine_etape: next, envoye_par: op?.user_id || null, sent_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", reservation);
  if (error) throw new Error(error.message);
  await db().from("crm_recouvrement_factures").update({ dernier_palier: palier, prochaine_relance_at: next ? (/* @__PURE__ */ new Date(next + "T09:00:00Z")).toISOString() : null, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", f.id);
  return { ok: true, wa_message_id: result.wa_message_id, preview, next };
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "M\xE9thode non autoris\xE9e" }, 405);
  try {
    const b = await req.json().catch(() => ({})), action = String(b.action || "");
    if (action === "run_due") {
      const expected = await cronSecret();
      if (!expected || !safeEqual(req.headers.get("x-cron-secret") || "", expected)) throw new HttpError(401, "Secret planificateur invalide.");
      const { data: cfg } = await db().from("crm_recouvrement_config").select("actif,mode_envoi,heure_envoi").eq("id", 1).single();
      if (!cfg?.actif || cfg.mode_envoi !== "automatique") return json(req, { ok: true, statut: "pause", sent: 0, skipped: 0, errors: 0 });
      if ((/* @__PURE__ */ new Date()).getUTCHours() < Number(cfg.heure_envoi || 9) || (/* @__PURE__ */ new Date()).getUTCHours() >= Number(cfg.heure_envoi || 9) + 8) return json(req, { ok: true, statut: "hors_horaire", sent: 0, skipped: 0, errors: 0 });
      const rows = await listFactures();
      let sent = 0, skipped = 0, errors = 0;
      for (const f of rows) {
        if (!["impayee", "partielle"].includes(f.statut) || f.montant_regle >= f.montant_ttc) continue;
        const days = Math.floor((Date.now() - Date.parse(f.date_echeance + "T00:00:00Z")) / 864e5);
        const palier = [...PALIERS].reverse().find((p) => days >= p && p > Number(f.dernier_palier || 0));
        if (!palier) continue;
        try {
          await sendStage(f, palier, null);
          sent++;
        } catch (e) {
          errors++;
          console.error("relance facture", f.id, errMsg(e));
        }
      }
      return json(req, { ok: true, sent, skipped, errors });
    }
    const op = await requireOperator(req);
    if (!["direction", "admin"].includes(op.role)) throw new HttpError(403, "Acc\xE8s au recouvrement r\xE9serv\xE9 \xE0 la Direction et \xE0 l administration.");
    if (action === "config") {
      const patch = {};
      if (typeof b.actif === "boolean") patch.actif = b.actif;
      if (["validation", "automatique"].includes(String(b.mode_envoi))) patch.mode_envoi = b.mode_envoi;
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
      const { data: rows, error } = await db().from("crm_records").select("rid,data").eq("entity", "clients").is("deleted_at", null).order("updated_at", { ascending: false }).limit(1500);
      if (error) throw new Error(error.message);
      const clients = (rows ?? []).map((x) => ({ rid: x.rid, nom: String(x.data?.nom || ""), phone: String(x.data?.phone || ""), email: String(x.data?.email || "") })).filter((x) => x.nom);
      return json(req, { factures, clients });
    }
    if (action === "create") return json(req, { facture: await createFacture(b, op) });
    if (action === "payment") return json(req, { facture: await payment(b, op) });
    if (action === "send_stage") {
      const { data: f, error } = await db().from("crm_recouvrement_factures").select("*").eq("id", clean(b.facture_id, 60)).maybeSingle();
      if (error || !f) throw new HttpError(404, "Facture introuvable.");
      if (!["impayee", "partielle"].includes(f.statut)) throw new HttpError(409, "Cette facture ne n\xE9cessite plus de relance.");
      return json(req, await sendStage(f, Number(b.palier), op));
    }
    throw new HttpError(400, "Action inconnue.");
  } catch (e) {
    return fail(req, e);
  }
});
