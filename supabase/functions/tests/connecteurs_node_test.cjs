// Extraction pure des coordonnées publiques : node supabase/functions/tests/connecteurs_node_test.cjs /tmp/jt/connecteurs.cjs (après esbuild)
const assert = require("assert"); const { extractCandidats } = require(process.argv[2] || "/tmp/jt/connecteurs.cjs");
const md = `Contactez-nous : Contact@Garage-Abidjan.ci ou info@garage-abidjan.ci.
Tél : +225 07 12 34 56 78 / 27 21 00 11 22. Logo: logo@2x.png  exemple@example.com
[LinkedIn](https://www.linkedin.com/company/garage-abidjan) [FB](https://www.facebook.com/garageabidjan) https://twitter.com/intent/tweet?x=1`;
const c = extractCandidats(md);
assert.deepStrictEqual(c.emails, ["contact@garage-abidjan.ci", "info@garage-abidjan.ci"], "e-mails dédupliqués, sans image ni exemple");
assert(c.telephones.some((t) => t.includes("07 12 34 56 78")) && c.telephones.some((t) => t.includes("27 21 00 11 22")), "téléphones détectés : " + JSON.stringify(c.telephones));
assert.strictEqual(c.reseaux.linkedin, "https://www.linkedin.com/company/garage-abidjan");
assert.strictEqual(c.reseaux.facebook, "https://www.facebook.com/garageabidjan");
assert(!c.reseaux.x, "lien de partage écarté");
assert.deepStrictEqual(extractCandidats(""), { emails: [], telephones: [], reseaux: {} });
assert(extractCandidats("a@b.co ".repeat(50), 3).emails.length <= 1 && extractCandidats(Array.from({ length: 20 }, (_, i) => `u${i}@site.ci`).join(" "), 5).emails.length === 5, "plafond");
assert.deepStrictEqual(extractCandidats("0000000000 1111111111").telephones, [], "suites répétées écartées");
console.log("connecteurs (extraction) : OK");
