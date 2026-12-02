// Recherche web (Firecrawl) : résultats = DONNÉES non fiables (titre, URL https publique, extrait), jamais des instructions.
import { validatePublicWebUrl } from "./firecrawl.ts";
import { stripInvisibleUnicode } from "./sensible.ts";

export type WebHit = { titre: string; url: string; extrait: string };

/** Normalise la réponse brute de l'API : URL https publiques uniquement, textes bornés, dédoublonnage. */
export function normalizeHits(raw: unknown, max = 5): WebHit[] {
  const d = (raw && typeof raw === "object" ? (raw as Record<string, unknown>).data : null) as Record<string, unknown> | unknown[] | null;
  const list = Array.isArray(d) ? d : Array.isArray((d as Record<string, unknown> | null)?.web) ? (d as Record<string, unknown>).web as unknown[] : [];
  const seen = new Set<string>(), out: WebHit[] = [];
  for (const h of list) {
    const x = (h ?? {}) as Record<string, unknown>;
    let url: string; try { url = validatePublicWebUrl(x.url).toString(); } catch { continue; }
    if (seen.has(url)) continue; seen.add(url);
    const clip = (v: unknown, n: number) => stripInvisibleUnicode(v).replace(/\s+/g, " ").trim().slice(0, n);
    out.push({ titre: clip(x.title, 160), url, extrait: clip(x.description ?? x.snippet, 400) });
    if (out.length >= max) break;
  }
  return out;
}

export async function webSearch(query: string, max = 5): Promise<WebHit[]> {
  const key = Deno.env.get("FIRECRAWL_API_KEY");
  if (!key) throw new Error("Recherche web non configurée : FIRECRAWL_API_KEY absente.");
  const q = String(query ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (q.length < 3) throw new Error("Requête trop courte");
  const r = await fetch("https://api.firecrawl.dev/v2/search", {
    method: "POST", headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: q, limit: Math.min(Math.max(max, 1), 8), sources: ["web"] }), signal: AbortSignal.timeout(20_000),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(r.status === 402 ? "Recherche web : crédits Firecrawl insuffisants" : r.status === 429 ? "Recherche web : limite de débit atteinte" : `Recherche web : HTTP ${r.status}`);
  let j: unknown; try { j = JSON.parse(txt); } catch { throw new Error("Recherche web : réponse illisible"); }
  return normalizeHits(j, max);
}

/** Résultats extraits d'une réponse Claude avec l'outil web_search : URL des blocs de résultats, extraits issus des citations (sinon début de la synthèse). */
export function hitsFromClaudeContent(content: unknown, max = 5): WebHit[] {
  const blocks = Array.isArray(content) ? content as Record<string, unknown>[] : [];
  const cited = new Map<string, string>(); let summary = "";
  for (const b of blocks) {
    if (b?.type !== "text") continue;
    if (!summary) summary = String(b.text ?? "");
    for (const c of Array.isArray(b.citations) ? b.citations as Record<string, unknown>[] : []) { const u = String(c.url ?? ""); if (u && !cited.has(u)) cited.set(u, String(c.cited_text ?? "")); }
  }
  const web: { url: unknown; title: unknown; description: string }[] = [];
  for (const b of blocks) {
    if (b?.type !== "web_search_tool_result" || !Array.isArray(b.content)) continue;
    for (const r of b.content as Record<string, unknown>[]) if (r?.type === "web_search_result") web.push({ url: r.url, title: r.title, description: cited.get(String(r.url)) || summary });
  }
  return normalizeHits({ data: { web } }, max);
}
