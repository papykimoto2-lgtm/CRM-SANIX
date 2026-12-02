// Relance automatique des e-mails sans réponse. Sans dépendance au runtime : tout est injecté (testable sous Node).
// Règles : fenêtre horaire en jours ouvrés (heure d'Abidjan = UTC), plafond quotidien, étalement par lots, texte fixe, adresse vérifiée avant envoi,
// arrêt immédiat à la première erreur de capacité. Les exclusions métier (réponse, désinscription, adresse invalide, 45 jours, nombre d'envois) sont dans la base (crm_relance_auto_candidats).
import { classerAdresse, GmailError, sendMail, type Deps } from "./gmail.ts";

export const SIGNATAIRE_RELANCE = "Relance auto";
export const NOM_EXPEDITEUR = "SANIX AFRICA";
export const LOT_PAR_PASSAGE = 5;

export type CfgRelance = { actif: boolean; plafond_jour: number; heure_debut: number; heure_fin: number; envoyes_24h: number };
export type Candidat = { client_rid: string | null; to_email: string; subject: string; nb: number; retard_jours: number };
export type IoRelance = {
  config(): Promise<CfgRelance | null>;
  candidats(n: number): Promise<Candidat[]>;
};
export type BilanRelance = { statut: "desactivee" | "hors_fenetre" | "plafond_atteint" | "ok" | "gmail_non_connecte"; envoyees: number; ignorees: number; erreurs: number; restant?: number };

/** Lundi à vendredi, entre heure_debut (inclus) et heure_fin (exclu), heure d'Abidjan (= UTC). */
export function fenetreOuverte(now: Date, c: { heure_debut: number; heure_fin: number }): boolean {
  const j = now.getUTCDay(), h = now.getUTCHours();
  return j >= 1 && j <= 5 && h >= c.heure_debut && h < c.heure_fin;
}

/** Texte fixe : aucune variation inventée, rappel du premier message et sortie facile (STOP). */
export function modeleRelance(objetInitial: string): { subject: string; body: string } {
  const objet = String(objetInitial ?? "").replace(/^\s*((re|relance)\s*:\s*)+/i, "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  return {
    subject: ("Relance : " + objet).slice(0, 300),
    body: `Bonjour,

Je me permets de revenir vers vous au sujet de mon précédent message (« ${objet} »). Auriez-vous quelques minutes cette semaine pour en échanger ?

Si ce n'est pas le bon moment ou si vous ne souhaitez plus être contacté, répondez simplement « STOP » : nous n'insisterons pas.

Cordialement,
L'équipe ${NOM_EXPEDITEUR}`,
  };
}

export async function relanceAuto(d: Deps, io: IoRelance): Promise<BilanRelance> {
  const bilan: BilanRelance = { statut: "ok", envoyees: 0, ignorees: 0, erreurs: 0 };
  const cfg = await io.config();
  if (!cfg || !cfg.actif) return { ...bilan, statut: "desactivee" };
  if (!fenetreOuverte(d.now(), cfg)) return { ...bilan, statut: "hors_fenetre" };
  const acc = await d.store.getAccount();
  if (!acc || acc.status !== "connecte") return { ...bilan, statut: "gmail_non_connecte" };
  const restant = cfg.plafond_jour - cfg.envoyes_24h;
  if (restant <= 0) return { ...bilan, statut: "plafond_atteint", restant: 0 };
  for (const c of await io.candidats(Math.min(restant, LOT_PAR_PASSAGE))) {
    const to = c.to_email.trim();
    const v = await classerAdresse(d, to);
    if (v.statut === "invalide") {   // adresse morte : le contact sort de la file (dernier envoi marqué en échec) et apparaît dans « Adresse à corriger »
      await d.store.marquerAdresse?.(to, v.statut, v.detail).catch(() => {});
      await d.store.insertMail({ client_rid: c.client_rid, to_email: to, subject: c.subject, body: "(relance non envoyée)", sent_by: SIGNATAIRE_RELANCE, sent_by_user: null, gmail_message_id: null, gmail_thread_id: null,
        status: "echec", error: "Adresse non vérifiée : " + v.detail, replied_at: null, reply_from: null, relance_apres_jours: 4, last_checked_at: null }).catch(() => {});
      bilan.ignorees++; continue;
    }
    const m = modeleRelance(c.subject);
    try {
      await sendMail(d, { user_id: null, nom: SIGNATAIRE_RELANCE }, { client_rid: c.client_rid, to, subject: m.subject, body: m.body, from_name: NOM_EXPEDITEUR, relance_jours: 4 });
      bilan.envoyees++;
    } catch (e) {
      if (e instanceof GmailError && (e.status === 429 || e.status === 502 || e.status === 409 && /Gmail|connect/i.test(e.message))) { bilan.erreurs++; break; }   // capacité ou panne : on s'arrête, prochain passage dans 30 min
      bilan.ignorees++;   // doublon, adresse en erreur récente… : on passe au contact suivant
    }
  }
  bilan.restant = Math.max(0, restant - bilan.envoyees);
  return bilan;
}
