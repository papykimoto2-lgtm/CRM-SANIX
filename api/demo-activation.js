// SANIX — passerelle serveur des démos publiques (aucune clé à configurer : l'activation est validée à la main par le propriétaire dans le CRM).
//  GET  ?logiciel=slug                       → { actif } (barrière d'inscription affichée, sauf si DEMO_GATE_OFF=1)
//  POST { action: demander|activate, logiciel, compte, ... } → relayé à la fonction Edge demo-activation du CRM.
// Variables Vercel (facultatives) : SANIX_CRM_URL (défaut : projet CRM) ; DEMO_GATE_OFF=1 (coupe la barrière sur toutes les démos).
const CRM_URL = (process.env.SANIX_CRM_URL || "https://izgpvhwhbrgeagjfhfli.supabase.co").replace(/\/$/, "");
const SLUG = /^[a-z0-9][a-z0-9-]{1,60}$/;
// Démos en accès libre (sans inscription ni code) : défaut + variable Vercel DEMO_LIBRES (slugs séparés par des virgules).
const LIBRES = ["immosuite-erp"].concat(String(process.env.DEMO_LIBRES || "").split(",")).map((x) => x.trim()).filter(Boolean);
const COMPTE = /^[a-f0-9-]{16,64}$/;
const txt = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
const memeOrigine = (req) => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === String(req.headers.host || ""); } catch { return false; } };

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store"); res.setHeader("X-Content-Type-Options", "nosniff");
  const rep = (s, o) => res.status(s).json(o);
  try {
    if (req.method === "GET") {
      const slug = txt(req.query && req.query.logiciel, 61);
      return rep(200, { actif: SLUG.test(slug) && process.env.DEMO_GATE_OFF !== "1" && !LIBRES.includes(slug) });
    }
    if (req.method !== "POST") return rep(405, { error: "Méthode non autorisée" });
    if (!memeOrigine(req)) return rep(403, { error: "Origine refusée" });
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const slug = txt(b.logiciel, 61), compte = txt(b.compte, 64), action = b.action;
    if (!SLUG.test(slug) || process.env.DEMO_GATE_OFF === "1") return rep(404, { error: "Démo avec compte non disponible" });
    if (!COMPTE.test(compte)) return rep(400, { error: "Identifiant de session invalide" });
    let corps;
    if (action === "demander") corps = { action, nom: txt(b.nom, 120), entreprise: txt(b.entreprise, 120), email: txt(b.email, 254), telephone: txt(b.telephone, 30), canal: b.canal === "email" ? "email" : "whatsapp", logiciel_nom: txt(b.logiciel_nom, 80) };
    else if (action === "activate") corps = { action, code: txt(b.code, 12) };
    else return rep(400, { error: "Action inconnue" });
    const r = await fetch(CRM_URL + "/functions/v1/demo-activation", {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...corps, logiciel: slug, erp_ref: compte }),
    });
    const j = await r.json().catch(() => ({}));
    // Ne relaie que le nécessaire (jamais de détail interne).
    const out = { ok: j.ok === true, statut: j.statut, canal: j.canal, expire_min: j.expire_min, erreur: j.erreur, restants: j.restants, error: j.error };
    return rep(r.status === 401 ? 502 : r.status, out);
  } catch (e) {
    return rep(500, { error: "Erreur interne" });
  }
};
