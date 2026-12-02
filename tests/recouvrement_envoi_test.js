// SANIX CRM Pro : envoi des factures au client (aperçu, canaux, confirmation, automatique). node tests/recouvrement_envoi_test.js
const { chromium } = require("playwright"); const http = require("http"); const fs = require("fs"); const path = require("path");
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
const root = path.join(__dirname, "..");
const srv = http.createServer((req, res) => { let f = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (f.endsWith("/")) f += "index.html"; if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const ext = path.extname(f); res.writeHead(200, { "Content-Type": ext === ".js" ? "text/javascript; charset=utf-8" : ext === ".css" ? "text/css" : "text/html; charset=utf-8" }); fs.createReadStream(f).pipe(res); });
(async () => {
  await new Promise((r) => srv.listen(4474, r)); const b = await chromium.launch(); const ctx = await b.newContext({ serviceWorkers: "block" }); const page = await ctx.newPage(); const errs = [];
  page.on("pageerror", (e) => errs.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.goto("http://localhost:4474/index.html"); await page.waitForTimeout(1200);
  await page.evaluate(() => {
    window.saveStore = () => {}; window.lsSave = () => {}; window.showToast = (m) => (window.__t = (window.__t || []).concat(m));
    SB_CONFIG = { url: "http://localhost:4474", key: "k" }; sessionStorage.setItem("sanix_ais_session", JSON.stringify({ t: "tok", exp: Date.now() + 1e7 }));
    COMMANDES.length = 0; COMMANDES.push({ id: "a", ref: "CMD-T-a", ttc: 1000000, tva: 152542, date: "2026-11-08", htNet: 847458, client: "Client A", htBrut: 847458, remise: 0, acompte: 400000, logiciel: "CRM", statut: "confirmee", fac: { num: "SA-FAC-2026-901", date: "2026-11-12", total: 1000000, verse: 400000 } });
    window.__calls = []; const fx = { id: "f1", numero: "SA-FAC-2026-901", client_rid: "c1", client: { nom: "Client A" }, montant_ttc: 1000000, montant_regle: 400000, date_echeance: "2026-11-19", statut: "partielle", dernier_palier: 0, a_lien: false, dernier_envoi: null };
    window.__fx = fx; window.__canaux = ["email", "whatsapp"];
    window.fetch = async (url, init) => { const b = JSON.parse(init.body); window.__calls.push(b); const j = (o, st = 200) => ({ ok: st < 400, status: st, json: async () => o });
      if (b.action === "list") return j({ factures: [window.__fx], clients: [] });
      if (b.action === "config") return j({ config: Object.assign({ actif: false, mode_envoi: "validation", facture_auto: false, facture_canal: "email" }, window.__cfg || {}, b.update ? { facture_auto: b.facture_auto, facture_canal: b.facture_canal || "email" } : {}) });
      if (b.action === "invoice_prepare") { window.__fx.a_lien = true; return j({ lien_id: "l1", url: "https://crm.exemple.ci/facture.html?t=" + "ab".repeat(24), canaux: window.__canaux, contact: { email: "", phone: "", consent: false }, email: { to: "a@b.ci", subject: "Facture SA-FAC-2026-901 — SANIX AFRICA", body: "Bonjour Client A, …lien…" }, whatsapp: { to: "22507000000", texte: "Bonjour Client A, voici votre facture…", modele: "sanix_facture_envoi" } }); }
      if (b.action === "invoice_send") { window.__fx.dernier_envoi = { canal: b.canal, mode: "manuel", statut: "envoye", created_at: "2026-12-02T10:00:00Z" }; return j({ ok: true, canal: b.canal, destinataire: "a@b.ci" }); }
      if (b.action === "contact_save") { window.__canaux = ["email", "whatsapp"]; return j({ ok: true, canaux: window.__canaux }); }
      return j({ error: "inconnu" }, 400); };
    navigate("recouvrement", null); return recouvrementLoad();
  });
  await page.waitForTimeout(800);
  const calls = () => page.evaluate(() => window.__calls.map((c) => c.action));
  let c = await calls(); ok(c.includes("invoice_prepare"), "facture impayée sans instantané : capturée automatiquement au chargement");
  const snap = await page.evaluate(() => window.__calls.find((x) => x.action === "invoice_prepare"));
  ok(snap.html.startsWith("<!DOCTYPE html>") && snap.html.includes("SA-FAC-2026-901") && (await page.evaluate(() => COMMANDES[0].fac.num)) === "SA-FAC-2026-901", "instantané = facture officielle, numéro inchangé");
  ok(/manuel/i.test(await page.locator("#recouvrement-root").innerText()) && (await page.locator("#rec-table button", { hasText: "📤 Envoyer" }).count()) === 1, "mode manuel par défaut et bouton « Envoyer » sur la ligne");
  await page.locator("#rec-table button", { hasText: "📤 Envoyer" }).evaluate((e) => e.click()); await page.waitForTimeout(600);
  ok((await page.locator("input[name=rec-canal]:not([disabled])").count()) === 2, "deux canaux proposés (e-mail, WhatsApp)");
  ok(/Objet : Facture SA-FAC-2026-901/.test(await page.inputValue("#rec-apercu")), "aperçu e-mail affiché avant envoi");
  await page.locator("input[name=rec-canal][value=whatsapp]").evaluate((e) => e.click()); ok(/voici votre facture/.test(await page.inputValue("#rec-apercu")), "aperçu WhatsApp après changement de canal");
  await page.evaluate(() => { window.__calls.length = 0; }); await page.locator("#rec-envoyer").evaluate((e) => e.click()); await page.waitForTimeout(700);
  const sent = await page.evaluate(() => window.__calls.find((x) => x.action === "invoice_send")); ok(sent && sent.canal === "whatsapp" && sent.facture_id === "f1", "clic sur « Envoyer maintenant » : envoi par le canal choisi");
  ok(/envoyée par WhatsApp le 02\/12\/2026/.test(await page.locator("#recouvrement-root").innerText()), "le registre affiche l'envoi (canal, date)");
  // canal indisponible : désactivé, envoi impossible
  await page.evaluate(() => { window.__canaux = []; }); await page.locator("#rec-table button", { hasText: "📤 Envoyer" }).evaluate((e) => e.click()); await page.waitForTimeout(600);
  ok((await page.locator("input[name=rec-canal]:not([disabled])").count()) === 0 && (await page.locator("#rec-envoyer").isDisabled()), "aucun contact exploitable : bouton d'envoi désactivé");
  ok((await page.locator("#rec-c-mail").isVisible()), "aucun canal : le formulaire « Contacts du client » s'ouvre tout seul");
  await page.evaluate(() => { window.__calls.length = 0; }); await page.fill("#rec-c-mail", "contact@menko.ci"); await page.fill("#rec-c-tel", "+225 07 00 00 00 00"); await page.locator("#rec-c-consent").evaluate((e) => e.click());
  await page.locator("button", { hasText: "Enregistrer les contacts" }).evaluate((e) => e.click()); await page.waitForTimeout(800);
  const cs = await page.evaluate(() => window.__calls.find((x) => x.action === "contact_save")); ok(cs && cs.facture_id === "f1" && cs.email === "contact@menko.ci" && cs.whatsapp_consent === true && /225/.test(cs.phone), "contacts saisis : e-mail, téléphone et consentement transmis");
  ok((await page.locator("input[name=rec-canal]:not([disabled])").count()) === 2, "après saisie : les deux canaux deviennent disponibles");
  await page.evaluate(() => { document.getElementById("rec-modal-host").innerHTML = ""; });
  // automatique
  await page.evaluate(() => { window.__calls.length = 0; }); await page.locator("button", { hasText: "Activer l’envoi automatique" }).evaluate((e) => e.click()); await page.waitForTimeout(600);
  const cfg = await page.evaluate(() => window.__calls.find((x) => x.action === "config" && x.update)); ok(cfg && cfg.facture_auto === true && cfg.base === "http://localhost:4474", "activation automatique : demandée avec confirmation, adresse du CRM transmise");
  ok(/automatique actif/i.test(await page.locator("#recouvrement-root").innerText()), "badge « Automatique actif »");
  // commande modifiée : envoi bloqué (aucun nouveau numéro)
  await page.evaluate(() => { COMMANDES[0].ttc = 1000001; window.__calls.length = 0; window.__alerts = []; window.alert = (m) => window.__alerts.push(m); });
  await page.locator("#rec-table button", { hasText: "📤 Envoyer" }).evaluate((e) => e.click()); await page.waitForTimeout(500);
  ok((await page.evaluate(() => window.__alerts.join("|"))).includes("nouveau numéro") && !(await calls()).includes("invoice_prepare") && (await page.evaluate(() => COMMANDES[0].fac.num)) === "SA-FAC-2026-901", "commande modifiée depuis l'émission : envoi refusé, aucun nouveau numéro");
  ok(errs.length === 0, "aucune erreur JavaScript " + errs.slice(0, 2).join("|"));
  await b.close(); srv.close(); console.log("\nRecouvrement (envoi des factures) : TOUT EST OK");
})().catch((e) => { console.error(e.message); process.exit(1); });
