// Démo AviNest Pro : faux Supabase local — connexion, données fictives, aucun réseau, CSP respectée.
const http = require("http"), fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const root = path.join(__dirname, ".."), csp = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8")).headers.find((h) => h.source === "/essai/(.*)").headers.find((h) => h.key === "Content-Security-Policy").value;
let ko = 0; const ok = (c, m) => { console.log((c ? "  ✓ " : "  ✗ ") + m); if (!c) ko++; };
const srv = http.createServer((q, r) => { const f = path.join(root, q.url.split("?")[0]); if (!f.startsWith(path.join(root, "essai")) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp }); r.end(fs.readFileSync(f)); });
srv.listen(0, async () => {
  const url = "http://localhost:" + srv.address().port + "/essai/avinest/index.html", b = await chromium.launch(), errs = [], ext = [];
  const ctx = await b.newContext(), p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message));
  await p.route(/^https?:\/\/(?!localhost)/, (r) => { ext.push(r.request().url()); r.fulfill({ status: 200, contentType: /css/.test(r.request().url()) ? "text/css" : "text/javascript", body: /Chart\.js/.test(r.request().url()) ? "window.Chart=function(){return{destroy(){},update(){}}};window.Chart.register=function(){};" : "" }); });
  console.log("▶ AviNest Pro : démo locale");
  await p.goto(url); await p.waitForTimeout(2500);
  ok(await p.locator("#loginScreen").isVisible(), "écran de connexion affiché sans configuration cloud");
  ok(/Demo@Avi2026/.test(await p.locator("body").innerText()), "identifiants de démonstration affichés");
  await p.fill("#loginPwd", "mauvais"); await p.click("#loginBtn"); await p.waitForTimeout(800);
  ok(await p.locator("#loginScreen").isVisible(), "mauvais mot de passe refusé");
  await p.fill("#loginPwd", "Demo@Avi2026"); await p.click("#loginBtn"); await p.waitForTimeout(4000);
  const txt = await p.locator("body").innerText();
  ok(/Pondeuses Bâtiment A/.test(txt) && /Chair Bande 1/.test(txt), "connexion : lots fictifs visibles");
  ok(/Ferme Avicole Démo/.test(txt), "exploitation fictive affichée");
  ok(!ext.some((u) => /supabase/i.test(u)), "aucune requête vers Supabase");
  ok(errs.length === 0, "aucune erreur JavaScript " + errs.slice(0, 2).join(" | "));
  const ctx2 = await b.newContext(), p2 = await ctx2.newPage(); await p2.route(/^https?:\/\/(?!localhost)/, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
  await p2.goto(url); await p2.waitForTimeout(1500);
  ok(await p2.locator("#loginScreen").isVisible(), "un autre navigateur n'est pas connecté : données isolées par prospect");
  await b.close(); srv.close(); console.log(ko ? "\nÉCHEC" : "\nTOUT EST OK"); process.exit(ko ? 1 : 0);
});
