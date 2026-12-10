// functions/crm-legrenier/index.ts
import { createClient } from "npm:@supabase/supabase-js@2.110.0";
var env = (name) => Deno.env.get(name) ?? "";
var SUPABASE_URL = env("SUPABASE_URL");
var SERVICE_ROLE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
var WEBHOOK_SECRET = env("LE_GRENIER_WEBHOOK_SECRET");
var json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function signature(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message))));
}
function phoneNorm(value) {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 10) return "225" + digits;
  return digits;
}
Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "M\xE9thode non autoris\xE9e" }, 405);
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !WEBHOOK_SECRET) return json({ error: "Connecteur non configur\xE9" }, 503);
  const raw = await req.text();
  if (raw.length > 2e4) return json({ error: "Charge trop volumineuse" }, 413);
  const ts = req.headers.get("x-sanix-timestamp") ?? "";
  const received = (req.headers.get("x-sanix-signature") ?? "").replace(/^sha256=/, "").toLowerCase();
  const seconds = Number(ts);
  if (!/^\d{10}$/.test(ts) || !Number.isFinite(seconds) || Math.abs(Date.now() / 1e3 - seconds) > 300) {
    return json({ error: "Horodatage invalide" }, 401);
  }
  const expected = await signature(WEBHOOK_SECRET, ts + "." + raw);
  if (!/^[a-f0-9]{64}$/.test(received) || !safeEqual(expected, received)) return json({ error: "Signature invalide" }, 401);
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: "JSON invalide" }, 400);
  }
  if (event?.event_type !== "lead.created" || typeof event?.event_id !== "string" || !/^[a-zA-Z0-9:_-]{8,160}$/.test(event.event_id)) {
    return json({ error: "\xC9v\xE9nement non pris en charge" }, 400);
  }
  const d = event.data ?? {};
  const nom = String(d.acheteur_nom ?? "").trim().slice(0, 120);
  const tel = String(d.acheteur_tel ?? "").replace(/[^\d+]/g, "").slice(0, 20);
  const message = String(d.message ?? "").trim().slice(0, 500);
  const annonceId = String(d.annonce_id ?? "").slice(0, 80);
  if (nom.length < 2 || tel.replace(/\D/g, "").length < 8 || !annonceId) return json({ error: "Coordonn\xE9es du lead incompl\xE8tes" }, 422);
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const eventRow = {
    event_id: event.event_id,
    event_type: event.event_type,
    payload: event,
    status: "processing",
    attempts: 1,
    updated_at: (/* @__PURE__ */ new Date()).toISOString()
  };
  const { data: inserted, error: insertEventError } = await db.from("crm_external_events").insert(eventRow).select("event_id").maybeSingle();
  if (insertEventError && insertEventError.code !== "23505") {
    console.error("crm-legrenier inbox", insertEventError.message);
    return json({ error: "Journal d'int\xE9gration indisponible" }, 500);
  }
  if (!inserted) {
    const { data: previous, error: readError } = await db.from("crm_external_events").select("status, prospect_id, updated_at, attempts").eq("event_id", event.event_id).maybeSingle();
    if (readError || !previous) return json({ error: "\xC9tat de l'\xE9v\xE9nement indisponible" }, 500);
    if (previous.status === "done") return json({ ok: true, duplicate: true, prospect_id: previous.prospect_id });
    const staleBefore = Date.now() - 12e4;
    if (previous.status === "processing" && Date.parse(previous.updated_at) > staleBefore) {
      return json({ ok: true, accepted: true, duplicate: true }, 202);
    }
    const { data: reclaimed, error: retryError } = await db.from("crm_external_events").update({
      status: "processing",
      attempts: Number(previous.attempts || 1) + 1,
      error: null,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("event_id", event.event_id).eq("updated_at", previous.updated_at).neq("status", "done").select("event_id").maybeSingle();
    if (retryError) return json({ error: "Reprise de l'\xE9v\xE9nement impossible" }, 500);
    if (!reclaimed) return json({ ok: true, accepted: true, duplicate: true }, 202);
  }
  try {
    const phone = phoneNorm(tel);
    const { data: existing, error: findError } = await db.from("ai_prospects").select("id, entreprise, resume_ia, crm_rid").eq("phone_norm", phone).maybeSingle();
    if (findError) throw new Error(findError.message);
    const context = [
      "Demande entrante CI-LeGrenier",
      "Annonce : " + String(d.annonce_titre ?? "#" + annonceId).slice(0, 180),
      "R\xE9f\xE9rence annonce : " + annonceId,
      d.annonce_url ? "Lien : " + String(d.annonce_url).slice(0, 500) : "",
      d.vendeur_id ? "Identifiant vendeur Grenier : " + String(d.vendeur_id).slice(0, 80) : "",
      message ? "Message acheteur : " + message : ""
    ].filter(Boolean).join("\n");
    let prospectId;
    if (existing) {
      prospectId = existing.id;
      const resume = [existing.resume_ia, context].filter(Boolean).join("\n\n").slice(-5e3);
      const { error: updateError } = await db.from("ai_prospects").update({
        resume_ia: resume,
        last_inbound_at: (/* @__PURE__ */ new Date()).toISOString()
      }).eq("id", prospectId);
      if (updateError) throw new Error(updateError.message);
    } else {
      const { data: created, error: createError } = await db.from("ai_prospects").insert({
        entreprise: nom,
        secteur: "Marketplace C-to-C",
        pays: "CI",
        telephone: tel,
        whatsapp: tel,
        besoins: message ? [message] : ["Demande de contact sur une annonce CI-LeGrenier"],
        produits_recommandes: ["ci-legrenier"],
        stage: "enregistre",
        source: "ci-legrenier",
        source_url: d.annonce_url ? String(d.annonce_url).slice(0, 500) : null,
        resume_ia: context,
        last_inbound_at: (/* @__PURE__ */ new Date()).toISOString(),
        consentement: {}
      }).select("id").single();
      if (createError || !created) {
        const { data: raced } = await db.from("ai_prospects").select("id, resume_ia").eq("phone_norm", phone).maybeSingle();
        if (!raced) throw new Error(createError?.message ?? "Cr\xE9ation prospect impossible");
        prospectId = raced.id;
        const { error: updateError } = await db.from("ai_prospects").update({
          resume_ia: [raced.resume_ia, context].filter(Boolean).join("\n\n").slice(-5e3),
          last_inbound_at: (/* @__PURE__ */ new Date()).toISOString()
        }).eq("id", prospectId);
        if (updateError) throw new Error(updateError.message);
      } else prospectId = created.id;
    }
    let crmRid = existing?.crm_rid ?? null;
    if (!crmRid) {
      crmRid = "lg_" + prospectId.replace(/-/g, "");
      const { data: clientWrite, error: clientError } = await db.rpc("crm_put", {
        p_entity: "clients",
        p_rid: crmRid,
        p_patch: {
          nom,
          phone: tel,
          email: "",
          secteur: "Marketplace C-to-C",
          adresse: "",
          contact: nom,
          statut: "prospect",
          commercial: "IA",
          valeur: 0,
          notes: context,
          source: "CI-LeGrenier",
          interactions: []
        },
        p_origin: "ia",
        p_actor: "integration:ci-legrenier",
        p_protect: false,
        p_base: null,
        p_client_ts: null,
        p_natural: false
      });
      if (clientError || !clientWrite) throw new Error("Cr\xE9ation du dossier CRM : " + (clientError?.message ?? "\xE9chec"));
      crmRid = String(clientWrite.rid ?? crmRid);
      const { error: linkError } = await db.from("ai_prospects").update({ crm_rid: crmRid }).eq("id", prospectId).is("crm_rid", null);
      if (linkError) throw new Error("Liaison prospect/CRM : " + linkError.message);
    }
    const { error: emitError } = await db.rpc("crm_emit", {
      p_dir: "crm_to_ia",
      p_type: "crm.prospect.created",
      p_entity: "clients",
      p_rid: crmRid,
      p_key: "ci-legrenier:" + event.event_id + ":prospect",
      p_payload: { _client_rid: crmRid, nom, secteur: "Marketplace C-to-C", contexte: context, source: "ci-legrenier", prospect_id: prospectId },
      p_prospect: prospectId,
      p_actor: "integration:ci-legrenier"
    });
    if (emitError) throw new Error("\xC9v\xE9nement CRM/IA : " + emitError.message);
    const { error: doneError } = await db.from("crm_external_events").update({
      status: "done",
      prospect_id: prospectId,
      error: null,
      processed_at: (/* @__PURE__ */ new Date()).toISOString(),
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("event_id", event.event_id);
    if (doneError) throw new Error(doneError.message);
    return json({ ok: true, prospect_id: prospectId, source: "ci-legrenier" });
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 500) : "Erreur inconnue";
    await db.from("crm_external_events").update({ status: "failed", error: detail, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("event_id", event.event_id);
    console.error("crm-legrenier processing", detail);
    return json({ error: "Traitement du lead impossible" }, 500);
  }
});
