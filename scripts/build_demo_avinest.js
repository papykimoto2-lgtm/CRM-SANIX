#!/usr/bin/env node
/* Génère essai/avinest/index.html : l'ERP AviNest Pro (AVICOSUITE_ERP/index.html) avec un faux Supabase local et des données fictives.
   Usage : node scripts/build_demo_avinest.js <chemin vers AVICOSUITE_ERP/index.html> */
const fs = require("fs"), path = require("path");
const src = process.argv[2];
if (!src) { console.error("Usage : node scripts/build_demo_avinest.js <index.html de l'ERP>"); process.exit(1); }
let html = fs.readFileSync(src, "utf8");
const cdn = /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\/dist\/umd\/supabase\.js"><\/script>\s*/;
if (!cdn.test(html)) { console.error("Balise supabase-js introuvable : l'ERP a changé."); process.exit(1); }
html = html.replace(cdn, "");
const shim = fs.readFileSync(path.join(__dirname, "avinest_demo_shim.js"), "utf8");
if (!/<head[^>]*>/.test(html)) { console.error("<head> introuvable"); process.exit(1); }
html = html.replace(/<head[^>]*>/, (m) => m + "\n<script>" + shim + "</script>");
const out = path.join(__dirname, "..", "essai", "avinest", "index.html");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(out, ":", Math.round(html.length / 1024), "Ko");
