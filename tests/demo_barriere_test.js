// SANIX CRM Pro : barrière d'inscription des démos publiques (code par WhatsApp/e-mail) + passerelle api/demo-activation. node demo_barriere_test.js
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
const racine = path.join(__dirname, "..");
// Faux serveur CRM (fonction Edge demo-activation) : enregistre les appels reçus.
const appels = []; let crm;
function fauxCrm() { return new Promise((res) => { crm = http.createServer((req, rep) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
  const j = JSON.parse(b || "{}"); appels.push({ cle: req.headers["x-demo-key"], j }); rep.setHeader("content-type", "application/json");
  if (j.action === "register") return rep.end(JSON.stringify({ ok: true, statut: "code_envoye", canal: j.canal, expire_min: 15 }));
  if (j.code === "123456") return rep.end(JSON.stringify({ ok: true, statut: "active" }));
  rep.statusCode = 400; rep.end(JSON.stringify({ ok: false, erreur: "code_invalide", restants: 4 })); }); }).listen(0, () => res(crm.address().port)); }); }
(async () => {
  const port = await fauxCrm(), browser = await chromium.launch();
  process.env.SANIX_CRM_URL = "http://localhost:" + port; // lu à l'import de la passerelle
  const h2 = require("../api/demo-activation.js");
  // Faux hébergeur : sert demo/ et /api/demo-activation avec la vraie fonction Vercel.
  const srv2 = await new Promise((res) => { const s = http.createServer(async (req, rep) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/api/demo-activation") { let b = ""; req.on("data", (d) => (b += d)); await new Promise((r) => req.on("end", r));
      const r = { status(c) { rep.statusCode = c; return r; }, json(o) { rep.setHeader("content-type", "application/json"); rep.end(JSON.stringify(o)); }, setHeader(k, v) { rep.setHeader(k, v); } };
      return h2({ method: req.method, headers: req.headers, query: Object.fromEntries(u.searchParams), body: b }, r); }
    const f = path.join(racine, u.pathname); if (!f.startsWith(racine) || !fs.existsSync(f)) { rep.statusCode = 404; return rep.end(); }
    rep.setHeader("content-type", "text/html; charset=utf-8"); rep.end(fs.readFileSync(f)); }).listen(0, () => res(s)); });
  const url = "http://localhost:" + srv2.address().port + "/demo/hotelsuite-erp.html";
  try {
    const ctx = await browser.newContext(), page = await ctx.newPage(), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    console.log("▶ clé absente : démo ouverte, aucune barrière");
    delete process.env.DEMO_KEY_HOTELSUITE_ERP;
    await page.goto(url); await page.waitForTimeout(500);
    ok((await page.locator("#gate").count()) === 0, "pas de barrière sans clé configurée");
    console.log("▶ clé configurée : barrière, code, activation");
    process.env.DEMO_KEY_HOTELSUITE_ERP = "sdk_" + "b".repeat(64);
    await page.goto(url); await page.waitForTimeout(600);
    ok(await page.locator("#gate").isVisible(), "barrière affichée");
    await page.locator("#g-b").click(); await page.waitForTimeout(150);
    ok((await page.locator("#g-m").innerText()).includes("e-mail"), "contact obligatoire");
    ok((await page.locator("#g-c").inputValue()) === "email", "canal par défaut : e-mail");
    await page.selectOption("#g-c", "whatsapp"); await page.fill("#g-n", "Awa Koné"); await page.fill("#g-v", "07 79 18 10 75"); await page.locator("#g-b").click(); await page.waitForTimeout(500);
    const r = appels.find((a) => a.j.action === "register");
    ok(r && r.cle === "sdk_" + "b".repeat(64) && r.j.logiciel === "hotelsuite-erp" && r.j.telephone === "2250779181075" && r.j.canal === "whatsapp", "inscription relayée au CRM avec la clé du logiciel et le numéro normalisé (225…)");
    ok(/^[a-f0-9-]{16,64}$/.test(r.j.erp_ref), "identifiant de compte anonyme généré par le navigateur");
    ok(await page.locator("#g-x").isVisible(), "saisie du code affichée");
    await page.fill("#g-x", "000000"); await page.locator("#g-a").click(); await page.waitForTimeout(400);
    ok((await page.locator("#g-m").innerText()).includes("incorrect"), "mauvais code refusé");
    await page.fill("#g-x", "123456"); await page.locator("#g-a").click(); await page.waitForTimeout(400);
    ok((await page.locator("#gate").count()) === 0, "bon code : démo débloquée");
    await page.reload(); await page.waitForTimeout(500);
    ok((await page.locator("#gate").count()) === 0, "après rechargement : pas de nouvelle barrière");
    console.log("▶ passerelle");
    const direct = await page.evaluate(async (b) => { const x = await fetch("/api/demo-activation", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify(b) }); return x.status; }, { action: "register", logiciel: "inconnu-erp", compte: "a".repeat(20) });
    ok(direct === 404, "logiciel sans clé : refusé");
    const mauvais = await page.evaluate(async () => (await fetch("/api/demo-activation", { method: "POST", body: JSON.stringify({ action: "register", logiciel: "hotelsuite-erp", compte: "../../x" }) })).status);
    ok(mauvais === 400, "identifiant de session invalide : refusé");
    ok(!/sdk_/.test(await page.content()), "la clé n'apparaît jamais dans la page");
    ok(errors.length === 0, "aucune erreur JavaScript (" + errors.join("; ") + ")");
    console.log("\nTOUT EST OK");
  } finally { await browser.close(); srv2.close(); crm.close(); }
})().catch((e) => { console.error(e.message); process.exit(1); });
