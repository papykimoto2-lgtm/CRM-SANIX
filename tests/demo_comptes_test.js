// SANIX CRM Pro : comptes démo (activations, clés, conversion) dans Présentations & Démos. node demo_comptes_test.js
const { chromium } = require("playwright");
const { start } = require("../company/tests/server.js");
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
(async () => {
  const server = await start(4244), browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
    await require("./helpers/crm_fixture.js").installer(ctx);
    await ctx.addInitScript(() => { class Chart { constructor() {} update() {} destroy() {} resize() {} static register() {} } Chart.defaults = { font: {}, plugins: { legend: { labels: {} } } }; window.Chart = Chart; });
    const page = await ctx.newPage(), errors = [];
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message)); page.on("dialog", (d) => d.accept());
    await page.goto("http://localhost:4244/index.html"); await page.waitForTimeout(1200);
    await page.evaluate(() => { currentUser = USERS.find((u) => u.role === "super_admin"); enterApp(currentUser); }); await page.waitForTimeout(1800);
    await page.evaluate(() => { window.__v = []; window.__cle = null;
      window.__comptes = [{ id: "c1", logiciel: "hotelsuite-erp", nom: "Awa", entreprise: "Hôtel <b>Palmier</b>", email: null, telephone: "2250779181075", canal: "whatsapp", statut: "active", created_at: "2026-12-05T10:00:00Z" }, { id: "c2", logiciel: "hotelsuite-erp", nom: "Koffi", entreprise: null, email: "k@ex.ci", telephone: null, canal: "email", statut: "code_envoye", created_at: "2026-12-06T10:00:00Z" }, { id: "c3", logiciel: "autogarage-pro", nom: "Yao", entreprise: "Garage Yao", email: null, telephone: "2250700000001", canal: "whatsapp", statut: "en_attente", created_at: "2026-12-06T11:00:00Z" }];
      window.aisApi = async (p, o) => { const b = o && o.body ? JSON.parse(o.body) : {}; window.__v.push({ p, b });
        if (p.includes("/functions/v1/demo-activation")) { window.__comptes.find((c) => c.id === b.id).statut = "code_envoye"; return { ok: true, code: "123456", lien: "https://crm-sanix.vercel.app/demo/autogarage-pro.html?a=x.123456", message: "Bonjour Yao, votre compte démo est validé. Lien : https://crm-sanix.vercel.app/demo/autogarage-pro.html?a=x.123456", envoye: b.envoi === "auto", canal: "whatsapp", wa_url: "https://wa.me/2250700000001?text=Bonjour", mail_url: null }; }
        if (p.includes("crm_demo_stats")) return { total: 2, actives: 1, converties: 0, delai_moyen_min: 4, par_logiciel: [{ logiciel: "hotelsuite-erp", crees: 2, actives: 1, convertis: 0 }], par_jour: [] };
        if (p.includes("crm_demo_comptes")) return window.__comptes;
        if (p.includes("crm_demo_cles_etat")) return [];
        if (p.includes("crm_demo_cle_creer")) return (window.__cle = "sdk_" + "a".repeat(64));
        if (p.includes("crm_demo_convertir")) { window.__comptes[0].statut = "converti"; return null; }
        return null; }; });
    await page.evaluate(() => navigate("presentations", null)); await page.waitForTimeout(800);
    const carte = page.locator("#demo-comptes"); const txt = async () => await carte.innerText();
    ok(await carte.isVisible(), "carte « Comptes démo » affichée");
    ok((await txt()).includes("Taux d'activation") && (await txt()).includes("50 %"), "taux d'activation calculé (1 sur 2)");
    ok((await txt()).includes("hotelsuite-erp") && (await txt()).includes("Code envoyé") && (await txt()).includes("✅ Activé"), "statuts par compte");
    ok(!(await carte.locator("b").count()), "le nom saisi par un prospect est échappé (pas de HTML injecté)");
    ok((await txt()).includes("À activer") && (await txt()).includes("Garage Yao"), "demande en attente affichée avec l'indicateur « À activer »");
    ok((await carte.locator("table").last().locator("tbody tr").first().innerText()).includes("Garage Yao"), "les demandes à activer passent en tête");
    await carte.locator('[data-appr=c3][data-mode=manuel]').click(); await page.waitForTimeout(400);
    ok(await page.evaluate(() => window.__v.some((x) => x.p.includes("demo-activation") && x.b.action === "approuver" && x.b.id === "c3" && x.b.envoi === "manuel")), "approbation manuelle demandée à la fonction Edge");
    ok((await txt()).includes("123456") && (await carte.locator('a[href^="https://wa.me/"]').count()) === 1, "message prêt avec le bouton WhatsApp");
    await carte.locator("#dc-ap-x").click();
    await carte.locator('[data-appr=c3][data-mode=auto]').click(); await page.waitForTimeout(400);
    ok(await page.evaluate(() => window.__v.some((x) => x.b.envoi === "auto")) && (await txt()).includes("envoyés au prospect automatiquement"), "activation automatique : confirmation affichée");
    await carte.locator("summary").click();
    await page.locator("#dc-log").selectOption("hotelsuite-erp"); await page.locator("#dc-cle").click(); await page.waitForTimeout(400);
    ok(await page.locator("#dc-cle-val").innerText() === "sdk_" + "a".repeat(64), "clé affichée une seule fois après création");
    await carte.locator("[data-conv=c1]").click(); await page.waitForTimeout(400);
    ok(await page.evaluate(() => window.__v.some((x) => x.p.includes("crm_demo_convertir") && x.b.p_id === "c1")), "conversion en client appelée");
    ok((await txt()).includes("🏆 Client"), "statut converti affiché");
    ok(errors.length === 0, "aucune erreur JavaScript (" + errors.join("; ") + ")");
    console.log("\nTOUT EST OK");
  } finally { await browser.close(); server.close(); }
})().catch((e) => { console.error(e.message); process.exit(1); });
