// Passerelle MCP en LECTURE SEULE : serveur déclaré par la direction, outil en liste blanche, sortie traitée comme donnée non fiable.
// Protocole : JSON-RPC sur HTTP (« Streamable HTTP ») : initialize → initialized → tools/call (réponse JSON ou flux SSE). `fetch` injecté (testable sous Node).
import { validatePublicWebUrl } from "./firecrawl.ts";
import { stripInvisibleUnicode } from "./sensible.ts";
export type Fetch = (url: string, init?: any) => Promise<{ ok: boolean; status: number; headers: { get(n: string): string | null }; text(): Promise<string> }>;
export class McpError extends Error { constructor(message: string) { super(message); } }

export const MAX_ARGS = 2000, MAX_SORTIE = 4000;

/** URL d'un serveur : https public uniquement (pas d'IP, d'hôte local ou interne, d'identifiants ni de port) — revalidée à chaque appel. */
export function validerUrlMcp(raw: string): string { return validatePublicWebUrl(raw).toString(); }

export function nettoyerSortie(s: unknown, max = MAX_SORTIE): string {
  return stripInvisibleUnicode(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}

/** Réponse JSON ou flux SSE (« data: {…} ») → message JSON-RPC portant l'identifiant demandé. */
export function lireReponseRpc(contentType: string | null, corps: string, id: number): any {
  const brut = corps.trim(); if (!brut) return null;
  if (!/text\/event-stream/i.test(contentType ?? "") && !brut.startsWith("event:") && !brut.startsWith("data:")) { try { const j = JSON.parse(brut); return Array.isArray(j) ? j.find((m) => m?.id === id) ?? null : j; } catch { return null; } }
  for (const bloc of brut.split(/\n\n+/)) {
    const data = bloc.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
    if (!data) continue; try { const j = JSON.parse(data); if (j?.id === id) return j; } catch { /* bloc non JSON */ }
  }
  return null;
}

async function rpc(f: Fetch, url: string, h: Record<string, string>, body: unknown, attendu?: number) {
  const r = await f(url, { method: "POST", headers: h, body: JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout?.(20_000) });
  if (r.status >= 300 && r.status < 400) throw new McpError("Redirection refusée par la passerelle");
  const corps = await r.text();
  if (!r.ok && attendu !== undefined) throw new McpError("Serveur MCP : HTTP " + r.status);
  return { r, msg: attendu !== undefined ? lireReponseRpc(r.headers.get("content-type"), corps, attendu) : null };
}

async function ouvrir(f: Fetch, url: string, token: string | null) {
  const h: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: "Bearer " + token } : {}) };
  const init = await rpc(f, url, h, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "sanix-crm", version: "1" } } }, 1);
  if (init.msg?.error) throw new McpError("Initialisation refusée : " + nettoyerSortie(init.msg.error.message, 120));
  const sid = init.r.headers.get("mcp-session-id"); if (sid) h["Mcp-Session-Id"] = sid.slice(0, 200);
  await rpc(f, url, h, { jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => {});
  return h;
}

export async function appelerOutilMcp(f: Fetch, o: { url: string; token?: string | null; outil: string; args: unknown }): Promise<{ texte: string; erreur: boolean }> {
  const url = validerUrlMcp(o.url);
  if (!/^[A-Za-z0-9_.-]{1,60}$/.test(o.outil)) throw new McpError("Nom d'outil invalide");
  const args = o.args && typeof o.args === "object" && !Array.isArray(o.args) ? o.args : {};
  if (JSON.stringify(args).length > MAX_ARGS) throw new McpError(`Arguments trop volumineux (${MAX_ARGS} caractères au plus)`);
  const h = await ouvrir(f, url, o.token ?? null);
  const { msg } = await rpc(f, url, h, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: o.outil, arguments: args } }, 2);
  if (!msg) throw new McpError("Réponse MCP illisible");
  if (msg.error) throw new McpError("Outil refusé : " + nettoyerSortie(msg.error.message, 160));
  const contenu = Array.isArray(msg.result?.content) ? msg.result.content : [];
  const texte = contenu.filter((c: any) => c?.type === "text").map((c: any) => String(c.text ?? "")).join("\n") || (msg.result?.structuredContent ? JSON.stringify(msg.result.structuredContent) : "");
  return { texte: nettoyerSortie(texte), erreur: msg.result?.isError === true };
}

/** Découverte (direction) : outils proposés par le serveur, avec leurs indications de lecture seule — pour aider à composer la liste blanche. */
export async function decouvrirOutilsMcp(f: Fetch, o: { url: string; token?: string | null }): Promise<{ nom: string; description: string; lecture_seule: boolean | null }[]> {
  const url = validerUrlMcp(o.url), h = await ouvrir(f, url, o.token ?? null);
  const { msg } = await rpc(f, url, h, { jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }, 3);
  const liste = Array.isArray(msg?.result?.tools) ? msg.result.tools : [];
  return liste.slice(0, 50).map((t: any) => ({ nom: String(t?.name ?? "").slice(0, 60), description: nettoyerSortie(t?.description, 160), lecture_seule: typeof t?.annotations?.readOnlyHint === "boolean" ? t.annotations.readOnlyHint : null })).filter((t: any) => /^[A-Za-z0-9_.-]{1,60}$/.test(t.nom));
}
