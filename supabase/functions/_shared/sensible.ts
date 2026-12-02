// Texte venant de l'extérieur (web, e-mails, WhatsApp, MCP) : retire les caractères Unicode invisibles qui peuvent cacher des instructions
// au modèle (espaces de largeur nulle, marques directionnelles, caractères « tag » U+E0020…). Les espaces et la mise en forme normaux sont conservés.
// Aucune dépendance au runtime : utilisable partout (Edge Functions, tests Node).
const INVISIBLE = /[\u200B-\u200F\u2028-\u202F\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB\u00AD\u034F\u061C\u180E\u{E0001}\u{E0020}-\u{E007F}]/gu;
export const stripInvisibleUnicode = (text: unknown): string => String(text ?? "").replace(INVISIBLE, "");
