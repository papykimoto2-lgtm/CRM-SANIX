// SANIX CRM — activation des comptes démo des logiciels (inscription → code par e-mail ou WhatsApp → activation).
//  POST register | activate | status : appelé par le SERVEUR de chaque ERP (jamais par un navigateur) avec l'en-tête x-demo-key (clé propre au logiciel, créée dans Présentations & Démos).
//  Le code (6 chiffres) n'est jamais renvoyé à l'ERP ni stocké en clair : il part directement au prospect, seul son HMAC est conservé.
// Secrets Edge : ceux de crm-gmail (e-mail) et crm-whatsapp (WhatsApp). Facultatifs : DEMO_WA_TEMPLATE (modèle approuvé Meta, défaut code_activation_demo), DEMO_WA_LANG (défaut fr), DEMO_WA_AUTH=1 (modèle de catégorie Authentification : 1 variable + bouton « Copier le code »).
import { cors, db, errMsg, HttpError, json } from "../_shared/core.ts";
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Méthode non autorisée" }, 405);
  try {
    const raw = await req.text(); if (raw.length > 4096) throw new HttpError(413, "Requête trop volumineuse");
    let b: Record<string, unknown> = {}; try { b = JSON.parse(raw); } catch { throw new HttpError(400, "JSON invalide"); }
    const action = String(b.action ?? ""), logiciel = propre(b.logiciel, 61), erpRef = propre(b.erp_ref, 120);
    await authentifier(req, logiciel);
    if (!erpRef) throw new HttpError(400, "erp_ref requis (identifiant du compte côté ERP)");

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
