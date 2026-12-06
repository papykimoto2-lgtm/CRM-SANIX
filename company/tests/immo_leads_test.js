// Écran « Leads immo » : liste, filtres, anonymisation visible, revue, export CSV. node company/tests/immo_leads_test.js
const { launch, newPage, ok } = require("./harness.js");
(async () => {
  const { server, browser, port } = await launch(4299);
  try {
    const init = `window.__FIX.immo_leads = [
      {id:"l1",type:"groupe",nom:null,organisation:"Mutuelle Habitat Plateau",fonction:null,ville:"Abidjan",commune:"Plateau",telephone:null,email:null,signal_achat:"Projet d'achat groupé de 40 maisons",type_bien:"groupe",budget_estime:1200000000,nb_unites:40,score:78,priorite:"prioritaire",source_url:"https://ex.ci/mutuelle",base_legale:"interet_legitime_b2b",statut_revue:"a_revoir",notes:null,created_at:"2026-12-06T10:00:00Z"},
      {id:"l2",type:"particulier",nom:null,organisation:null,fonction:null,ville:"Abidjan",commune:"Bingerville",telephone:null,email:null,signal_achat:"Cherche une villa <b>4 pièces</b>",type_bien:"individuel",budget_estime:null,nb_unites:1,score:35,priorite:"a_developper",source_url:"javascript:alert(1)",base_legale:"public_professionnel",statut_revue:"a_revoir",notes:null,created_at:"2026-12-06T09:00:00Z"},
      {id:"l3",type:"employeur",nom:null,organisation:"=HYPERLINK(\\"x\\")",fonction:null,ville:"Abidjan",commune:"Cocody",telephone:"0707000003",email:null,signal_achat:"Logement du personnel",type_bien:"lot",budget_estime:null,nb_unites:12,score:50,priorite:"a_developper",source_url:"https://ex.ci/e",base_legale:"public_professionnel",statut_revue:"retenu",notes:null,created_at:"2026-12-06T08:00:00Z"}];`;
    const { page, errors } = await newPage(browser, { w: 1300, h: 900, init });
    await page.goto(`http://localhost:${port}/company/`); await page.waitForSelector("#app:not([hidden])"); await page.waitForTimeout(800);
    await page.click("#tabs button[data-id=sales]"); await page.waitForTimeout(400);
    await page.click("[data-act=sales-vue][data-vue=immo]"); await page.waitForTimeout(400);
    const rows = () => page.locator("#main tbody tr").count();
    ok((await rows()) === 3, "3 leads listés");
    const t = await page.locator("#main tbody").innerText();
    ok(/Anonyme \(sans opt-in\)/.test(t) && !/Koffi/.test(t), "particulier sans opt-in : affiché anonyme");
    ok((await page.locator("#main tbody b").allInnerTexts()).includes("78") && (await page.locator("#main tbody tr").first().innerText()).includes("78"), "tri par score (78 en tête)");
    ok((await page.locator("#main tbody").innerHTML()).includes("&lt;b&gt;4 pièces") && (await page.locator("#main tbody b", { hasText: "4 pièces" }).count()) === 0, "signal d'achat échappé (pas d'injection HTML)");
    ok((await page.locator("#main tbody a[href^='javascript']").count()) === 0 && (await page.locator("#main tbody a[href='https://ex.ci/mutuelle']").count()) === 1, "seuls les liens https sont cliquables");
    await page.selectOption("#immo-type", "groupe"); await page.waitForTimeout(150); ok((await rows()) === 1, "filtre par type");
    await page.selectOption("#immo-type", ""); await page.selectOption("#immo-statut", "retenu"); await page.waitForTimeout(150); ok((await rows()) === 1, "filtre par statut");
    await page.selectOption("#immo-statut", ""); await page.fill("#immo-q", "bingerville"); await page.waitForTimeout(150); ok((await rows()) === 1, "recherche par commune");
    await page.fill("#immo-q", ""); await page.waitForTimeout(150);
    await page.locator("tr", { hasText: "Mutuelle" }).locator("[data-st=retenu]").click(); await page.waitForTimeout(300);
    ok(await page.evaluate(() => window.__FIX.immo_leads.find((l) => l.id === "l1").statut_revue) === "retenu", "revue : lead retenu écrit en base");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("[data-act=sales-immo-csv]")]);
    const csv = require("fs").readFileSync(await dl.path(), "utf8");
    ok(csv.startsWith("﻿score;") && csv.split("\r\n").length === 4, "export CSV : en-tête + 3 lignes");
    ok(/"'=HYPERLINK/.test(csv) && !/;"=HYPERLINK/.test(csv), "export CSV : formule neutralisée (injection Excel)");
    const bad = errors.filter((e) => !/WebGL|swiftshader|GPU/i.test(e)); ok(bad.length === 0, "aucune erreur console" + (bad.length ? " : " + bad.slice(0, 2).join(" | ") : ""));
    console.log("\nTOUT EST OK");
  } finally { await browser.close(); server.close(); }
})().catch((e) => { console.error(e.message); process.exit(1); });
