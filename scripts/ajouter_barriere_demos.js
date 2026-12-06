// Ajoute (ou met à jour) la barrière d'inscription dans les démos DÉJÀ construites de demo/, sans reconstruire le catalogue. Relançable. Usage : node scripts/ajouter_barriere_demos.js
const fs = require("fs"), path = require("path"), { GATE_JS } = require("./demo_template.js");
const dir = path.join(__dirname, "..", "demo");
// Logiciels dont l'ERP propose déjà son propre essai local : après activation, le prospect y est envoyé (scripts/demo_redirections.json : { slug: adresse }).
const redirections = JSON.parse(fs.readFileSync(path.join(__dirname, "demo_redirections.json"), "utf8"));
for (const u of Object.values(redirections)) if (!/^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9._\/-]*$/.test(u)) { console.error("Adresse de redirection invalide : " + u); process.exit(1); }
const FIN = "</script></body></html>", DEBUT = "nav();home();";
let n = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".html") && x !== "index.html")) {
  const p = path.join(dir, f); let s = fs.readFileSync(p, "utf8");
  if (s.includes("<!-- SANIX_DEMO_APP ")) { console.log("Vrai ERP (non modifié, voir build_demo_app.js) : " + f); continue; }
  const i = s.lastIndexOf(DEBUT);
  if (i < 0 || !s.endsWith(FIN + (s.endsWith("\n") ? "\n" : ""))) { console.error("Structure inattendue : " + f); process.exit(1); }
  const fin = s.lastIndexOf(FIN);
  s = s.slice(0, i + DEBUT.length) + GATE_JS + s.slice(fin);
  const slug = f.replace(/\.html$/, "");
  s = s.replace(/"app":"[^"]*",/, "");
  if (redirections[slug]) { if (!s.includes('"wa":"')) { console.error("D introuvable : " + f); process.exit(1); } s = s.replace('"wa":"', '"app":' + JSON.stringify(redirections[slug]) + ',"wa":"'); }
  s = s.replace(/(content="Essayez [^"]*?) sans compte : démo interactive/, "$1 : démo interactive");
  fs.writeFileSync(p, s); n++;
}
console.log(n + " démos mises à jour");
