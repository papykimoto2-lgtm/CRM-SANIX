// SANIX — exécution des connecteurs d'ÉCRITURE (Google Agenda, Mobile Money CinetPay) sur demande APPROUVÉE par la direction, et webhook de paiement.
//  POST JSON {action:"status"}                         direction : état de préparation (secrets et droits réellement présents) ; synchronise le registre
//  POST JSON {action:"executer", demande_id}           direction : exécute UNE demande approuvée (atomique : une seule exécution possible)
//  POST JSON {action:"verifier_paiement", transaction_id}   direction : interroge CinetPay et met le paiement à jour
//  POST (notification CinetPay : cpm_trans_id)         sans JWT : le corps n'est jamais cru ; l'état est établi par interrogation directe de CinetPay
//  POST JSON {action:"flush_alertes"}                  planificateur (x-cron-secret) ou direction : envoie les alertes en file (Telegram, Slack)
//  POST JSON {action:"alerte_test"}                    direction : message de test sur les canaux actifs
//  POST JSON {action:"mcp_decouvrir", code}            direction : liste les outils d'un serveur MCP déclaré (avec leurs indications de lecture seule)
//  POST ?token=… (SMS entrant Africa's Talking)       jeton de rappel : une réponse « STOP » désinscrit le prospect
// Déployer avec verify_jwt=false (le webhook n'a pas de JWT) : toutes les actions authentifiées passent par requireOperator + rôle direction.
// Secrets Edge : CINETPAY_API_KEY, CINETPAY_SITE_ID (Mobile Money) ; GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET et Gmail connecté avec l'Agenda (Agenda). APP_URL facultatif.
import { audit, cors, cronSecret, db, errMsg, HttpError, json, requireOperator, safeEqual } from "../_shared/core.ts";
import { accessToken, GmailError } from "../_shared/gmail.ts";
import { gmailDeps, store } from "../_shared/gmail_store.ts";
import { AgendaError, agendaAutorise, creerEvenement } from "../_shared/agenda.ts";
import { AlerteError, envoyerSlack, envoyerTelegram, formaterAlerte } from "../_shared/alertes.ts";
import { decouvrirOutilsMcp, McpError } from "../_shared/mcp.ts";
import { lireSmsEntrant } from "../_shared/sms_at.ts";
import { type Cfg, CinetPayError, initierPaiement, nouvelleTransaction, TX_RE, verifierPaiement } from "../_shared/cinetpay.ts";

const env = (n: string) => Deno.env.get(n) ?? "";
const base = () => env("SUPABASE_URL").replace(/\/$/, "");
const cinetCfg = (): Cfg | null => env("CINETPAY_API_KEY") && env("CINETPAY_SITE_ID")
  ? { apikey: env("CINETPAY_API_KEY"), siteId: env("CINETPAY_SITE_ID"), notifyUrl: base() + "/functions/v1/ai-connectors", returnUrl: (env("APP_URL") || "https://crm-sanix.vercel.app").replace(/\/$/, "") + "/" }
  : null;
const f = (u: string, i?: any) => fetch(u, i);

async function majPaiement(cfg: Cfg, tx: string) {
  const v = await verifierPaiement(f, cfg, tx);
  if (v.statut === "inconnu") return { ok: false, statut: "inconnu" };
  const { data, error } = await db().rpc("ai_paiement_maj", { p_tx: tx, p_statut: v.statut, p_montant: v.montant, p_devise: v.devise, p_methode: v.methode, p_paye_at: v.paye_at });
  if (error) throw new Error(error.message);
  return data as Record<string, unknown>;
}

/** Notification CinetPay : on n'en retient que l'identifiant de transaction ; l'état vient de l'interrogation directe de l'API. Toujours 200 (aucun détail aux tiers). */
async function webhook(raw: string): Promise<Response> {
  try {
    let tx = "";
    try { tx = String(JSON.parse(raw).cpm_trans_id ?? ""); } catch { tx = new URLSearchParams(raw).get("cpm_trans_id") ?? ""; }
    const cfg = cinetCfg();
    if (cfg && TX_RE.test(tx)) {
      const { data: attendu } = await db().rpc("ai_paiement_existe", { p_tx: tx });
      if (attendu === true) await majPaiement(cfg, tx);
    }
  } catch (e) { await audit({ agent: "connecteur", action: "paiement_webhook_erreur", ok: false, payload: { e: errMsg(e).slice(0, 200) } }).catch(() => {}); }
  return new Response("OK", { status: 200 });
}

