// Recherche web avec repli : Firecrawl d'abord ; s'il est indisponible (crédits, clé, débit, panne), l'outil de recherche web intégré à Claude prend le relais.
import { callClaude } from "./llm.ts";
import { errMsg } from "./core.ts";
import { hitsFromClaudeContent, type WebHit, webSearch } from "./recherche.ts";

export type SearchOutcome = { hits: WebHit[]; via: "firecrawl" | "claude"; repli?: string };

export async function searchWithFallback(query: string, max = 5, label = "recherche_web"): Promise<SearchOutcome> {
  let why = "";
  try {
    const hits = await webSearch(query, max);
    if (hits.length) return { hits, via: "firecrawl" };
    why = "Firecrawl : aucun résultat";
  } catch (e) { why = errMsg(e).slice(0, 160); }
  const q = String(query ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const { message } = await callClaude({
    label, system: "Tu es un moteur de recherche web. Cherche, puis résume en 3 phrases factuelles au plus, sans opinion, en citant tes sources. Si rien de fiable n'est trouvé, dis-le.",
    messages: [{ role: "user", content: `Recherche sur le web : ${q}` }],
    tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 2 }] as never,
    model: "claude-sonnet-5-5", effort: "low", maxTokens: 1500,
  });
  return { hits: hitsFromClaudeContent(message.content, max), via: "claude", repli: why };
}
