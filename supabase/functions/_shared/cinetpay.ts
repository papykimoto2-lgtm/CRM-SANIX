// CinetPay (Mobile Money : Orange, MTN, Moov, Wave…) — liens de paiement et vérification. Module sans dépendance d'exécution : `fetch` injecté (testable sous Node).
// Le webhook n'est JAMAIS cru sur parole : l'état d'un paiement n'est établi que par l'interrogation directe de l'API CinetPay (verifierPaiement).
export type Fetch = (url: string, init?: any) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
export type Cfg = { apikey: string; siteId: string; notifyUrl: string; returnUrl: string };
export class CinetPayError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

export const MONTANT_MIN = 100, MONTANT_MAX = 5_000_000;
export const montantValide = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= MONTANT_MIN && n <= MONTANT_MAX && n % 5 === 0;
export const TX_RE = /^SX[a-z0-9]{6,30}$/;
export function nouvelleTransaction(now = Date.now(), rnd = () => Math.random()): string {
  return "SX" + now.toString(36) + Array.from({ length: 6 }, () => Math.floor(rnd() * 36).toString(36)).join("");
}

const API = "https://api-checkout.cinetpay.com/v2";
const post = async (f: Fetch, url: string, body: unknown) => {
  const r = await f(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout?.(20_000) });
  const txt = await r.text(); let j: any = {}; try { j = JSON.parse(txt); } catch { /* réponse non JSON */ }
  return { ok: r.ok, status: r.status, j };
};

export function corpsInitialisation(c: Cfg, i: { transaction_id: string; montant: number; objet: string; nom?: string }) {
  if (!TX_RE.test(i.transaction_id)) throw new CinetPayError(400, "Identifiant de transaction invalide");
  if (!montantValide(i.montant)) throw new CinetPayError(400, `Montant invalide : entier en FCFA, ${MONTANT_MIN} à ${MONTANT_MAX}, multiple de 5`);
  return {
    apikey: c.apikey, site_id: c.siteId, transaction_id: i.transaction_id, amount: i.montant, currency: "XOF", description: String(i.objet).replace(/[^\p{L}\p{N} ,.'’()-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120),
    notify_url: c.notifyUrl, return_url: c.returnUrl, channels: "ALL", lang: "fr", customer_name: (i.nom || "Client SANIX").slice(0, 60),
  };
}

export async function initierPaiement(f: Fetch, c: Cfg, i: { transaction_id: string; montant: number; objet: string; nom?: string }): Promise<{ lien: string; token: string }> {
  const { status, j } = await post(f, API + "/payment", corpsInitialisation(c, i));
  const lien = j?.data?.payment_url;
  if (String(j?.code) !== "201" || typeof lien !== "string" || !/^https:\/\//i.test(lien)) throw new CinetPayError(status >= 400 ? 502 : 422, "CinetPay a refusé la création du lien : " + String(j?.message ?? j?.description ?? status).slice(0, 160));
  return { lien, token: String(j.data.payment_token ?? "") };
}

export type Verif = { statut: "accepte" | "refuse" | "attente" | "inconnu"; montant: number | null; devise: string | null; methode: string | null; paye_at: string | null };
export function lireVerification(j: any): Verif {
  const d = j?.data ?? {}, s = String(d.status ?? "").toUpperCase(), code = String(j?.code ?? "");
  const statut: Verif["statut"] = s === "ACCEPTED" ? "accepte" : s === "REFUSED" || code === "600" ? "refuse" : s === "WAITING_FOR_CUSTOMER" || s === "PENDING" || code === "662" ? "attente" : "inconnu";
  const montant = Number(d.amount), brut = typeof d.payment_date === "string" ? d.payment_date.trim().replace(" ", "T") : "";
  const iso = brut ? new Date(brut + (/[zZ]|[+-]\d\d:?\d\d$/.test(brut) ? "" : "Z")) : null;   // CinetPay : heure d'Abidjan = UTC
  return { statut, montant: Number.isFinite(montant) ? montant : null, devise: typeof d.currency === "string" ? d.currency : null, methode: typeof d.payment_method === "string" ? d.payment_method : null, paye_at: iso && !Number.isNaN(iso.getTime()) ? iso.toISOString() : null };
}

export async function verifierPaiement(f: Fetch, c: Cfg, tx: string): Promise<Verif> {
  if (!TX_RE.test(tx)) throw new CinetPayError(400, "Identifiant de transaction invalide");
  const { j } = await post(f, API + "/payment/check", { apikey: c.apikey, site_id: c.siteId, transaction_id: tx });
  return lireVerification(j);
}
