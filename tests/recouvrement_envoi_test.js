// SANIX CRM Pro : envoi des factures au client, même parcours que la Messagerie commerciale (1 · Canal, 2 · Destinataire, 3 · Message ; Envoi direct / Un par un ; validation). node tests/recouvrement_envoi_test.js
const { chromium } = require("playwright"); const http = require("http"); const fs = require("fs"); const path = require("path");
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
const root = path.join(__dirname, "..");
const srv = http.createServer((req, res) => { let f = path.join(root, decodeURIComponent(req.url.split("?")[0])); if (f.endsWith("/")) f += "index.html"; if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const ext = path.extname(f); res.writeHead(200, { "Content-Type": ext === ".js" ? "text/javascript; charset=utf-8" : ext === ".css" ? "text/css" : "text/html; charset=utf-8" }); fs.createReadStream(f).pipe(res); });
(async () => {
  await new Promise((r) => srv.listen(4474, r)); const b = await chromium.launch(); const ctx = await b.newContext({ serviceWorkers: "block", viewport: { width: 1366, height: 560 } }); const page = await ctx.newPage(); const errs = [];
  page.on("pageerror", (e) => errs.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.goto("http://localhost:4474/index.html"); await page.waitForTimeout(1200);
  await page.evaluate(() => {
    window.saveStore = () => {}; window.lsSave = () => {}; window.showToast = (m) => (window.__t = (window.__t || []).concat(m));
    _gmail.etat = { connecte: true, email: "compta@sanix.ci" }; _wa.etat = { configure: true }; window.__wa = []; window._openWA = (u) => window.__wa.push(u);
    SB_CONFIG = { url: "http://localhost:4474", key: "k" }; sessionStorage.setItem("sanix_ais_session", JSON.stringify({ t: "tok", exp: Date.now() + 1e7 }));
    COMMANDES.length = 0; COMMANDES.push({ id: "a", ref: "CMD-T-a", ttc: 1000000, tva: 152542, date: "2026-11-08", htNet: 847458, client: "Client A", htBrut: 847458, remise: 0, acompte: 400000, logiciel: "CRM", statut: "confirmee", fac: { num: "SA-FAC-2026-901", date: "2026-11-12", total: 1000000, verse: 400000 } });
    window.__calls = []; window.__fx = { id: "f1", numero: "SA-FAC-2026-901", client_rid: "c1", client: { nom: "Client A" }, montant_ttc: 1000000, montant_regle: 400000, date_echeance: "2026-11-19", statut: "partielle", dernier_palier: 0, a_lien: false, dernier_envoi: null };
    window.__canaux = ["email", "whatsapp"]; window.__file = [];
    window.fetch = async (url, init) => { const b = JSON.parse(init.body); window.__calls.push(b); const j = (o, st = 200) => ({ ok: st < 400, status: st, json: async () => o });
      if (b.action === "list") return j({ factures: [window.__fx], clients: [], file: window.__file });
      if (b.action === "config") { window.__cfg = Object.assign(window.__cfg || { actif: false, mode_envoi: "validation", facture_auto: false, facture_canal: "email", facture_validation: true }, b.update ? { facture_auto: b.facture_auto === undefined ? window.__cfg.facture_auto : b.facture_auto, facture_canal: b.facture_canal || "email", facture_validation: b.facture_validation === undefined ? true : b.facture_validation } : {}); return j({ config: window.__cfg }); }
      if (b.action === "invoice_prepare") { window.__fx.a_lien = true; const pd = window.__palierDu || null; const rel = [15, 30, 45, 60, 90].map((p) => ({ palier: p, libelle: "J+" + p + " · libellé", envoyable: pd !== null && p <= pd, deja: false, email: { subject: "Relance J+" + p + " objet", body: "Texte relance J+" + p + " e-mail" }, whatsapp: { texte: "Texte relance J+" + p + " WhatsApp", modele: "sanix_recouvrement_j" + p } })); return j({ relances: rel, palier_du: pd, dernier_palier: 0, lien_id: "l1", url: "https://crm.exemple.ci/facture.html?t=" + "ab".repeat(24), niveau: "rappel", niveau_libelle: "Rappel courtois", retard: 13, canaux: window.__canaux, contact: { email: "", phone: "", consent: false }, email: { to: "a@b.ci", subject: "Rappel : facture SA-FAC-2026-901 à régler", body: "Bonjour Client A, …\n1. RÉGULARISER …" }, whatsapp: { to: "22507000000", texte: "Bonjour Client A, voici votre facture…", modele: "sanix_facture_envoi" } }); }
      if (b.action === "invoice_send") { window.__fx.dernier_envoi = { canal: b.canal, mode: "manuel", statut: "envoye", created_at: "2026-12-02T10:00:00Z" }; return j({ ok: true, canal: b.canal, destinataire: "a@b.ci" }); }
      if (b.action === "invoice_manual_log") return j({ ok: true });
      if (b.action === "contact_save") { window.__canaux = ["email", "whatsapp"]; return j({ ok: true, canaux: window.__canaux }); }
      if (b.action === "queue_send") { window.__file = []; return j({ ok: true, destinataire: "a@b.ci" }); }
      if (b.action === "queue_reject") { window.__file = []; return j({ ok: true }); }
      return j({ error: "inconnu" }, 400); };
    navigate("recouvrement", null); return recouvrementLoad();
  });
  await page.waitForTimeout(800);
  const calls = () => page.evaluate(() => window.__calls.map((c) => c.action)); const txt = () => page.locator("#recouvrement-root").innerText(); const clic = (loc) => loc.evaluate((e) => e.click());
  ok((await calls()).includes("invoice_prepare"), "facture impayée sans instantané : capturée automatiquement au chargement");
  const snap = await page.evaluate(() => window.__calls.find((x) => x.action === "invoice_prepare"));
  ok(snap.html.startsWith("<!DOCTYPE html>") && snap.html.includes("SA-FAC-2026-901") && (await page.evaluate(() => COMMANDES[0].fac.num)) === "SA-FAC-2026-901", "instantané = facture officielle, numéro inchangé");
  ok(/un par un \(manuel\)/i.test(await txt()) && (await page.locator("#rec-table button", { hasText: "📤 Envoyer" }).count()) === 1, "mode manuel par défaut, bouton « Envoyer » sur la ligne");
  // fenêtre d'envoi : mêmes étapes que la Messagerie ; page défilée (la vue est animée : une fenêtre « fixed » mal rattachée sortait de l'écran)
  await page.evaluate(() => { const v = document.getElementById("view-recouvrement"); const sp = document.createElement("div"); sp.style.height = "1600px"; v.insertBefore(sp, v.firstChild); document.getElementById("rec-table").scrollIntoView(); });
  await clic(page.locator("#rec-table button", { hasText: "📤 Envoyer" })); await page.waitForTimeout(600);
  const ov = await page.evaluate(() => { const o = document.getElementById("rec-modal-host").firstElementChild, r = o.getBoundingClientRect(), c = o.firstElementChild.getBoundingClientRect(); return { top: r.top, h: r.height, vh: innerHeight, cx: c.left + c.width / 2, cy: c.top + 20, inBody: o.parentElement.parentElement === document.body }; });
  ok(ov.inBody && Math.round(ov.top) === 0 && Math.round(ov.h) === ov.vh, "la fenêtre d'envoi couvre l'écran visible même page défilée (jamais hors écran)");
  ok(await page.evaluate((p) => !!document.elementFromPoint(p.cx, p.cy)?.closest("#rec-modal-host"), ov), "la fenêtre est au premier plan, cliquable");
  const m = await page.locator("#rec-modal-host").innerText();
  ok(/1 · Canal/i.test(m) && /2 · Destinataire/i.test(m) && /3 · Message/i.test(m) && /rien ne part sans votre accord/.test(m), "étapes numérotées 1 · Canal, 2 · Destinataire, 3 · Message comme la Messagerie");
  ok(/Envoi direct \(API\)/.test(m) && /Un par un \(manuel\)/.test(m) && /Envoi direct depuis compta@sanix\.ci/.test(m), "modes Envoi direct (API) / Un par un (manuel), Gmail connecté annoncé");
  ok((await page.locator("#rec-ch-email.active").count()) === 1 && /Aperçu pour/.test(await page.locator("#rec-apercu").innerText()) && /Objet : Rappel : facture SA-FAC-2026-901/.test(await page.locator("#rec-apercu").innerText()), "aperçu du message (objet + texte) avant tout envoi");
  ok(/Retard : 13 j/.test(m) && /dernier palier traité : aucun/.test(m) && /📄 Envoyer la facture/.test(m) && /🔔 Relance de recouvrement/.test(m), "retard et palier affichés ; choix 📄 facture / 🔔 relance");
  await clic(page.locator("#rec-ch-whatsapp")); ok(/voici votre facture/.test(await page.locator("#rec-apercu").innerText()) && /modèle approuvé par Meta/.test(await page.locator("#rec-ligne-mode").innerText()), "canal WhatsApp : aperçu WhatsApp et modèle Meta annoncé");
  await page.evaluate(() => { window.__calls.length = 0; }); await clic(page.locator("#rec-envoyer")); await page.waitForTimeout(700);
  const sent = await page.evaluate(() => window.__calls.find((x) => x.action === "invoice_send")); ok(sent && sent.canal === "whatsapp" && sent.facture_id === "f1", "envoi direct : envoi par le canal choisi");
  ok(/envoyée par WhatsApp le 02\/12\/2026/.test(await txt()), "le registre affiche l'envoi (canal, date)");
  // un par un (manuel)
  await clic(page.locator("#rec-table button", { hasText: "📤 Envoyer" })); await page.waitForTimeout(600);
  await clic(page.locator("#rec-ligne-mode button", { hasText: "Un par un (manuel)" })); await page.evaluate(() => { window.__calls.length = 0; });
  await clic(page.locator("#rec-ch-whatsapp")); await clic(page.locator("#rec-ligne-mode button", { hasText: "Un par un (manuel)" }));
  ok(/le chat s’ouvre avec le message prêt/.test(await page.locator("#rec-ligne-mode").innerText()), "manuel WhatsApp : explication « le chat s'ouvre avec le message prêt »");
  await clic(page.locator("#rec-envoyer")); await page.waitForTimeout(300);
  const wa = await page.evaluate(() => window.__wa); ok(wa.length === 1 && wa[0].startsWith("https://wa.me/22507000000?text=") && !(await calls()).includes("invoice_send"), "manuel : WhatsApp s'ouvre avec le message prêt, rien n'est envoyé par le CRM");
  await clic(page.locator("#rec-fait")); await page.waitForTimeout(500); ok((await calls()).includes("invoice_manual_log"), "« C'est envoyé » : l'envoi manuel est consigné");
  // pas de relance due (retard 13 j) : la relance est indisponible et le CRM l'explique
  await clic(page.locator("#rec-table button", { hasText: "📤 Envoyer" })); await page.waitForTimeout(600);
  ok(/aucune relance de recouvrement n’est encore due \(première relance à J\+15\)/.test(await page.locator("#rec-type").innerText()) && (await page.locator("#rec-type button[aria-disabled=true]").count()) === 1, "retard < 15 j : relance indisponible, explication « première relance à J+15 »");
  await page.evaluate(() => { document.getElementById("rec-modal-host").innerHTML = ""; });
  // relance adaptée au retard (J+30 dû) : sélection automatique du palier, aperçu, envoi
  await page.evaluate(() => { window.__palierDu = 30; window.__calls.length = 0; }); await clic(page.locator("#rec-table button", { hasText: "📤 Envoyer" })); await page.waitForTimeout(600);
  ok((await page.locator("#rec-palier").inputValue()) === "30" && /Texte relance J\+30 e-mail/.test(await page.locator("#rec-apercu").innerText()) && /Objet : Relance J\+30 objet/.test(await page.locator("#rec-apercu").innerText()), "retard J+30 : relance J+30 proposée par défaut, aperçu = texte de la relance");
  ok((await page.locator("#rec-palier option[value='45'][disabled]").count()) === 1 && /pas encore dû/.test(await page.locator("#rec-palier option[value='45']").innerText()) && /recommandé/.test(await page.locator("#rec-palier option[value='30']").innerText()), "paliers non atteints grisés, palier recommandé indiqué");
  await page.locator("#rec-palier").selectOption("15"); ok(/Texte relance J\+15 e-mail/.test(await page.locator("#rec-apercu").innerText()), "palier choisi à la main : l'aperçu suit");
  await page.locator("#rec-palier").selectOption("30"); await clic(page.locator("#rec-ch-whatsapp")); ok(/Texte relance J\+30 WhatsApp/.test(await page.locator("#rec-apercu").innerText()) && /sanix_recouvrement_j30/.test(await page.locator("#rec-ligne-mode").innerText()), "canal WhatsApp : texte de la relance et modèle Meta du palier");
  await page.evaluate(() => { window.__calls.length = 0; }); await clic(page.locator("#rec-envoyer")); await page.waitForTimeout(700);
  const rs = await page.evaluate(() => window.__calls.find((x) => x.action === "invoice_send")); ok(rs && rs.canal === "whatsapp" && rs.palier === 30, "envoi de la relance : canal et palier transmis");
  await clic(page.locator("#rec-table button", { hasText: "📤 Envoyer" })); await page.waitForTimeout(600); await clic(page.locator("#rec-ligne-mode button", { hasText: "Un par un (manuel)" })); await page.evaluate(() => { window.__calls.length = 0; window.__wa.length = 0; });
  await clic(page.locator("#rec-ch-whatsapp")); await clic(page.locator("#rec-ligne-mode button", { hasText: "Un par un (manuel)" })); await clic(page.locator("#rec-envoyer")); await page.waitForTimeout(300);
  ok((await page.evaluate(() => window.__wa[0] || "")).includes(encodeURIComponent("Texte relance J+30 WhatsApp")), "manuel : le chat WhatsApp s'ouvre avec le texte de la relance");
  await clic(page.locator("#rec-fait")); await page.waitForTimeout(400); ok((await page.evaluate(() => window.__calls.some((x) => x.action === "invoice_manual_log" && x.palier === 30))), "manuel : la relance (palier) est consignée");
  await page.evaluate(() => { window.__palierDu = null; });
  // aucun contact : canaux grisés, formulaire ouvert
  await page.evaluate(() => { window.__canaux = []; }); await clic(page.locator("#rec-table button", { hasText: "📤 Envoyer" })); await page.waitForTimeout(600);
  ok((await page.locator("#rec-ch-email[aria-disabled=true]").count()) === 1 && (await page.locator("#rec-ch-whatsapp[aria-disabled=true]").count()) === 1 && (await page.locator("#rec-envoyer").count()) === 0 && (await page.locator("#rec-c-mail").isVisible()), "aucun contact exploitable : canaux grisés, pas d'envoi, formulaire de contacts ouvert");
  await clic(page.locator("#rec-ch-whatsapp")); ok(/WhatsApp exige un numéro valide ET le consentement/.test(await page.locator("#rec-ligne-mode").innerText()), "clic sur WhatsApp indisponible : le CRM explique pourquoi (jamais « rien »)");
  await clic(page.locator("#rec-ch-whatsapp")); ok((await page.locator("#rec-canal-off").count()) === 1, "message d'explication non dupliqué");
  await page.evaluate(() => { window.__calls.length = 0; }); await page.fill("#rec-c-mail", "contact@menko.ci"); await page.fill("#rec-c-tel", "+225 07 00 00 00 00"); await clic(page.locator("#rec-c-consent"));
  await clic(page.locator("button", { hasText: "Enregistrer les contacts" })); await page.waitForTimeout(900);
  const cs = await page.evaluate(() => window.__calls.find((x) => x.action === "contact_save")); ok(cs && cs.email === "contact@menko.ci" && cs.whatsapp_consent === true && /225/.test(cs.phone), "contacts saisis : e-mail, téléphone et consentement transmis");
  ok((await page.locator("#rec-ch-email[aria-disabled=false]").count()) === 1 && (await page.locator("#rec-ch-whatsapp[aria-disabled=false]").count()) === 1, "après saisie : les deux canaux se débloquent");
  await page.evaluate(() => { document.getElementById("rec-modal-host").innerHTML = ""; });
  // automatique avec validation
  await page.evaluate(() => { window.__calls.length = 0; }); await clic(page.locator("button", { hasText: "⚡ Automatique" })); await page.waitForTimeout(700);
  const cfg = await page.evaluate(() => window.__calls.find((x) => x.action === "config" && x.update)); ok(cfg && cfg.facture_auto === true && cfg.facture_validation === true && cfg.base === "http://localhost:4474", "automatique : activé AVEC validation par défaut, adresse du CRM transmise");
  ok(/avec validation/i.test(await txt()) && /rien ne part sans votre accord/.test(await txt()), "badge « Automatique · avec validation » et rappel « rien ne part sans votre accord »");
  // file de validation
  await page.evaluate(() => { window.__file = [{ id: "q1", facture_id: "f1", canal: "email", destinataire: "contact@menko.ci", objet: "Rappel : facture SA-FAC-2026-901 à régler", corps: "Bonjour Client A,\n\n1. RÉGULARISER\n…", reste: 600000, erreur: null, created_at: "2026-12-02T09:00:00Z" }]; }); await clic(page.locator("button", { hasText: "↻ Actualiser" })); await page.waitForTimeout(700);
  const fl = await txt(); ok(/Messages à valider/.test(fl) && /Rappel : facture SA-FAC-2026-901/.test(fl) && /1\. RÉGULARISER/.test(fl) && /contact@menko\.ci/.test(fl), "messages à valider : texte exact visible avant envoi");
  await page.evaluate(() => { window.__calls.length = 0; }); await clic(page.locator("button", { hasText: "⚡ Envoyer ce message" })); await page.waitForTimeout(700);
  ok((await page.evaluate(() => window.__calls.some((x) => x.action === "queue_send" && x.id === "q1"))) && !/Messages à valider/.test(await txt()), "validation : le message stocké est envoyé, la file se vide");
  await page.evaluate(() => { window.__file = [{ id: "q2", facture_id: "f1", canal: "email", destinataire: "a@b.ci", objet: "X", corps: "Y", reste: 1, erreur: null, created_at: "2026-12-02T09:00:00Z" }]; }); await clic(page.locator("button", { hasText: "↻ Actualiser" })); await page.waitForTimeout(600);
  await clic(page.locator("button", { hasText: "Rejeter" })); await page.waitForTimeout(500); ok((await calls()).includes("queue_reject"), "rejet d'un message en attente");
  // commande modifiée : envoi bloqué
  await page.evaluate(() => { COMMANDES[0].ttc = 1000001; window.__calls.length = 0; window.__alerts = []; window.alert = (m) => window.__alerts.push(m); });
  await clic(page.locator("#rec-table button", { hasText: "📤 Envoyer" })); await page.waitForTimeout(500);
  ok((await page.evaluate(() => window.__alerts.join("|"))).includes("nouveau numéro") && !(await calls()).includes("invoice_prepare") && (await page.evaluate(() => COMMANDES[0].fac.num)) === "SA-FAC-2026-901", "commande modifiée depuis l'émission : envoi refusé, aucun nouveau numéro");
  ok(errs.length === 0, "aucune erreur JavaScript " + errs.slice(0, 2).join("|"));
  await b.close(); srv.close(); console.log("\nRecouvrement (envoi des factures) : TOUT EST OK");
})().catch((e) => { console.error(e.message); process.exit(1); });
