import { diagnoseAgentDependencies } from "./dependency_preflight.ts";

Deno.test("Prospection : la lecture web native remplace Firecrawl", () => {
  const native = diagnoseAgentDependencies({ outils: ["recherche_web", "create_prospect"] }, () => "");
  if (!native.ready) throw new Error("web_search/web_fetch doit suffire sans FIRECRAWL_API_KEY");
  if (native.checks.find((item) => item.dependency === "FIRECRAWL_API_KEY")?.status !== "not_required") {
    throw new Error("Firecrawl doit être marqué non requis lorsque la lecture native est disponible");
  }

  const missingReader = diagnoseAgentDependencies({ outils: ["create_prospect"] }, () => "");
  if (missingReader.ready) throw new Error("La mission doit être bloquée sans lecteur de page");
  if (!missingReader.blockers.some((item) => item.includes("recherche_web"))) {
    throw new Error("Le blocage doit demander un lecteur de page natif ou Firecrawl");
  }
});

Deno.test("Firecrawl reste un lecteur de repli si aucun outil web natif n'est attribué", () => {
  const missing = diagnoseAgentDependencies({ outils: ["firecrawl_scrape", "create_prospect"] }, () => "");
  if (missing.ready) throw new Error("Firecrawl seul doit exiger sa clé lorsqu'il est le seul lecteur");
  const configured = diagnoseAgentDependencies({ outils: ["firecrawl_scrape", "create_prospect"] }, () => "test-key");
  if (!configured.ready) throw new Error("Une clé présente doit passer le précontrôle statique");
  if (configured.checks.find((item) => item.dependency === "FIRECRAWL_API_KEY")?.status !== "configured_unverified") {
    throw new Error("La présence de la clé ne doit pas être confondue avec une validation réelle");
  }
});
