// SANIX CRM Pro : bouton « 🧾 Facture » du Recouvrement : ouvre la facture déjà émise, jamais un nouveau numéro. node tests/recouvrement_facture_test.js
const { chromium } = require("playwright"); const http = require("http"); const fs = require("fs"); const path = require("path");
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
const root = path.join(__dirname, "..");
const srv = http.createServer((req, res) => { let f = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (f.endsWith("/")) f += "index.html"; if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const ext = path.extname(f); res.writeHead(200, { "Content-Type": ext === ".js" ? "text/javascript; charset=utf-8" : ext === ".css" ? "text/css" : "text/html; charset=utf-8" }); fs.createReadStream(f).pipe(res); });
const cmd = (id, client, ttc, ac, fac, extra) => Object.assign({ id, ref: "CMD-T-" + id, ttc, tva: Math.round(ttc - ttc / 1.18), date: "2026-11-08", htNet: Math.round(ttc / 1.18), client, htBrut: Math.round(ttc / 1.18), remise: 0, statut: "livree", acompte: ac, sansTva: false, logiciel: "Logiciel test", fac }, extra || {});
(async () => {
  await new Promise((r) => srv.listen(4473, r)); const b = await chromium.launch(); const ctx = await b.newContext({ serviceWorkers: "block" }); const page = await ctx.newPage(); const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  await page.goto("http://localhost:4473/index.html"); await page.waitForTimeout(1200);
  const r = await page.evaluate((mk) => {
    const cmd = new Function("return " + mk)();
    window.saveStore = () => {}; window.lsSave = () => {}; window.__toasts = []; window.showToast = (m) => window.__toasts.push(m); window.__ouvert = []; window.open = () => ({ document: { write: (h) => window.__ouvert.push(h), close() {} } });
    COMMANDES.length = 0;
    COMMANDES.push(cmd("a", "Client A", 1000000, 400000, { num: "SA-FAC-2026-901", date: "2026-11-12", total: 1000000, verse: 400000 }),
                   cmd("b", "Client B", 500001, 100000, { num: "SA-FAC-2026-902", date: "2026-11-12", total: 500000, verse: 100000 }));   // écart d'1 FCFA depuis l'émission
    recouvrementFacture("SA-FAC-2026-901"); const apresA = { ouvert: window.__ouvert.length, num: (COMMANDES[0].fac || {}).num, html: (window.__ouvert[0] || "").includes("SA-FAC-2026-901") };
    recouvrementFacture("SA-FAC-2026-902"); const apresB = { ouvert: window.__ouvert.length, num: (COMMANDES[1].fac || {}).num, toasts: window.__toasts.slice() };
    recouvrementFacture("SA-FAC-2026-999"); return { apresA, apresB, introuvable: window.__toasts.slice(-1)[0] };
  }, cmd.toString().replace(/^/, "") ? `(${cmd.toString()})` : "");
  ok(r.apresA.ouvert === 1 && r.apresA.html && r.apresA.num === "SA-FAC-2026-901", "facture cohérente : ouverte avec son numéro d'origine, aucun nouveau numéro");
  ok(r.apresB.ouvert === 1 && r.apresB.num === "SA-FAC-2026-902" && /nouveau numéro/.test(r.apresB.toasts.join(" ")), "commande modifiée depuis l'émission (1 FCFA d'écart) : impression refusée, numéro inchangé");
  ok(/introuvable/.test(r.introuvable), "numéro inconnu : message clair");
  ok(errs.length === 0, "aucune erreur JavaScript " + errs.slice(0, 2).join("|"));
  await b.close(); srv.close(); console.log("\nRecouvrement (bouton facture) : TOUT EST OK");
})().catch((e) => { console.error(e.message); process.exit(1); });
