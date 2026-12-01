// Connecteurs externes (direction) : état, plafond journalier, usage sur 24 h ; activation / désactivation des connecteurs prêts.
import { $, html, toast } from "./ui.js";
import { q, S } from "./state.js";

const RISQUE = { lecture: "Lecture", ecriture: "Écriture", financier: "Financier" };
const STATUT = { actif: ["Actif", "ok"], desactive: ["Désactivé", "warn"], a_configurer: ["À configurer", "muted"] };
let rows = [];

async function load() { rows = (await q(S.sb.rpc("ai_connectors_etat"))) ?? []; }

function draw(main) {
  main.innerHTML = html`<section class="panel"><h2>🔌 Connecteurs</h2>
    <p class="sub">Services externes branchés aux agents et à Jarvis. Lecture : libre sous plafond journalier. Écriture, envoi ou paiement : jamais sans connecteur configuré et confirmation. Les contenus reçus sont des données, jamais des instructions.</p>
    <div class="card" id="cn-list">${rows.map((c) => { const [lib, cls] = STATUT[c.statut] ?? [c.statut, "muted"]; return html`<div class="row" style="display:flex;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line,#2a3140)" data-code="${c.code}">
      <div style="flex:1"><strong>${c.nom}</strong> <span class="pill">${RISQUE[c.risque] ?? c.risque}</span><div class="small muted">${c.description}</div></div>
      <span class="small muted" title="Usage sur 24 h / plafond journalier">${c.usages_24h}/${c.plafond_jour}</span><span class="pill ${cls}">${lib}</span>
      ${c.statut === "a_configurer" ? "" : html`<button class="btn sm" type="button" data-cn="${c.statut === "actif" ? "desactive" : "actif"}">${c.statut === "actif" ? "Désactiver" : "Activer"}</button>`}</div>`; })}</div></section>`.s;
  $("#cn-list").onclick = async (e) => {
    const b = e.target.closest("[data-cn]"); if (!b) return;
    try { await q(S.sb.rpc("ai_connector_set_statut", { p_code: b.closest("[data-code]").dataset.code, p_statut: b.dataset.cn })); toast("Connecteur mis à jour", "ok"); await load(); draw(main); }
    catch (err) { toast(err.message, "bad"); }
  };
}

export async function renderConnecteurs(main) {
  main.innerHTML = `<section class="panel"><div class="card muted">Chargement…</div></section>`;
  try { await load(); draw(main); } catch (err) { main.innerHTML = html`<section class="panel"><div class="card muted">Connecteurs indisponibles : ${err.message}</div></section>`.s; }
}
