// Continuité de bout en bout : JSON produit par ai_jarvis_rappel (base réelle) → buildContext → texte réellement transmis au modèle.
// Usage : node jarvis_continuite_node_test.cjs <jarvis.cjs> <rappel_trouve.json> <rappel_vide.json>
const assert = require("assert"), fs = require("fs"), path = require("path");
const J = require(process.argv[2]); const trouve = JSON.parse(fs.readFileSync(process.argv[3], "utf8")), vide = JSON.parse(fs.readFileSync(process.argv[4], "utf8"));

// 3. Injection : la décision d'hier retrouvée en base figure dans le contexte envoyé au modèle, avec références et date.
const ctx = J.buildContext({ rappel: trouve, heure: "10:00" });
assert(ctx.includes("DISCUSSIONS ANTÉRIEURES PERTINENTES"), "section de rappel présente");
assert(ctx.includes("Skills Engine") && ctx.includes("V4 avant V5") && ctx.includes("sélection intelligente"), "la décision d'hier est dans le contexte");
const refs = J.rappelRefs(trouve); assert(refs.length >= 1 && refs.every((r) => /^(msg|dg)#\d+$/.test(r)), "références traçables : " + refs);
for (const r of refs) assert(ctx.includes("[" + r), "chaque référence transmise figure dans le contexte : " + r);
assert(/\d{2}\/\d{2}\/\d{4}/.test(ctx.split("DISCUSSIONS ANTÉRIEURES")[1]), "la date de l'échange est transmise");
assert(ctx.indexOf("DISCUSSIONS ANTÉRIEURES") < ctx.indexOf("AGENTS (id"), "rappel placé avant les listes tronquables");

// 6. Honnêteté : rien retrouvé → consigne explicite de ne rien inventer, aucune référence.
const cv = J.buildContext({ rappel: vide, heure: "10:00" });
assert(cv.includes("Aucun échange antérieur retrouvé") && cv.includes("n'invente rien"), "absence de résultat signalée au modèle");
assert.deepStrictEqual(J.rappelRefs(vide), [], "aucune référence fabriquée");
assert(J.buildContext({ heure: "10:00" }).includes("HISTORIQUE DES ÉCHANGES indisponible"), "indisponibilité signalée");
assert(J.SYSTEM.includes("MÉMOIRE DES ÉCHANGES") && J.SYSTEM.includes("JAMAIS un souvenir"), "règle d'honnêteté dans le prompt");

// Fenêtre temporelle : « hier » (UTC = Abidjan)
const f = J.fenetreTemporelle("Rappelle-moi ce que nous avions décidé hier concernant les compétences des agents", new Date("2026-12-02T09:30:00Z"));
assert.deepStrictEqual(f, { depuis: "2026-12-01T00:00:00.000Z", jusqu: "2026-12-02T00:00:00.000Z" }, "hier = journée précédente");
assert.strictEqual(J.fenetreTemporelle("Où en est V4 ?", new Date()), null, "pas de fenêtre sans indice temporel");
assert.strictEqual(J.fenetreTemporelle("avant-hier on a parlé de V5", new Date("2026-12-02T09:30:00Z")).depuis, "2026-11-30T00:00:00.000Z");

// 3 (câblage serveur) : l'appel au modèle reçoit bien le contexte construit avec le rappel serveur — vérifié sur le code de la fonction Edge.
const src = fs.readFileSync(path.join(__dirname, "../ai-jarvis/index.ts"), "utf8");
assert(/delete context\.rappel/.test(src), "le rappel du navigateur est ignoré");
assert(/context\.rappel\s*=\s*rappel\.error/.test(src) && /ai_jarvis_rappel/.test(src), "le rappel est chargé côté serveur");
assert(/buildContext\(context\)/.test(src) && /CONTEXTE EN DIRECT/.test(src), "le contexte (avec rappel) est transmis au modèle");
assert(/ai_jarvis_fil_lire/.test(src) && /ÉCHANGES PRÉCÉDENTS/.test(src), "le fil récent est transmis");
assert(/ai_jarvis_fil_ecrire/.test(src) && /rappel: refs/.test(src), "les tours et les références utilisées sont enregistrés");
assert(/jarvis_contexte/.test(src), "diagnostic de récupération journalisé");
console.log("continuité Jarvis (bout en bout) : OK");
