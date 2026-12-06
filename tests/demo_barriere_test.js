// SANIX CRM Pro : barrière des démos publiques (demande → validation manuelle → code ou lien) + passerelle api/demo-activation. node demo_barriere_test.js
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
const racine = path.join(__dirname, "..");
// Faux serveur CRM (fonction Edge demo-activation) : enregistre les appels reçus.
const appels = []; let crm;
function fauxCrm() { return new Promise((res) => { crm = http.createServer((req, rep) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
  const j = JSON.parse(b || "{}"); appels.push({ cle: req.headers["x-demo-key"], j }); rep.setHeader("content-type", "application/json");
  if (j.action === "demander") return rep.end(JSON.stringify({ ok: true, statut: "en_attente" }));
  if (j.code === "123456") return rep.end(JSON.stringify({ ok: true, statut: "active" }));
  if (j.code === "999999") { rep.statusCode = 400; return rep.end(JSON.stringify({ ok: false, erreur: "expire" })); }
  if (j.code === "555555") { rep.statusCode = 400; return rep.end(JSON.stringify({ ok: false, erreur: "en_attente" })); }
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
    console.log("▶ barrière coupée (DEMO_GATE_OFF=1) : démo ouverte");
    process.env.DEMO_GATE_OFF = "1";
    await page.goto(url); await page.waitForTimeout(500);
    ok((await page.locator("#gate").count()) === 0, "pas de barrière quand elle est coupée");
    delete process.env.DEMO_GATE_OFF;
    console.log("▶ demande d'accès puis saisie du code reçu");
    await page.goto(url); await page.waitForTimeout(600);
    ok(await page.locator("#gate").isVisible(), "barrière affichée sans aucune clé à configurer");
    await page.locator("#g-b").click(); await page.waitForTimeout(150);
    ok((await page.locator("#g-m").innerText()).includes("numéro"), "contact obligatoire");
    ok((await page.locator("#g-c").inputValue()) === "whatsapp", "canal par défaut : WhatsApp");
    await page.fill("#g-n", "Awa Koné"); await page.fill("#g-v", "07 79 18 10 75"); await page.locator("#g-b").click(); await page.waitForTimeout(500);
    const r = appels.find((a) => a.j.action === "demander");
    ok(r && !r.cle && r.j.logiciel === "hotelsuite-erp" && r.j.telephone === "2250779181075" && r.j.canal === "whatsapp", "demande relayée au CRM sans clé, numéro normalisé (225…)");
    ok(/^[a-f0-9-]{16,64}$/.test(r.j.erp_ref), "identifiant de compte anonyme généré par le navigateur");
    ok(await page.locator("#g-x").isVisible() && (await page.locator("#g-i").innerText()).includes("Demande reçue"), "demande reçue : saisie du code affichée");
    const lienWa = await page.locator("#g-w").getAttribute("href");
    ok(await page.locator("#g-w").isVisible() && lienWa.startsWith("https://wa.me/2250779181075?text=") && decodeURIComponent(lienWa).includes("Awa Koné") && decodeURIComponent(lienWa).includes("2250779181075"), "bouton WhatsApp vers le propriétaire avec le message pré-rempli");
    await page.fill("#g-x", "555555"); await page.locator("#g-a").click(); await page.waitForTimeout(400);
    ok((await page.locator("#g-m").innerText()).includes("pas encore validé"), "code avant validation : message d'attente");
    await page.fill("#g-x", "000000"); await page.locator("#g-a").click(); await page.waitForTimeout(400);
    ok((await page.locator("#g-m").innerText()).includes("incorrect"), "mauvais code refusé");
    await page.fill("#g-x", "123456"); await page.locator("#g-a").click(); await page.waitForTimeout(400);
    ok((await page.locator("#gate").count()) === 0, "bon code : démo débloquée");
    ok(await page.evaluate(() => typeof App !== "undefined" && App.state.reservations.length > 0 && App.state.chambres.length > 0) && (await page.locator("#demo-bandeau").count()) === 1, "démo débloquée : le vrai ERP s'ouvre avec ses données fictives");
    await page.reload(); await page.waitForTimeout(500);
    ok((await page.locator("#gate").count()) === 0, "après rechargement : pas de nouvelle barrière");
    console.log("▶ lien d'activation reçu par le prospect");
    const ctx2 = await browser.newContext(), p2 = await ctx2.newPage(); const ref = "a1b2c3d4-e5f6-4789-8abc-0123456789ab";
    await p2.goto(url + "?a=" + ref + ".123456"); await p2.waitForTimeout(700);
    ok((await p2.locator("#gate").count()) === 0 && !p2.url().includes("a="), "lien valide : activation automatique et adresse nettoyée");
    const act = appels.filter((a) => a.j.action === "activate" && a.j.erp_ref === ref);
    ok(act.length === 1 && act[0].j.code === "123456", "le lien active la session indiquée dans le lien");
    const ctx3 = await browser.newContext(), p3 = await ctx3.newPage();
    await p3.goto(url + "?a=" + ref + ".999999"); await p3.waitForTimeout(700);
    ok(await p3.locator("#gate").isVisible() && (await p3.locator("#g-m").innerText()).includes("expiré"), "lien expiré : barrière avec message");
    await ctx2.close(); await ctx3.close();
    console.log("▶ ERP avec essai propre (ImmoSuite) : redirection après activation");
    const urlImmo = url.replace("hotelsuite-erp.html", "immosuite-erp.html"), ctx4 = await browser.newContext(), p4 = await ctx4.newPage(); let cible = null;
    await ctx4.route("https://crm-sanix.vercel.app/essai/**", (r) => { cible = r.request().url(); r.fulfill({ status: 200, contentType: "text/html", body: "<title>essai</title>" }); });
    await p4.goto(urlImmo); await p4.waitForTimeout(600);
    ok(await p4.locator("#gate").isVisible(), "barrière affichée sur la démo d'ImmoSuite");
    await p4.fill("#g-v", "07 00 00 00 01"); await p4.locator("#g-b").click(); await p4.waitForTimeout(400);
    await p4.fill("#g-x", "123456"); await p4.locator("#g-a").click(); await p4.waitForTimeout(800);
    ok(cible === "https://crm-sanix.vercel.app/essai/immosuite/essai.html", "code valide : le prospect est envoyé vers l'essai d'ImmoSuite (" + cible + ")");
    await ctx4.close();
    console.log("▶ passerelle");
    const ancien = await page.evaluate(async () => (await fetch("/api/demo-activation", { method: "POST", body: JSON.stringify({ action: "register", logiciel: "hotelsuite-erp", compte: "a".repeat(20) }) })).status);
    ok(ancien === 400, "action inconnue (ancien envoi automatique) : refusée");
    const mauvais = await page.evaluate(async () => (await fetch("/api/demo-activation", { method: "POST", body: JSON.stringify({ action: "demander", logiciel: "hotelsuite-erp", compte: "../../x" }) })).status);
    ok(mauvais === 400, "identifiant de session invalide : refusé");
    ok(!/sdk_/.test(await page.content()), "la clé n'apparaît jamais dans la page");
    ok(errors.length === 0, "aucune erreur JavaScript (" + errors.join("; ") + ")");
    console.log("\nTOUT EST OK");
  } finally { await browser.close(); srv2.close(); crm.close(); }
})().catch((e) => { console.error(e.message); process.exit(1); });
