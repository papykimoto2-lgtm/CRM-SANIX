// Active la barrière d'inscription des démos publiques pour tous les logiciels (ou ceux listés). À lancer sur VOTRE poste : les clés n'existent que dans votre terminal.
//   node scripts/activer_demos.js                 → génère les clés, écrit cles_demo.sql (hachés, à coller dans Supabase → SQL Editor) et cles_demo.env (secret : à supprimer ensuite)
//   node scripts/activer_demos.js --vercel        → pousse en plus DEMO_KEY_<LOGICIEL> (production) avec la CLI Vercel déjà connectée (vercel login, projet relié : vercel link)
//   node scripts/activer_demos.js hotelsuite-erp  → un seul logiciel
// Ne remplace jamais une clé existante côté base (on conflict do nothing) ; pour renouveler une clé, utiliser le CRM (Présentations & Démos → Comptes démo).
const fs = require("fs"), crypto = require("crypto"), { spawnSync } = require("child_process"), path = require("path");
const racine = path.join(__dirname, "..");
const tous = JSON.parse(fs.readFileSync(path.join(racine, "shared/pages_publiques.js"), "utf8").match(/\[[\s\S]*\]/)[0]);
const args = process.argv.slice(2), vercel = args.includes("--vercel"), choisis = args.filter((a) => !a.startsWith("--"));
const slugs = choisis.length ? choisis : tous;
for (const s of slugs) if (!tous.includes(s)) { console.error("Logiciel inconnu : " + s); process.exit(1); }
const cles = Object.fromEntries(slugs.map((s) => [s, "sdk_" + crypto.randomBytes(32).toString("hex")]));
const nomVar = (s) => "DEMO_KEY_" + s.toUpperCase().replace(/-/g, "_");
fs.writeFileSync("cles_demo.sql", "insert into public.crm_demo_cles(logiciel, cle_hash, actif) values\n" + slugs.map((s) => `('${s}','${crypto.createHash("sha256").update(cles[s]).digest("hex")}',true)`).join(",\n") + "\non conflict (logiciel) do nothing;\n");
fs.writeFileSync("cles_demo.env", slugs.map((s) => nomVar(s) + "=" + cles[s]).join("\n") + "\n", { mode: 0o600 });
console.log(slugs.length + " clés générées.\n1. Coller cles_demo.sql dans Supabase → SQL Editor → Run.");
if (vercel) {
  let echecs = 0;
  for (const s of slugs) {
    const r = spawnSync("vercel", ["env", "add", nomVar(s), "production", "--sensitive", "--force"], { input: cles[s], encoding: "utf8", cwd: racine });
    if (r.status === 0) console.log("  ✓ " + nomVar(s)); else { echecs++; console.log("  ✗ " + nomVar(s) + " : " + String(r.stderr || r.error).trim().split("\n").pop()); }
  }
  console.log(echecs ? "2. " + echecs + " variable(s) à ajouter à la main (Vercel → Settings → Environment Variables), valeurs dans cles_demo.env." : "2. Variables Vercel ajoutées (production).");
} else console.log("2. Ajouter les variables de cles_demo.env dans Vercel → Settings → Environment Variables (Production, type Sensitive), ou relancer avec --vercel.");
console.log("3. Redéployer le projet sur Vercel, puis SUPPRIMER cles_demo.env (secret).");
