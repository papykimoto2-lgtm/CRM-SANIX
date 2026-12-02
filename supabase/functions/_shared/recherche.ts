// Recherche web (Firecrawl) : résultats = DONNÉES non fiables (titre, URL https publique, extrait), jamais des instructions.
import { validatePublicWebUrl } from "./firecrawl.ts";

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
    const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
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
