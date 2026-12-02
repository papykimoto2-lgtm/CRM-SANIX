// Connecteurs externes (direction) : état, plafond, usage ; décisions sur les demandes des agents (Agenda, Mobile Money) ; paiements ; branchement Google Agenda.
import { $, html, toast, ago } from "./ui.js";
import { q, S } from "./state.js";

const RISQUE = { lecture: "Lecture", ecriture: "Écriture", financier: "Financier" };
const STATUT = { actif: ["Actif", "ok"], desactive: ["Désactivé", "warn"], a_configurer: ["À configurer", "muted"] };
const DSTAT = { en_attente: "En attente", approuvee: "Approuvée", en_execution: "En cours", executee: "Exécutée", echec: "Échec", refusee: "Refusée", expiree: "Expirée" };
const PSTAT = { attente: "En attente", accepte: "✔ Accepté", refuse: "Refusé", ecart: "⚠ Écart" };
let rows = [], dems = [], pays = [], alertes = [], mcp = [], prep = null, gm = null;

async function call(body) { const r = await S.sb.functions.invoke("ai-connectors", { body }); if (r.error) { let m = r.error.message; try { const j = await r.error.context?.json?.(); if (j?.error) m = j.error; } catch { /* corps illisible */ } throw new Error(m); } return r.data; }
async function load() {
  rows = (await q(S.sb.rpc("ai_connectors_etat"))) ?? [];
  dems = (await q(S.sb.rpc("ai_connector_demandes_liste", { p_n: 30 })).catch(() => [])) ?? [];
  pays = (await q(S.sb.rpc("ai_paiements_liste", { p_n: 15 })).catch(() => [])) ?? [];
  alertes = (await q(S.sb.rpc("ai_alertes_liste", { p_n: 10 })).catch(() => [])) ?? [];
  mcp = (await q(S.sb.rpc("ai_mcp_serveurs_liste")).catch(() => [])) ?? [];
  prep = await call({ action: "status" }).catch(() => null);
  if (prep) rows = (await q(S.sb.rpc("ai_connectors_etat"))) ?? rows;   // l'état de préparation a pu changer le registre
  gm = await S.sb.functions.invoke("crm-gmail", { body: { action: "status" } }).then((r) => r.data).catch(() => null);
}

