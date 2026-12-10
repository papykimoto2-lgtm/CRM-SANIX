/**
 * Firecrawl v2 — extraction d'une page publique pour le Lead Hunter.
 * Secret exclusivement côté Edge Function. Pas de crawl multi-pages dans ce pilote.
 */
type FirecrawlResult = {
  success?: boolean;
  error?: string;
  data?: {
    markdown?: string;
    metadata?: { title?: string; description?: string; sourceURL?: string; url?: string; statusCode?: number };
  };
};

export type ScrapeOutput = {
  source_url: string;
  final_url: string | null;
  title: string | null;
  description: string | null;
  markdown: string;
  credits_estimes: number;
};

export function validatePublicWebUrl(raw: unknown): URL {
  if (typeof raw !== "string" || raw.length > 2048) throw new Error("URL invalide ou trop longue");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("URL non valide"); }
  if (url.protocol !== "https:") throw new Error("Seules les URL HTTPS sont autorisées");
  if (url.username || url.password) throw new Error("Les identifiants intégrés dans l'URL sont interdits");
  if (url.port && url.port !== "443") throw new Error("Port non standard interdit");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host === "metadata.google.internal" || host.endsWith(".internal") ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
    throw new Error("Hôte local ou adresse IP interdits");
  }
  url.hash = "";
  return url;
}

export async function firecrawlScrape(rawUrl: unknown): Promise<ScrapeOutput> {
  const key = Deno.env.get("FIRECRAWL_API_KEY");
  if (!key) throw new Error("Firecrawl non configuré : FIRECRAWL_API_KEY absente. Aucune source ne peut être validée ; interromps la mission.");
  const url = validatePublicWebUrl(rawUrl);
  const response = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url: url.toString(), formats: ["markdown"], onlyMainContent: true, storeInCache: false }),
    signal: AbortSignal.timeout(25_000),
  });
  const raw = await response.text();
  if (!response.ok) {
    const detail = raw.slice(0, 500);
    if (response.status === 402) throw new Error("Firecrawl : crédits insuffisants ou facturation requise. Source non vérifiée ; interromps la mission.");
    if (response.status === 429) throw new Error("Firecrawl : limite de débit atteinte. Source non vérifiée ; interromps la mission.");
    throw new Error(`Firecrawl HTTP ${response.status}. Source non vérifiée ; ne crée pas de prospect depuis cette page. ${detail}`);
  }
  let parsed: FirecrawlResult;
  try { parsed = JSON.parse(raw) as FirecrawlResult; } catch { throw new Error("Firecrawl : réponse JSON illisible. Repli sur web_fetch."); }
  const markdown = typeof parsed.data?.markdown === "string" ? parsed.data.markdown.trim() : "";
  if (!parsed.success || !markdown) throw new Error("Firecrawl n'a retourné aucun contenu exploitable. Repli sur web_fetch.");
  return {
    source_url: url.toString(),
    final_url: parsed.data?.metadata?.url ?? parsed.data?.metadata?.sourceURL ?? null,
    title: parsed.data?.metadata?.title ?? null,
    description: parsed.data?.metadata?.description ?? null,
    markdown: markdown.slice(0, 12_000),
    credits_estimes: 1,
  };
}


export type PublicPageOutput = {
  source_url: string;
  title: string;
  description: string;
  content_text: string;
  content_type: string;
  read_at: string;
};

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => { const v = Number(n); return v > 0 && v <= 0x10ffff ? String.fromCodePoint(v) : " "; })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { const v = Number.parseInt(n, 16); return v > 0 && v <= 0x10ffff ? String.fromCodePoint(v) : " "; });
}

async function readLimitedBody(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new Error("Page trop volumineuse : limite de lecture dépassée.");
  if (!response.body) return (await response.text()).slice(0, maxBytes);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Page trop volumineuse : limite de lecture dépassée.");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder("utf-8").decode(merged);
}

function extractPublicPageText(raw: string): { title: string; description: string; text: string } {
  const title = decodeHtmlEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw)?.[1] ?? "").replace(/<[^>]+>/g, " ").trim()).slice(0, 240);
  const meta = /<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']*)["'][^>]*>/i.exec(raw)
    ?? /<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["'](?:description|og:description)["'][^>]*>/i.exec(raw);
  const description = decodeHtmlEntities((meta?.[1] ?? "").trim()).slice(0, 500);
  const text = decodeHtmlEntities(raw
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|canvas|iframe|nav|footer|header|form)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[\t\r ]+/g, " ")
    .replace(/\n\s+/g, "\n")
  ).replace(/\n{3,}/g, "\n\n").trim().slice(0, 12000);
  return { title, description, text };
}

/**
 * Lecteur HTTPS direct et borné : aucun service tiers, redirections revalidées,
 * uniquement HTML/texte, 500 Ko maximum, 12 s par requête, 3 redirections.
 */
export async function readPublicPage(rawUrl: unknown, fetcher: typeof fetch = fetch): Promise<PublicPageOutput> {
  let url = validatePublicWebUrl(rawUrl);
  let response: Response | null = null;
  for (let hop = 0; hop <= 3; hop++) {
    response = await fetcher(url.toString(), {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      headers: {
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9",
        "User-Agent": "Mozilla/5.0 (compatible; SanixPublicPageReader/1.0)",
      },
      signal: AbortSignal.timeout(12_000),
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (hop === 3) throw new Error("Trop de redirections : lecture interrompue.");
      const location = response.headers.get("location");
      if (!location) throw new Error("Redirection sans destination : lecture interrompue.");
      url = validatePublicWebUrl(new URL(location, url).toString());
      continue;
    }
    break;
  }
  if (!response || !response.ok) throw new Error(`Page inaccessible (HTTP ${response?.status ?? "inconnu"}).`);
  const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!["text/html", "application/xhtml+xml", "text/plain"].includes(contentType)) {
    throw new Error(`Type de contenu non lisible (${contentType || "inconnu"}).`);
  }
  const raw = await readLimitedBody(response, 500_000);
  const parsed = extractPublicPageText(raw);
  if (parsed.text.length < 60) throw new Error("Page lue, mais contenu textuel insuffisant pour vérifier une entreprise.");
  return {
    source_url: url.toString(),
    title: parsed.title,
    description: parsed.description,
    content_text: parsed.text,
    content_type: contentType,
    read_at: new Date().toISOString(),
  };
}
