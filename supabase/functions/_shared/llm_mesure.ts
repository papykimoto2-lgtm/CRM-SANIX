// Mesure de la taille réelle des appels IA : le champ tokens_in ne compte que le plein tarif (le cache n'y figure pas), donc il masque le poids des contextes.
// Sans dépendance au runtime : testable sous Node.
const len = (v: unknown): number => typeof v === "string" ? v.length : JSON.stringify(v ?? "").length;

/** Taille en CARACTÈRES de chaque section envoyée au modèle (≈ 3,5 caractères par token en français). */
export function tailleSections(o: { system: string; tools?: unknown[]; messages: { content: unknown }[] }) {
  const premier = o.messages.length ? len(o.messages[0].content) : 0;
  const total = o.messages.reduce((n, m) => n + len(m.content), 0);
  return { systeme: o.system.length, outils: o.tools?.length ? JSON.stringify(o.tools).length : 0, nb_outils: o.tools?.length ?? 0, premier, suite: Math.max(0, total - premier), nb_messages: o.messages.length };
}

/** Taille réelle de l'entrée d'un appel : plein tarif + lu en cache + écrit en cache. */
export const entreeTotale = (u: { input_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }): number =>
  (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
