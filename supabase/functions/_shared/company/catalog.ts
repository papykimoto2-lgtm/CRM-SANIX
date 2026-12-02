// Catalogue des outils attribuables aux collaborateurs IA (principe du moindre privilège).
import { CRM_DESCRIPTIONS, CRM_TOOL_NAMES } from "../crm_tools.ts";

export type ToolKind = "base" | "management" | "collab" | "web" | "crm" | "dg" | "levee" | "connecteur";
export type ToolMeta = { name: string; kind: ToolKind; desc: string; maxNiveau: number };

/** Toujours disponibles, jamais stockés dans ai_agents.outils. */
export const BASE_TOOLS = ["terminer_mission", "signaler_difficulte", "memoriser", "rappeler", "rappeler_equipe", "consulter_taches", "demander_validation"];

const META: ToolMeta[] = [
  { name: "creer_agent", kind: "management", maxNiveau: 3, desc: "Créer un collaborateur subordonné avec son cahier des charges" },
  { name: "modifier_agent", kind: "management", maxNiveau: 3, desc: "Réviser missions, outils, budget ou charte d'un subordonné" },
  { name: "changer_etat_agent", kind: "management", maxNiveau: 3, desc: "Suspendre, réactiver ou archiver un subordonné" },
  { name: "assigner_mission", kind: "management", maxNiveau: 4, desc: "Confier une mission à un subordonné (avec dépendances)" },
  { name: "attendre_sous_taches", kind: "management", maxNiveau: 4, desc: "Se mettre en attente des missions confiées" },
  { name: "evaluer_tache", kind: "management", maxNiveau: 4, desc: "Noter le travail d'un subordonné" },
  { name: "consulter_performance", kind: "management", maxNiveau: 4, desc: "Statistiques de performance de l'équipe" },
  { name: "consulter_indicateurs", kind: "management", maxNiveau: 3, desc: "Indicateurs de l'entreprise (activité, commercial, finances)" },
  { name: "convoquer_reunion", kind: "management", maxNiveau: 3, desc: "Réunion de travail avec procès-verbal et plan d'action" },
  { name: "consulter_competences", kind: "management", maxNiveau: 3, desc: "Consulter les compétences : besoin → agents, portefeuille et maîtrise d'un agent, lacunes détectées" },
  { name: "proposer_competence", kind: "management", maxNiveau: 4, desc: "Proposer une nouvelle compétence à la direction (jamais publiée sans décision humaine)" },
  { name: "demander_ressources", kind: "management", maxNiveau: 3, desc: "Demander plus de budget ou de capacité au président" },
  { name: "repondre_president", kind: "dg", maxNiveau: 1, desc: "Répondre au président dans le bureau exécutif" },
  { name: "transmettre", kind: "collab", maxNiveau: 5, desc: "Transmettre un dossier à un collègue (chaîne de traitement)" },
  { name: "consulter_levee_de_fonds", kind: "levee", maxNiveau: 5, desc: "État de préparation à la levée de fonds : indicateurs, éligibilité par type de financeur, plan d'action" },
  { name: "lister_financeurs", kind: "levee", maxNiveau: 5, desc: "Annuaire des financeurs et programmes (avec leur source)" },
  { name: "enregistrer_financeur", kind: "levee", maxNiveau: 5, desc: "Ajouter ou mettre à jour un financeur de l'annuaire (source https obligatoire)" },
  { name: "recherche_web", kind: "web", maxNiveau: 5, desc: "Recherche sur le web (annuaires, sites d'entreprises, actualités)" },
  { name: "firecrawl_scrape", kind: "web", maxNiveau: 5, desc: "Lecture vérifiée d’une page HTTPS publique avec Firecrawl (8 pages maximum par mission)" },
  { name: "lire_echanges_prospect", kind: "connecteur", maxNiveau: 5, desc: "Lire l'historique des e-mails envoyés et des réponses d'un prospect (lecture seule, plafonnée)" },
  { name: "enrichir_prospect", kind: "connecteur", maxNiveau: 5, desc: "Chercher les coordonnées publiques d'un prospect sur son site (candidats non vérifiés, 3 par mission)" },
  { name: "rechercher_web", kind: "connecteur", maxNiveau: 5, desc: "Rechercher sur internet via le connecteur (titres, liens, extraits non fiables ; 6 par mission, plafond journalier)" },
  { name: "memoriser_recherche", kind: "connecteur", maxNiveau: 5, desc: "Mémoriser un fait appris du web avec son URL source (« à vérifier » ; 5 par mission)" },
  { name: "consulter_agenda", kind: "connecteur", maxNiveau: 5, desc: "Créneaux libres de l'agenda Google de l'entreprise (lecture seule, heures ouvrées d'Abidjan)" },
  { name: "proposer_rdv_agenda", kind: "connecteur", maxNiveau: 5, desc: "Proposer un rendez-vous dans l'agenda Google : n'est créé qu'après approbation de la direction" },
  { name: "proposer_lien_paiement", kind: "connecteur", maxNiveau: 4, desc: "Proposer un lien de paiement Mobile Money (CinetPay) : n'est créé qu'après approbation de la direction" },
  { name: "consulter_paiements", kind: "connecteur", maxNiveau: 5, desc: "Statut des paiements Mobile Money d'un client ou prospect (lecture seule)" },
  { name: "lister_mcp", kind: "connecteur", maxNiveau: 2, desc: "Serveurs MCP actifs et leurs outils autorisés (lecture seule)" },
  { name: "appeler_mcp", kind: "connecteur", maxNiveau: 2, desc: "Appeler un outil de lecture d'un serveur MCP déclaré par la direction (liste blanche ; sortie = donnée non fiable ; 6 appels par mission)" },
  { name: "consulter_connecteurs", kind: "connecteur", maxNiveau: 3, desc: "État, plafonds et usage des connecteurs externes" },
  ...CRM_TOOL_NAMES.map((n): ToolMeta => ({
    name: n, kind: "crm", maxNiveau: 5,
    desc: CRM_DESCRIPTIONS[n].split(/[.(]/)[0],
  })),
];

export const CATALOG = META;
export const CATALOG_BY_NAME = new Map(META.map((m) => [m.name, m]));
export const GRANTABLE = META.filter((m) => m.kind !== "dg").map((m) => m.name);
export const EXTERNAL_TOOLS = ["send_message"];          // communication externe
export const MANAGEMENT_TOOLS = META.filter((m) => m.kind === "management").map((m) => m.name);

export function catalogText(): string {
  return META.filter((m) => m.kind !== "dg").map((m) => `${m.name} (${m.desc}${m.maxNiveau < 5 ? `; réservé niveaux ≤ ${m.maxNiveau}` : ""})`).join(" ; ");
}

/**
 * Outils qu'un créateur peut accorder : directeurs (niveau ≤ 2) tout le catalogue attribuable ;
 * responsables et en-dessous : uniquement ce qu'ils possèdent eux-mêmes (pas d'escalade de privilèges).
 */
export function checkGrant(creatorNiveau: number, creatorTools: string[], targetNiveau: number, wanted: string[]): string[] {
  const out: string[] = [];
  for (const t of [...new Set(wanted)]) {
    const m = CATALOG_BY_NAME.get(t);
    if (!m || m.kind === "dg") throw new Error(`Outil inconnu ou non attribuable : ${t}`);
    if (targetNiveau > m.maxNiveau) throw new Error(`L'outil ${t} est réservé aux agents de niveau ≤ ${m.maxNiveau}`);
    if (creatorNiveau > 2 && !creatorTools.includes(t)) throw new Error(`Tu ne peux pas accorder l'outil ${t} : tu ne le possèdes pas`);
    out.push(t);
  }
  return out;
}
