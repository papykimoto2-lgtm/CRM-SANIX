// Ajoute (ou met à jour) la barrière d'inscription dans les démos DÉJÀ construites de demo/, sans reconstruire le catalogue. Relançable. Usage : node scripts/ajouter_barriere_demos.js
const fs = require("fs"), path = require("path"), { GATE_JS } = require("./demo_template.js");
const dir = path.join(__dirname, "..", "demo");
const FIN = "</script></body></html>", DEBUT = "nav();home();";
let n = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".html") && x !== "index.html")) {
  const p = path.join(dir, f); let s = fs.readFileSync(p, "utf8");
  if (s.includes("<!-- SANIX_DEMO_APP ")) { console.log("Vrai ERP (non modifié, voir build_demo_app.js) : " + f); continue; }
  const i = s.lastIndexOf(DEBUT);
  if (i < 0 || !s.endsWith(FIN + (s.endsWith("\n") ? "\n" : ""))) { console.error("Structure inattendue : " + f); process.exit(1); }
  const fin = s.lastIndexOf(FIN);
  s = s.slice(0, i + DEBUT.length) + GATE_JS + s.slice(fin);
  s = s.replace(/(content="Essayez [^"]*?) sans compte : démo interactive/, "$1 : démo interactive");
  fs.writeFileSync(p, s); n++;
}
console.log(n + " démos mises à jour");
