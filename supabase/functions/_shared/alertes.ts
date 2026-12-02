// Alertes de la direction : Telegram (bot) et Slack (webhook entrant). `fetch` injecté (testable sous Node). Les erreurs ne contiennent JAMAIS un secret.
export type Fetch = (url: string, init?: any) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
export const TELEGRAM_TOKEN_RE = /^\d{6,12}:[A-Za-z0-9_-]{30,}$/, TELEGRAM_CHAT_RE = /^-?\d{5,20}$/, SLACK_URL_RE = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/;
export class AlerteError extends Error { constructor(message: string) { super(message); } }

/** Texte d'alerte : sans caractères de contrôle, borné, avec le lien du CRM. */
export function formaterAlerte(texte: string, appUrl: string): string {
  const t = String(texte ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 3500);
  const lien = /^https:\/\//.test(appUrl) ? "\n\n→ " + appUrl.replace(/\/$/, "") : "";
  return t + lien;
}
const sansSecret = (m: string, secrets: string[]) => secrets.filter(Boolean).reduce((s, x) => s.split(x).join("[secret]"), m).slice(0, 160);

export async function envoyerTelegram(f: Fetch, c: { token: string; chatId: string }, texte: string): Promise<void> {
  if (!TELEGRAM_TOKEN_RE.test(c.token) || !TELEGRAM_CHAT_RE.test(c.chatId)) throw new AlerteError("Telegram : jeton ou identifiant de conversation au format invalide");
  let r; try { r = await f(`https://api.telegram.org/bot${c.token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: c.chatId, text: texte, disable_web_page_preview: true }), signal: AbortSignal.timeout?.(15_000) }); }
  catch (e) { throw new AlerteError("Telegram injoignable : " + sansSecret(String((e as Error)?.message ?? e), [c.token])); }
  const txt = await r.text(); let j: any = {}; try { j = JSON.parse(txt); } catch { /* corps non JSON */ }
  if (!r.ok || j?.ok !== true) throw new AlerteError("Telegram a refusé l'envoi : " + sansSecret(String(j?.description ?? r.status), [c.token]));
}

export async function envoyerSlack(f: Fetch, url: string, texte: string): Promise<void> {
  if (!SLACK_URL_RE.test(url)) throw new AlerteError("Slack : l'URL doit être un webhook entrant https://hooks.slack.com/services/…");
  let r; try { r = await f(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: texte }), signal: AbortSignal.timeout?.(15_000) }); }
  catch (e) { throw new AlerteError("Slack injoignable : " + sansSecret(String((e as Error)?.message ?? e), [url])); }
  const txt = (await r.text()).trim();
  if (!r.ok || txt !== "ok") throw new AlerteError("Slack a refusé l'envoi : " + sansSecret(txt || String(r.status), [url]));
}
