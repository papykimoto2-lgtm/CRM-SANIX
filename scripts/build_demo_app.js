// Fabrique la démo publique d'un logiciel à partir de son VRAI ERP (mode démo : données fictives, aucun accès à la base), protégée par la barrière d'activation.
// Usage : node scripts/build_demo_app.js <slug> <chemin/vers/index.html de l'ERP>      ex. node scripts/build_demo_app.js hotelsuite-erp ../hotelsuite-erp/index.html
// Prérequis côté ERP : window.SANIX_DEMO === true → pas de Supabase, données fictives (voir HotelSuite-ERP, mode démo). Relançable ; écrit demo/<slug>.html.
const fs = require("fs"), path = require("path"), { GATE_JS } = require("./demo_template.js");
const [slug, src] = process.argv.slice(2);
if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(slug || "") || !src) { console.error("Usage : node scripts/build_demo_app.js <slug> <index.html de l'ERP>"); process.exit(1); }
const sortie = path.join(__dirname, "..", "demo", slug + ".html");
const ancien = fs.existsSync(sortie) ? fs.readFileSync(sortie, "utf8") : "";
// Nom, WhatsApp et message : repris de la démo existante (maquette ou version précédente).
const m = /<!-- SANIX_DEMO_APP (\{.*?\}) -->/.exec(ancien);
let D;
if (m) D = JSON.parse(m[1]);
else {
  const nom = /"nom":"([^"]+)"/.exec(ancien), wa = /"wa":"([0-9]+)"/.exec(ancien);
  if (!nom || !wa) { console.error("Démo existante introuvable ou illisible : " + sortie); process.exit(1); }
  D = { slug, nom: JSON.parse('"' + nom[1] + '"'), wa: wa[1] };
}
let s = fs.readFileSync(src, "utf8");
const remplacer = (re, par, msg) => { if (!re.test(s)) { console.error("Structure inattendue de l'ERP : " + msg); process.exit(1); } s = s.replace(re, par); };
remplacer(/<head>/, "<head><!-- SANIX_DEMO_APP " + JSON.stringify(D).replace(/--/g, "-\\u002d") + " --><script>window.SANIX_DEMO=true;</script>", "<head>");
s = s.replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js[^"]*"><\/script>\s*/, "");
s = s.replace(/@import url\('https:\/\/fonts\.googleapis\.com[^']*'\);\s*/, "");
remplacer(/const SUPABASE_URL = '[^']*';/, "const SUPABASE_URL = 'YOUR-PROJECT';", "SUPABASE_URL");
remplacer(/const SUPABASE_ANON_KEY = '[^']*';/, "const SUPABASE_ANON_KEY = '';", "SUPABASE_ANON_KEY");
const style = "<style>#gate{z-index:2147483000!important;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#E5E7EB}#gate h2{font-size:20px;color:#fff}#gate input,#gate select{background:#0B1220;border:1px solid #334155;color:#fff;border-radius:8px;padding:10px;font-size:14px}#gate .btn{display:inline-flex;align-items:center;gap:6px;padding:10px 14px;border-radius:10px;font-weight:700;font-size:13px;text-decoration:none;border:0;cursor:pointer;background:#25D366;color:#06260F}#gate .btn.g{background:transparent;border:1px solid #334155;color:#E5E7EB}#gate .btn:disabled{opacity:.6}</style>";
remplacer(/<\/body>/, style + "<script>var D=" + JSON.stringify(D).replace(/</g, "\\u003c") + ";" + GATE_JS + "</script></body>", "</body>");
fs.writeFileSync(sortie, s);
console.log(sortie + " : " + Math.round(s.length / 1024) + " Ko");
