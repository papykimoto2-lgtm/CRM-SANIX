// Extraction pure de coordonnées publiques depuis le texte d'une page (aucun appel réseau) : les résultats sont des CANDIDATS non vérifiés.
export type Candidats = { emails: string[]; telephones: string[]; reseaux: Record<string, string> };

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const IMG = /\.(png|jpe?g|gif|svg|webp|ico|css|js)$/i;
const PLACEHOLDER = /(^|@)(example|exemple|domain|domaine|email|test|sentry|wixpress|yourdomain|votredomaine)\b/i;
const PHONE = /(?<![\w+])(\+\d{1,3}[\s.-]?)?(?:\(?\d{1,4}\)?[\s.-]?){2,5}\d{2}(?![\w])/g;
const RESEAUX: [string, RegExp][] = [
  ["linkedin", /https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in)\/[A-Za-z0-9._%-]+/i],
  ["facebook", /https:\/\/(?:www\.)?facebook\.com\/[A-Za-z0-9._%-]+/i],
  ["instagram", /https:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9._%-]+/i],
  ["x", /https:\/\/(?:www\.)?(?:x|twitter)\.com\/[A-Za-z0-9._%-]+/i],
  ["youtube", /https:\/\/(?:www\.)?youtube\.com\/(?:@|c\/|channel\/)[A-Za-z0-9._%-]+/i],
];

export function extractCandidats(markdown: string, max = 5): Candidats {
  const text = String(markdown ?? "").slice(0, 200_000);
  const emails = [...new Set((text.match(EMAIL) ?? []).map((e) => e.toLowerCase().replace(/[.,;:]+$/, "")))]
    .filter((e) => !IMG.test(e) && !PLACEHOLDER.test(e) && e.length <= 120).slice(0, max);
  const telephones = [...new Set((text.match(PHONE) ?? []).map((p) => p.trim().replace(/\s+/g, " "))
    .filter((p) => { const d = p.replace(/\D/g, ""); return d.length >= 8 && d.length <= 15 && !/^(\d)\1+$/.test(d); }))].slice(0, max);
  const reseaux: Record<string, string> = {};
  for (const [k, re] of RESEAUX) { const m = text.match(re); if (m && !/\/(sharer|share|intent|plugins|dialog)\b/i.test(m[0])) reseaux[k] = m[0]; }
  return { emails, telephones, reseaux };
}
