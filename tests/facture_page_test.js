// SANIX CRM Pro : page publique de la facture (lien client) : procédure de règlement affichée. node tests/facture_page_test.js
const { chromium } = require("playwright"); const http = require("http"); const fs = require("fs"); const path = require("path");
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
const root = path.join(__dirname, "..");
const srv = http.createServer((req, res) => { const f = path.join(root, "facture.html"); res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); fs.createReadStream(f).pipe(res); });
(async () => {
  await new Promise((r) => srv.listen(4475, r)); const b = await chromium.launch(); const page = await (await b.newContext()).newPage(); const errs = []; page.on("pageerror", (e) => errs.push(e.message));
  const rep = (o) => page.route("**/functions/v1/crm-recouvrement", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(o) }));
  const tok = "ab".repeat(24), html = "<!DOCTYPE html><html><body><p>FACTURE SA-FAC-2026-004</p></body></html>";
  await rep({ html, numero: "SA-FAC-2026-004", echeance: "2026-11-19", reste: 1000, statut: "partielle" });
  await page.goto("http://localhost:4475/facture.html?t=" + tok); await page.waitForTimeout(800);
  ok((await page.locator("iframe").count()) === 1 && /FACTURE SA-FAC-2026-004/.test(await page.frameLocator("iframe").locator("body").innerText()), "la facture s'affiche");
  ok((await page.locator("button", { hasText: "Imprimer" }).count()) === 1, "bouton Imprimer / PDF");
  await page.locator("button", { hasText: "Régulariser" }).click(); const t = await page.locator(".proc").innerText();
  ok(/1\. RÉGULARISER/.test(t) && /2\. ÉTAPES À VENIR/.test(t) && /3\. AIDE/.test(t) && /J\+15[^\n]*04\/12\/2026/.test(t) && /J\+90[^\n]*17\/02\/2027/.test(t) && /5 jours ouvrés/.test(t) && /Aucune donnée n’est supprimée/.test(t), "procédure complète avec dates calculées sur l'échéance");
  await page.unroute("**/functions/v1/crm-recouvrement"); await rep({ html, numero: "SA-FAC-2026-004", echeance: "2026-11-19", reste: 0, statut: "reglee" });
  await page.goto("http://localhost:4475/facture.html?t=" + tok); await page.waitForTimeout(800);
  ok((await page.locator("button", { hasText: "Régulariser" }).count()) === 0, "facture soldée : pas de procédure");
  await page.goto("http://localhost:4475/facture.html?t=zz"); await page.waitForTimeout(300); ok(/Lien invalide/.test(await page.locator("#m").innerText()), "jeton mal formé : message clair");
  ok(errs.length === 0, "aucune erreur JavaScript " + errs.join("|"));
  await b.close(); srv.close(); console.log("\nPage facture client : TOUT EST OK");
})().catch((e) => { console.error(e.message); process.exit(1); });
