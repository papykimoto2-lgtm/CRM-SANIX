// Normalisation des résultats de recherche web : node supabase/functions/tests/recherche_node_test.cjs /tmp/jt/recherche.cjs
const assert = require("assert"); const { normalizeHits, hitsFromClaudeContent } = require(process.argv[2] || "/tmp/jt/recherche.cjs");
const hits = normalizeHits({ data: { web: [
  { url: "https://www.bceao.int/fr/taux#x", title: "Taux  directeur", description: "  3,5 %  " },
  { url: "https://www.bceao.int/fr/taux#y", title: "doublon" },
  { url: "http://insecure.fr/a", title: "http refusé" }, { url: "https://localhost/a", title: "local" }, { url: "https://10.0.0.1/a", title: "ip" },
  { url: "https://user:pw@evil.fr/a", title: "identifiants" }, { url: "javascript:alert(1)", title: "xss" }, { title: "sans url" }] } });
assert.deepStrictEqual(hits, [{ titre: "Taux directeur", url: "https://www.bceao.int/fr/taux", extrait: "3,5 %" }], "seules les URL https publiques, dédoublonnées et nettoyées");
assert.strictEqual(normalizeHits({ data: Array.from({ length: 20 }, (_, i) => ({ url: `https://s${i}.fr/`, title: "t" })) }, 3).length, 3, "plafond");
assert.deepStrictEqual(normalizeHits(null), []); assert.deepStrictEqual(normalizeHits({ data: "x" }), []);
const cl = hitsFromClaudeContent([
  { type: "server_tool_use", name: "web_search" },
  { type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://www.bceao.int/fr/taux", title: "Taux directeur" }, { type: "web_search_result", url: "http://http-refuse.fr/x", title: "refusé" }, { type: "web_search_result", url: "https://autre.fr/p", title: "Autre" }] },
  { type: "text", text: "Le taux directeur est de 3,5 %.", citations: [{ type: "web_search_result_location", url: "https://www.bceao.int/fr/taux", title: "Taux directeur", cited_text: "Taux minimum de soumission : 3,50 %" }] }]);
assert.deepStrictEqual(cl.map((h) => h.url), ["https://www.bceao.int/fr/taux", "https://autre.fr/p"], "URL https des résultats Claude uniquement");
assert.strictEqual(cl[0].extrait, "Taux minimum de soumission : 3,50 %", "extrait = texte cité"); assert.strictEqual(cl[1].extrait, "Le taux directeur est de 3,5 %.", "repli sur la synthèse");
assert.deepStrictEqual(hitsFromClaudeContent(null), []);
console.log("recherche (normalisation) : OK");
