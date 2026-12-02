// Normalisation des résultats de recherche web : node supabase/functions/tests/recherche_node_test.cjs /tmp/jt/recherche.cjs
const assert = require("assert"); const { normalizeHits } = require(process.argv[2] || "/tmp/jt/recherche.cjs");
const hits = normalizeHits({ data: { web: [
  { url: "https://www.bceao.int/fr/taux#x", title: "Taux  directeur", description: "  3,5 %  " },
  { url: "https://www.bceao.int/fr/taux#y", title: "doublon" },
  { url: "http://insecure.fr/a", title: "http refusé" }, { url: "https://localhost/a", title: "local" }, { url: "https://10.0.0.1/a", title: "ip" },
  { url: "https://user:pw@evil.fr/a", title: "identifiants" }, { url: "javascript:alert(1)", title: "xss" }, { title: "sans url" }] } });
assert.deepStrictEqual(hits, [{ titre: "Taux directeur", url: "https://www.bceao.int/fr/taux", extrait: "3,5 %" }], "seules les URL https publiques, dédoublonnées et nettoyées");
assert.strictEqual(normalizeHits({ data: Array.from({ length: 20 }, (_, i) => ({ url: `https://s${i}.fr/`, title: "t" })) }, 3).length, 3, "plafond");
assert.deepStrictEqual(normalizeHits(null), []); assert.deepStrictEqual(normalizeHits({ data: "x" }), []);
console.log("recherche (normalisation) : OK");
