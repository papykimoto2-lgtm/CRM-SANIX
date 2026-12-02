// SMS par Africa's Talking, dans le circuit d'envoi gouverné (consentement, désinscription, validation). `fetch` injecté (testable sous Node).
export type Fetch = (url: string, init?: any) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
export type Cfg = { username: string; apiKey: string; sender?: string; sandbox?: boolean };
export class SmsError extends Error { constructor(message: string) { super(message); } }

/** Numéro E.164 (« +225… ») depuis phone_norm (chiffres avec indicatif pays). */
export function normaliserMsisdn(raw: unknown): string | null { const d = String(raw ?? "").replace(/\D/g, "").replace(/^00/, ""); return d.length >= 10 && d.length <= 15 ? "+" + d : null; }

/** Heures autorisées pour un SMS commercial : 7 h–20 h, heure d'Abidjan (UTC) ; en dehors, le message reste en file. */
export const dansHeuresSms = (d: Date) => d.getUTCHours() >= 7 && d.getUTCHours() < 20;

/** Texte du SMS : pas de caractère de contrôle ; au plus 2 segments (306 caractères) ; la mention IA obligatoire est conservée intacte. */
export function construireSms(contenu: string, mention: string | null, max = 306): string {
  const base = String(contenu ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const m = (mention ?? "").replace(/\s+/g, " ").trim(), reserve = m ? m.length + 1 : 0;
  return (base.slice(0, Math.max(0, max - reserve)).trim() + (m ? " " + m : "")).trim();
}

export async function envoyerSms(f: Fetch, c: Cfg, to: string, message: string): Promise<{ id: string; statut: string; cout: string | null }> {
  if (!/^\+\d{10,15}$/.test(to)) throw new SmsError("Numéro invalide");
  if (!message.trim()) throw new SmsError("Message vide");
  const host = c.sandbox ? "api.sandbox.africastalking.com" : "api.africastalking.com";
  const form = new URLSearchParams({ username: c.username, to, message, ...(c.sender ? { from: c.sender } : {}) });
  let r; try { r = await f(`https://${host}/version1/messaging`, { method: "POST", headers: { apiKey: c.apiKey, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString(), signal: AbortSignal.timeout?.(20_000) }); }
  catch (e) { throw new SmsError("Africa's Talking injoignable : " + String((e as Error)?.message ?? e).split(c.apiKey).join("[secret]").slice(0, 120)); }
  const txt = await r.text(); let j: any = {}; try { j = JSON.parse(txt); } catch { /* non JSON */ }
  const rec = j?.SMSMessageData?.Recipients?.[0];
  if (!r.ok || !rec) throw new SmsError("Africa's Talking a refusé l'envoi (" + (r.status || "?") + ") : " + String(j?.SMSMessageData?.Message ?? txt).slice(0, 120));
  const code = Number(rec.statusCode);   // 100 traité, 101 envoyé, 102 en file
  if (![100, 101, 102].includes(code)) throw new SmsError("SMS non envoyé : " + String(rec.status ?? code).slice(0, 80));
  return { id: String(rec.messageId ?? ""), statut: String(rec.status ?? "Sent"), cout: typeof rec.cost === "string" ? rec.cost : null };
}

/** Notification entrante (formulaire) d'Africa's Talking : expéditeur, texte, identifiant. */
export function lireSmsEntrant(raw: string): { from: string; text: string; id: string } | null {
  const p = new URLSearchParams(raw), from = p.get("from") ?? "", text = p.get("text") ?? "";
  return from && /^\+?\d{8,15}$/.test(from) && text ? { from, text: text.slice(0, 1000), id: (p.get("id") ?? "").slice(0, 80) } : null;
}
