// Mesure des appels IA : taille des sections et entrée réelle. node llm_mesure_node_test.cjs /tmp/jt/llm_mesure.cjs
const assert = require("assert"); const M = require(process.argv[2] || "/tmp/jt/llm_mesure.cjs");
const t = M.tailleSections({ system: "x".repeat(1000), tools: [{ name: "a", description: "d" }, { name: "b" }], messages: [{ content: "y".repeat(500) }, { content: [{ type: "text", text: "assistant" }] }, { content: [{ type: "tool_result", content: "z".repeat(200) }] }] });
assert.strictEqual(t.systeme, 1000, "système"); assert.strictEqual(t.nb_outils, 2, "nombre d'outils"); assert(t.outils > 20, "outils sérialisés");
assert.strictEqual(t.premier, 500, "premier message = contexte de mission"); assert(t.suite > 200, "suite = tours et résultats d'outils"); assert.strictEqual(t.nb_messages, 3, "messages");
const v = M.tailleSections({ system: "s", messages: [] }); assert.deepStrictEqual([v.premier, v.suite, v.outils, v.nb_outils], [0, 0, 0, 0], "sans outil ni message");
assert.strictEqual(M.entreeTotale({ input_tokens: 3, cache_read_input_tokens: 6000, cache_creation_input_tokens: 23000 }), 29003, "entrée réelle = plein tarif + cache lu + cache écrit");
assert.strictEqual(M.entreeTotale({}), 0, "usage vide"); assert.strictEqual(M.entreeTotale({ input_tokens: null }), 0, "null");
console.log("llm_mesure : OK");
