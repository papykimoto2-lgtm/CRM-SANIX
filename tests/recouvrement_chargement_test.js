// SANIX CRM Pro : l'écran Recouvrement se charge quel que soit le chemin d'accès (navigate() en code, clic sur l'onglet) et dit clairement quand la session est absente. node tests/recouvrement_chargement_test.js
const { chromium } = require("playwright"); const http = require("http"); const fs = require("fs"); const path = require("path");
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
const root = path.join(__dirname, "..");
const srv = http.createServer((req, res) => { let f = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (f.endsWith("/")) f += "index.html"; if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const ext = path.extname(f); res.writeHead(200, { "Content-Type": ext === ".js" ? "text/javascript; charset=utf-8" : ext === ".css" ? "text/css" : ext === ".json" ? "application/json" : "text/html; charset=utf-8" }); fs.createReadStream(f).pipe(res); });
(async () => {
  await new Promise((r) => srv.listen(4472, r)); const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 400, height: 860 }, serviceWorkers: "block" }); const page = await ctx.newPage(); const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  await page.goto("http://localhost:4472/index.html"); await page.waitForTimeout(1200);
  const txt = () => page.evaluate(() => document.getElementById("recouvrement-root")?.innerText || "");
  await page.evaluate(() => navigate("recouvrement", null)); await page.waitForTimeout(1200);
  let t = await txt();
  ok(!/Chargement du module/.test(t), "navigate() appelé en code : l'écran ne reste pas bloqué sur « Chargement… »");
  ok(/Session CRM\/Supabase absente/.test(t) && /Réessayer/.test(t), "session absente : message clair et bouton Réessayer");
  await page.evaluate(() => navigate("comptabilite", null)); await page.waitForTimeout(400);
  await page.evaluate(() => { document.getElementById("recouvrement-root").innerHTML = '<div class="card"><p class="muted">Chargement du module de recouvrement…</p></div>'; });
  await page.locator(".grp-tab", { hasText: "Recouvrement" }).first().evaluate((el) => el.click()); await page.waitForTimeout(1200);
  t = await txt(); ok(!/Chargement du module/.test(t) && /Réessayer/.test(t), "clic sur l'onglet Recouvrement : même résultat");
  await page.evaluate(() => { document.getElementById("recouvrement-root").innerHTML = '<div class="card"><p class="muted">Chargement du module de recouvrement…</p></div>'; });
  await page.waitForTimeout(4600); t = await txt(); ok(!/Chargement du module/.test(t), "filet : si « Chargement… » dure, le module se relance seul");
  ok(errs.length === 0, "aucune erreur JavaScript " + errs.slice(0, 2).join("|"));
  await b.close(); srv.close(); console.log("\nRecouvrement (chargement) : TOUT EST OK");
})().catch((e) => { console.error(e.message); process.exit(1); });
