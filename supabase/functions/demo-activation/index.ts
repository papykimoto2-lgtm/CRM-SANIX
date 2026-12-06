// SANIX CRM — activation des comptes démo des logiciels.
//  Flux manuel (pages démo publiques, sans clé) : demander (le prospect crée son compte → alerte e-mail/WhatsApp au propriétaire) → approuver (opérateur connecté : code + lien d'activation) → activate (le prospect saisit le code ou ouvre le lien).
//  Flux automatique (ERP réels, serveur à serveur, en-tête x-demo-key) : register | activate | status. Le code part directement au prospect.
//  Le code (6 chiffres) n'est jamais stocké en clair : seul son HMAC est conservé.
// Secrets Edge : ceux de crm-gmail (e-mail) et crm-whatsapp (WhatsApp). Alertes propriétaire : DEMO_NOTIF_EMAIL, DEMO_NOTIF_WHATSAPP (+ DEMO_NOTIF_WA_TEMPLATE, modèle à 2 variables : prospect, logiciel). DEMO_BASE_URL (défaut https://crm-sanix.vercel.app). Facultatifs : DEMO_WA_TEMPLATE (modèle approuvé Meta, défaut code_activation_demo), DEMO_WA_LANG (défaut fr), DEMO_WA_AUTH=1 (modèle de catégorie Authentification : 1 variable + bouton « Copier le code »).
import { cors, db, errMsg, HttpError, json, requireOperator } from "../_shared/core.ts";
import { sendSystemMail, validEmail, GmailError } from "../_shared/gmail.ts";
import { gmailDeps } from "../_shared/gmail_store.ts";
import { normPhone, sendTemplate, WaError } from "../_shared/wacrm.ts";
import { deps as waDeps } from "../_shared/wacrm_store.ts";

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
async function hmac(cle: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(cle), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)));
}
function code6(): string { const a = new Uint32Array(1); let n: number; do { crypto.getRandomValues(a); n = a[0]; } while (n >= 4_294_000_000); return String(n % 1_000_000).padStart(6, "0"); }
const SLUG = /^[a-z0-9][a-z0-9-]{1,60}$/;
const propre = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
const TTL_MIN = 15;