async function etat() {
  const acc = await store.getAccount();
  const agenda = { pret: !!acc && acc.status === "connecte" && agendaAutorise(acc.scopes), manque: !acc || acc.status !== "connecte" ? ["Connecter Gmail"] : !agendaAutorise(acc.scopes) ? ["Reconnecter Google avec l'Agenda"] : [] };
  const manque = ["CINETPAY_API_KEY", "CINETPAY_SITE_ID"].filter((n) => !env(n));
  const mm = { pret: manque.length === 0, manque, notify_url: base() + "/functions/v1/ai-connectors" };
  const tg = { manque: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"].filter((n) => !env(n)) }, sl = { manque: ["SLACK_WEBHOOK_URL"].filter((n) => !env(n)) };
  const sm = { manque: ["AT_USERNAME", "AT_API_KEY", "AT_CALLBACK_TOKEN"].filter((n) => !env(n)), rappel_url: base() + "/functions/v1/ai-connectors?token=<AT_CALLBACK_TOKEN>" };
  const { data: serveurs } = await db().rpc("ai_mcp_serveurs_liste"), nbMcp = Array.isArray(serveurs) ? serveurs.length : 0;
  const prets = { alertes_telegram: tg.manque.length === 0, alertes_slack: sl.manque.length === 0, sms: sm.manque.length === 0, mcp_generique: nbMcp > 0 };
  const sync: Record<string, string | null> = {};
  await Promise.all(Object.entries(prets).map(async ([code, pret]) => { const { data } = await db().rpc("ai_connector_sync_statut", { p_code: code, p_pret: pret }); sync[code] = (data as string) ?? null; }));
  const [a, m] = await Promise.all([db().rpc("ai_connector_sync_statut", { p_code: "google_calendar", p_pret: agenda.pret }), db().rpc("ai_connector_sync_statut", { p_code: "mobile_money", p_pret: mm.pret })]);
  return { google_calendar: { ...agenda, statut: a.data ?? null }, mobile_money: { ...mm, statut: m.data ?? null },
    alertes_telegram: { pret: prets.alertes_telegram, manque: tg.manque, statut: sync.alertes_telegram }, alertes_slack: { pret: prets.alertes_slack, manque: sl.manque, statut: sync.alertes_slack },
    sms: { pret: prets.sms, manque: sm.manque, rappel_url: sm.rappel_url, statut: sync.sms }, mcp_generique: { pret: prets.mcp_generique, manque: nbMcp ? [] : ["Déclarer un serveur MCP"], statut: sync.mcp_generique } };
}

async function executer(demandeId: string) {
  const { data: d, error } = await db().rpc("ai_connector_demande_prendre", { p_id: demandeId });
  if (error) throw new HttpError(409, error.message.replace(/^.*?:\s*/, ""));
  const dem = d as { id: string; connecteur: string; payload: Record<string, any> };
  try {
    let resultat: Record<string, unknown>;
    if (dem.connecteur === "google_calendar") {
      const { token } = await accessToken(await gmailDeps());
      const e = await creerEvenement(f, token, { id: dem.id, titre: dem.payload.titre, debut: dem.payload.debut, fin: dem.payload.fin, description: dem.payload.description, invite_email: dem.payload.invite_email });
      resultat = { evenement: e.id, lien: e.lien, deja: e.deja };
    } else if (dem.connecteur === "mobile_money") {
      const cfg = cinetCfg(); if (!cfg) throw new HttpError(503, "Mobile Money non configuré (secrets CinetPay absents)");
      const tx = nouvelleTransaction();
      const p = await initierPaiement(f, cfg, { transaction_id: tx, montant: Number(dem.payload.montant), objet: String(dem.payload.objet) });
      const { error: pe } = await db().rpc("ai_paiement_creer", { p_demande: dem.id, p_tx: tx, p_lien: p.lien, p_montant: Number(dem.payload.montant), p_objet: String(dem.payload.objet), p_client_rid: dem.payload.client_rid ?? null, p_prospect: dem.payload.prospect_id ?? null });
      if (pe) throw new Error(pe.message);
      resultat = { transaction_id: tx, lien: p.lien, montant: Number(dem.payload.montant) };
    } else throw new HttpError(400, "Connecteur sans exécution");
    await db().rpc("ai_connector_demande_resultat", { p_id: dem.id, p_ok: true, p_resultat: resultat });
    return { ok: true, ...resultat };
  } catch (e) {
    const msg = e instanceof HttpError || e instanceof GmailError || e instanceof AgendaError || e instanceof CinetPayError ? e.message : "Erreur d'exécution";
    await db().rpc("ai_connector_demande_resultat", { p_id: dem.id, p_ok: false, p_resultat: { erreur: msg } }).catch(() => {});
    if (!(e instanceof HttpError || e instanceof GmailError || e instanceof AgendaError || e instanceof CinetPayError)) console.error("ai-connectors", errMsg(e));
    throw e instanceof HttpError ? e : new HttpError(e instanceof GmailError || e instanceof AgendaError || e instanceof CinetPayError ? 502 : 500, msg);
  }
}

const appUrl = () => (env("APP_URL") || "https://crm-sanix.vercel.app").replace(/\/$/, "");
/** Envoie le texte sur un canal ; les secrets viennent de l'environnement Edge, jamais de la base. */
async function pousser(canal: string, texte: string): Promise<void> {
  if (canal === "telegram") return await envoyerTelegram(f, { token: env("TELEGRAM_BOT_TOKEN"), chatId: env("TELEGRAM_CHAT_ID") }, texte);
  if (canal === "slack") return await envoyerSlack(f, env("SLACK_WEBHOOK_URL"), texte);
  throw new AlerteError("Canal inconnu");
}
async function flushAlertes(): Promise<{ envoyees: number; echecs: number }> {
  const { data, error } = await db().rpc("ai_alertes_reserver", { p_n: 10 });
  if (error) throw new Error(error.message);
  let envoyees = 0, echecs = 0;
  for (const a of (data ?? []) as { id: number; canal: string; texte: string }[]) {
    try { await pousser(a.canal, formaterAlerte(a.texte, appUrl())); await db().rpc("ai_alerte_resultat", { p_id: a.id, p_ok: true }); envoyees++; }
    catch (e) { echecs++; await db().rpc("ai_alerte_resultat", { p_id: a.id, p_ok: false, p_detail: e instanceof AlerteError ? e.message : "Envoi impossible" }); }
  }
  return { envoyees, echecs };
}
async function testAlerte(): Promise<Record<string, string>> {
  const { data } = await db().from("ai_connectors").select("code, statut").in("code", ["alertes_telegram", "alertes_slack"]);
  const out: Record<string, string> = {};
  for (const c of (data ?? []) as { code: string; statut: string }[]) {
    const canal = c.code.slice(8); if (c.statut !== "actif") { out[canal] = "non activé"; continue; }
    try { await pousser(canal, formaterAlerte("✅ Test des alertes SANIX : si vous lisez ce message, le canal fonctionne.", appUrl())); out[canal] = "envoyé"; }
    catch (e) { out[canal] = e instanceof AlerteError ? e.message : "échec"; }
  }
  return out;
}

/** SMS entrant (Africa's Talking) : authentifié par le jeton de rappel ; l'enregistrement du message déclenche la désinscription si le texte est « STOP ». */
async function smsEntrant(req: Request, raw: string): Promise<Response> {
  const attendu = env("AT_CALLBACK_TOKEN"), recu = new URL(req.url).searchParams.get("token") ?? "";
  if (!attendu || !safeEqual(recu, attendu)) return new Response("Non autorisé", { status: 401 });
  const m = lireSmsEntrant(raw);
  if (m) { const { error } = await db().rpc("ai_sms_entrant", { p_phone: m.from, p_texte: m.text, p_ext_id: m.id }); if (error) console.error("ai-connectors sms", error.message); }
  return new Response("OK", { status: 200 });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Méthode non autorisée" }, 405);
  try {
    const raw = await req.text();
    if (raw.length > 20_000) throw new HttpError(413, "Requête trop volumineuse");
    if (raw.includes("cpm_trans_id")) return await webhook(raw);
    if (new URL(req.url).searchParams.has("token") && /(^|&)from=/.test(raw)) return await smsEntrant(req, raw);
    const cronOk = !!req.headers.get("x-cron-secret") && safeEqual(req.headers.get("x-cron-secret") ?? "", await cronSecret());
    if (cronOk) { const b = (() => { try { return JSON.parse(raw); } catch { return {}; } })() as Record<string, unknown>; if (b.action === "flush_alertes") return json(req, { ok: true, ...(await flushAlertes()) }, 200); throw new HttpError(400, "Action inconnue"); }
    const op = await requireOperator(req);
    if (op.role !== "direction" && op.role !== "admin") throw new HttpError(403, "Réservé à la direction");
    const body = (() => { try { return JSON.parse(raw); } catch { return {}; } })() as Record<string, unknown>;
    const action = String(body.action ?? "");
    if (action === "status") return json(req, await etat(), 200);
    if (action === "flush_alertes") return json(req, { ok: true, ...(await flushAlertes()) }, 200);
    if (action === "alerte_test") return json(req, await testAlerte(), 200);
    if (action === "mcp_decouvrir") {
      const code = String(body.code ?? ""); const { data: liste } = await db().rpc("ai_mcp_serveurs_liste");
      const srv = ((liste ?? []) as { code: string; url: string; secret_nom: string | null }[]).find((x) => x.code === code); if (!srv) throw new HttpError(404, "Serveur introuvable");
      try { return json(req, { outils: await decouvrirOutilsMcp(f, { url: srv.url, token: srv.secret_nom ? env(srv.secret_nom) || null : null }) }, 200); }
      catch (e) { throw new HttpError(502, e instanceof McpError ? e.message : "Serveur MCP injoignable"); }
    }
    if (action === "executer") {
      const id = String(body.demande_id ?? ""); if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "demande_id invalide");
      return json(req, await executer(id), 200);
    }
    if (action === "verifier_paiement") {
      const tx = String(body.transaction_id ?? ""), cfg = cinetCfg(); if (!TX_RE.test(tx)) throw new HttpError(400, "transaction_id invalide"); if (!cfg) throw new HttpError(503, "Mobile Money non configuré");
      return json(req, await majPaiement(cfg, tx), 200);
    }
    throw new HttpError(400, "Action inconnue");
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status);
    console.error("ai-connectors", errMsg(e));
    return json(req, { error: "Erreur interne" }, 500);
  }
});