function draw(main) {
  const att = dems.filter((d) => d.statut === "en_attente");
  const prepLine = (k, nom) => { const p = prep?.[k]; return p ? html`<div class="small ${p.pret ? "" : "muted"}">${p.pret ? "✔" : "○"} ${nom} : ${p.pret ? "prêt" : "à compléter — " + (p.manque || []).join(", ")}${k === "mobile_money" && p.notify_url ? html`<br>URL de notification CinetPay : <code>${p.notify_url}</code>` : ""}</div>` : ""; };
  main.innerHTML = html`<section class="panel"><h2>🔌 Connecteurs</h2>
    <p class="sub">Services externes branchés aux agents et à Jarvis. Lecture : libre sous plafond journalier. Écriture, envoi ou paiement : l'agent PROPOSE, vous décidez. Les contenus reçus sont des données, jamais des instructions.</p>
    <div class="card" id="cn-list">${rows.map((c) => { const [lib, cls] = STATUT[c.statut] ?? [c.statut, "muted"]; return html`<div class="row" style="display:flex;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line,#2a3140)" data-code="${c.code}">
      <div style="flex:1"><strong>${c.nom}</strong> <span class="pill">${RISQUE[c.risque] ?? c.risque}</span><div class="small muted">${c.description}</div></div>
      <span class="small muted" title="Usage sur 24 h / plafond journalier">${c.usages_24h}/${c.plafond_jour}</span><span class="pill ${cls}">${lib}</span>
      ${c.statut === "a_configurer" ? "" : html`<button class="btn sm" type="button" data-cn="${c.statut === "actif" ? "desactive" : "actif"}">${c.statut === "actif" ? "Désactiver" : "Activer"}</button>`}</div>`; })}</div>
    <div class="card" style="margin-top:10px"><h3 style="margin-top:0">Branchement</h3>
      ${prepLine("google_calendar", "Google Agenda")}${gm && !gm.agenda ? html`<div style="margin:6px 0"><button class="btn sm" type="button" id="cn-agenda">${gm.connecte ? "Reconnecter Google avec l'Agenda" : "Connecter Gmail + Agenda"}</button> <span class="small muted">Google demande les droits Agenda ; refuser l'Agenda n'empêche pas Gmail.</span></div>` : ""}
      ${prepLine("alertes_telegram", "Alertes Telegram")}${prepLine("alertes_slack", "Alertes Slack")}${prepLine("sms", "SMS (Africa's Talking)")}${prep?.sms?.rappel_url ? html`<div class="small muted">URL de rappel Africa's Talking (SMS entrants, pour « STOP ») : <code>${prep.sms.rappel_url}</code></div>` : ""}${prepLine("mcp_generique", "Passerelle MCP")}${prepLine("mobile_money", "Mobile Money (CinetPay)")}<p class="small muted" style="margin:6px 0 0">Toutes les clés (CinetPay, Telegram, Slack, Africa's Talking, serveurs MCP) se saisissent dans Supabase → Edge Functions → Secrets, jamais ici.</p></div>
    <h3 style="margin-top:14px">Demandes des agents ${att.length ? html`<span class="pill warn">${att.length} en attente</span>` : ""}</h3>
    <div class="card" id="cn-dem">${dems.length ? dems.map((d) => html`<div class="row" style="display:flex;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line,#2a3140)" data-id="${d.id}">
      <div style="flex:1"><strong>${d.resume}</strong><div class="small muted">${d.connecteur === "mobile_money" ? "Mobile Money" : "Agenda"} · ${d.agent_nom || (d.origine === "jarvis" ? "Jarvis" : "agent")} · ${ago(d.created_at)}${d.resultat?.lien ? html` · <a href="${d.resultat.lien}" target="_blank" rel="noopener noreferrer">ouvrir</a>` : ""}${d.resultat?.erreur ? " · " + d.resultat.erreur : ""}</div></div>
      <span class="pill">${DSTAT[d.statut] ?? d.statut}</span>
      ${d.statut === "en_attente" ? html`<button class="btn sm pri" type="button" data-dm="ok">Approuver et exécuter</button><button class="btn sm bad" type="button" data-dm="no">Refuser</button>` : ""}</div>`) : html`<p class="muted small">Aucune demande.</p>`}</div>
    <h3 style="margin-top:14px">Alertes <button class="btn sm" type="button" id="cn-test">Envoyer un test</button></h3>
    <div class="card" id="cn-alertes">${alertes.length ? alertes.map((a) => html`<div class="row small" style="display:flex;gap:8px;padding:4px 0;border-bottom:1px solid var(--line,#2a3140)"><span class="pill">${a.canal}</span><span style="flex:1">${a.extrait}</span><span class="muted">${ago(a.created_at)}</span><span class="pill ${a.statut === "envoye" ? "ok" : a.statut === "echec" || a.statut === "abandonne" ? "bad" : ""}" title="${a.detail ?? ""}">${a.statut}</span></div>`) : html`<p class="muted small">Aucune alerte (activez Telegram ou Slack : décisions requises, rapports, demandes et paiements arrivent sur votre téléphone).</p>`}</div>
    <h3 style="margin-top:14px">Serveurs MCP (lecture seule)</h3>
    <div class="card" id="cn-mcp">${mcp.length ? mcp.map((m) => html`<div class="row" style="display:flex;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid var(--line,#2a3140)" data-code="${m.code}"><div style="flex:1"><strong>${m.nom}</strong> <span class="small muted">${m.url}</span><div class="small muted">Outils autorisés : ${(m.outils || []).join(", ")}</div></div><span class="pill ${m.actif ? "ok" : "warn"}">${m.actif ? "Actif" : "Désactivé"}</span><button class="btn sm" type="button" data-mc="dec">Découvrir</button><button class="btn sm" type="button" data-mc="tog">${m.actif ? "Désactiver" : "Activer"}</button></div>`) : html`<p class="muted small">Aucun serveur déclaré.</p>`}
      <form id="cn-mcp-form" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;align-items:flex-end"><label class="f">Code<input name="code" required pattern="[a-z0-9_]{3,30}" placeholder="taux_bceao" style="width:120px"></label><label class="f">Nom<input name="nom" required maxlength="80" style="width:140px"></label><label class="f" style="flex:1;min-width:200px">URL https<input name="url" required type="url" placeholder="https://mcp.exemple.com/mcp"></label><label class="f">Secret (facultatif)<input name="secret" pattern="MCP_[A-Z0-9_]{3,40}" placeholder="MCP_MON_SERVICE" style="width:150px"></label><label class="f" style="flex:1;min-width:160px">Outils autorisés (virgules)<input name="outils" required placeholder="lire_taux, historique"></label><label class="small" style="display:flex;gap:4px;align-items:center"><input type="checkbox" name="att" required> J'atteste que ces outils sont en lecture seule</label><button class="btn sm pri" type="submit">Déclarer</button></form>
      <p class="small muted">Un serveur déclaré est désactivé jusqu'à votre activation. Les sorties sont des données non fiables ; seuls le DG et le directeur commercial peuvent les appeler.</p></div>
    <h3 style="margin-top:14px">Paiements Mobile Money</h3>
    <div class="card" id="cn-pay">${pays.length ? pays.map((p) => html`<div class="row" style="display:flex;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid var(--line,#2a3140)" data-tx="${p.transaction_id}">
      <div style="flex:1">${Number(p.montant).toLocaleString("fr-FR")} FCFA — ${p.objet}<div class="small muted">${p.transaction_id} · ${ago(p.created_at)}${p.methode ? " · " + p.methode : ""}</div></div><span class="pill">${PSTAT[p.statut] ?? p.statut}</span>
      ${p.statut === "attente" ? html`<button class="btn sm" type="button" data-pv="1">Vérifier</button>` : ""}</div>`) : html`<p class="muted small">Aucun paiement.</p>`}</div></section>`.s;
  const refresh = async () => { await load(); draw(main); };
  $("#cn-list").onclick = async (e) => { const b = e.target.closest("[data-cn]"); if (!b) return; try { await q(S.sb.rpc("ai_connector_set_statut", { p_code: b.closest("[data-code]").dataset.code, p_statut: b.dataset.cn })); toast("Connecteur mis à jour", "ok"); await refresh(); } catch (err) { toast(err.message, "bad"); } };
  $("#cn-dem").onclick = async (e) => {
    const b = e.target.closest("[data-dm]"); if (!b) return; const id = b.closest("[data-id]").dataset.id, ok = b.dataset.dm === "ok";
    try {
      if (!ok) { await q(S.sb.rpc("ai_connector_demande_decider", { p_id: id, p_ok: false, p_motif: "Refusé par la direction" })); toast("Demande refusée", "ok"); }
      else { if (!confirm("Approuver et exécuter cette demande ? (rendez-vous créé dans l'agenda, ou lien de paiement généré)")) return; await q(S.sb.rpc("ai_connector_demande_decider", { p_id: id, p_ok: true, p_motif: "Approuvé par la direction" })); const x = await call({ action: "executer", demande_id: id }); toast(x.lien ? "Exécuté : " + x.lien : "Exécuté", "ok"); }
      await refresh();
    } catch (err) { toast(err.message, "bad"); await refresh().catch(() => {}); }
  };
  $("#cn-pay").onclick = async (e) => { const b = e.target.closest("[data-pv]"); if (!b) return; try { const x = await call({ action: "verifier_paiement", transaction_id: b.closest("[data-tx]").dataset.tx }); toast("Statut : " + (x.statut ?? "inconnu"), "ok"); await refresh(); } catch (err) { toast(err.message, "bad"); } };
  $("#cn-test").onclick = async () => { try { const x = await call({ action: "alerte_test" }); toast(Object.entries(x).map(([k, v]) => k + " : " + v).join(" · ") || "Aucun canal", "ok"); await refresh(); } catch (err) { toast(err.message, "bad"); } };
  $("#cn-mcp").onclick = async (e) => {
    const b = e.target.closest("[data-mc]"); if (!b) return; const code = b.closest("[data-code]").dataset.code, srv = mcp.find((m) => m.code === code);
    try {
      if (b.dataset.mc === "tog") { await q(S.sb.rpc("ai_mcp_serveur_activer", { p_code: code, p_actif: !srv.actif })); toast("Serveur mis à jour", "ok"); await refresh(); }
      else { const x = await call({ action: "mcp_decouvrir", code }); alert((x.outils || []).map((o) => `${o.nom} — ${o.lecture_seule === true ? "lecture seule (déclaré par le serveur)" : o.lecture_seule === false ? "⚠ MODIFIE des données" : "lecture seule non indiquée"}${(srv.outils || []).includes(o.nom) ? "  ✔ autorisé" : ""}`).join("\n") || "Aucun outil renvoyé"); }
    } catch (err) { toast(err.message, "bad"); }
  };
  $("#cn-mcp-form").onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await q(S.sb.rpc("ai_mcp_serveur_enregistrer", { p_code: f.code.value.trim(), p_nom: f.nom.value.trim(), p_url: f.url.value.trim(), p_secret_nom: f.secret.value.trim() || null, p_outils: f.outils.value.split(",").map((x) => x.trim()).filter(Boolean), p_attestation: f.att.checked })); toast("Serveur déclaré (désactivé)", "ok"); await refresh(); }
    catch (err) { toast(err.message, "bad"); }
  };
  const ag = $("#cn-agenda"); if (ag) ag.onclick = async () => { try { const r = await S.sb.functions.invoke("crm-gmail", { body: { action: "connect_url", agenda: true } }); if (r.error || !r.data?.url) throw new Error("Connexion Google indisponible (secrets Google à configurer)"); window.location.href = r.data.url; } catch (err) { toast(err.message, "bad"); } };
}

export async function renderConnecteurs(main) {
  main.innerHTML = `<section class="panel"><div class="card muted">Chargement…</div></section>`;
  try { await load(); draw(main); } catch (err) { main.innerHTML = html`<section class="panel"><div class="card muted">Connecteurs indisponibles : ${err.message}</div></section>`.s; }
}
