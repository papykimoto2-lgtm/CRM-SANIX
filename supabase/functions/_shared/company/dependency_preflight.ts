/**
 * Contrôle préalable des dépendances nécessaires à un agent.
 * Aucun appel réseau ni appel IA n'est effectué ici : la présence d'un secret
 * ne prouve pas sa validité. Les vérifications réseau réelles sont faites à
 * la première utilisation du fournisseur et leurs erreurs sont classifiées.
 */
export type DependencyAgent = { outils: string[] };
export type DependencyCheck = {
  dependency: string;
  status: "present" | "missing" | "not_required" | "configured_unverified";
  detail: string;
};
export type DependencyReport = {
  ready: boolean;
  checks: DependencyCheck[];
  blockers: string[];
};

export function diagnoseAgentDependencies(
  agent: DependencyAgent,
  readSecret: (name: string) => string = (name) => Deno.env.get(name) ?? "",
): DependencyReport {
  const tools = new Set(agent.outils ?? []);
  const checks: DependencyCheck[] = [];
  const blockers: string[] = [];
  const needsProspecting = tools.has("create_prospect") || tools.has("create_lead_immo");
  const hasNativeReader = tools.has("recherche_web");
  const hasFirecrawlReader = tools.has("firecrawl_scrape");
  const needsFirecrawl = hasFirecrawlReader && !hasNativeReader;

  if (needsProspecting) {
    const createTool = tools.has("create_lead_immo") ? "create_lead_immo" : "create_prospect";
    const createPresent = tools.has(createTool);
    checks.push({
      dependency: `outil:${createTool}`,
      status: createPresent ? "present" : "missing",
      detail: createPresent ? "Outil de création attribué à l'agent" : `Outil requis absent de la fiche de l'agent : ${createTool}`,
    });
    if (!createPresent) blockers.push(`Attribuer l'outil ${createTool} à l'agent`);
    if (!hasNativeReader && !hasFirecrawlReader) {
      checks.push({ dependency: "outil:lecture_page", status: "missing", detail: "Aucun lecteur de page : attribuer recherche_web (web_fetch natif) ou firecrawl_scrape." });
      blockers.push("Attribuer recherche_web (web_fetch natif) ou firecrawl_scrape pour lire les pages HTTPS");
    } else {
      checks.push({
        dependency: "outil:lecture_page",
        status: "present",
        detail: hasNativeReader ? "Lecture native web_search/web_fetch disponible ; Firecrawl non requis" : "Lecture Firecrawl disponible en l'absence de lecteur web natif",
      });
    }
  }

  if (needsFirecrawl) {
    const configured = !!readSecret("FIRECRAWL_API_KEY").trim();
    checks.push({
      dependency: "FIRECRAWL_API_KEY",
      status: configured ? "configured_unverified" : "missing",
      detail: configured
        ? "Secret présent ; validité et crédits non testés (aucun appel payant au précontrôle)"
        : "Firecrawl est le seul lecteur de page attribué : secret absent des Edge Functions Supabase",
    });
    if (!configured && needsProspecting) blockers.push("Configurer FIRECRAWL_API_KEY ou attribuer recherche_web pour la lecture native des pages");
  } else {
    checks.push({ dependency: "FIRECRAWL_API_KEY", status: "not_required", detail: "Lecture web native disponible ou Firecrawl non utilisé." });
  }

  return { ready: blockers.length === 0, checks, blockers };
}