async function authentifier(req: Request, logiciel: string): Promise<void> {
  const cle = req.headers.get("x-demo-key") ?? "";
  if (!SLUG.test(logiciel) || !/^sdk_[0-9a-f]{64}$/.test(cle)) throw new HttpError(401, "Clé ou logiciel invalide");
  const { data } = await db().rpc("crm_demo_cle_verifier", { p_logiciel: logiciel, p_cle_hash: await sha256(cle) });
  if (data !== true) throw new HttpError(401, "Clé ou logiciel invalide");
}
const sel = () => hmac(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", "sanix-demo-code-v1");

async function envoyer(canal: "email" | "whatsapp", dest: string, code: string, nomLogiciel: string): Promise<void> {
  if (canal === "email") {
    const html = `<p>Bonjour,</p><p>Votre code d'activation pour la démo de <b>${nomLogiciel.replace(/[<>&"]/g, "")}</b> :</p><p style="font-size:28px;letter-spacing:6px;font-weight:700">${code}</p><p>Il est valable ${TTL_MIN} minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.</p><p>SANIX AFRICA</p>`;
    await sendSystemMail(await gmailDeps(), { to: dest, subject: `Votre code d'activation : ${code}`, html, from_name: "SANIX AFRICA" });
    return;
  }
  const preview = `Votre code d'activation pour la démo ${nomLogiciel} : ${code}. Valable ${TTL_MIN} minutes.`;
  // DEMO_WA_AUTH=1 : modèle de catégorie « Authentification » (1 variable = le code, plus le bouton « Copier le code »). Sinon : modèle utilitaire à 2 variables (code, logiciel).
  const auth = Deno.env.get("DEMO_WA_AUTH") === "1";
  await sendTemplate(waDeps, { user_id: null, nom: "Activation démo" }, { to: dest, template: Deno.env.get("DEMO_WA_TEMPLATE") || "code_activation_demo", lang: Deno.env.get("DEMO_WA_LANG") || "fr", params: auth ? [code] : [code, nomLogiciel], ...(auth ? { buttonCode: code } : {}), preview, consent: true, allowRepeat: true });
}

const BASE = () => (Deno.env.get("DEMO_BASE_URL") || "https://crm-sanix.vercel.app").replace(/\/$/, "");
const ESC = (v: string) => v.replace(/[<>&"]/g, "");
const PUBLIC_REF = /^[a-f0-9-]{16,64}$/;

/** Alerte au propriétaire (e-mail et/ou WhatsApp) : ne bloque jamais la demande du prospect. */
async function alerter(nom: string, ent: string, logiciel: string, canal: string, contact: string): Promise<void> {
  const mail = Deno.env.get("DEMO_NOTIF_EMAIL") ?? "", wa = normPhone(Deno.env.get("DEMO_NOTIF_WHATSAPP") ?? "");
  const qui = nom || ent || "Un prospect";
  if (validEmail(mail)) {
    try {
      const html = `<p><b>${ESC(qui)}</b>${ent && nom ? ` (${ESC(ent)})` : ""} vient de créer un compte démo <b>${ESC(logiciel)}</b>.</p><p>Contact (${canal === "email" ? "e-mail" : "WhatsApp"}) : <b>${ESC(contact)}</b></p><p>À activer : ouvrez le CRM → Campagnes &amp; Démos → Démos → « Comptes démo », puis cliquez sur « Activer ».</p><p><a href="${BASE()}">${BASE()}</a></p>`;
      await sendSystemMail(await gmailDeps(), { to: mail, subject: `Nouveau compte démo à activer : ${logiciel}`, html, from_name: "SANIX CRM" });
    } catch (e) { console.error("demo-activation alerte e-mail", errMsg(e)); }
  }
  const tpl = Deno.env.get("DEMO_NOTIF_WA_TEMPLATE");
  if (wa && tpl) {
    try { await sendTemplate(waDeps, { user_id: null, nom: "Alerte démo" }, { to: wa, template: tpl, lang: Deno.env.get("DEMO_WA_LANG") || "fr", params: [qui, logiciel], preview: `${qui} a créé un compte démo ${logiciel} : à activer dans le CRM.`, consent: true, allowRepeat: true }); }
    catch (e) { console.error("demo-activation alerte WhatsApp", errMsg(e)); }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Méthode non autorisée" }, 405);
  try {
    const raw = await req.text(); if (raw.length > 4096) throw new HttpError(413, "Requête trop volumineuse");
    let b: Record<string, unknown> = {}; try { b = JSON.parse(raw); } catch { throw new HttpError(400, "JSON invalide"); }
    const action = String(b.action ?? "");

    // Approbation : réservée aux opérateurs connectés au CRM (JWT). Renvoie le code et le lien à l'opérateur ; envoi automatique au prospect si envoi = "auto".
    if (action === "approuver") {
      await requireOperator(req);
      const id = propre(b.id, 40); if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, "Compte invalide");
      const code = code6(), { data: cur } = await db().from("crm_demo_comptes").select("logiciel, erp_ref").eq("id", id).maybeSingle();
      if (!cur) throw new HttpError(404, "Compte démo introuvable");
      const { data, error } = await db().rpc("crm_demo_approuver", { p_id: id, p_code_hash: await hmac(await sel(), `${cur.logiciel}|${cur.erp_ref}|${code}`), p_ttl_min: 1440 });
      if (error) { if (error.code === "P0409") throw new HttpError(409, "Compte déjà activé"); throw error; }
      const c = (data as { logiciel: string; erp_ref: string; nom: string | null; email: string | null; telephone: string | null; canal: "email" | "whatsapp" }[])[0];
      const lien = `${BASE()}/demo/${c.logiciel}.html?a=${c.erp_ref}.${code}`;
      const message = `Bonjour${c.nom ? " " + c.nom : ""}, votre compte démo ${c.logiciel} est validé. Activez-le ici : ${lien} (code : ${code}, valable 24 h). SANIX AFRICA`;
      let envoye = false;
      if (b.envoi === "auto") {
        try {
          if (c.canal === "email" && c.email) {
            const html = `<p>Bonjour${c.nom ? " " + ESC(c.nom) : ""},</p><p>Votre compte démo <b>${ESC(c.logiciel)}</b> est validé.</p><p><a href="${lien}" style="background:#0e7490;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:700">Activer ma démo</a></p><p>Ou saisissez ce code : <b style="font-size:24px;letter-spacing:5px">${code}</b> (valable 24 h).</p><p>SANIX AFRICA</p>`;
            await sendSystemMail(await gmailDeps(), { to: c.email, subject: `Votre démo est validée — code ${code}`, html, from_name: "SANIX AFRICA" });
          } else if (c.telephone) await envoyer("whatsapp", c.telephone, code, c.logiciel);
          else throw new HttpError(400, "Aucun contact pour ce canal");
          envoye = true;
        } catch (e) {
          if (e instanceof HttpError) throw e;
          throw new HttpError(502, "Envoi automatique impossible : " + (e instanceof GmailError || e instanceof WaError ? e.message : "erreur") + ". Utilisez « Envoyer moi-même ».");
        }
      }
      const wa_url = c.telephone ? `https://wa.me/${c.telephone}?text=${encodeURIComponent(message)}` : null;
      const mail_url = c.email ? `mailto:${c.email}?subject=${encodeURIComponent("Votre démo " + c.logiciel + " est validée")}&body=${encodeURIComponent(message)}` : null;
      return json(req, { ok: true, code, lien, message, envoye, canal: c.canal, wa_url, mail_url });
    }

    const logiciel = propre(b.logiciel, 61), erpRef = propre(b.erp_ref, 120);
    // Sans clé : seules les actions des pages démo publiques (identifiant de session aléatoire, limites anti-abus côté base, approbation manuelle).
    const sansCle = !req.headers.get("x-demo-key") && ["demander", "activate", "status"].includes(action);
    if (sansCle) { if (!SLUG.test(logiciel) || !PUBLIC_REF.test(erpRef)) throw new HttpError(400, "Logiciel ou session invalide"); }
    else await authentifier(req, logiciel);
    if (!erpRef) throw new HttpError(400, "erp_ref requis (identifiant du compte côté ERP)");

    if (action === "demander") {
      const email = propre(b.email, 254).toLowerCase(), tel = normPhone(b.telephone);
      const canal = b.canal === "email" ? "email" : "whatsapp";
      if (canal === "email" && !validEmail(email)) throw new HttpError(400, "E-mail valide requis");
      if (canal === "whatsapp" && !tel) throw new HttpError(400, "Numéro WhatsApp valide requis");
      const nom = propre(b.nom, 200), ent = propre(b.entreprise, 200);
      const { data, error } = await db().rpc("crm_demo_demander", { p_logiciel: logiciel, p_erp_ref: erpRef, p_nom: nom || null, p_entreprise: ent || null, p_email: validEmail(email) ? email : null, p_telephone: tel || null, p_canal: canal });
      if (error) { if (error.code === "P0429") throw new HttpError(429, error.message); throw error; }
      const c = (data as { statut: string; nouveau: boolean }[])[0];
      if (c.nouveau) await alerter(nom, ent, propre(b.logiciel_nom, 80) || logiciel, canal, canal === "email" ? email : tel);
      return json(req, { ok: true, statut: c.statut });
    }

    if (action === "status") {
      const { data, error } = await db().rpc("crm_demo_etat", { p_logiciel: logiciel, p_erp_ref: erpRef });
      if (error) throw error;
      return json(req, { ok: true, ...(data as object) });
    }

    if (action === "register") {
      const email = propre(b.email, 254).toLowerCase(), tel = normPhone(b.telephone);
      const canal = b.canal === "email" ? "email" : b.canal === "whatsapp" ? "whatsapp" : (tel ? "whatsapp" : "email");
      if (canal === "email" && !validEmail(email)) throw new HttpError(400, "E-mail valide requis pour recevoir le code");
      if (canal === "whatsapp" && !tel) throw new HttpError(400, "Numéro WhatsApp valide requis pour recevoir le code");
      const code = code6(), s = await sel();
      const { data, error } = await db().rpc("crm_demo_enregistrer", {
        p_logiciel: logiciel, p_erp_ref: erpRef, p_nom: propre(b.nom, 200) || null, p_entreprise: propre(b.entreprise, 200) || null,
        p_email: validEmail(email) ? email : null, p_telephone: tel || null, p_canal: canal, p_code_hash: await hmac(s, `${logiciel}|${erpRef}|${code}`), p_ttl_min: TTL_MIN, p_tenant_ref: propre(b.tenant_ref, 120) || null,
      });
      if (error) { if (error.code === "P0429") throw new HttpError(429, error.message); throw error; }
      const c = (data as { id: string; statut: string; canal: "email" | "whatsapp" }[])[0];
      if (c.statut === "active" || c.statut === "converti") return json(req, { ok: true, statut: c.statut, deja: true });
      // Le canal d'un compte existant fait foi (e-mail ou numéro d'origine).
      const { data: cpt } = await db().from("crm_demo_comptes").select("email, telephone").eq("id", c.id).single();
      const dest = c.canal === "email" ? cpt?.email : cpt?.telephone;
      try { await envoyer(c.canal, String(dest ?? ""), code, propre(b.logiciel_nom, 80) || logiciel); }
      catch (e) {
        const m = e instanceof GmailError || e instanceof WaError ? e.message : "envoi impossible";
        console.error("demo-activation envoi", errMsg(e));
        throw new HttpError(502, "Code non envoyé : " + m);
      }
      await db().rpc("crm_demo_code_envoye", { p_id: c.id });
      return json(req, { ok: true, statut: "code_envoye", canal: c.canal, expire_min: TTL_MIN });
    }

    if (action === "activate") {
      const code = propre(b.code, 12).replace(/\s/g, "");
      if (!/^\d{6}$/.test(code)) throw new HttpError(400, "Code à 6 chiffres requis");
      const { data, error } = await db().rpc("crm_demo_activer", { p_logiciel: logiciel, p_erp_ref: erpRef, p_code_hash: await hmac(await sel(), `${logiciel}|${erpRef}|${code}`) });
      if (error) throw error;
      const r = data as { ok: boolean; erreur?: string };
      return json(req, r, r.ok ? 200 : r.erreur === "introuvable" ? 404 : r.erreur === "trop_essais" ? 429 : 400);
    }
    throw new HttpError(400, "Action inconnue");
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status);
    console.error("demo-activation", errMsg(e));
    return json(req, { error: "Erreur interne" }, 500);
  }
});
