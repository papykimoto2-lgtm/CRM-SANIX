// SANIX CRM Pro : écran « Relances automatiques » (carte d'état + détail) — rendu réel dans Chromium avec un faux Supabase. node tests/relance_detail_ecran_test.js
const { chromium } = require("playwright"); const http = require("http"); const fs = require("fs"); const path = require("path");
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
const root = path.join(__dirname, "..");
const HARNESS = `<!doctype html><div id="main"></div><div id="modal" hidden><div id="modal-box"></div></div><script type="module">
    import { S } from "http://localhost:4461/company/state.js"; import * as SALES from "http://localhost:4461/company/sales.js"; window.SALES = SALES;
    const file = Array.from({ length: 12 }, (_, i) => ({ rang: i + 1, nom: "Société " + (i + 1), email: "c" + (i + 1) + "@ex.ci", objet: "Objet " + (i + 1), envois: 1 + (i % 2), dernier_envoi: "2026-11-20T10:00:00Z", retard_jours: 8 - (i % 4) }));
    const hist = [{ email: "ok@ex.ci", nom: "Envoyée SA", objet: "Relance : A", status: "envoye", error: null, sent_at: "2026-12-02T09:00:00Z" }, { email: "mort@ex.ci", nom: "Morte SA", objet: "Relance : B", status: "echec", error: "Adresse non vérifiée : domaine inexistant", sent_at: "2026-12-02T09:01:00Z" }, { email: "rep@ex.ci", nom: "Répondue SA", objet: "Relance : C", status: "repondu", error: null, sent_at: "2026-12-02T09:02:00Z", replied_at: "2026-12-02T11:00:00Z" }];
    const etat = { actif: true, plafond_jour: 25, max_envois: 3, heure_debut: 9, heure_fin: 17, envoyes_24h: 3, en_attente: 12, peut_regler: true };
    const rows = { crm_mails: [], ai_prospects: [] };
    const chain = (t) => { const c = { select: () => c, order: () => c, limit: () => c, eq: () => c, in: () => c, neq: () => c, not: () => c, gte: () => c, then: (r) => r({ data: rows[t] ?? [], error: null }) }; return c; };
    S.sb = { from: (t) => chain(t), rpc: async (n) => ({ data: n === "crm_relance_auto_detail" ? { file, historique: hist } : n === "crm_relance_auto_etat" ? etat : n === "crm_mail_state" ? { lecture_reponses: true } : null, error: null }) };
    S.user = { role: "direction" }; window.__ready = true;
  </script>`;
const srv = http.createServer((req, res) => { if (req.url === "/__h") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(HARNESS); } const f = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": f.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8" }); fs.createReadStream(f).pipe(res); });
(async () => {
  await new Promise((r) => srv.listen(4461, r)); const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 420, height: 900 } }); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto("http://localhost:4461/__h"); await page.waitForFunction(() => window.__ready, null, { timeout: 8000 }).catch(() => {});
  ok(await page.evaluate(() => !!window.SALES), "module sales.js chargé : " + errors.slice(0, 2).join("|"));
  await page.evaluate(async () => { await window.SALES.loadRelances(); });
  await page.evaluate(() => window.SALES.salesAction({ dataset: { act: "sales-relance-detail" } }));
  await page.waitForSelector("#modal:not([hidden]) table", { timeout: 4000 });
  const t = await page.evaluate(() => document.querySelector("#modal-box").innerText);
  ok(/Relances automatiques/.test(t) && /Active/.test(t) && /12 en attente/.test(t), "en-tête : état, plafond, nombre en attente");
  ok(/Société 1\b/.test(t) && /Société 12/.test(t) && /Objet 1\b/.test(t), "la file liste chaque contact avec son dernier e-mail");
  ok((t.match(/≈/g) || []).length === 12, "chaque ligne de la file a un envoi estimé");
  ok(/Envoyée/.test(t) && /Non envoyée/.test(t) && /domaine inexistant/.test(t) && /Réponse reçue/.test(t), "historique : envoyée, non envoyée (cause), réponse reçue");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= 420), "pas de débordement sur téléphone");
  ok(errors.length === 0, "aucune erreur JavaScript " + errors.slice(0, 2).join("|"));
  await b.close(); srv.close(); console.log("\nÉcran des relances automatiques : TOUT EST OK");
})().catch((e) => { console.error(e.message); process.exit(1); });
