// SANIX AI · Salle de contrôle : vue d'affichage en direct de l'activité des agents (lecture seule).
// Données réelles uniquement (agents, missions, actions, fiches créées) lues dans Supabase avec la session du Bureau (RLS : direction). Aucune valeur inventée.
// Fenêtre ouverte depuis le Bureau (window.open) : la session est copiée puis renouvelée par le Bureau (postMessage), jamais par cette fenêtre,
// pour éviter que deux fenêtres renouvellent le même jeton.
import { SUPABASE_DEFAULT } from "./config.js";
import { initJarvis } from "./live_voice.js";
import { createProspectRelations } from "./live_relations.js";
import { createMemoryBrain3D } from "./live_memory3d.js";
import { initSkillsPanel } from "./live_skills.js";

const $ = (s) => document.querySelector(s);
const LS = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clip = (s, n) => { s = String(s ?? ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const ago = (iso) => { const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 60 ? "à l'instant" : s < 3600 ? `il y a ${Math.floor(s / 60)} min` : s < 86400 ? `il y a ${Math.floor(s / 3600)} h` : `il y a ${Math.floor(s / 86400)} j`; };
const dur = (ms) => { const m = Math.floor(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`; };
const ORIGIN = location.origin;

const STATES = { run: ["Au travail", "#22D3EE"], wait: ["Coordonne ses équipes", "#A855F7"], valid: ["Attend une validation", "#F59E0B"], bad: ["Mission bloquée", "#EF4444"], queue: ["Mission en attente", "#64748B"], idle: ["Disponible", "#3B5A94"], off: ["Suspendu", "#475569"] };
const TASK_C = { en_cours: "#22D3EE", attente_sous_taches: "#A855F7", attente_validation: "#F59E0B", a_faire: "#64748B", bloquee: "#EF4444", echouee: "#EF4444", terminee: "#22C55E" };
const TASK_L = { en_cours: "En cours", attente_sous_taches: "Attend ses équipes", attente_validation: "À valider", a_faire: "À faire", bloquee: "Bloquée", echouee: "Échouée", terminee: "Terminée", annulee: "Annulée" };
const D = { agents: [], depts: [], tasks: [], memoryTasks: [], memories: [], skillAssignments: [], skillEvaluations: [], skillCatalog: [], skillGaps: [], skillEvaluationsAvailable: false, tasks90: null, orderRows: null, execRows: null, execConfig: null, products: null, productAliases: null, actions: [], relationRows: [], created: {}, recent: [], todayRows: [], nToday: 0, nTotal: 0, approvals: 0, budget: null, costCenter: null, costCenter90: null, salesRows: null, offerRows: null, whatsapp: null, gov: null, prospectHistory: null, prospectNetworkOrigin: null, sel: null, taskFilter: "all", lastId: 0, first: true, fails: 0, journalAgent: "", journalKind: "" };
let sb = null;

// ───────── Configuration et session ─────────
function readConfig() {
  for (const c of [LS("sanix_crm_supabase_config"), LS("sanix_company_cfg"), SUPABASE_DEFAULT]) if (c?.url && c?.key && !/^sb_secret_/.test(c.key)) return { url: c.url, key: c.key };
  return null;
}
function gate(msg) { $("#gate-msg").textContent = msg; $("#gate").hidden = false; $("#live").hidden = true; }
function conn(state, text) { const el = $("#conn"); el.className = "conn " + state; el.querySelector("span").textContent = text; }
function askSession() { try { window.opener?.postMessage({ type: "sanix-live-need-session" }, ORIGIN); } catch { /* fenêtre d'origine fermée */ } }
window.addEventListener("message", async (ev) => {
  if (ev.origin !== ORIGIN || ev.data?.type !== "sanix-session" || !sb) return;
  try { await sb.auth.setSession?.({ access_token: ev.data.access_token, refresh_token: ev.data.refresh_token }); } catch { /* jeton refusé : le prochain cycle le dira */ }
});

// ───────── Lecture des données ─────────
const safe = async (p, fallback) => { try { const r = await p; if (r?.error) throw new Error(r.error.message); return r; } catch (e) { if (/JWT|401|expired/i.test(String(e.message))) askSession(); safe.err = e; return fallback; } };
const since = (d) => new Date(Date.now() - d * 86400e3).toISOString();
async function pull() {
  const day = new Date(); day.setUTCHours(0, 0, 0, 0);
  safe.err = null;
  const [ag, tk, ac, cr, nT, nA, rc, td, ap, bu, gv, sales, offers, costs, waStatus, waOut, waIn, waOpt, orders, tasks90, costs90, execRows, execConfig, products, productAliases] = await Promise.all([
    safe(sb.from("ai_agents").select("id,code,nom,fonction,niveau,manager_id,departement_id,etat,activite"), null),
    safe(sb.from("ai_agent_tasks").select("id,agent_id,donneur_agent_id,parent_id,prospect_id,type,titre,objectifs,statut,priorite,produit,started_at,updated_at,created_at,executions,echeance,progression,rapport").gte("updated_at", since(7)).order("updated_at", { ascending: false }).limit(600), null),
    safe(sb.from("ai_actions").select("id,action,agent_id,task_id,payload,ok,at").order("at", { ascending: false }).limit(150), null),
    safe(sb.from("ai_actions").select("task_id").eq("action", "abonnement_prospect_cree").gte("at", since(3)).limit(1500), null),
    safe(sb.from("ai_prospects").select("id", { count: "exact", head: true }).gte("created_at", day.toISOString()), null),
    safe(sb.from("ai_prospects").select("id", { count: "exact", head: true }), null),
    safe(sb.from("ai_prospects").select("id,entreprise,ville,produits_recommandes,telephone,email,source_url,created_at").order("created_at", { ascending: false }).limit(14), null),
    safe(sb.from("ai_prospects").select("telephone,email,source_url").gte("created_at", day.toISOString()).limit(500), null),
    safe(sb.from("ai_approvals").select("id", { count: "exact", head: true }).eq("statut", "en_attente"), null),
    safe(sb.rpc("ai_budget_status"), null),
    safe(sb.from("ai_governance").select("actif,communication_externe").eq("id", 1).maybeSingle(), null),
    safe(sb.from("ai_prospects").select("*").limit(1500), null),
    safe(sb.from("ai_offers").select("id,total_ttc,statut,created_at").order("created_at", { ascending: false }).limit(500), null),
    safe(sb.rpc("ai_cost_center", { p_days: 30 }), null),
    safe(sb.functions.invoke("crm-whatsapp", { body: { action: "status" } }), null),
    safe(sb.from("crm_wa_messages").select("id,status,kind,template,to_phone,sent_at,error", { count: "exact" }).gte("sent_at", since(7)).order("sent_at", { ascending: false }).limit(100), null),
    safe(sb.from("crm_wa_inbound").select("id,from_phone,body,kind,received_at", { count: "exact" }).gte("received_at", since(7)).order("received_at", { ascending: false }).limit(50), null),
    safe(sb.from("crm_wa_optout").select("phone", { count: "exact", head: true }), null),
    safe(sb.from("crm_records").select("rid,data,updated_at").eq("entity", "commandes").is("deleted_at", null).order("updated_at", { ascending: false }).limit(2000), null),
    safe(sb.from("ai_agent_tasks").select("id,agent_id,statut,updated_at,created_at").gte("updated_at", since(90)).order("updated_at", { ascending: false }).limit(3000), null),
    safe(sb.rpc("ai_cost_center", { p_days: 90 }), null),
    safe(sb.from("crm_records").select("rid,data,updated_at").in("entity", ["pil_depenses","pil_config"]).is("deleted_at", null).limit(1200), null),
    safe(sb.from("crm_records").select("rid,data").eq("entity", "pil_config").eq("rid", "main").is("deleted_at", null).maybeSingle(), null),
    safe(sb.from("ai_products").select("id,nom,actif").eq("actif", true).order("nom"), null),
    safe(sb.from("ai_product_aliases").select("alias,product_id"), null),
  ]);
  const [relationRows, approvalRows, communicationRows] = await Promise.all([
    safe(sb.from("ai_actions").select("id,action,agent_id,task_id,prospect_id,payload,ok,at").not("prospect_id", "is", null).order("at", { ascending: false }).limit(500), null),
    safe(sb.from("ai_approvals").select("id,type,motif,payload,statut,created_at,agent_id,task_id,commentaire").eq("statut", "en_attente").order("created_at", { ascending: false }).limit(20), null),
    safe(sb.from("ai_agent_communications").select("id,type,objet,contenu,created_at,de_agent_id,vers_agent_id,task_id").order("created_at", { ascending: false }).limit(120), null),
  ]);
  const needGaps = !D.skillGapsAt || Date.now() - D.skillGapsAt > 300000;
  const [skillAssignments, skillEvaluations, skillCatalog, skillGaps] = await Promise.all([
    safe(sb.from("ai_agent_skills").select("agent_id,skill_code,ordre").order("ordre"), null),
    safe(sb.from("ai_skill_evaluations").select("id,agent_id,skill_code,resultat,score,latence_ms,cout_usd,created_at").gte("created_at", since(90)).order("created_at", { ascending: false }).limit(2000), null),
    safe(sb.from("ai_skills").select("code,nom,categorie,actif,statut_validation"), null),
    needGaps ? safe(sb.rpc("ai_skill_gaps", { p_jours: 30 }), null) : Promise.resolve(null),   // lacunes : recalculées toutes les 5 min, pas à chaque rafraîchissement
  ]);
  if (!ag?.data || !tk?.data) throw safe.err ?? new Error("Données indisponibles");
  if (!D.depts.length) { const dp = await safe(sb.from("ai_departments").select("id,nom,couleur"), null); D.depts = dp?.data ?? []; }
  D.agents = ag.data; D.tasks = tk.data; D.actions = ac?.data ?? D.actions; D.relationRows = relationRows?.data ?? D.relationRows;
  D.skillAssignments = skillAssignments?.data ?? D.skillAssignments; D.skillEvaluations = skillEvaluations?.data ?? D.skillEvaluations; D.skillEvaluationsAvailable = Array.isArray(skillEvaluations?.data);
  D.skillCatalog = skillCatalog?.data ?? D.skillCatalog; D.skillGaps = skillGaps?.data ?? D.skillGaps; if (needGaps) D.skillGapsAt = Date.now();
  D.pendingApprovals = approvalRows?.data ?? [];
  D.communications = communicationRows?.data ?? [];
  if (cr?.data) { D.created = {}; for (const r of cr.data) if (r.task_id) D.created[r.task_id] = (D.created[r.task_id] ?? 0) + 1; }
  D.nToday = nT?.count ?? D.nToday; D.nTotal = nA?.count ?? D.nTotal; D.recent = rc?.data ?? D.recent; D.todayRows = td?.data ?? D.todayRows;
  D.approvals = ap?.count ?? D.approvals; D.budget = bu?.data ?? D.budget; D.gov = gv?.data ?? D.gov;
  D.salesRows = sales?.data ?? D.salesRows; D.offerRows = offers?.data ?? D.offerRows; D.costCenter = costs?.data ?? D.costCenter;
  const waConnection = D.whatsapp?.connection ?? null, waVerifying = D.whatsapp?.verifying ?? false;
  D.whatsapp = { status: waStatus?.data ?? null, outgoing: waOut?.data ?? null, outgoingCount: waOut?.count ?? null, incoming: waIn?.data ?? null, incomingCount: waIn?.count ?? null, optoutCount: waOpt?.count ?? null, connection: waConnection, verifying: waVerifying };
  if (orders?.data) D.orderRows = orders.data;
  if (tasks90?.data) D.tasks90 = tasks90.data;
  if (costs90?.data) D.costCenter90 = costs90.data;
  if (execRows?.data) D.execRows = execRows.data;
  if (execConfig?.data?.data) D.execConfig = execConfig.data.data;
  if (products?.data) D.products = products.data;
  if (productAliases?.data) D.productAliases = productAliases.data;
}

// ───────── États dérivés ─────────
const deptColor = (id) => D.depts.find((d) => d.id === id)?.couleur ?? "#3B82F6";
const agentById = (id) => D.agents.find((a) => a.id === id);
const nameOf = (id) => agentById(id)?.nom ?? "Un agent";
const OPENS = ["en_cours", "attente_sous_taches", "attente_validation", "a_faire"];
function agentState(a) {
  if (a.etat === "suspendu" || a.etat === "archive") return "off";
  const mine = D.tasks.filter((t) => t.agent_id === a.id);
  if (mine.some((t) => t.statut === "en_cours")) return "run";
  if (mine.some((t) => t.statut === "attente_sous_taches")) return "wait";
  if (mine.some((t) => t.statut === "attente_validation")) return "valid";
  if (mine.some((t) => ["bloquee", "echouee"].includes(t.statut) && Date.now() - Date.parse(t.updated_at) < 6 * 3600e3)) return "bad";
  if (["en_mission", "en_analyse", "en_reunion"].includes(a.activite)) return "run";
  return mine.some((t) => t.statut === "a_faire") ? "queue" : "idle";
}
const targetOf = (t) => { const m = /(\d+)\s*(?:nouvelles?\s+)?fiches/i.exec(`${t.titre} ${Array.isArray(t.objectifs) ? t.objectifs.join(" ") : ""}`); return m ? Number(m[1]) : 0; };
function scheduleLabel(t) {
  if (t.statut !== "a_faire" || !t.echeance) return "";
  const due = Date.parse(t.echeance);
  if (!Number.isFinite(due)) return "";
  const when = new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Abidjan", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(due);
  return due < Date.now() && Number(t.executions ?? 0) === 0 ? "Échéance dépassée · non démarrée (" + when + ")" : "Programmée · " + when;
}
function health() {
  const week = D.tasks.filter((t) => ["terminee", "bloquee", "echouee"].includes(t.statut));
  const ok = week.filter((t) => t.statut === "terminee").length, rate = week.length >= 3 ? Math.round(100 * ok / week.length) : null;
  const stale = D.tasks.filter((t) => t.statut === "en_cours" && t.started_at && Date.now() - Date.parse(t.started_at) > 90 * 60000).length;
  const blocked = D.tasks.filter((t) => ["bloquee", "echouee"].includes(t.statut) && Date.now() - Date.parse(t.updated_at) < 24 * 3600e3).length;
  const tr = D.todayRows, good = tr.filter((p) => (p.telephone || p.email) && /^https:\/\//i.test(p.source_url ?? "")).length, qual = tr.length >= 3 ? Math.round(100 * good / tr.length) : null;
  const parts = [[40, rate], [25, stale === 0 ? 100 : stale === 1 ? 70 : stale === 2 ? 45 : 20], [15, blocked === 0 ? 100 : blocked === 1 ? 80 : blocked === 2 ? 60 : 35], [20, qual]].filter((p) => p[1] !== null);
  const score = Math.round(parts.reduce((s, p) => s + p[0] * p[1], 0) / parts.reduce((s, p) => s + p[0], 0));
  return { score, rate, nClosed: week.length, stale, blocked, qual, nToday: tr.length };
}

// ───────── Rendu des panneaux ─────────
const kpiVals = {};
function tween(el, to, fmt = (v) => String(Math.round(v))) {
  const from = kpiVals[el.id] ?? 0; kpiVals[el.id] = to; if (from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now(); (function step(now) { const k = Math.min(1, (now - t0) / 900), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); })(t0);
}
function renderKpis() {
  const act = D.agents.filter((a) => !["suspendu", "archive"].includes(a.etat)), run = act.filter((a) => agentState(a) === "run").length;
  const enc = D.tasks.filter((t) => t.statut === "en_cours").length, att = D.tasks.filter((t) => ["a_faire", "attente_sous_taches"].includes(t.statut)).length;
  const b = D.budget, usd = (v) => `${Number(v ?? 0).toFixed(2)} $`;
  const valid = D.tasks.filter((t) => t.statut === "attente_validation").length, blocked = D.tasks.filter((t) => ["bloquee", "echouee"].includes(t.statut)).length;
  const tiles = [["k-run", "Agents au travail", `/ ${act.length} actifs`, "#22D3EE", run], ["k-mis", "Missions en cours", `${att} en attente · ${valid} à valider · ${blocked} bloquées (7 j)`, "#A855F7", enc], ["k-today", "Fiches créées aujourd'hui", "prospects trouvés", "#22C55E", D.nToday], ["k-tot", "Prospects en base", "tous logiciels", "#FACC15", D.nTotal], ["k-val", "À valider", "décisions du président", "#F59E0B", D.approvals]];
  if (!$("#kpis").children.length) $("#kpis").innerHTML = tiles.map(([id, l, e, c]) => `<div class="kpi" style="--c:${c}"><small>${esc(l)}</small><b id="${id}">0</b><em id="${id}-e">${esc(e)}</em></div>`).join("") + `<div class="kpi" style="--c:#22D3EE"><small>Coût IA du jour</small><b id="k-usd">–</b><em id="k-usd-e"></em></div>`;
  tiles.forEach(([id, , e, , v]) => { tween($("#" + id), v); $("#" + id + "-e").textContent = e; });
  $("#k-usd").textContent = b ? `${Number(b.jour_usd ?? 0).toFixed(2)} $` : "–";
  $("#k-usd-e").textContent = b ? `sur ${usd(b.budget_jour_usd)} · mois ${usd(b.mois_usd)}` : "";
}
function renderWorkflow() {
  const counts = {
    todo: D.tasks.filter(t => t.statut === "a_faire").length,
    running: D.tasks.filter(t => t.statut === "en_cours").length,
    coordination: D.tasks.filter(t => t.statut === "attente_sous_taches").length,
    validation: D.tasks.filter(t => t.statut === "attente_validation").length,
    blocked: D.tasks.filter(t => ["bloquee", "echouee"].includes(t.statut)).length,
    done: D.tasks.filter(t => t.statut === "terminee").length,
  };
  const active = D.agents.filter(a => !["suspendu", "archive"].includes(a.etat));
  const working = active.filter(a => agentState(a) === "run").length;
  const waiting = active.filter(a => ["wait", "valid", "queue"].includes(agentState(a))).length;
  const idle = Math.max(0, active.length - working - waiting);
  $("#agent-health").innerHTML = `<span><i class="dot run"></i>${working} au travail</span><span><i class="dot wait"></i>${waiting} en attente</span><span><i class="dot idle"></i>${idle} disponibles</span>`;
  const steps = [
    ["todo", "À traiter", counts.todo, "a_faire", "muted"],
    ["running", "Exécution", counts.running, "en_cours", "run"],
    ["coordination", "Coordination", counts.coordination, "attente_sous_taches", "wait"],
    ["validation", "Validation", counts.validation, "attente_validation", "valid"],
    ["blocked", "Blocages", counts.blocked, "blocked", "bad"],
    ["done", "Terminées", counts.done, "terminee", "done"],
  ];
  $("#workflow-steps").innerHTML = steps.map(([key,label,n,filter,state],i) => `<button type="button" class="workflow-step ${state} ${D.taskFilter === filter ? "selected" : ""}" data-workflow-filter="${filter}" aria-pressed="${D.taskFilter === filter}" aria-label="Filtrer les missions : ${label}, ${n}"><span>${label}</span><b>${n}</b>${i < steps.length-1 ? '<i class="workflow-arrow" aria-hidden="true">›</i>' : ""}</button>`).join("");
}
function renderMissions() {
  const order = { en_cours: 0, attente_sous_taches: 1, attente_validation: 2, a_faire: 3, bloquee: 4, echouee: 5, terminee: 6 };
  const all = D.tasks.filter((t) => t.statut in order && (t.statut !== "bloquee" || Date.now() - Date.parse(t.updated_at) < 24 * 3600e3));
  const open = all.filter((t) => t.statut !== "terminee");
  const counts = {
    run: open.filter((t) => t.statut === "en_cours").length,
    waiting: open.filter((t) => ["a_faire", "attente_sous_taches"].includes(t.statut)).length,
    valid: open.filter((t) => t.statut === "attente_validation").length,
    blocked: open.filter((t) => ["bloquee", "echouee"].includes(t.statut)).length,
  };
  const summary = $("#mission-summary");
  if (summary) summary.textContent = `${open.length} ouvertes · ${counts.run} en cours · ${counts.waiting} en attente · ${counts.valid} à valider · ${counts.blocked} bloquées (24 h)`;
  document.querySelectorAll("#mission-filters [data-filter]").forEach((b) => {
    const active = b.dataset.filter === D.taskFilter;
    b.classList.toggle("on", active); b.setAttribute("aria-pressed", String(active));
  });
  const matches = (t) => (D.taskFilter === "all" && t.statut !== "terminee") ||
    (D.taskFilter === "waiting" && ["a_faire", "attente_sous_taches"].includes(t.statut)) ||
    (D.taskFilter === "blocked" && ["bloquee", "echouee"].includes(t.statut)) ||
    t.statut === D.taskFilter;
  const list = all.filter(matches).sort((a, b) => order[a.statut] - order[b.statut] || a.priorite - b.priorite || Date.parse(b.updated_at) - Date.parse(a.updated_at)).slice(0, 40);
  $("#missions").innerHTML = list.map((t) => {
    const c = TASK_C[t.statut], tg = targetOf(t), n = D.created[t.id] ?? 0, pct = tg ? Math.min(100, Math.round(100 * n / tg)) : 0;
    return `<button type="button" class="mis mission-item ${t.statut === "en_cours" ? "run" : ""}" style="--c:${c}" data-agent="${esc(t.agent_id)}" aria-label="Afficher l'agent ${esc(nameOf(t.agent_id))} et sa mission ${esc(t.titre)}">
      <b>${esc(clip(t.titre, 90))}</b><small>${esc(nameOf(t.agent_id))}</small>
      <div><span class="tag" style="--c:${c}">${esc(TASK_L[t.statut])}</span><span class="tag">P${esc(t.priorite)}</span>${t.produit ? `<span class="tag">${esc(t.produit)}</span>` : ""}${t.statut === "en_cours" && t.started_at ? `<small data-start="${esc(t.started_at)}">${dur(Date.now() - Date.parse(t.started_at))}</small>` : ""}${scheduleLabel(t) ? `<small class="schedule-note">${esc(scheduleLabel(t))}</small>` : ""}${t.statut === "a_faire" && t.echeance ? `<small>${Number(t.executions ?? 0)} exécution(s)</small>` : ""}</div>
      ${tg ? `<div class="bar"><i style="width:${pct}%"></i></div><small>${n} / ${tg} fiches créées</small>` : ""}
    </button>`;
  }).join("") || `<div class="muted empty-missions">Aucune mission dans ce filtre.</div>`;
}
const ACT = {
  abonnement_reclamee: ["▶️", (p) => `prend la mission « ${clip(p.titre, 70)} »`], abonnement_cloturee: [(p) => (p.statut === "terminee" ? "✅" : "⚠️"), (p) => `clôture « ${clip(p.titre, 60)} » : ${(TASK_L[p.statut] ?? p.statut).toLowerCase()}`],
  abonnement_prospect_cree: ["🆕", (p) => `nouvelle fiche : ${clip(p.entreprise, 50)}`], abonnement_message_prepare: ["✉️", (p) => `message ${p.canal ?? ""} préparé, à valider`],
  abonnement_assignation: ["🧭", (p) => `délègue : ${clip(p.titre, 60)}`], abonnement_evaluation: ["⭐", (p) => `évalue une mission : ${p.note}/100`], abonnement_qualification: ["🎯", () => "qualifie un prospect"],
  abonnement_etape: ["🚦", (p) => `pipeline : ${p.de} → ${p.vers}`], abonnement_rdv: ["📅", () => "rendez-vous réservé"], abonnement_offre: ["💼", () => "offre préparée"], abonnement_escalade: ["🙋", () => "escalade à un humain"],
  abonnement_memorisation: ["🧠", () => "retient une leçon"], abonnement_relance_planifiee: ["⏰", () => "relance planifiée"], abonnement_attente: ["⏳", () => "attend ses équipes"],
};
const actView = (a) => { const d = ACT[a.action], p = a.payload ?? {}; if (!d) return [a.ok === false ? "⚠️" : "⚙️", a.action.replace(/^abonnement_/, "").replace(/_/g, " ")]; return [typeof d[0] === "function" ? d[0](p) : d[0], d[1](p)]; };
function renderFeed(markNew) {
  const fresh = D.actions.filter((a) => a.id > D.lastId);
  $("#feed").innerHTML = D.actions.slice(0, 40).map((a) => { const [ic, tx] = actView(a); return `<div class="it ${markNew && a.id > D.lastId ? "new" : ""}"><span class="ic">${ic}</span><div><b>${esc(nameOf(a.agent_id))}</b> ${esc(tx)}<small>${ago(a.at)}</small></div></div>`; }).join("") || `<div class="muted">Aucune action récente.</div>`;
  if (markNew) for (const a of fresh.slice(0, 6).reverse()) (view3d ? view3d.fx(a) : fx(a)); if (D.actions.length) D.lastId = Math.max(D.lastId, ...D.actions.map((a) => a.id));
}
function renderWorkfloor() {
  const taskEl = $("#workfloor-tasks"), eventEl = $("#workfloor-events"), meta = $("#workfloor-meta");
  if (!taskEl || !eventEl) return;
  const active = D.tasks.filter(t => ["en_cours","attente_sous_taches","attente_validation"].includes(t.statut))
    .sort((a,b) => (a.statut === "en_cours" ? 0 : 1) - (b.statut === "en_cours" ? 0 : 1) || Date.parse(b.updated_at || 0) - Date.parse(a.updated_at || 0)).slice(0,5);
  taskEl.innerHTML = active.map(t => {
    const progress = Number(t.progression);
    const hasProgress = Number.isFinite(progress) && progress >= 0 && progress <= 100;
    const status = TASK_L[t.statut] || t.statut;
    return '<article class="workfloor-task" style="--task-color:' + (TASK_C[t.statut] || "#22D3EE") + '">' +
      '<b>' + esc(clip(t.titre || "Mission sans titre", 58)) + '</b>' +
      '<small>' + esc(nameOf(t.agent_id)) + ' · <span class="wf-state">' + esc(status) + '</span></small>' +
      '<small>' + (t.started_at ? 'Depuis ' + esc(dur(Date.now() - Date.parse(t.started_at))) : 'Mise à jour ' + esc(ago(t.updated_at))) +
      (hasProgress ? ' · ' + Math.round(progress) + '% déclaré' : '') + '</small></article>';
  }).join("") || '<div class="workfloor-empty">Aucune mission en exécution ou coordination actuellement.</div>';
  const comms = (D.communications || []).slice(0,6);
  const delegations = D.tasks.filter(t => t.parent_id || t.donneur_agent_id).slice(0,6);
  const exchangeRows = comms.map(c => {
    const from = nameOf(c.de_agent_id), to = nameOf(c.vers_agent_id);
    return '<div class="workfloor-event"><em>' + esc(from) + '</em> → <em>' + esc(to) + '</em> ' + esc(clip(c.objet || c.type || "Échange",48)) + '<small>' + esc(ago(c.created_at)) + '</small></div>';
  });
  delegations.forEach(t => exchangeRows.push('<div class="workfloor-event"><em>' + esc(nameOf(t.donneur_agent_id)) + '</em> → <em>' + esc(nameOf(t.agent_id)) + '</em> délégation : ' + esc(clip(t.titre,38)) + '<small>' + esc(ago(t.created_at)) + '</small></div>'));
  eventEl.innerHTML = exchangeRows.slice(0,6).join("") || '<div class="workfloor-empty">Aucun échange ou transfert enregistré récemment.</div>';
  const resultsEl = $("#workfloor-results");
  const delivered = D.tasks.filter(t => t.statut === "terminee").sort((a,b) => Date.parse(b.updated_at || 0)-Date.parse(a.updated_at || 0)).slice(0,5);
  if (resultsEl) resultsEl.innerHTML = delivered.map(t => '<article class="wf-result"><b>✓ ' + esc(clip(t.titre,48)) + '</b><small>' + esc(nameOf(t.agent_id)) + ' · ' + esc(ago(t.updated_at)) + '</small>' + (t.rapport ? '<p>' + esc(clip(String(t.rapport),105)) + '</p>' : '') + '</article>').join("") || '<div class="workfloor-empty">Aucun livrable terminé dans la période chargée.</div>';
  if (meta) meta.textContent = active.length + ' missions actives · ' + comms.length + ' échanges chargés · actualisation ' + new Date().toLocaleTimeString("fr-FR",{timeZone:"Africa/Abidjan"});
}


function journalEvents() {
  const events = [];
  for (const a of D.actions || []) {
    const [ic, label] = actView(a);
    events.push({ at: a.at, kind: a.ok === false ? "error" : "action", agent: a.agent_id || "", icon: a.ok === false ? "⚠" : ic, title: label, detail: a.task_id ? "Mission liée" : "", source: "Action enregistrée" });
  }
  for (const c of D.communications || []) {
    events.push({ at: c.created_at, kind: "communication", agent: c.de_agent_id || c.vers_agent_id || "", icon: c.type === "alerte" ? "⚠" : "↔", title: c.objet || c.type || "Échange entre agents", detail: clip(String(c.contenu || ""), 230), source: (c.de_agent_id ? nameOf(c.de_agent_id) : "Direction") + " → " + (c.vers_agent_id ? nameOf(c.vers_agent_id) : "Direction") });
  }
  for (const t of D.tasks || []) {
    events.push({ at: t.created_at, kind: "mission", agent: t.agent_id || "", icon: "▣", title: t.titre || "Mission sans titre", detail: "Mission enregistrée · état actuel : " + (TASK_L[t.statut] || t.statut), source: nameOf(t.agent_id) });
    const progressText = typeof t.progression === "string" && /erreur|bloqu|échec|failed|error/i.test(t.progression) ? t.progression : "";
    if (progressText) events.push({ at: t.updated_at, kind: "error", agent: t.agent_id || "", icon: "⚠", title: "Incident signalé sur : " + (t.titre || "mission"), detail: clip(progressText, 230), source: nameOf(t.agent_id) });
  }
  return events.filter(e => e.at && Number.isFinite(Date.parse(e.at))).sort((a,b) => Date.parse(b.at)-Date.parse(a.at));
}
function renderJournal() {
  const list = $("#wf-journal-list"), meta = $("#wf-journal-meta"), agentSelect = $("#wf-journal-agent");
  if (!list || !agentSelect) return;
  const current = D.journalAgent || "";
  agentSelect.innerHTML = '<option value="">Tous les agents</option>' + D.agents.slice().sort((a,b) => String(a.nom).localeCompare(String(b.nom),"fr")).map(a => '<option value="' + esc(a.id) + '">' + esc(a.nom || a.code || "Agent") + '</option>').join("");
  agentSelect.value = current;
  const all = journalEvents();
  const filtered = all.filter(e => (!D.journalAgent || e.agent === D.journalAgent) && (!D.journalKind || e.kind === D.journalKind));
  list.innerHTML = filtered.slice(0,100).map(e => {
    const stamp = new Intl.DateTimeFormat("fr-FR",{timeZone:"Africa/Abidjan",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(new Date(e.at));
    return '<article class="wf-journal-item kind-' + esc(e.kind) + '"><i>' + esc(e.icon) + '</i><div><b>' + esc(e.title) + '</b><small>' + esc(e.source) + ' · ' + esc(stamp) + ' · ' + esc(ago(e.at)) + '</small>' + (e.detail ? '<p>' + esc(e.detail) + '</p>' : '') + '</div></article>';
  }).join("") || '<div class="workfloor-empty">Aucun événement correspondant dans l’historique chargé.</div>';
  if (meta) meta.textContent = all.length + ' événements réels · ' + filtered.length + ' affichés · fenêtre des missions : 7 jours';
}

function renderBusiness() {
  const el = $("#business-panel"); if (!el) return;
  if (!Array.isArray(D.salesRows)) { el.innerHTML = '<h2>Pilotage commercial</h2><p class="panel-muted">Indicateurs commerciaux indisponibles avec les autorisations actuelles.</p>'; return; }
  const closed = new Set(["perdu", "en_veille", "marche_gagne", "client_fidelise"]);
  const qualified = new Set(["qualifie", "premier_contact", "conversation", "besoin_identifie", "interesse", "rdv_propose", "rdv_confirme", "demo_realisee", "offre_transmise", "negociation", "offre_acceptee", "contrat_transmis"]);
  const rdv = new Set(["rdv_propose", "rdv_confirme", "demo_realisee"]);
  const active = D.salesRows.filter(p => !closed.has(p.stage));
  const potential = active.reduce((s,p) => s + Math.max(0, Number(p.potentiel_fcfa) || 0), 0);
  const qualifiedCount = D.salesRows.filter(p => qualified.has(p.stage)).length;
  const rdvCount = D.salesRows.filter(p => rdv.has(p.stage)).length;
  const accepted = (D.offerRows || []).filter(o => o.statut === "acceptee");
  const acceptedAmount = accepted.reduce((s,o) => s + Math.max(0, Number(o.total_ttc) || 0), 0);
  const fmt = n => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(n) + " FCFA";
  const now = Date.now(), day = 86400000, today = new Date(); today.setHours(0,0,0,0);
  const activityByProspect = new Map();
  for (const a of D.relationRows || []) {
    const key = String(a.prospect_id || "");
    if (!key) continue;
    const t = Date.parse(a.at || "");
    if (Number.isFinite(t) && t > (activityByProspect.get(key) || 0)) activityByProspect.set(key,t);
  }
  const overdue = active.filter(p => p.next_action_at && Date.parse(p.next_action_at) < today.getTime()).sort((a,b)=>Date.parse(a.next_action_at)-Date.parse(b.next_action_at));
  const upcoming = active.filter(p => p.next_action_at && Date.parse(p.next_action_at) >= today.getTime()).sort((a,b)=>Date.parse(a.next_action_at)-Date.parse(b.next_action_at));
  const unscheduled = active.filter(p => !p.next_action_at);
  const stale = active.filter(p => {
    const last = Math.max(activityByProspect.get(String(p.id)) || 0, Date.parse(p.updated_at || p.created_at || "") || 0);
    return last > 0 && now-last >= 14*day;
  }).sort((a,b)=>(Date.parse(a.updated_at||a.created_at||"")||0)-(Date.parse(b.updated_at||b.created_at||"")||0));
  const dateLabel = v => Number.isFinite(Date.parse(v||"")) ? new Date(v).toLocaleString("fr-FR",{timeZone:"Africa/Abidjan",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}) : "Date non renseignée";
  const prospectRows = (rows, empty, kind) => rows.slice(0,5).map(p => {
    const when = p.next_action_at ? dateLabel(p.next_action_at) : "À planifier";
    const meta = kind === "stale" ? "Inactif depuis au moins 14 jours" : when;
    return `<div class="crm-followup-item"><button type="button" class="crm-followup-row" data-crm-prospect="${esc(p.id)}"><span><b>${esc(p.entreprise || "Prospect sans nom")}</b><small>${esc(p.ville || "Localisation inconnue")} · ${esc(p.stage || "nouveau")}</small></span><em>${esc(meta)}</em></button><button type="button" class="crm-followup-treat" data-crm-treat="${esc(p.id)}">Saisir le résultat</button></div>`;
  }).join("") || `<p class="panel-muted">${empty}</p>`;
  el.innerHTML = `<div class="panel-head"><h2>Pilotage commercial</h2><span class="panel-source">CRM · données réelles</span></div>
    <div class="business-grid">
      <div><b>${active.length.toLocaleString("fr-FR")}</b><small>Prospects actifs</small></div>
      <div><b>${qualifiedCount.toLocaleString("fr-FR")}</b><small>Qualifiés et avancés</small></div>
      <div><b>${rdvCount.toLocaleString("fr-FR")}</b><small>RDV / démonstrations</small></div>
      <div><b>${accepted.length.toLocaleString("fr-FR")}</b><small>Offres acceptées</small></div>
    </div>
    <div class="business-foot"><span>Potentiel déclaré du pipeline</span><b>${fmt(potential)}</b></div>
    <div class="business-foot"><span>Montant TTC des offres acceptées (500 dernières max.)</span><b>${fmt(acceptedAmount)}</b></div>
    <div class="crm-followup-summary">
      <div><b class="late">${overdue.length}</b><small>Relances en retard</small></div>
      <div><b>${upcoming.length}</b><small>À venir</small></div>
      <div><b>${unscheduled.length}</b><small>Sans relance</small></div>
      <div><b>${stale.length}</b><small>Inactifs ≥ 14 j</small></div>
    </div>
    <section class="crm-followup-group"><h3>Relances en retard</h3>${prospectRows(overdue,"Aucune relance en retard.","overdue")}</section>
    <section class="crm-followup-group"><h3>Prochaines relances</h3>${prospectRows(upcoming,"Aucune relance programmée.","upcoming")}</section>
    <section class="crm-followup-group"><h3>Prospects sans relance</h3>${prospectRows(unscheduled,"Tous les prospects actifs ont une relance renseignée.","unscheduled")}</section>
    <section class="crm-followup-group"><h3>Dossiers inactifs (14 jours ou plus)</h3>${prospectRows(stale,"Aucun dossier inactif selon les données disponibles.","stale")}</section>
    <p class="panel-note">L'inactivité est estimée à partir de la dernière activité CRM ou de la dernière mise à jour disponible. Les indicateurs sont calculés sur les prospects chargés (maximum 1 500) et les 500 dernières activités reliées.</p>
    <p class="panel-note">Le potentiel du pipeline n'est pas du chiffre d'affaires réalisé. Les offres acceptées ne valent pas preuve d'encaissement.</p>`;
  const openProspect = (id, captureResult = false) => {
    const p = D.salesRows.find(x => String(x.id) === String(id));
    if (!p) return;
    D.prospectSel = p; D.prospectNetworkOrigin = null; D.sel = null; renderDetail();
    $("#detail")?.scrollIntoView?.({behavior:"smooth",block:"nearest"});
    if (captureResult) {
      const form = $("#prospect-note-form");
      if (form) {
        const type = form.querySelector('[name="type"]');
        if (type) type.value = "appel";
        form.querySelector('[name="note"]')?.focus({preventScroll:true});
      }
    }
  };
  el.querySelectorAll("[data-crm-prospect]").forEach(btn => btn.addEventListener("click", () => openProspect(btn.dataset.crmProspect)));
  el.querySelectorAll("[data-crm-treat]").forEach(btn => btn.addEventListener("click", () => openProspect(btn.dataset.crmTreat, true)));
}
function renderFinance() {
  const el = $("#finance-panel"); if (!el) return;
  const c = D.costCenter;
  if (!c || typeof c !== "object") { el.innerHTML = '<h2>Direction financière</h2><p class="panel-muted">Centre de coûts détaillé indisponible. Le coût journalier reste visible dans les indicateurs du haut.</p>'; return; }
  const money = v => "$" + Number(v || 0).toFixed(2);
  const month = Number(c.mois_usd || 0), forecast = Number(c.prevision_fin_mois_usd || 0), budget = Number(c.budget_mois_usd || 0);
  const pct = budget > 0 ? Math.round(month / budget * 100) : null;
  const top = (c.agents || []).slice(0, 3);
  el.innerHTML = `<div class="panel-head"><h2>Direction financière</h2><span class="panel-source">Coûts IA · 30 jours</span></div>
    <div class="finance-grid">
      <div><b>${money(month)}</b><small>Dépensé ce mois</small></div>
      <div><b>${money(forecast)}</b><small>Prévision fin de mois</small></div>
      <div><b>${budget > 0 ? money(budget) : "Non défini"}</b><small>Budget mensuel</small></div>
    </div>
    <div class="budget-line"><span style="width:${pct === null ? 0 : Math.min(100,pct)}%"></span></div>
    <div class="business-foot"><span>Consommation du budget mensuel</span><b>${pct === null ? "Budget non configuré" : pct + " %"}</b></div>
    <div class="top-costs"><small>Agents les plus coûteux</small>${top.length ? top.map(a => `<div><span>${esc(a.nom)}</span><b>${money(a.cout_usd)}</b></div>`).join("") : '<p class="panel-muted">Aucun coût agent sur la période.</p>'}</div>
    <p class="panel-note">Prévision calculée au rythme de dépense observé. Ce panneau suit les coûts IA, pas la trésorerie ni les charges comptables de l'entreprise.</p>`;
}
function renderAgentPerformance() {
  const el = $("#performance-panel");
  if (!el) return;
  const active = D.agents.filter(a => !["suspendu", "archive"].includes(a.etat));
  const costs = new Map((D.costCenter?.agents || []).map(a => [String(a.nom || "").trim().toLocaleLowerCase(), Number(a.cout_usd) || 0]));
  const stateRank = { bad: 0, run: 1, wait: 2, valid: 3, queue: 4, idle: 5, off: 6 };
  const rows = active.map(a => {
    const mine = D.tasks.filter(t => t.agent_id === a.id);
    const actions = D.actions.filter(x => x.agent_id === a.id);
    const evaluated = actions.filter(x => typeof x.ok === "boolean");
    const successes = evaluated.filter(x => x.ok === true).length;
    const latest = actions.filter(x => Number.isFinite(Date.parse(x.at))).sort((x,y) => Date.parse(y.at)-Date.parse(x.at))[0] ?? null;
    const state = agentState(a);
    return {
      agent: a, state, stateLabel: STATES[state]?.[0] ?? state,
      done: mine.filter(t => t.statut === "terminee").length,
      open: mine.filter(t => OPENS.includes(t.statut)).length,
      blocked: mine.filter(t => ["bloquee", "echouee"].includes(t.statut)).length,
      actions: actions.length, evaluated: evaluated.length, successes, latest,
      cost: costs.get(String(a.nom || "").trim().toLocaleLowerCase()) ?? null
    };
  }).sort((a,b) => (stateRank[a.state] ?? 9)-(stateRank[b.state] ?? 9) || b.blocked-a.blocked || b.open-a.open || b.done-a.done);
  const counts = Object.fromEntries(["run","wait","valid","queue","idle","bad"].map(k => [k, rows.filter(r => r.state === k).length]));
  const fmtCost = v => "$" + Number(v || 0).toFixed(2);
  const signalText = a => !a ? "aucun signal parmi les 60 derniers événements" : (a.ok === false ? "dernier événement en échec" : a.ok === true ? "dernier événement réussi" : "dernier événement sans résultat");
  el.innerHTML = `<div class="panel-head"><h2>Diagnostic des agents</h2><span class="panel-source">État · 7 jours</span></div>
    <div class="performance-summary">
      <div><b>${active.length}</b><small>Agents actifs</small></div>
      <div><b>${counts.run}</b><small>Au travail</small></div>
      <div><b>${counts.bad + counts.wait + counts.valid + counts.queue}</b><small>À examiner / en attente</small></div>
    </div>
    <div class="performance-state-summary"><span>${counts.bad} bloqué(s)</span><span>${counts.wait + counts.valid + counts.queue} en attente</span><span>${counts.idle} disponible(s)</span></div>
    <div class="performance-head"><span>Agent / état / signal</span><span>Terminées</span><span>Ouvertes</span><span>Actions*</span><span>Coût 30 j</span></div>
    <div class="performance-list">${rows.map(r => `<button type="button" class="performance-row" data-performance-agent="${esc(r.agent.id)}" aria-label="Examiner ${esc(r.agent.nom)} — ${esc(r.stateLabel)}" title="${esc(signalText(r.latest))}">
      <span class="performance-name"><b>${esc(r.agent.nom)}</b><small class="performance-state ${esc(r.state)}">${esc(r.stateLabel)} · ${esc(r.latest ? dur(Date.now() - Date.parse(r.latest.at)) : "aucun signal récent")}</small></span>
      <b class="performance-done">${r.done}</b><b>${r.open}</b>
      <span class="performance-actions">${r.evaluated ? `${r.successes}/${r.evaluated}` : `${r.actions} · n/d`}</span>
      <b class="performance-cost">${r.cost === null ? "n/d" : fmtCost(r.cost)}</b>
    </button>`).join("")}</div>
    <p class="panel-note">État déduit des statuts de missions chargées (7 jours) et de l'activité déclarée. Dernier signal : parmi les 60 événements les plus récents, pas un heartbeat réseau. * Actions évaluées uniquement si leur résultat est renseigné. Coûts : 30 jours. Les signaux orientent le contrôle humain, ils ne prouvent pas à eux seuls qu'un agent est déconnecté.</p>`;
}
function renderOperationsDirector() {
  const el = $("#ops-panel");
  if (!el) return;
  const now = Date.now(), hour = 3600e3, day = 24 * hour;
  const activeAgents = D.agents.filter(a => !["suspendu", "archive"].includes(a.etat));
  const openTasks = D.tasks.filter(t => OPENS.includes(t.statut));
  const byAgent = new Map(activeAgents.map(a => [a.id, openTasks.filter(t => t.agent_id === a.id)]));
  const overloaded = activeAgents.filter(a => (byAgent.get(a.id) || []).length >= 4)
    .sort((a,b) => byAgent.get(b.id).length - byAgent.get(a.id).length);
  const idle = activeAgents.filter(a => agentState(a) === "idle" && !(byAgent.get(a.id) || []).length);
  const stalled = D.tasks.filter(t => t.statut === "en_cours" && t.started_at &&
    Number.isFinite(Date.parse(t.started_at)) && now - Date.parse(t.started_at) > 90 * 60000);
  const blocked = D.tasks.filter(t => ["bloquee", "echouee"].includes(t.statut) &&
    Number.isFinite(Date.parse(t.updated_at)) && now - Date.parse(t.updated_at) < day);
  const repeated = D.tasks.filter(t => OPENS.includes(t.statut) && Number(t.executions) >= 3);
  const failures = new Map();
  for (const a of D.actions) {
    if (a.ok !== false || !a.agent_id || !a.action || !Number.isFinite(Date.parse(a.at)) || now - Date.parse(a.at) > day) continue;
    const key = a.agent_id + "|" + a.action;
    failures.set(key, (failures.get(key) || 0) + 1);
  }
  const repeatedFailures = [...failures.entries()].filter(([,n]) => n >= 2);
  const suggestions = [];
  for (const t of [...stalled, ...blocked].slice(0, 8)) {
    const owner = agentById(t.agent_id);
    if (!owner) continue;
    const target = idle.find(a => a.id !== owner.id && a.departement_id && a.departement_id === owner.departement_id);
    if (target) suggestions.push({ task:t, owner, target, reason: t.statut === "en_cours" ? "Mission sans évolution depuis plus de 90 min" : "Mission bloquée ou échouée sur les dernières 24 h" });
  }
  const deptRows = D.depts.map(d => {
    const members = activeAgents.filter(a => a.departement_id === d.id);
    const load = openTasks.filter(t => members.some(a => a.id === t.agent_id)).length;
    const ratio = members.length ? load / members.length : 0;
    return { d, members:members.length, load, ratio };
  }).filter(x => x.members || x.load).sort((a,b) => b.ratio-a.ratio);
  const fmtAgent = a => esc(a?.nom || "Agent non identifié");
  const alertCount = stalled.length + blocked.length + repeated.length + repeatedFailures.length + overloaded.length;
  const recs = [];
  if (stalled.length) recs.push({level:"warn",title: `${stalled.length} mission(s) sans évolution`,detail:"Vérifier les dépendances, les accès et le dernier résultat avant toute relance."});
  if (blocked.length) recs.push({level:"bad",title: `${blocked.length} blocage(s) récent(s)`,detail:"Examiner la cause et décider d'une reprise ou d'une escalade."});
  if (overloaded.length) recs.push({level:"warn",title: `${overloaded.length} agent(s) avec 4 missions ouvertes ou plus`,detail:overloaded.slice(0,3).map(a => `${a.nom} : ${byAgent.get(a.id).length}`).join(" · ")});
  if (repeated.length) recs.push({level:"warn",title: `${repeated.length} mission(s) avec au moins 3 exécutions déclarées`,detail:"Contrôler les critères de sortie et le risque de boucle avant de relancer."});
  if (repeatedFailures.length) recs.push({level:"bad",title: `${repeatedFailures.length} séquence(s) d'échecs répétitifs`,detail:"Même agent et même type d'action en échec au moins deux fois sur les événements disponibles."});
  const recommendationHtml = recs.length ? recs.slice(0,5).map(r => `<div class="ops-recommendation ${r.level}"><i></i><span><b>${esc(r.title)}</b><small>${esc(r.detail)}</small></span></div>`).join("") : '<p class="panel-muted">Aucun signal de dysfonctionnement détecté dans les données chargées.</p>';
  const transferHtml = suggestions.length ? suggestions.slice(0,4).map(s => `<div class="ops-transfer"><span><b>${esc(clip(s.task.titre,48))}</b><small>${esc(s.reason)} · ${fmtAgent(s.owner)}</small></span><span class="ops-arrow">→</span><button type="button" data-ops-agent="${esc(s.target.id)}" title="Examiner l'agent proposé">${fmtAgent(s.target)}</button></div>`).join("") : '<p class="panel-muted">Aucune réaffectation candidate fiable : il faut un agent disponible du même département.</p>';
  const childTasks = new Map();
  for (const child of D.tasks) {
    if (!child.parent_id) continue;
    const list = childTasks.get(child.parent_id) || [];
    list.push(child);
    childTasks.set(child.parent_id, list);
  }
  const taskEvents = new Map();
  for (const event of D.actions) {
    if (!event.task_id || !Number.isFinite(Date.parse(event.at))) continue;
    const prev = taskEvents.get(event.task_id);
    if (!prev || Date.parse(event.at) > Date.parse(prev.at)) taskEvents.set(event.task_id, event);
  }
  const extractSignal = value => {
    if (value == null) return "";
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) return "";
      try { return extractSignal(JSON.parse(trimmed)); } catch { return trimmed.slice(0, 220); }
    }
    if (Array.isArray(value)) return value.map(extractSignal).filter(Boolean).slice(0,2).join(" · ");
    if (typeof value === "object") {
      for (const key of ["error","erreur","message","details","reason","raison","failure","cause"]) {
        if (value[key] != null) { const found = extractSignal(value[key]); if (found) return found; }
      }
      return "";
    }
    return String(value).slice(0,220);
  };
  const triageTasks = D.tasks.filter(t => {
    const age = now - Date.parse(t.updated_at);
    return ["bloquee","echouee"].includes(t.statut) ||
      (t.statut === "en_cours" && Number.isFinite(age) && age > 90 * 60000) ||
      (OPENS.includes(t.statut) && Number(t.executions) >= 3);
  }).sort((a,b) => {
    const rank = t => ["bloquee","echouee"].includes(t.statut) ? 0 : t.statut === "en_cours" ? 1 : 2;
    return rank(a)-rank(b) || Date.parse(a.updated_at)-Date.parse(b.updated_at);
  }).slice(0,8);
  const triageHtml = triageTasks.length ? triageTasks.map(t => {
    const ageMs = now - Date.parse(t.updated_at);
    const event = taskEvents.get(t.id);
    const eventError = event?.ok === false ? extractSignal(event.payload) : "";
    const reportError = extractSignal(t.rapport);
    const reason = eventError || reportError ||
      (t.statut === "attente_sous_taches" ? "En attente de sous-tâches ; vérifier les tâches enfants visibles." :
       t.statut === "en_cours" ? "Aucune progression récente observée ; vérifier l'exécution et les dépendances." :
       t.statut === "a_faire" ? "Plusieurs exécutions déclarées ; vérifier le résultat et le critère de sortie." :
       "Cause technique non renseignée dans les données chargées.");
    const children = childTasks.get(t.id) || [];
    const childOpen = children.filter(c => OPENS.includes(c.statut)).length;
    const childFailed = children.filter(c => ["bloquee","echouee"].includes(c.statut)).length;
    const dep = children.length ? `${children.length} sous-tâche(s) · ${childOpen} ouverte(s) · ${childFailed} en échec/blocage` :
      t.statut === "attente_sous_taches" ? "Sous-tâches non visibles dans la fenêtre chargée" : "Aucune dépendance enfant observée";
    const action = eventError ? "Examiner le dernier événement en erreur avant toute relance." :
      childFailed ? "Traiter d'abord la sous-tâche en échec ou bloquée." :
      childOpen ? "Vérifier l'achèvement des sous-tâches avant de reprendre le parent." :
      t.statut === "en_cours" ? "Contrôler le dernier résultat et la disponibilité de l'agent." :
      "Compléter le diagnostic de cause avant de décider d'une reprise.";
    const owner = agentById(t.agent_id);
    const severity = ["bloquee","echouee"].includes(t.statut) ? "bad" : "warn";
    return `<div class="ops-triage ${severity}">
      <div class="ops-triage-top"><b>${esc(clip(t.titre,64))}</b><span>${esc(TASK_L[t.statut] || t.statut)}</span></div>
      <small>Agent : ${esc(owner?.nom || "non attribué")} · dernière mise à jour : ${Number.isFinite(ageMs) ? esc(dur(ageMs)) : "inconnue"} · ${Number(t.executions)||0} exécution(s)</small>
      <p><b>Signal :</b> ${esc(clip(reason,190))}</p>
      <p><b>Dépendances :</b> ${esc(dep)}</p>
      <p><b>Action proposée :</b> ${esc(action)}</p>
    </div>`;
  }).join("") : '<p class="panel-muted">Aucune mission à trier dans les données chargées.</p>';
  const incidentGroups = new Map();
  const normalizeIncident = value => String(value || "action_inconnue")
    .replace(/^abonnement_/, "").replace(/[_-]+/g, " ").trim().toLocaleLowerCase();
  for (const event of D.actions) {
    if (event.ok !== false || !Number.isFinite(Date.parse(event.at))) continue;
    const age = now - Date.parse(event.at);
    if (age < 0 || age > 7 * day) continue;
    const key = normalizeIncident(event.action);
    const group = incidentGroups.get(key) || { key, count:0, agents:new Set(), tasks:new Set(), latest:null, samples:[] };
    group.count++;
    if (event.agent_id) group.agents.add(event.agent_id);
    if (event.task_id) group.tasks.add(event.task_id);
    if (!group.latest || Date.parse(event.at) > Date.parse(group.latest.at)) group.latest = event;
    if (group.samples.length < 3) group.samples.push(event);
    incidentGroups.set(key, group);
  }
  const procedures = [
    { match:/firecrawl|scrape|lecture page|url/, title:"Vérifier la lecture de la source", steps:"Contrôler l'URL canonique, l'accès HTTP, le résultat de lecture et les quotas du fournisseur. Ne créer aucune fiche si la page n'a pas été réellement lue." },
    { match:/prospect|crm|create/, title:"Vérifier la création et les doublons", steps:"Contrôler les champs obligatoires, la source consultée, la recherche de doublons et les droits d'écriture. Vérifier si l'enregistrement existe déjà avant toute nouvelle tentative." },
    { match:/supabase|database|query|sql/, title:"Vérifier l'accès aux données", steps:"Contrôler la session, les droits RLS, la disponibilité de Supabase et le message d'erreur exact. Ne pas élargir les permissions pour contourner l'erreur." },
    { match:/anthropic|claude|llm|model|token/, title:"Vérifier le fournisseur IA", steps:"Contrôler la clé, le solde/crédit, les limites de débit, le modèle demandé et la taille de la requête. Ne pas répéter en boucle une requête refusée." },
    { match:/whatsapp|message|webhook/, title:"Vérifier le canal de communication", steps:"Contrôler l'état du webhook, le numéro, le modèle de message, le consentement et le statut Meta. Aucun message externe ne doit être renvoyé sans validation." }
  ];
  const incidentRows = [...incidentGroups.values()].sort((a,b) => b.count-a.count || Date.parse(b.latest.at)-Date.parse(a.latest.at)).slice(0,6);
  const incidentHtml = incidentRows.length ? incidentRows.map(g => {
    const procedure = procedures.find(p => p.match.test(g.key)) || {
      title:"Examiner le journal technique",
      steps:"Ouvrir le payload de l'événement, identifier le code et le message d'erreur, vérifier les prérequis de l'action et reproduire en environnement sûr avant toute correction."
    };
    const when = dur(Math.max(0, now - Date.parse(g.latest.at)));
    const agentNames = [...g.agents].map(id => agentById(id)?.nom || "Agent inconnu").slice(0,3);
    return `<details class="ops-incident">
      <summary><span><b>${esc(g.key)}</b><small>${g.count} échec(s) · ${g.agents.size} agent(s) · ${g.tasks.size} mission(s)</small></span><em>${esc(when)}</em></summary>
      <p><b>Procédure :</b> ${esc(procedure.title)}</p>
      <p>${esc(procedure.steps)}</p>
      <small>Agents concernés : ${esc(agentNames.join(", ") || "non identifiés")} · Dernier événement : ${esc(g.latest.at)}</small>
      <button type="button" class="ops-approve-request" data-incident-approval="1" data-incident-key="${esc(g.key)}" data-incident-recommendation="${esc(procedure.steps)}" data-incident-task="${esc(g.latest.task_id || "")}" data-incident-agent="${esc(g.latest.agent_id || "")}">Soumettre cette correction à validation</button>
    </details>`;
  }).join("") : '<p class="panel-muted">Aucun échec enregistré sur les événements disponibles des 7 derniers jours.</p>';
  const deptHtml = deptRows.length ? deptRows.slice(0,5).map(x => `<div class="ops-dept"><span><b>${esc(x.d.nom)}</b><small>${x.members} agent(s)</small></span><span><b>${x.load}</b><small>missions ouvertes</small></span><span class="${x.ratio >= 4 ? "ops-hot" : x.ratio >= 2 ? "ops-warn" : ""}"><b>${x.ratio.toFixed(1)}</b><small>missions / agent</small></span></div>`).join("") : '<p class="panel-muted">Répartition par département indisponible.</p>';
  el.innerHTML = `<div class="panel-head"><h2>Directeur opérationnel</h2><span class="panel-source">Analyse · lecture seule</span></div>
    <div class="ops-summary"><div><b>${alertCount}</b><small>Signaux à examiner</small></div><div><b>${overloaded.length}</b><small>Agents surchargés</small></div><div><b>${suggestions.length}</b><small>Réaffectations candidates</small></div></div>
    <div class="ops-section"><h3>Recommandations de pilotage</h3>${recommendationHtml}</div>
    <div class="ops-section"><h3>Réaffectations à examiner</h3>${transferHtml}</div>
    <div class="ops-section"><h3>Charge par département</h3>${deptHtml}</div>
    <div class="ops-section"><h3>Diagnostic des missions prioritaires</h3><span class="panel-source">Cause observée · dépendances · action proposée</span>${triageHtml}</div>
    <div class="ops-section"><h3>Centre de résolution des incidents</h3><span class="panel-source">Regroupement des erreurs · procédures proposées · 7 jours</span>${incidentHtml}</div>
    <p class="panel-note">Analyse des missions actualisées sur 7 jours (maximum 600), des 60 derniers événements et des agents actifs. Les incidents sont regroupés par type d'action sur les 7 derniers jours à partir des événements chargés ; ils ne représentent pas nécessairement tous les incidents du système. Seuils d'alerte indicatifs, non assimilables à une évaluation RH. Les réaffectations et actions de triage sont des recommandations : aucune mission n'est modifiée. Les causes ne sont affichées que si elles existent dans les rapports ou événements chargés. La rentabilité par département n'est pas calculable sans données fiables de revenus et de coûts analytiques rapprochées.</p>`;
}
function renderBusinessIntelligence() {
  const el = $("#bi-panel");
  if (!el) return;
  const money = n => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0)) + " FCFA";
  const usd = n => "$" + Number(n || 0).toFixed(2);
  const now = new Date(), dayMs = 864e5;
  const dateOnly = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? new Date(v + "T00:00:00Z") : null;
  const validOrders = (D.orderRows || []).map(r => ({...r, d:r.data || {}})).filter(r =>
    ["confirmee","en_cours","livree"].includes(r.d.statut) && r.d.renouvellement !== true && r.d.renouvellement !== "true" && dateOnly(r.d.date));
  const ht = d => Number(d.htNet) > 0 ? Number(d.htNet) : Number(d.ttc) > 0 ? Math.round(Number(d.ttc) / 1.18) : 0;
  const start30 = new Date(now.getTime() - 30 * dayMs), start90 = new Date(now.getTime() - 90 * dayMs), start60 = new Date(now.getTime() - 60 * dayMs);
  const orders30 = validOrders.filter(r => dateOnly(r.d.date) >= start30);
  const orders90 = validOrders.filter(r => dateOnly(r.d.date) >= start90);
  const signed30 = orders30.reduce((s,r) => s + ht(r.d), 0), signed90 = orders90.reduce((s,r) => s + ht(r.d), 0);
  const ai30 = orders30.filter(r => String(r.d.source || "").toLowerCase() === "ia").reduce((s,r) => s + ht(r.d), 0);
  const cash30 = validOrders.reduce((s,r) => {
    const ratio = Number(r.d.ttc) > 0 ? ht(r.d) / Number(r.d.ttc) : 1;
    return s + (Array.isArray(r.d.paiements) ? r.d.paiements : []).filter(p => p && p.supprime !== true && p.supprime !== "true" && dateOnly(p.date) >= start30)
      .reduce((t,p) => t + Math.max(0, Number(p.montant) || 0) * ratio, 0);
  }, 0);
  const prev30 = validOrders.filter(r => { const d=dateOnly(r.d.date); return d >= start60 && d < start30; }).reduce((s,r) => s + ht(r.d), 0);
  const growth = prev30 > 0 ? Math.round((signed30 - prev30) / prev30 * 100) : null;
  const prospects = D.salesRows || [];
  const weights = { contrat_transmis:.85, offre_acceptee:.8, negociation:.6, offre_transmise:.4, demo_realisee:.3, rdv_confirme:.2, interesse:.15 };
  const pipeline = prospects.filter(p => Object.hasOwn(weights,p.stage)).reduce((s,p) => s + Math.max(0,Number(p.potentiel_fcfa)||0) * weights[p.stage],0);
  const costs30 = Number(D.costCenter?.periode_usd ?? D.costCenter?.mois_usd ?? 0);
  const costs90 = Number(D.costCenter90?.periode_usd ?? 0);
  const tasks = D.tasks90 || [];
  const completed30 = tasks.filter(t => t.statut === "terminee" && Date.parse(t.updated_at) >= start30.getTime()).length;
  const completedPrev30 = tasks.filter(t => t.statut === "terminee" && Date.parse(t.updated_at) >= start60.getTime() && Date.parse(t.updated_at) < start30.getTime()).length;
  const completed90 = tasks.filter(t => t.statut === "terminee").length;
  const productivityDelta = completedPrev30 > 0 ? Math.round((completed30-completedPrev30)/completedPrev30*100) : null;
  const costByAgent = new Map((D.costCenter?.agents || []).map(a => [a.agent_id, Number(a.cout_usd)||0]));
  const byAgent = D.agents.map(a => ({
    a,
    done: tasks.filter(t => t.agent_id === a.id && t.statut === "terminee" && Date.parse(t.updated_at) >= start30.getTime()).length,
    cost: costByAgent.get(a.id) ?? null
  })).filter(x => x.done || x.cost !== null).sort((a,b) => b.done-a.done).slice(0,6);
  const fmtDelta = n => n === null ? "n/d" : (n > 0 ? "+" : "") + n + " %";
  const bars = [0,1,2].map(i => {
    const from = new Date(now.getFullYear(),now.getMonth()-2+i,1);
    const to = new Date(now.getFullYear(),now.getMonth()-1+i,1);
    const value = validOrders.filter(r => dateOnly(r.d.date) >= from && dateOnly(r.d.date) < to).reduce((s,r)=>s+ht(r.d),0);
    return { label:from.toLocaleDateString("fr-FR",{month:"short"}),value };
  });
  const maxBar = Math.max(1,...bars.map(x=>x.value));
  const revenueRows = D.orderRows === null ? '<p class="panel-muted">Commandes CRM non accessibles avec la session actuelle. Vérifier les droits RLS sur crm_records.</p>' :
    !validOrders.length ? '<p class="panel-muted">Aucune commande confirmée, en cours ou livrée avec une date exploitable sur les lignes chargées.</p>' : "";
  el.innerHTML = `<div class="panel-head"><h2>Business Intelligence Center</h2><span class="panel-source">CRM + IA · données réelles</span></div>
    <div class="bi-grid">
      <div><b>${D.orderRows === null ? "n/d" : money(signed30)}</b><small>CA signé HT · 30 jours</small></div>
      <div><b>${D.orderRows === null ? "n/d" : money(cash30)}</b><small>Encaissements HT datés · 30 j</small></div>
      <div><b>${usd(costs30)}</b><small>Coût IA · 30 jours</small></div>
      <div><b>${D.orderRows === null ? "n/d" : money(ai30)}</b><small>Commandes attribuées à l'IA · 30 j</small></div>
    </div>
    <div class="bi-section"><h3>Évolution commerciale</h3>
      <div class="bi-bars">${bars.map(b=>`<div class="bi-bar-wrap"><div class="bi-bar-value">${b.value ? money(b.value) : "—"}</div><div class="bi-bar" style="height:${Math.max(3,Math.round(b.value/maxBar*62))}px"></div><small>${esc(b.label)}</small></div>`).join("")}</div>
      <div class="bi-facts"><span>CA signé HT · 90 jours</span><b>${D.orderRows === null ? "n/d" : money(signed90)}</b></div>
      <div class="bi-facts"><span>Évolution vs 30 jours précédents</span><b>${fmtDelta(growth)}</b></div>
      <div class="bi-facts"><span>Pipeline pondéré indicatif</span><b>${money(pipeline)}</b></div>
    </div>
    <div class="bi-section"><h3>Productivité et consommation IA</h3>
      <div class="bi-facts"><span>Missions terminées · 30 jours</span><b>${D.tasks90 === null ? "n/d" : completed30}</b></div>
      <div class="bi-facts"><span>Évolution vs 30 jours précédents</span><b>${fmtDelta(productivityDelta)}</b></div>
      <div class="bi-facts"><span>Missions terminées · 90 jours</span><b>${D.tasks90 === null ? "n/d" : completed90}</b></div>
      <div class="bi-facts"><span>Coût IA · 90 jours</span><b>${D.costCenter90 ? usd(costs90) : "n/d"}</b></div>
      ${byAgent.length ? `<div class="bi-agent-head"><span>Agent</span><span>Terminées · 30 j</span><span>Coût IA · 30 j</span></div>${byAgent.map(x=>`<div class="bi-agent"><b>${esc(x.a.nom)}</b><span>${x.done}</span><span>${x.cost===null?"n/d":usd(x.cost)}</span></div>`).join("")}` : '<p class="panel-muted">Données individuelles insuffisantes.</p>'}
    </div>
    ${revenueRows}
    <p class="panel-note">CA signé : commandes CRM confirmées, en cours ou livrées, hors renouvellements, ramenées en HT selon la règle du connecteur. Encaissements : paiements datés des 30 derniers jours, hors suppressions ; les anciens acomptes sans détail de paiement daté ne sont pas ventilés dans cette période. Commandes IA : champ source = « IA ». Pipeline pondéré : estimation, pas du CA. Coûts IA en USD, ventes en FCFA : aucun ROI ni bénéfice n'est calculé sans taux de change, coûts complets et attribution fiable. Les historiques sont limités aux 2 000 commandes et 3 000 missions les plus récentes chargées.</p>`;
}
function renderPredictiveDirector() {
  const el = $("#forecast-panel");
  if (!el) return;
  const now = new Date(), startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const daysElapsed = Math.max(1, Math.ceil((now - startMonth) / 864e5) + 1);
  const daysMonth = new Date(now.getFullYear(), now.getMonth()+1, 0).getDate();
  const prospects = (D.salesRows || []).filter(p => !p.opt_out && p.stage !== "perdu" && p.stage !== "en_veille");
  const overdue = prospects.filter(p => p.next_action_at && Date.parse(p.next_action_at) < now.getTime() &&
    !["contrat_signe","paiement_confirme","marche_gagne","client_fidelise"].includes(p.stage));
  const critical = overdue.filter(p => Date.now() - Date.parse(p.next_action_at) > 7*864e5);
  const highPotential = prospects.filter(p => Number(p.score) >= 70 && Number(p.potentiel_fcfa)>0);
  const pendingDecision = prospects.filter(p => ["offre_acceptee","contrat_transmis","paiement_attendu"].includes(p.stage));
  const weighted = prospects.reduce((s,p) => {
    const w = {identifie:.03,enregistre:.05,qualifie:.1,premier_contact:.12,conversation:.18,besoin_identifie:.25,interesse:.3,rdv_propose:.35,rdv_confirme:.4,demo_realisee:.45,offre_transmise:.55,negociation:.65,offre_acceptee:.8,contrat_transmis:.9,paiement_attendu:.95};
    return s + Math.max(0,Number(p.potentiel_fcfa)||0)*(w[p.stage]||0);
  },0);
  const orders = (D.orderRows || []).map(r=>r.data||{}).filter(d=>["confirmee","en_cours","livree"].includes(d.statut) && d.renouvellement!==true && d.renouvellement!=="true" && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date||"")));
  const ht = d => Number(d.htNet)>0?Number(d.htNet):Number(d.ttc)>0?Math.round(Number(d.ttc)/1.18):0;
  const monthOrders=orders.filter(d=>new Date(d.date+"T00:00:00Z")>=startMonth);
  const mtd=monthOrders.reduce((s,d)=>s+ht(d),0);
  const monthForecast=daysElapsed>0?mtd/daysElapsed*daysMonth:0;
  const previousMonthStart=new Date(now.getFullYear(),now.getMonth()-1,1), previousMonthEnd=startMonth;
  const previousMonth=orders.filter(d=>{const x=new Date(d.date+"T00:00:00Z");return x>=previousMonthStart&&x<previousMonthEnd;}).reduce((s,d)=>s+ht(d),0);
  const budgetForecast=Number(D.costCenter?.prevision_fin_mois_usd);
  const budgetLimit=Number(D.budget?.budget_mois_usd);
  const alerts=[];
  if(critical.length)alerts.push({type:"bad",title:critical.length+" relance(s) en retard de plus de 7 jours",detail:"Prioriser ces dossiers et vérifier leur statut avant toute nouvelle prise de contact."});
  else if(overdue.length)alerts.push({type:"warn",title:overdue.length+" prochaine(s) action(s) échue(s)",detail:"Planifier ou actualiser les échéances commerciales."});
  if(pendingDecision.length)alerts.push({type:"warn",title:pendingDecision.length+" dossier(s) proches d'une décision",detail:"Vérifier les offres, contrats transmis et paiements attendus."});
  if(highPotential.length)alerts.push({type:"info",title:highPotential.length+" prospect(s) qualifiés à fort potentiel",detail:"Score de qualification ≥ 70/100 ; confirmer le besoin, le budget et le calendrier."});
  if(Number.isFinite(budgetForecast)&&budgetLimit>0&&budgetForecast>budgetLimit)alerts.push({type:"bad",title:"Dépassement mensuel IA prévisionnel",detail:"Projection "+budgetForecast.toFixed(2)+" $ pour un plafond de "+budgetLimit.toFixed(2)+" $."});
  const alertHtml=alerts.length?alerts.map(a=>`<div class="forecast-alert ${a.type}"><i></i><span><b>${esc(a.title)}</b><small>${esc(a.detail)}</small></span></div>`).join(""):'<p class="panel-muted">Aucune alerte prédictive sur les données actuellement accessibles.</p>';
  const fmt=n=>new Intl.NumberFormat("fr-FR",{maximumFractionDigits:0}).format(Math.round(n||0))+" FCFA";
  const delta=previousMonth>0?Math.round((mtd-previousMonth*(daysElapsed/daysMonth))/(previousMonth*(daysElapsed/daysMonth))*100):null;
  el.innerHTML=`<div class="panel-head"><h2>Directeur prédictif · V12</h2><span class="panel-source">Prévisions & alertes · lecture seule</span></div>
    <div class="forecast-grid">
      <div><b>${D.orderRows===null?"n/d":fmt(monthForecast)}</b><small>CA mensuel projeté · rythme actuel</small></div>
      <div><b>${D.orderRows===null?"n/d":fmt(mtd)}</b><small>CA signé HT · mois en cours</small></div>
      <div><b>${fmt(weighted)}</b><small>Pipeline pondéré indicatif</small></div>
      <div><b>${overdue.length}</b><small>Actions commerciales échues</small></div>
    </div>
    <div class="forecast-section"><h3>Alertes et décisions à anticiper</h3>${alertHtml}</div>
    <div class="forecast-facts"><span>CA du mois précédent</span><b>${D.orderRows===null?"n/d":fmt(previousMonth)}</b></div>
    <div class="forecast-facts"><span>Avancement du mois</span><b>${daysElapsed} / ${daysMonth} jours</b></div>
    <div class="forecast-facts"><span>Prévision coûts IA fin de mois</span><b>${Number.isFinite(budgetForecast)?"$"+budgetForecast.toFixed(2):"n/d"}</b></div>
    <div class="forecast-facts"><span>Plafond IA mensuel</span><b>${budgetLimit>0?"$"+budgetLimit.toFixed(2):"n/d"}</b></div>
    <p class="panel-note">La projection de CA prolonge le rythme moyen du mois en cours ; elle n'est ni un engagement ni une prédiction statistique. Le pipeline pondéré est une estimation par étape, distincte du CA signé. Les alertes reposent sur les échéances saisies et les données chargées. Aucun objectif mensuel n'est inventé : il n'est pas configuré dans la source actuelle. Les alertes ne déclenchent aucun message ni changement automatique.</p>`;
}
function renderExecutiveCommandCenter() {
  const el = $("#executive-panel"); if (!el) return;
  const money = n => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0)) + " FCFA";
  const now = new Date(), month = now.getFullYear() + "-" + String(now.getMonth()+1).padStart(2,"0");
  const dateOnly = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? new Date(v + "T00:00:00Z") : null;
  const orders = (D.orderRows || []).map(r => r.data || {}).filter(d =>
    ["confirmee","en_cours","livree"].includes(d.statut) && d.renouvellement !== true && d.renouvellement !== "true" && dateOnly(d.date) && String(d.date).slice(0,7) === month);
  const ht = d => Number(d.htNet) > 0 ? Number(d.htNet) : Number(d.ttc) > 0 ? Math.round(Number(d.ttc)/1.18) : 0;
  const ca = orders.reduce((s,d)=>s+ht(d),0);
  const cfg = D.execConfig || {};
  const goalRaw = cfg["obj_"+month], goal = goalRaw === null || goalRaw === undefined || goalRaw === "" ? null : Number(goalRaw);
  const expenses = (D.execRows || []).filter(r => r.data && /^\d{4}-\d{2}$/.test(String(r.data.mois||"")) && r.data.mois === month && r.data.libelle);
  const expenseActual = expenses.reduce((s,r)=>s+Math.max(0,Number(r.data.reel)||0),0);
  const expenseRetained = expenses.reduce((s,r)=>s+(Number(r.data.reel)>0?Number(r.data.reel):Math.max(0,Number(r.data.prevu)||0)),0);
  const attainment = goal > 0 ? Math.round(ca/goal*100) : null;
  const elapsed = Math.max(1,now.getDate()), days = new Date(now.getFullYear(),now.getMonth()+1,0).getDate();
  const pace = goal > 0 ? Math.round(ca/goal*100*days/elapsed) : null;
  const normalize = s => String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim().replace(/[^a-z0-9]+/g," ");
  const aliases = new Map((D.productAliases||[]).map(a=>[normalize(a.alias),a.product_id]));
  const products = D.products || [];
  const productName = new Map(products.map(p=>[p.id,p.nom]));
  const productCA = new Map();
  for (const d of orders) {
    const label = normalize(d.logiciel), pid = products.find(p=>normalize(p.id)===label||normalize(p.nom)===label)?.id || aliases.get(label) || null;
    const key = pid || "hors_perimetre";
    productCA.set(key,(productCA.get(key)||0)+ht(d));
  }
  const productRows = [...productCA.entries()].sort((a,b)=>b[1]-a[1]);
  const missing = D.orderRows === null || D.execRows === null || D.execConfig === null || D.products === null;
  const fmtPct = n => n === null ? "n/d" : n.toLocaleString("fr-FR")+" %";
  const alerts = [];
  // Pilotage des agents et des directions : uniquement les agents et missions réellement chargés.
  const agents = Array.isArray(D.agents) ? D.agents : [];
  const tasks = Array.isArray(D.tasks) ? D.tasks : [];
  const terminal = new Set(["terminee","annulee"]);
  const openTasks = tasks.filter(t => !terminal.has(String(t.statut || "").toLowerCase()));
  const overdueTasks = openTasks.filter(t => t.echeance && Date.parse(t.echeance) < now.getTime());
  const blockedTasks = openTasks.filter(t => ["bloquee","echouee"].includes(String(t.statut || "").toLowerCase()));
  const doneTasks = tasks.filter(t => String(t.statut || "").toLowerCase() === "terminee");
  const activeAgents = agents.filter(a => a.etat === "actif");
  const dg = agents.find(a => Number(a.niveau) === 1 || a.code === "sanix_ai_general_director");
  const jarvis = agents.find(a => /jarvis/i.test([a.code,a.nom,a.fonction].join(" ")));
  const approvals = Array.isArray(D.pendingApprovals) ? D.pendingApprovals : [];
  const communications = Array.isArray(D.communications) ? D.communications : [];
  const dgComms = dg ? communications.filter(m => m.de_agent_id === dg.id || m.vers_agent_id === dg.id) : [];
  const decisions = dgComms.filter(m => m.type === "decision").slice(0,5);
  const dgAlerts = dgComms.filter(m => m.type === "alerte").slice(0,5);
  const dgReports = dgComms.filter(m => m.type === "rapport").slice(0,4);
  const awaitingReview = tasks.filter(t => t.statut === "attente_validation");
  const descendants = id => {
    const found = new Set(), queue = [id];
    while (queue.length) {
      const parent = queue.shift();
      for (const a of agents) if (a.manager_id === parent && !found.has(a.id)) { found.add(a.id); queue.push(a.id); }
    }
    return found;
  };
  const directors = agents.filter(a => Number(a.niveau) === 2 && a.etat !== "archive");
  const directionRows = directors.map(dir => {
    const scope = descendants(dir.id); scope.add(dir.id);
    const ownTasks = tasks.filter(t => scope.has(t.agent_id));
    const open = ownTasks.filter(t => !terminal.has(String(t.statut || "").toLowerCase()));
    return { name: dir.nom, agents: scope.size, open: open.length,
      overdue: open.filter(t => t.echeance && Date.parse(t.echeance) < now.getTime()).length,
      blocked: open.filter(t => ["bloquee","echouee"].includes(String(t.statut || "").toLowerCase())).length,
      done: ownTasks.filter(t => String(t.statut || "").toLowerCase() === "terminee").length };
  }).sort((a,b) => (b.overdue+b.blocked)-(a.overdue+a.blocked) || b.open-a.open);
  if (overdueTasks.length) alerts.push(overdueTasks.length+" mission(s) dépassent leur échéance dans le périmètre chargé.");
  if (blockedTasks.length) alerts.push(blockedTasks.length+" mission(s) sont bloquées ou en échec dans le périmètre chargé.");
  if (!dg) alerts.push("Directeur général IA non identifié dans les agents chargés.");
  if (!jarvis) alerts.push("Jarvis est une interface vocale et n'est pas répertorié comme agent dans l'organigramme.");
  if (approvals.length) alerts.push(approvals.length+" validation(s) du Président attendent une décision.");
  if (awaitingReview.length) alerts.push(awaitingReview.length+" livrable(s) d'agent(s) attendent une évaluation.");
  if (goal === null || !(goal>0)) alerts.push("Objectif de chiffre d’affaires non renseigné pour ce mois.");
  else if (attainment !== null && attainment < Math.round(elapsed/days*100)) alerts.push("Le rythme de CA est inférieur à la progression calendaire de l’objectif.");
  if (D.execRows !== null && !expenses.length) alerts.push("Aucune dépense de gestion saisie pour le mois.");
  if (productRows.some(([id])=>id==="hors_perimetre")) alerts.push("Certaines commandes ne sont pas encore rattachées à un logiciel du catalogue.");
  const report = "RAPPORT DE DIRECTION SANIX — "+month+"\nCA signé HT : "+money(ca)+"\nObjectif : "+(goal>0?money(goal):"non défini")+"\nAtteinte : "+fmtPct(attainment)+"\nDépenses réelles saisies : "+(D.execRows===null?"indisponibles":money(expenseActual))+"\nDépenses retenues (réel sinon prévu) : "+(D.execRows===null?"indisponibles":money(expenseRetained))+"\nSolde après dépenses suivies (indicateur simplifié, pas un bénéfice) : "+(D.execRows===null?"non calculé":money(ca-expenseRetained));
  el.innerHTML = `<div class="panel-head"><h2>Executive Command Center · V15</h2><span class="panel-source">Pilotage global · lecture seule</span></div>
    <div class="executive-grid">
      <div><b>${D.orderRows===null?"n/d":money(ca)}</b><small>CA signé HT · mois en cours</small></div>
      <div><b>${goal===null?"Non défini":money(goal)}</b><small>Objectif mensuel paramétré</small></div>
      <div><b>${fmtPct(attainment)}</b><small>Atteinte de l’objectif</small></div>
      <div><b>${D.execRows===null?"n/d":money(expenseActual)}</b><small>Dépenses réelles saisies</small></div>
      <div><b>${D.execRows===null?"n/d":money(expenseRetained)}</b><small>Dépenses retenues · réel sinon prévu</small></div>
      <div><b>${D.execRows===null?"n/d":money(ca-expenseRetained)}</b><small>Solde après dépenses suivies · indicatif</small></div>
    </div>
    <div class="executive-section"><h3>Commandement IA · DG & Jarvis</h3>
      <div class="executive-grid executive-command-grid">
        <div><b>${dg ? esc(dg.nom) : "Non identifié"}</b><small>Directeur général IA · ${dg ? esc(dg.etat || "état inconnu") : "source agents"}</small></div>
        <div><b>${jarvis ? esc(jarvis.nom) : "Non identifié"}</b><small>Jarvis · ${jarvis ? esc(jarvis.etat || "état inconnu") : "source agents"}</small></div>
        <div><b>${agents.length ? activeAgents.length+" / "+agents.length : "n/d"}</b><small>Agents actifs / agents chargés</small></div>
      </div>
      <div class="executive-facts"><span>Missions ouvertes · période chargée</span><b>${openTasks.length}</b></div>
      <div class="executive-facts"><span>Missions en retard</span><b>${overdueTasks.length}</b></div>
      <div class="executive-facts"><span>Missions bloquées / en échec</span><b>${blockedTasks.length}</b></div>
      <div class="executive-facts"><span>Missions terminées · période chargée</span><b>${doneTasks.length}</b></div>
      <p class="panel-note">Périmètre : missions récentes chargées par la Salle de contrôle (7 jours). Les compteurs ne représentent pas l'historique complet. L'identification du DG et de Jarvis repose sur les agents présents dans Supabase.</p>
    </div>
    <div class="executive-section"><h3>Performance des directions · période chargée</h3>
      ${directionRows.length ? directionRows.slice(0,8).map(d=>`<div class="executive-direction"><div><b>${esc(d.name)}</b><small>${d.agents} agent(s) dans sa ligne hiérarchique</small></div><span>${d.open} ouvertes · ${d.done} terminées</span><em>${d.overdue} retard · ${d.blocked} bloquées</em></div>`).join("") : '<p class="panel-muted">Aucune direction de niveau 2 identifiée dans les données chargées.</p>'}
    </div>
    <div class="executive-section executive-decisions">
      <h3>Arbitrages du Président · validations en attente</h3>
      <div class="executive-facts"><span>Demandes nécessitant ton accord</span><b>${approvals.length}</b></div>
      ${approvals.length ? approvals.slice(0,6).map(a=>`<article class="executive-decision-card"><div><b>${esc(a.motif || a.type || "Demande de validation")}</b><small>${esc(a.type || "demande")} · ${ago(a.created_at)}</small></div><p>${esc(a.payload?.details || a.payload?.apercu || a.payload?.message || a.payload?.description || "Détails complémentaires à consulter dans l'onglet Validations.")}</p><small>Référence : ${esc(a.id.slice(0,8))}${a.task_id ? " · mission liée" : ""}</small></article>`).join("") : '<p class="panel-muted">Aucune validation en attente dans ai_approvals.</p>'}
      <h3>Livrables à contrôler</h3>
      <div class="executive-facts"><span>Missions en attente de validation</span><b>${awaitingReview.length}</b></div>
      ${awaitingReview.length ? awaitingReview.slice(0,6).map(t=>`<article class="executive-decision-card"><div><b>${esc(t.titre)}</b><small>${esc(nameOf(t.agent_id))} · ${ago(t.updated_at)}</small></div><p>${esc(t.rapport || t.progression || t.resultat_attendu || "Rapport non renseigné : ouvrir la mission pour examiner les éléments disponibles.")}</p><small>${t.evaluation == null ? "Non évalué" : "Évaluation : "+t.evaluation+"/100"} · ${esc(t.id.slice(0,8))}</small></article>`).join("") : '<p class="panel-muted">Aucun livrable en attente de validation parmi les missions chargées.</p>'}
    </div>
    <div class="executive-section executive-decisions">
      <h3>Journal des décisions du Directeur général</h3>
      ${decisions.length ? decisions.map(m=>`<article class="executive-decision-card"><div><b>${esc(m.objet)}</b><small>${ago(m.created_at)} · ${m.vers_agent_id === dg?.id ? "Décision reçue par le DG" : "Décision émise par le DG"}</small></div><p>${esc(m.contenu)}</p>${m.task_id ? `<small>Mission liée : ${esc(m.task_id.slice(0,8))}</small>` : ""}</article>`).join("") : '<p class="panel-muted">Aucune décision du DG enregistrée dans le journal de communications sur les données récentes.</p>'}
      <h3>Remontées et alertes vers la direction</h3>
      ${dgAlerts.length ? dgAlerts.map(m=>`<article class="executive-decision-card is-alert"><div><b>${esc(m.objet)}</b><small>${ago(m.created_at)} · ${m.de_agent_id ? esc(nameOf(m.de_agent_id)) : "Système"}</small></div><p>${esc(m.contenu)}</p></article>`).join("") : '<p class="panel-muted">Aucune alerte récente adressée au DG dans le journal.</p>'}
      <h3>Rapports reçus par la direction</h3>
      ${dgReports.length ? dgReports.map(m=>`<article class="executive-decision-card"><div><b>${esc(m.objet)}</b><small>${ago(m.created_at)} · ${m.de_agent_id ? esc(nameOf(m.de_agent_id)) : "Système"}</small></div><p>${esc(m.contenu)}</p></article>`).join("") : '<p class="panel-muted">Aucun rapport récent adressé au DG dans le journal.</p>'}
      <p class="panel-note">Le journal provient de ai_agent_communications. Jarvis n'étant pas un agent autonome dans l'organigramme, ses échanges vocaux ne sont pas présentés comme des remontées enregistrées tant qu'ils ne sont pas effectivement persistés.</p>
    </div>
    <div class="executive-section"><h3>Performance par logiciel · CA HT</h3>
      ${productRows.length ? productRows.slice(0,8).map(([id,value])=>`<div class="executive-product"><span>${esc(id==="hors_perimetre"?"Hors périmètre":productName.get(id)||id)}</span><b>${money(value)}</b></div>`).join("") : '<p class="panel-muted">Aucune vente exploitable sur le mois.</p>'}
    </div>
    <div class="executive-section"><h3>Rapport quotidien de direction</h3>
      <p class="panel-note">${esc("Au "+now.toLocaleDateString("fr-FR")+", le CA signé HT du mois atteint "+money(ca)+". "+(goal>0?"L’objectif est atteint à "+fmtPct(attainment)+".":"Aucun objectif mensuel n’est paramétré.")+" Les dépenses suivies totalisent "+(D.execRows===null?"un montant indisponible":money(expenseRetained))+".")}</p>
      <div class="executive-facts"><span>Rythme projeté d’atteinte de l’objectif</span><b>${fmtPct(pace)}</b></div>
      <div class="executive-facts"><span>Commandes prises en compte</span><b>${D.orderRows===null?"n/d":orders.length}</b></div>
      <div class="executive-alerts">${alerts.length?alerts.map(a=>`<div class="executive-alert"><i></i><span>${esc(a)}</span></div>`).join(""):'<p class="panel-muted">Aucun écart de gestion détecté sur les données accessibles.</p>'}</div>
    </div>
    <p class="panel-note">Le solde affiché est le CA HT moins les seules dépenses enregistrées dans le module Budget & actions ; ce n’est ni un bénéfice net ni une marge comptable. Les dépenses ne sont pas ventilées par logiciel : la rentabilité par produit reste indisponible. Les coûts IA restent suivis séparément en USD. ${missing?"Certaines sources de données sont indisponibles avec la session actuelle.":""}</p>
    <button type="button" class="executive-copy" data-executive-copy>Copier le rapport de direction</button>`;
  const copy = el.querySelector("[data-executive-copy]");
  if (copy) copy.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(report); copy.textContent="Rapport copié"; }
    catch { copy.textContent="Copie non autorisée par le navigateur"; }
  }, { once:true });
}
function renderWhatsApp() {
  const el = $("#whatsapp-panel"); if (!el) return;
  const w = D.whatsapp;
  if (!w) { el.innerHTML = '<h2>WhatsApp Business</h2><p class="panel-muted">État WhatsApp indisponible avec les autorisations actuelles.</p>'; return; }
  const st = w.status || {}, rows = Array.isArray(w.outgoing) ? w.outgoing : [], inbound = Array.isArray(w.incoming) ? w.incoming : [];
  const n = (status) => rows.filter(m => m.status === status).length;
  const configured = st.configure === true, webhookSecrets = st.webhook === true;
  const missing = Array.isArray(st.manquants) ? st.manquants : [];
  const masked = (phone) => { const p = String(phone || "").replace(/\D/g, ""); return p.length > 4 ? "•••• " + p.slice(-4) : "numéro masqué"; };
  const connection = w.connection || null;
  const statusText = !configured ? "Configuration incomplète" : connection?.valid ? "API authentifiée" : connection ? "Authentification refusée" : "API configurée · jeton non vérifié";
  const statusClass = configured && connection?.valid ? "wa-ok" : "wa-warn";
  const authText = !connection ? "Authentification Meta non vérifiée." : connection.valid
    ? `Jeton valide · ${esc(connection.display_phone_number || "numéro confirmé")}${connection.verified_name ? " · " + esc(connection.verified_name) : ""}${connection.quality_rating ? " · qualité " + esc(connection.quality_rating) : ""}`
    : `Échec Meta${connection.http_status ? " (HTTP " + connection.http_status + ")" : ""}${connection.error_code ? " · code " + connection.error_code : ""} : ${esc(connection.error_message || "Authentification refusée")}`;
  const recent = inbound.slice(0, 3);
  el.innerHTML = `<div class="panel-head"><h2>WhatsApp Business</h2><span class="panel-source">Meta Cloud API</span></div>
    <div class="wa-status ${statusClass}"><i></i><b>${statusText}</b><span>${webhookSecrets ? "Secrets webhook présents" : "Secrets webhook manquants"}</span></div>
    ${!configured ? `<p class="panel-note">À configurer côté Supabase : ${esc(missing.join(", ") || "secrets d'API non vérifiés")}.</p>` : ""}
    <div class="wa-verify"><span>${authText}</span><button type="button" id="wa-verify" class="wa-verify-btn" ${!configured || w.verifying ? "disabled" : ""}>${w.verifying ? "Vérification…" : connection?.valid ? "Vérifier à nouveau" : "Vérifier l’authentification Meta"}</button></div>
    <div class="wa-grid">
      <div><b>${w.outgoingCount === null ? "—" : Number(w.outgoingCount).toLocaleString("fr-FR")}</b><small>Messages sortants · 7 j</small></div>
      <div><b>${w.incomingCount === null ? "—" : Number(w.incomingCount).toLocaleString("fr-FR")}</b><small>Réponses reçues · 7 j</small></div>
      <div><b>${n("remis") + n("lu")}</b><small>Remis / lus parmi les 100 derniers</small></div>
      <div><b>${n("echec")}</b><small>Échecs parmi les 100 derniers</small></div>
    </div>
    <div class="business-foot"><span>Désinscriptions enregistrées</span><b>${w.optoutCount === null ? "—" : Number(w.optoutCount).toLocaleString("fr-FR")}</b></div>
    <div class="wa-recent"><small>Dernières réponses reçues</small>
      ${recent.length ? recent.map(m => `<div><span>${esc(masked(m.from_phone))} · ${ago(m.received_at)}</span><b>${esc(clip(m.body || "[" + (m.kind || "message") + "]", 54))}</b></div>`).join("") : '<p class="panel-muted">Aucune réponse enregistrée sur les 7 derniers jours.</p>'}
    </div>
    <p class="panel-note">Vérification d’authentification en lecture seule : aucun message n’est envoyé. Vue de supervision en lecture seule. Le statut « secrets webhook présents » ne prouve pas à lui seul que l'abonnement Meta au webhook est actif. Les volumes sortants couvrent les 7 derniers jours ; les statuts sont calculés sur les 100 derniers messages.</p>`;
  const verifyBtn = el.querySelector("#wa-verify");
  verifyBtn?.addEventListener("click", async () => {
    D.whatsapp.verifying = true;
    renderWhatsApp();
    try {
      const { data, error } = await sb.functions.invoke("crm-whatsapp", { body: { action: "verify_connection" } });
      D.whatsapp.connection = error ? { valid: false, configured: true, error_message: error.message || "Échec de la vérification." } : (data?.connection ?? null);
    } catch (error) {
      D.whatsapp.connection = { valid: false, configured: true, error_message: String(error?.message || error) };
    } finally {
      D.whatsapp.verifying = false;
      renderWhatsApp();
    }
  });
}
function renderAlerts() {
  const now = Date.now(), day = 24 * 3600e3;
  const items = [];
  for (const t of D.tasks) {
    if (t.statut === "a_faire" && t.echeance && Date.parse(t.echeance) < now && Number(t.executions ?? 0) === 0) {
      items.push({ level: "warn", title: "Mission programmée non démarrée", detail: t.titre + " · échéance dépassée", agent: t.agent_id, at: Date.parse(t.echeance) || 0 });
    }
    if (["bloquee", "echouee"].includes(t.statut) && now - Date.parse(t.updated_at) < day) {
      items.push({ level: "bad", title: t.statut === "echouee" ? "Mission échouée" : "Mission bloquée", detail: t.titre, agent: t.agent_id, at: Date.parse(t.updated_at) || 0 });
    } else if (t.statut === "en_cours" && t.started_at && now - Date.parse(t.started_at) > 90 * 60000) {
      items.push({ level: "warn", title: "Mission sans évolution détectée", detail: t.titre, agent: t.agent_id, at: Date.parse(t.started_at) || 0 });
    }
  }
  for (const a of D.actions) {
    if (a.ok === false && now - Date.parse(a.at) < day) {
      items.push({ level: "bad", title: "Action en erreur", detail: String(a.action || "Action inconnue").replace(/^abonnement_/, "").replace(/_/g, " "), agent: a.agent_id, at: Date.parse(a.at) || 0 });
    }
  }
  const b = D.budget, budgetPct = b && Number(b.budget_jour_usd) > 0 ? 100 * Number(b.jour_usd ?? 0) / Number(b.budget_jour_usd) : null;
  if (budgetPct !== null && budgetPct >= 90) items.push({ level: "warn", title: "Budget IA proche de sa limite", detail: `${Math.round(budgetPct)} % du budget journalier consommé`, at: now });
  items.sort((a, b) => (a.level === b.level ? b.at - a.at : a.level === "bad" ? -1 : 1));
  const shown = items.slice(0, 6), count = items.length;
  const el = $("#alerts");
  el.innerHTML = `<div class="alerts-head"><h2>Points à surveiller</h2><span class="alerts-count ${count ? "has-alert" : ""}">${count} ${count > 1 ? "alertes" : "alerte"}</span></div>` +
    (shown.length ? shown.map((a) => `<button type="button" class="alert-item ${a.level}" ${a.agent ? `data-alert-agent="${esc(a.agent)}"` : ""}><i></i><span><b>${esc(a.title)}</b><small>${esc(a.detail)}${a.agent ? " · " + esc(nameOf(a.agent)) : ""}</small></span></button>`).join("") : `<p class="alerts-clear">Aucun incident détecté sur les données disponibles.</p>`);
}
function renderHealth() {
  const h = health(), col = h.score >= 85 ? "#22C55E" : h.score >= 65 ? "#22D3EE" : h.score >= 40 ? "#F59E0B" : "#EF4444", lab = h.score >= 85 ? "Excellent" : h.score >= 65 ? "Sous contrôle" : h.score >= 40 ? "À surveiller" : "Critique";
  const C = 2 * Math.PI * 44, b = D.budget, pb = b && Number(b.budget_jour_usd) ? Math.round(100 * Number(b.jour_usd ?? 0) / Number(b.budget_jour_usd)) : null;
  const row = (l, v, c) => `<div><span>${l}</span><span class="${c}">${v}</span></div>`;
  $("#health").innerHTML = `<div class="gauge"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="none" stroke="#12213F" stroke-width="9"/><circle cx="50" cy="50" r="44" fill="none" stroke="${col}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(C * h.score / 100).toFixed(1)} ${C.toFixed(1)}" style="filter:drop-shadow(0 0 6px ${col});transition:stroke-dasharray 1s"/></svg><b style="color:${col}">${h.score}</b></div>
    <div class="hl"><h2>Santé · <span style="color:${col}">${lab}</span></h2>
      ${row("Missions réussies (7 j)", h.rate === null ? "n/d" : `${h.rate} % · ${h.nClosed}`, h.rate === null ? "" : h.rate >= 70 ? "ok" : h.rate >= 40 ? "warn" : "bad")}
      ${row("Missions figées (> 90 min)", h.stale, h.stale ? "bad" : "ok")}${row("Blocages (24 h)", h.blocked, h.blocked ? "warn" : "ok")}
      ${row("Fiches avec contact + source", h.qual === null ? "n/d" : `${h.qual} %`, h.qual === null ? "" : h.qual >= 80 ? "ok" : "warn")}
      ${row("Envoi externe", D.gov?.communication_externe === "validation" ? "sur validation" : esc(D.gov?.communication_externe ?? "n/d"), D.gov?.communication_externe === "validation" ? "ok" : "warn")}
      ${row("Budget IA du jour", pb === null ? "n/d" : `${pb} %`, pb === null ? "" : pb > 90 ? "bad" : pb > 70 ? "warn" : "ok")}</div>`;
  $("#health").title = "Indice 0-100 : réussite des missions actualisées sur 7 jours (40 %), absence de missions figées > 90 min (25 %), blocages actualisés sur 24 h (15 %), qualité des fiches créées aujourd’hui (20 %). Les composantes sans données suffisantes sont exclues du calcul.";
}
function renderTicker() {
  if (!D.recent.length) return;
  const one = D.recent.map((p) => `<span class="f">🆕 <em>${esc(clip(p.entreprise, 44))}</em> ${p.ville ? "· " + esc(p.ville) : ""} <small>${esc((p.produits_recommandes ?? [])[0] ?? "")} · ${ago(p.created_at)}</small></span>`).join("");
  const tr = $("#ticker"); if (tr.dataset.k !== one) { tr.dataset.k = one; tr.innerHTML = one + one; }
}
function renderLegend() { $("#legend").innerHTML = Object.entries(STATES).map(([, [l, c]]) => `<span><i style="background:${c};box-shadow:0 0 8px ${c}"></i>${l}</span>`).join(""); }
const MASTERY = { expert: ["Expert", "#34D399"], confirme: ["Confirmé", "#50B9FF"], apprentissage: ["En apprentissage", "#FBBF24"], non_evalue: ["Non évalué", "#7893AD"] };
function masteryOf(evs) { const n = evs.length, mean = n ? evs.reduce((t, x) => t + (Number(x.score) || 0), 0) / n : 0; return n === 0 ? "non_evalue" : n >= 5 && mean >= 80 ? "expert" : n >= 3 && mean >= 65 ? "confirme" : "apprentissage"; }
function agentSkillsHtml(a) {
  const own = (D.skillAssignments || []).filter((x) => String(x.agent_id) === String(a.id)), cat = D.skillCatalog || [];
  const rows = own.slice(0, 12).map((x) => {
    const sk = cat.find((s) => s.code === x.skill_code), evs = (D.skillEvaluations || []).filter((e) => String(e.agent_id) === String(a.id) && e.skill_code === x.skill_code && e.resultat !== "non_applicable");
    const m = MASTERY[masteryOf(evs)], mean = evs.length ? Math.round(evs.reduce((t, e) => t + (Number(e.score) || 0), 0) / evs.length) : null;
    return `<div class="mis" style="--c:${m[1]};margin-top:6px"><b>${esc(sk?.nom || x.skill_code)}</b><small>${esc(m[0])}${evs.length ? ` · ${mean}/100 · ${evs.length} éval.` : ""}</small></div>`;
  }).join("");
  const gaps = (D.skillGaps || []).filter((g) => g.kind === "non_affectee" && String(g.agent_id) === String(a.id)).slice(0, 4)
    .map((g) => `<div class="mis" style="--c:#FBBF24;margin-top:6px"><b>À acquérir : ${esc(cat.find((s) => s.code === g.skill_code)?.nom || g.skill_code)}</b><small>${esc(g.missions)} mission(s) pertinente(s) sans cette compétence</small></div>`).join("");
  return `<h3 style="margin:10px 0 0;font-size:12px">COMPÉTENCES · ${own.length}</h3>${rows || '<div class="muted" style="margin-top:6px">Aucune compétence affectée.</div>'}${gaps}`;
}
function renderDetail() {
  const el = $("#detail"), a = agentById(D.sel);
  if (D.relationSel) {
    const r = D.relationSel, p = r.prospect, ag = r.agent;
    const acts = D.relationRows.filter(x => String(x.agent_id) === String(ag.id) && String(x.prospect_id) === String(p.id));
    const tasks = D.tasks.filter(x => String(x.agent_id) === String(ag.id) && String(x.prospect_id) === String(p.id));
    const latest = acts[0], status = acts.length && tasks.length ? "Interaction + mission" : acts.length ? "Interaction réelle" : tasks.length ? "Mission affectée" : "Affectation commerciale";
    const taskStates = tasks.reduce((acc,t) => { const k=TASK_L[t.statut] || t.statut || "Non renseigné"; acc[k]=(acc[k]||0)+1; return acc; }, {});
    const taskStateText = Object.entries(taskStates).map(([k,n]) => k+" : "+n).join(" · ");
    const recentActs = acts.slice(0,3).map(a => `<li><b>${esc(String(a.action||"activité").replace(/_/g," "))}</b><small>${esc(ago(a.at))} · ${a.ok===false?"Échec signalé":"Enregistré"}</small></li>`).join("");
    el.hidden = false;
    el.innerHTML = `<h2>Relation sélectionnée <span class="tag">${esc(status)}</span></h2>
      <div class="mis"><b>${esc(ag.nom || "Agent")}</b><small>Agent commercial</small></div>
      <div class="muted" style="text-align:center;padding:4px">↕ relation avec</div>
      <div class="mis"><b>${esc(p.entreprise || "Prospect")}</b><small>${esc(p.ville || "Localisation non renseignée")} · ${esc(p.stage || "nouveau")}</small></div>
      <div class="muted" style="font-size:11px;margin-top:7px"><b>${acts.length}</b> interaction(s) chargée(s) · <b>${tasks.length}</b> mission(s) récentes · Score ${Number.isFinite(Number(p.score)) ? esc(p.score) : "n/d"} · Potentiel ${Number(p.potentiel_fcfa)>0 ? new Intl.NumberFormat("fr-FR").format(Number(p.potentiel_fcfa))+" FCFA" : "non renseigné"}</div>
      ${latest ? `<div class="muted" style="font-size:11px;margin-top:5px">Dernière interaction : ${esc(latest.action || "événement")} · ${esc(ago(latest.at))}</div>` : '<div class="muted" style="font-size:11px;margin-top:5px">Aucune interaction chargée pour cette paire agent/prospect.</div>'}
      ${recentActs ? `<div style="font-size:11px;margin-top:7px"><b>Dernières traces</b><ul class="prospect-history">${recentActs}</ul></div>` : ""}
      ${tasks.length ? `<div class="muted" style="font-size:11px;margin-top:5px">Missions : ${tasks.slice(0,4).map(t=>esc(t.titre)+" ("+esc(TASK_L[t.statut]||t.statut)+")").join(" · ")}</div>` : ""}
      ${taskStateText ? `<div class="muted" style="font-size:11px;margin-top:5px">Répartition des missions : ${esc(taskStateText)}</div>` : ""}
      <div class="muted" style="font-size:10px;margin-top:7px">Périmètre : 500 dernières interactions CRM chargées au maximum ; missions mises à jour sur les 7 derniers jours. Les compteurs reflètent les données accessibles dans cette vue.</div>
      <button type="button" class="btn" id="relation-open-prospect" style="margin-top:8px;width:100%">Ouvrir la fiche complète du prospect</button>
      <button type="button" class="btn" id="relation-jarvis" style="margin-top:6px;width:100%">Faire analyser par Jarvis</button>`;
    $("#relation-open-prospect")?.addEventListener("click", () => {
      D.prospectNetworkOrigin = { relation: r }; D.relationSel = null; D.sel = null; D.prospectSel = p; D.prospectHistory = null;
      renderDetail();
      el.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    });
    $("#relation-jarvis")?.addEventListener("click",()=>window.__jarvis?.explainRelation?.(r));
    return;
  }
  if (D.prospectSel) {
    const p = D.prospectSel, prospectTasks = D.tasks.filter((t) => String(t.prospect_id || "") === String(p.id)).sort((a,b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0));
    const assigned = agentById(p.agent_id) || agentById(prospectTasks[0]?.agent_id);
    const historyState = D.prospectHistory?.prospectId === String(p.id) ? D.prospectHistory : null;
    const history = historyState?.rows ?? D.relationRows.filter((r) => String(r.prospect_id) === String(p.id)).slice(0, 20);
    const historyLoading = !!historyState?.loading;
    const historyHasMore = historyState ? historyState.hasMore : false;
    const tasks = prospectTasks.slice(0, 8);
    // Cartographie des intervenants à partir des traces réellement chargées.
    const involvedAgents = new Map();
    const addInvolved = (id, kind, at) => {
      if (!id) return;
      const key = String(id), row = involvedAgents.get(key) || { id:key, interactions:0, missions:0, delegations:0, latest:null };
      if (kind === "interaction") row.interactions++;
      if (kind === "mission") row.missions++;
      if (kind === "delegation") row.delegations++;
      if (at && (!row.latest || Date.parse(at) > Date.parse(row.latest))) row.latest = at;
      involvedAgents.set(key,row);
    };
    addInvolved(p.agent_id,"responsable",p.updated_at);
    history.forEach(r => addInvolved(r.agent_id,"interaction",r.at));
    prospectTasks.forEach(t => { addInvolved(t.agent_id,"mission",t.updated_at || t.created_at); addInvolved(t.donneur_agent_id,"delegation",t.updated_at || t.created_at); });
    const collaborationRows = [...involvedAgents.values()].map(row => {
      const agent = agentById(row.id);
      return `<div class="mis" style="margin-top:6px"><b>${esc(agent?.nom || "Agent non chargé")}</b><small>${row.interactions} interaction(s) · ${row.missions} mission(s) · ${row.delegations} délégation(s) · dernière trace : ${row.latest ? esc(ago(row.latest)) : "non datée"}</small></div>`;
    }).join("");
    const handoffRows = prospectTasks.filter(t => t.donneur_agent_id && t.agent_id && String(t.donneur_agent_id) !== String(t.agent_id)).slice(0,6).map(t => `<li><b>${esc(clip(t.titre || "Mission transmise",72))}</b><small>${esc(agentById(t.donneur_agent_id)?.nom || "Émetteur non chargé")} → ${esc(agentById(t.agent_id)?.nom || "Destinataire non chargé")} · ${esc(TASK_L[t.statut] || t.statut || "Statut inconnu")} · ${esc(ago(t.updated_at || t.created_at))}</small></li>`).join("");
    const products = Array.isArray(p.produits_recommandes) ? p.produits_recommandes : (p.produits_recommandes ? [p.produits_recommandes] : []);
    const contact = p.telephone ? `<a href="tel:${esc(p.telephone)}">Appeler ${esc(p.telephone)}</a>` : "";
    const email = p.email ? `<a href="mailto:${esc(p.email)}">Écrire par e-mail</a>` : "";
    const next = p.next_action_at ? new Date(p.next_action_at).toLocaleString("fr-FR", { timeZone: "Africa/Abidjan" }) : "Aucune relance programmée";
    const fmtDate = (v) => v ? new Date(v).toLocaleString("fr-FR", { timeZone: "Africa/Abidjan" }) : "Non renseigné";
    const fmtMoney = (v) => v != null && v !== "" && Number.isFinite(Number(v)) ? new Intl.NumberFormat("fr-FR").format(Number(v)) + " FCFA" : "Non renseigné";
    const show = (v) => v == null || v === "" ? "Non renseigné" : Array.isArray(v) ? (v.length ? v.join(" · ") : "Non renseigné") : typeof v === "object" ? Object.entries(v).map(([k,x]) => k + " : " + x).join(" · ") : String(v);
    const field = (name, v) => `<div class="prospect-data-field"><small>${esc(name)}</small><b>${esc(show(v))}</b></div>`;
    const needs = Array.isArray(p.besoins) ? p.besoins : (p.besoins ? [p.besoins] : []);
    const criteria = [["Produit",p.crit_produit],["Besoin",p.crit_besoin],["Financement",p.crit_finance],["Décideur",p.crit_decideur],["Court terme",p.crit_court_terme],["Disponibilité",p.crit_disponibilite]].filter(([,v]) => v != null);
    const website = /^https?:\/\//i.test(String(p.site_web || "")) ? `<a href="${esc(p.site_web)}" target="_blank" rel="noopener">Site web ↗</a>` : esc(p.site_web || "");
    const sourceUrl = /^https?:\/\//i.test(String(p.source_url || "")) ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener">Voir la source ↗</a>` : "";
    const activityRows = history.length ? history.map((r) => {
      const ch = r.action === "prospect_modifie" && r.payload?.changements && typeof r.payload.changements === "object" ? r.payload.changements : null;
      const val = (v) => v == null || v === "" ? "vide" : typeof v === "object" ? JSON.stringify(v) : String(v);
      const chSummary = ch ? Object.entries(ch).slice(0, 4).map(([k, c]) => k.replace(/_/g, " ") + " : " + val(c?.avant).slice(0, 40) + " → " + val(c?.apres).slice(0, 40)).join(" · ") + (Object.keys(ch).length > 4 ? " · +" + (Object.keys(ch).length - 4) : "") : "";
      const payload = ch ? chSummary : r.payload && typeof r.payload === "object" ? (r.payload.note || r.payload.message || r.payload.resultat || r.payload.reason || r.payload.status || "") : "";
      const summary = payload ? String(payload).slice(0, ch ? 260 : 150) : (r.ok === false ? "Action signalée en échec" : "Événement enregistré");
      const who = agentById(r.agent_id)?.nom || (r.payload?.auteur_nom ? "Équipe SANIX · " + r.payload.auteur_nom : r.payload?.author_id ? "Équipe SANIX · " + String(r.payload.author_id).slice(0,8) : r.payload?.origine === "automatique" ? "Automatique (IA ou système)" : (r.agent_id ? "Agent non chargé" : "Agent non identifié"));
      return `<li><b>${esc(String(r.action || "activité").replace(/_/g, " "))}</b><small>${esc(who)} · ${esc(ago(r.at))} · ${r.ok === false ? "Échec" : "Enregistré"}</small><span>${esc(summary)}</span></li>`;
    }).join("") : "<li>Aucune activité reliée à ce prospect dans les 500 derniers événements chargés.</li>";
    el.hidden = false;
    el.innerHTML = `<div class="prospect-workbench-head"><div><h2>${esc(p.entreprise || "Prospect")} <span class="tag">Prospect</span></h2><div class="muted">${esc(p.ville || "Localisation non renseignée")} · ${esc(p.stage || "nouveau")}</div></div><div class="prospect-workbench-head-actions">${D.prospectNetworkOrigin ? '<button type="button" id="prospect-back-network" class="prospect-network-back">← Retour au réseau</button>' : ""}<button type="button" id="prospect-jarvis-analysis" class="prospect-assign-toggle">✦ Analyse commerciale Jarvis</button><button type="button" id="prospect-detail-close" aria-label="Fermer la fiche">×</button></div></div>
      <div class="prospect-workbench-grid"><div><small>Agent responsable</small><b>${esc(assigned?.nom || "Non affecté")}</b></div><div><small>Score CRM</small><b>${p.score != null && Number.isFinite(Number(p.score)) ? esc(p.score) : "Non renseigné"}</b></div><div><small>Potentiel</small><b>${p.potentiel_fcfa != null && Number.isFinite(Number(p.potentiel_fcfa)) ? esc(Number(p.potentiel_fcfa).toLocaleString("fr-FR") + " FCFA") : "Non renseigné"}</b></div><div><small>Prochaine action</small><b>${esc(next)}</b></div></div>
      <div class="prospect-workbench-contact">${contact}${email}</div>
      <div class="prospect-workbench-products"><small>Logiciel(s)</small><b>${esc(products.filter(Boolean).join(" · ") || "Non renseigné")}</b></div>
      <section class="prospect-workbench-section"><h3>Entreprise et localisation</h3><div class="prospect-data-grid">${field("Secteur d'activité",p.secteur)}${field("Adresse",p.adresse)}${field("Commune",p.commune)}${field("Ville",p.ville)}${field("Pays",p.pays)}${field("Site internet",p.site_web)}${field("Logiciel actuel",p.logiciel_actuel)}</div><div class="prospect-workbench-contact">${website}</div></section>
      <section class="prospect-workbench-section"><h3>Décideur et coordonnées</h3><div class="prospect-data-grid">${field("Décideur",p.decideur)}${field("Fonction",p.decideur_fonction)}${field("Téléphone",p.telephone)}${field("WhatsApp",p.whatsapp)}${field("E-mail",p.email)}${field("Statut e-mail",p.email_statut)}${field("Vérifié le",fmtDate(p.email_verifie_at))}</div><div class="prospect-workbench-contact">${p.telephone ? `<a href="tel:${esc(p.telephone)}">☎ Appeler ${esc(p.telephone)}</a>` : ""}${p.whatsapp ? `<a href="https://wa.me/${esc(String(p.whatsapp).replace(/[^\d]/g,""))}" target="_blank" rel="noopener">WhatsApp</a>` : ""}${p.email ? `<a href="mailto:${esc(p.email)}">✉ Écrire</a>` : ""}</div></section>
      <section class="prospect-workbench-section"><h3>Qualification et potentiel</h3><div class="prospect-data-grid">${field("Budget estimé",fmtMoney(p.budget_estime))}${field("Priorité",p.priorite)}${field("Besoins exprimés",needs)}${field("Segment",p.segment)}${field("Score / 100",p.score)}${field("Prochaine action",next)}${field("Relances sans réponse",p.relances_sans_reponse ?? 0)}</div>${p.score_justification ? `<div class="prospect-explanation"><small>Justification du score</small>${esc(p.score_justification)}</div>` : ""}${criteria.length ? `<div class="prospect-criteria">${criteria.map(([k,v])=>`<span>${esc(k)} : <b>${esc(v)}/5</b></span>`).join("")}</div>` : ""}</section>
      <section class="prospect-workbench-section"><h3>Origine et suivi</h3><div class="prospect-data-grid">${field("Source",p.source)}${field("Créé le",fmtDate(p.created_at))}${field("Mis à jour le",fmtDate(p.updated_at))}${field("Dernier entrant",fmtDate(p.last_inbound_at))}${field("Dernier sortant",fmtDate(p.last_outbound_at))}${field("Opposition",p.opt_out ? "Oui" : "Non")}${field("Date opposition",fmtDate(p.opt_out_at))}</div>${sourceUrl}</section>
      <section class="prospect-workbench-section"><h3>Historique commercial (${historyState ? history.length + (historyHasMore ? "+" : "") : "20 dernières activités chargées"})</h3><ul class="prospect-history">${activityRows}</ul>${historyLoading ? '<small class="muted">Chargement de l’historique…</small>' : historyHasMore ? '<button type="button" class="prospect-assign-toggle" id="prospect-history-more">Charger les 100 interactions précédentes</button>' : historyState ? '<small class="muted">Fin de l’historique disponible.</small>' : '<small class="muted">Historique complet en cours de chargement.</small>'}</section>
      <section class="prospect-workbench-section"><h3>Ajouter une interaction</h3><form id="prospect-note-form" class="prospect-assign-form">
        <label>Type d'interaction<select name="type"><option value="note">Note commerciale</option><option value="appel">Appel téléphonique</option><option value="rendez_vous">Rendez-vous</option><option value="email">E-mail</option><option value="whatsapp">WhatsApp</option><option value="visite">Visite terrain</option><option value="demo">Démonstration</option></select></label>
        <label>Compte rendu<textarea name="note" maxlength="4000" minlength="3" rows="4" required placeholder="Résultat de l'échange, besoin exprimé, objections, prochaine étape…"></textarea></label>
        <button type="submit" class="prospect-assign-submit">Enregistrer dans l'historique</button><small class="prospect-assign-status" id="prospect-note-status" aria-live="polite"></small>
      </form><p class="prospect-workbench-note">L'interaction est horodatée et rattachée à l'utilisateur connecté. Aucun message n'est envoyé au prospect.</p></section>
      <section class="prospect-workbench-section"><h3>Équipe impliquée et collaboration</h3>${collaborationRows || '<div class="muted">Aucun intervenant identifié dans les traces actuellement chargées.</div>'}<small class="muted">Synthèse calculée à partir des interactions chargées et des missions mises à jour sur les 7 derniers jours.</small>${handoffRows ? `<h4 style="margin:10px 0 5px">Transmissions de missions</h4><ul class="prospect-history">${handoffRows}</ul>` : ""}</section>
      <section class="prospect-workbench-section"><h3>Missions liées à ce prospect</h3>${tasks.length ? tasks.map((t) => `<div class="mis" style="--c:${TASK_C[t.statut]};margin-top:6px"><b>${esc(clip(t.titre, 80))}</b><small>${esc(agentById(t.agent_id)?.nom || "Agent inconnu")} · ${esc(TASK_L[t.statut] || t.statut)} · P${esc(t.priorite)}</small></div>`).join("") : '<div class="muted">Aucune mission liée à ce prospect.</div>'}</section>
      <section class="prospect-workbench-section"><button type="button" class="prospect-assign-toggle" id="prospect-edit-toggle">✎ Modifier la fiche et programmer une relance</button><form id="prospect-edit-form" class="prospect-assign-form" hidden>
        <div class="prospect-edit-grid">
          <label>Entreprise<input name="entreprise" maxlength="220" required value="${esc(p.entreprise || "")}"></label>
          <label>Secteur<input name="secteur" maxlength="180" value="${esc(p.secteur || "")}"></label>
          <label>Décideur<input name="decideur" maxlength="180" value="${esc(p.decideur || "")}"></label>
          <label>Fonction du décideur<input name="decideur_fonction" maxlength="140" value="${esc(p.decideur_fonction || "")}"></label>
          <label>Téléphone<input name="telephone" maxlength="60" value="${esc(p.telephone || "")}"></label>
          <label>WhatsApp<input name="whatsapp" maxlength="60" value="${esc(p.whatsapp || "")}"></label>
          <label>E-mail<input name="email" type="email" maxlength="220" value="${esc(p.email || "")}"></label>
          <label>Site web<input name="site_web" type="url" maxlength="500" value="${esc(p.site_web || "")}" placeholder="https://"></label>
          <label>Ville<input name="ville" maxlength="120" value="${esc(p.ville || "")}"></label>
          <label>Adresse<input name="adresse" maxlength="300" value="${esc(p.adresse || "")}"></label>
          <label>Logiciel actuel<input name="logiciel_actuel" maxlength="180" value="${esc(p.logiciel_actuel || "")}"></label>
          <label>Étape commerciale<select name="stage">${[...new Set(["nouveau","premier_contact","conversation","qualifie","besoin_identifie","interesse","rdv_propose","rdv_confirme","demo_realisee","offre_transmise","negociation","offre_acceptee","contrat_transmis","client_fidelise","perdu","en_veille","marche_gagne",p.stage].filter(Boolean))].map(x=>`<option value="${esc(x)}" ${p.stage===x?"selected":""}>${esc(x.replace(/_/g," "))}</option>`).join("")}</select></label>
          <label>Budget estimé (FCFA)<input name="budget_estime" type="number" min="0" step="1" value="${p.budget_estime ?? ""}"></label>
          <label>Potentiel commercial (FCFA)<input name="potentiel_fcfa" type="number" min="0" step="1" value="${p.potentiel_fcfa ?? ""}"></label>
          <label class="prospect-edit-full">Prochaine relance<input name="next_action_at" type="datetime-local" value="${p.next_action_at ? (()=>{const d=new Date(p.next_action_at);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-")+"T"+String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0")})() : ""}"></label>
        </div>
        <small class="muted">Laisser la date vide supprime la programmation de relance. Enregistrer ne déclenche aucun message.</small>
        <button type="submit" class="prospect-assign-submit">Enregistrer les modifications</button><small class="prospect-assign-status" id="prospect-edit-status" aria-live="polite"></small>
      </form></section>
      <section class="prospect-workbench-section"><button type="button" class="prospect-assign-toggle" id="prospect-assign-toggle">＋ Créer une mission pour un agent</button><form id="prospect-assign-form" class="prospect-assign-form" hidden>
        <label>Agent IA<select name="agent" required><option value="">Choisir un agent actif</option>${D.agents.filter(a => a.etat === "actif" && a.archived_at == null).sort((a,b) => String(a.nom).localeCompare(String(b.nom),"fr")).map(a => `<option value="${esc(a.id)}" ${assigned?.id === a.id ? "selected" : ""}>${esc(a.nom)} · ${esc(a.code || "")}</option>`).join("")}</select></label>
        <label>Mission<input name="title" type="text" minlength="3" maxlength="200" required placeholder="Ex. Contacter le décideur et qualifier le besoin"></label>
        <label>Consigne<textarea name="description" maxlength="7900" rows="3" placeholder="Contexte, objectif et résultat attendu"></textarea></label>
        <div class="prospect-assign-row"><label>Priorité<select name="priority"><option value="3">Normale</option><option value="4">Haute</option><option value="5">Urgente</option><option value="2">Basse</option><option value="1">Très basse</option></select></label><label>Échéance<select name="deadline"><option value="">Sans échéance</option><option value="24">24 heures</option><option value="72">3 jours</option><option value="168">7 jours</option><option value="336">14 jours</option></select></label></div>
        <button type="submit" class="prospect-assign-submit">Confier la mission</button><small class="prospect-assign-status" id="prospect-assign-status" aria-live="polite"></small>
      </form></section>
      <p class="prospect-workbench-note">La création passe par le contrôle d'accès de la direction. La mission est enregistrée dans le moteur SANIX AI ; aucune relance ou communication externe n'est envoyée automatiquement.</p>`;
    $("#prospect-detail-close")?.addEventListener("click", () => { D.prospectSel = null; D.prospectHistory = null; D.prospectNetworkOrigin = null; el.hidden = true; });
    $("#prospect-jarvis-analysis")?.addEventListener("click", () => window.__jarvis?.explainProspect?.(p, history, prospectTasks, { historyHasMore, historyLoading }));
    $("#prospect-back-network")?.addEventListener("click", () => {
      const origin = D.prospectNetworkOrigin;
      D.prospectSel = null; D.prospectHistory = null; D.prospectNetworkOrigin = null;
      if (origin?.relation) { D.relationSel = origin.relation; D.sel = origin.relation.agent?.id || null; renderDetail(); }
      else { D.relationSel = null; D.sel = null; el.hidden = true; }
      $("#relations-canvas")?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    });
    if (!historyState) {
      D.prospectHistory = { prospectId: String(p.id), rows: [], loading: true, hasMore: true };
      sb.from("ai_actions").select("id,action,agent_id,task_id,prospect_id,payload,ok,at")
        .eq("prospect_id", p.id).order("at", { ascending: false }).range(0, 99)
        .then(({ data, error }) => {
          if (String(D.prospectSel?.id || "") !== String(p.id)) return;
          D.prospectHistory = error
            ? { prospectId: String(p.id), rows: D.relationRows.filter(r => String(r.prospect_id) === String(p.id)).slice(0,20), loading: false, hasMore: false, error: true }
            : { prospectId: String(p.id), rows: data || [], loading: false, hasMore: (data || []).length === 100 };
          renderDetail();
        });
    }
    $("#prospect-history-more")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget, state = D.prospectHistory;
      if (!state || state.loading || !state.hasMore || state.prospectId !== String(p.id)) return;
      state.loading = true; btn.disabled = true; btn.textContent = "Chargement…";
      const start = state.rows.length;
      const { data, error } = await sb.from("ai_actions").select("id,action,agent_id,task_id,prospect_id,payload,ok,at")
        .eq("prospect_id", p.id).order("at", { ascending: false }).range(start, start + 99);
      if (error) {
        state.loading = false; btn.disabled = false; btn.textContent = "Réessayer le chargement";
        conn("bad", "Chargement de l’historique impossible"); return;
      }
      state.rows = state.rows.concat(data || []);
      state.loading = false; state.hasMore = (data || []).length === 100;
      renderDetail();
    });
    $("#prospect-edit-toggle")?.addEventListener("click", () => { const form = $("#prospect-edit-form"); form.hidden = !form.hidden; });
    $("#prospect-edit-form")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const form = ev.currentTarget, submit = form.querySelector('[type="submit"]'), status = $("#prospect-edit-status"), fd = new FormData(form);
      const requiredName = String(fd.get("entreprise") || "").trim();
      if (!requiredName) { status.textContent = "Le nom de l'entreprise est obligatoire."; return; }
      const nullable = (key) => { const v = String(fd.get(key) ?? "").trim(); return v || null; };
      const numeric = (key) => { const v = String(fd.get(key) ?? "").trim(); return v === "" ? null : Number(v); };
      const rawDate = String(fd.get("next_action_at") || "").trim();
      const patch = {
        entreprise: requiredName, secteur: nullable("secteur"), decideur: nullable("decideur"), decideur_fonction: nullable("decideur_fonction"),
        telephone: nullable("telephone"), whatsapp: nullable("whatsapp"), email: nullable("email"), site_web: nullable("site_web"),
        ville: nullable("ville"), adresse: nullable("adresse"), logiciel_actuel: nullable("logiciel_actuel"), stage: String(fd.get("stage") || p.stage),
        budget_estime: numeric("budget_estime"), potentiel_fcfa: numeric("potentiel_fcfa"),
        next_action_at: rawDate ? new Date(rawDate).toISOString() : null
      };
      if ([patch.budget_estime,patch.potentiel_fcfa].some(v=>v!=null && (!Number.isFinite(v)||v<0))) { status.textContent = "Les montants doivent être des nombres positifs."; return; }
      submit.disabled = true; submit.textContent = "Enregistrement…"; status.textContent = "";
      try {
        const { data, error } = await sb.from("ai_prospects").update(patch).eq("id",p.id).select("id").maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("Modification non appliquée : droits insuffisants ou prospect inaccessible.");
        conn("ok","Fiche prospect mise à jour");
        await cycle();
        D.prospectSel = (D.salesRows || []).find(x=>String(x.id)===String(p.id)) || D.prospectSel;
        renderDetail();
      } catch (err) {
        submit.disabled = false; submit.textContent = "Enregistrer les modifications";
        status.textContent = String(err?.message || err).slice(0,220);
        conn("bad","Modification du prospect refusée");
      }
    });

    $("#prospect-note-form")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const form = ev.currentTarget, submit = form.querySelector('[type="submit"]'), status = $("#prospect-note-status"), fd = new FormData(form);
      const note = String(fd.get("note") || "").trim(), type = String(fd.get("type") || "note");
      if (note.length < 3) { status.textContent = "Le compte rendu doit contenir au moins 3 caractères."; return; }
      submit.disabled = true; submit.textContent = "Enregistrement…"; status.textContent = "";
      try {
        const { data, error } = await sb.rpc("crm_add_prospect_note", { p_prospect: p.id, p_type: type, p_note: note });
        if (error) throw error;
        if (!data?.ok) throw new Error("L'interaction n'a pas été enregistrée.");
        conn("ok", "Interaction ajoutée à l'historique");
        D.prospectHistory = null;
        await cycle();
        D.prospectSel = (D.salesRows || []).find(x => String(x.id) === String(p.id)) || D.prospectSel;
        renderDetail();
      } catch (err) {
        submit.disabled = false; submit.textContent = "Enregistrer dans l'historique";
        status.textContent = String(err?.message || err).slice(0,220);
        conn("bad", "Enregistrement de l'interaction refusé");
      }
    });

    $("#prospect-assign-toggle")?.addEventListener("click", () => { const form = $("#prospect-assign-form"); form.hidden = !form.hidden; });
    $("#prospect-assign-form")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const form = ev.currentTarget, submit = form.querySelector('[type="submit"]'), status = $("#prospect-assign-status");
      const fd = new FormData(form), agent = String(fd.get("agent") || ""), title = String(fd.get("title") || "").trim(), description = String(fd.get("description") || "").trim();
      if (!agent || title.length < 3) { status.textContent = "Choisis un agent et renseigne un titre valide."; return; }
      submit.disabled = true; submit.textContent = "Création en cours…"; status.textContent = "";
      try {
        const { data, error } = await sb.rpc("crm_assign_mission", { p_agent: agent, p_prospect: p.id, p_titre: title, p_description: description || title, p_priorite: Number(fd.get("priority") || 3), p_echeance_h: fd.get("deadline") ? Number(fd.get("deadline")) : null });
        if (error) throw error;
        conn("ok", "Mission confiée · actualisation du réseau");
        await cycle();
      } catch (err) {
        submit.disabled = false; submit.textContent = "Confier la mission";
        status.textContent = String(err?.message || err).slice(0, 220);
        conn("bad", "Création de mission refusée");
      }
    });
    return;
  }
  if (!a) { el.hidden = true; return; }
  const st = STATES[agentState(a)], mine = D.tasks.filter((t) => t.agent_id === a.id && OPENS.includes(t.statut)).slice(0, 4);
  el.hidden = false; el.innerHTML = `<h2>${esc(a.nom)} <span class="tag" style="--c:${st[1]}">${esc(st[0])}</span></h2><div class="muted" style="font-size:12px">${esc(a.fonction ?? "")}</div>${mine.map((t) => `<div class="mis" style="--c:${TASK_C[t.statut]};margin-top:6px"><b>${esc(clip(t.titre, 80))}</b><small>${esc(TASK_L[t.statut])} · P${esc(t.priorite)}</small></div>`).join("") || `<div class="muted" style="margin-top:6px">Aucune mission ouverte.</div>`}${agentSkillsHtml(a)}`;
}

// ───────── Réseau animé (canvas 2D) ─────────
const cv = $("#net"), ctx = cv.getContext("2d"), tip = $("#tip");
let W = 0, H = 0, DPR = 1, nodes = [], parts = [], bubbles = [], rings = [], stars = [], hover = null, layoutKey = "";
function layout() {
  const key = D.agents.map((a) => a.id + a.niveau + a.departement_id).join("|") + W + "x" + H; if (key === layoutKey || !W) return; layoutKey = key;
  const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 34, ag = D.agents.filter((a) => a.etat !== "archive");
  const dg = ag.filter((a) => a.niveau === 1), rest = ag.filter((a) => a.niveau !== 1), depts = [...new Set(rest.map((a) => a.departement_id ?? ""))].sort();
  const per = depts.map((d) => rest.filter((a) => (a.departement_id ?? "") === d).length), tot = per.reduce((s, n) => s + n, 0) || 1;
  const old = new Map(nodes.map((n) => [n.id, n])); nodes = [];
  dg.forEach((a, i) => nodes.push(mk(a, cx + (dg.length > 1 ? (i - (dg.length - 1) / 2) * 44 : 0), cy, 1, old)));
  let ang = -Math.PI / 2;
  depts.forEach((d, di) => {
    const span = 2 * Math.PI * per[di] / tot, list = rest.filter((a) => (a.departement_id ?? "") === d);
    for (const lvl of [2, 3, 4, 5]) {
      const row = list.filter((a) => a.niveau === lvl); if (!row.length) continue;
      const r = R * [0, 0, .32, .56, .78, .96][lvl];
      row.forEach((a, i) => { const t = ang + span * ((i + .5) / row.length), rr = r + (i % 2 ? 8 : -8) * (lvl > 3 ? 1 : 0); nodes.push(mk(a, cx + Math.cos(t) * rr, cy + Math.sin(t) * rr, lvl, old)); });
    }
    ang += span;
  });
  stars = Array.from({ length: 90 }, () => ({ x: Math.random() * W, y: Math.random() * H, p: Math.random() * 6.28, s: Math.random() * 1.4 + .3 }));
}
const mk = (a, x, y, lvl, old) => ({ id: a.id, a, x, y, r: [0, 22, 14, 12, 10.5, 9][lvl] * Math.min(1, Math.min(W, H) / 640 + .25), ph: old.get(a.id)?.ph ?? Math.random() * 6.28, st: "idle" });
function resize() {
  const b = cv.parentElement.getBoundingClientRect(); DPR = Math.min(2, window.devicePixelRatio || 1); W = Math.max(200, b.width); H = Math.max(200, b.height);
  cv.width = W * DPR; cv.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); layoutKey = ""; layout();
}
function fx(a) {
  const n = nodes.find((x) => x.id === a.agent_id), c = nodes.find((x) => x.a.niveau === 1) ?? { x: W / 2, y: H / 2 }; if (!n) return;
  const [ic, tx] = actView(a), col = a.action === "abonnement_prospect_cree" ? "#22C55E" : a.ok === false ? "#EF4444" : "#22D3EE";
  parts.push({ x0: n.x, y0: n.y, x1: c.x, y1: c.y, t0: performance.now(), d: 1400, col });
  bubbles.push({ n, text: `${ic} ${clip(tx, 46)}`, t0: performance.now(), col });
  if (a.action === "abonnement_prospect_cree") rings.push({ x: n.x, y: n.y, t0: performance.now(), col });
}
function draw(now) {
  requestAnimationFrame(draw); if (!W || view3d) return; const t = now / 1000;
  ctx.clearRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 34;
  for (const s of stars) { ctx.globalAlpha = .25 + .35 * Math.sin(t * s.s + s.p); ctx.fillStyle = "#9FB6E6"; ctx.fillRect(s.x, s.y, 1.4, 1.4); } ctx.globalAlpha = 1;
  ctx.strokeStyle = "rgba(34,211,238,.07)"; ctx.lineWidth = 1; for (const k of [.3, .52, .74, .95]) { ctx.beginPath(); ctx.arc(cx, cy, R * k, 0, 6.2832); ctx.stroke(); }
  const sw = t * .5; const g = ctx.createConicGradient ? ctx.createConicGradient(sw, cx, cy) : null;
  if (g) { g.addColorStop(0, "rgba(34,211,238,.16)"); g.addColorStop(.12, "rgba(34,211,238,0)"); g.addColorStop(1, "rgba(34,211,238,0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 1.02, 0, 6.2832); ctx.fill(); }
  const by = new Map(nodes.map((n) => [n.id, n])); for (const n of nodes) n.st = agentState(n.a);
  for (const n of nodes) { // liens hiérarchiques
    const m = by.get(n.a.manager_id) ?? (n.a.niveau > 1 ? nodes.find((x) => x.a.niveau === 1) : null); if (!m) continue;
    const on = n.st === "run" || n.st === "wait"; ctx.strokeStyle = on ? "rgba(34,211,238,.5)" : "rgba(80,110,170,.22)"; ctx.lineWidth = on ? 1.6 : 1;
    ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(n.x, n.y); ctx.stroke();
    if (on) { const k = (t * .45 + n.ph) % 1; ctx.fillStyle = "#67E8F9"; ctx.shadowColor = "#22D3EE"; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(m.x + (n.x - m.x) * k, m.y + (n.y - m.y) * k, 2.4, 0, 6.2832); ctx.fill(); ctx.shadowBlur = 0; }
  }
  const nowMs = performance.now();
  for (const p of parts) { const k = Math.min(1, (nowMs - p.t0) / p.d), e = k * k * (3 - 2 * k), x = p.x0 + (p.x1 - p.x0) * e, y = p.y0 + (p.y1 - p.y0) * e; ctx.fillStyle = p.col; ctx.shadowColor = p.col; ctx.shadowBlur = 16; ctx.beginPath(); ctx.arc(x, y, 4.2 * (1 - k * .4), 0, 6.2832); ctx.fill(); ctx.shadowBlur = 0; }
  parts = parts.filter((p) => nowMs - p.t0 < p.d);
  for (const r of rings) { const k = (nowMs - r.t0) / 1600; ctx.strokeStyle = r.col; ctx.globalAlpha = Math.max(0, 1 - k); ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(r.x, r.y, 12 + k * 70, 0, 6.2832); ctx.stroke(); } ctx.globalAlpha = 1; rings = rings.filter((r) => nowMs - r.t0 < 1600);
  for (const n of nodes) {
    const c = n.a.niveau === 1 ? "#FACC15" : deptColor(n.a.departement_id), sc = STATES[n.st][1], run = n.st === "run", pul = run ? 1 + .12 * Math.sin(t * 5 + n.ph) : n.st === "wait" ? 1 + .06 * Math.sin(t * 2 + n.ph) : 1, r = n.r * pul;
    if (n.st !== "idle" && n.st !== "off") { ctx.shadowColor = sc; ctx.shadowBlur = run ? 26 : 14; }
    ctx.fillStyle = n.st === "off" ? "#16213A" : "#0B1630"; ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 6.2832); ctx.fill();
    ctx.lineWidth = n === hover || n.id === D.sel ? 3.4 : 2.2; ctx.strokeStyle = n.st === "bad" ? (Math.sin(t * 9) > 0 ? "#EF4444" : "#7F1D1D") : n.st === "off" ? "#334155" : c; ctx.stroke(); ctx.shadowBlur = 0;
    ctx.fillStyle = sc; ctx.beginPath(); ctx.arc(n.x, n.y, Math.max(3, r * .36), 0, 6.2832); ctx.fill();
    if (run) { ctx.strokeStyle = "#22D3EE"; ctx.lineWidth = 2; ctx.setLineDash([5, 7]); ctx.beginPath(); ctx.arc(n.x, n.y, r + 6, t * 2 + n.ph, t * 2 + n.ph + 4.4); ctx.stroke(); ctx.setLineDash([]); }
    if (n.a.niveau === 1 || ((n.a.niveau <= 2 || run) && W > 560) || n === hover || n.id === D.sel) { ctx.font = `${n.a.niveau === 1 ? 13 : 11}px system-ui,sans-serif`; ctx.textAlign = "center"; const lb = clip(n.a.nom.replace(/^IA\s+/i, ""), 24); ctx.lineWidth = 3.5; ctx.strokeStyle = "rgba(5,11,22,.9)"; ctx.strokeText(lb, n.x, n.y + r + 14); ctx.fillStyle = run ? "#E8FBFF" : "#9FB3D9"; ctx.fillText(lb, n.x, n.y + r + 14); }
  }
  for (const b of bubbles) { const k = (nowMs - b.t0) / 6000, y = b.n.y - b.n.r - 18 - k * 14; ctx.globalAlpha = k < .1 ? k * 10 : Math.max(0, 1 - (k - .75) * 4); ctx.font = "12px system-ui,sans-serif"; const w = ctx.measureText(b.text).width + 16, x = Math.min(W - w / 2 - 6, Math.max(w / 2 + 6, b.n.x));
    ctx.fillStyle = "rgba(8,18,36,.92)"; ctx.strokeStyle = b.col; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 14, w, 22, 8); ctx.fill(); ctx.stroke(); ctx.fillStyle = "#EAF6FF"; ctx.textAlign = "center"; ctx.fillText(b.text, x, y + 1); }
  ctx.globalAlpha = 1; bubbles = bubbles.filter((b) => nowMs - b.t0 < 6000);
}
function pick(ev) { const r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top; let best = null, bd = 1e9; for (const n of nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < n.r + 9 && d < bd) { best = n; bd = d; } } return { n: best, x, y }; }
cv.addEventListener("pointermove", (ev) => {
  const { n, x, y } = pick(ev); hover = n; cv.style.cursor = n ? "pointer" : "default";
  if (!n) { tip.hidden = true; return; }
  const cur = D.tasks.find((t) => t.agent_id === n.id && t.statut === "en_cours") ?? D.tasks.find((t) => t.agent_id === n.id && OPENS.includes(t.statut));
  tip.innerHTML = `<b>${esc(n.a.nom)}</b><span class="muted">${esc(n.a.fonction ?? "")}</span><br><span class="tag" style="--c:${STATES[n.st][1]}">${esc(STATES[n.st][0])}</span>${cur ? `<br>${esc(clip(cur.titre, 90))}` : ""}`;
  tip.hidden = false; tip.style.left = Math.min(W - 290, x + 14) + "px"; tip.style.top = Math.max(6, y - 10) + "px";
});
cv.addEventListener("pointerleave", () => { hover = null; tip.hidden = true; });
cv.addEventListener("click", (ev) => { const { n } = pick(ev); D.sel = n && n.id !== D.sel ? n.id : null; renderDetail(); });
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-incident-approval]");
  if (!b || b.disabled) return;
  b.disabled = true; b.textContent = "Envoi de la demande…";
  try {
    const { error } = await sb.rpc("ai_create_incident_approval", {
      p_action: b.dataset.incidentKey || "incident",
      p_recommendation: b.dataset.incidentRecommendation || "",
      p_reason: "Demande de correction issue du centre Jarvis V2.5",
      p_task_id: b.dataset.incidentTask || null,
      p_agent_id: b.dataset.incidentAgent || null
    });
    if (error) throw error;
    b.textContent = "Demande soumise · décision dans Validations";
    b.classList.add("is-submitted");
    conn("ok", "Correction soumise à validation de la direction");
  } catch (e) {
    b.disabled = false; b.textContent = "Soumettre cette correction à validation";
    conn("bad", "Demande refusée : " + String(e.message || e).slice(0,100));
  }
});
$("#alerts").addEventListener("click", (ev) => { const item = ev.target.closest("[data-alert-agent]"); if (!item) return; D.sel = item.dataset.alertAgent; view3d?.focus(D.sel); renderDetail(); });
$("#mission-filters").addEventListener("click", (ev) => { const b = ev.target.closest("[data-filter]"); if (!b) return; D.taskFilter = b.dataset.filter; renderWorkflow(); renderMissions(); });
$("#workflow-steps").addEventListener("click", (ev) => { const b = ev.target.closest("[data-workflow-filter]"); if (!b) return; D.taskFilter = b.dataset.workflowFilter; renderWorkflow(); renderMissions(); });
$("#ops-panel").addEventListener("click", (ev) => { const b = ev.target.closest("[data-ops-agent]"); if (!b) return; D.sel = b.dataset.opsAgent; view3d?.focus(D.sel); renderDetail(); });
$("#performance-panel").addEventListener("click", (ev) => { const b = ev.target.closest("[data-performance-agent]"); if (!b) return; D.sel = b.dataset.performanceAgent; view3d?.focus(D.sel); renderDetail(); });
$("#missions").addEventListener("click", (ev) => { const m = ev.target.closest("[data-agent]"); if (m) { D.sel = m.dataset.agent; view3d?.focus(D.sel); renderDetail(); } });
$("#wf-journal-toggle")?.addEventListener("click", () => { const panel = $("#wf-journal"), on = panel.hidden; panel.hidden = !on; $("#wf-journal-toggle").setAttribute("aria-expanded", String(on)); if (on) { renderJournal(); panel.scrollIntoView({behavior:"smooth",block:"nearest"}); } });
$("#wf-journal-close")?.addEventListener("click", () => { $("#wf-journal").hidden = true; $("#wf-journal-toggle")?.setAttribute("aria-expanded","false"); });
$("#wf-journal-agent")?.addEventListener("change", ev => { D.journalAgent = ev.target.value; renderJournal(); });
$("#wf-journal-kind")?.addEventListener("change", ev => { D.journalKind = ev.target.value; renderJournal(); });


// ───────── Vue 3D (repli 2D si WebGL indisponible ou ?2d) ─────────
let view3d = null, relationsView = null, relationsMode = false;
let memoryBrain3d = null, lastHippo = null;
// Faisceaux de communication : échanges réels entre agents (courrier interne), regroupés par paire.
function brainLinks() {
  const n = new Map();
  for (const c of D.communications || []) { if (!c.de_agent_id || !c.vers_agent_id || c.de_agent_id === c.vers_agent_id) continue; const k = c.de_agent_id + ">" + c.vers_agent_id; n.set(k, (n.get(k) || 0) + 1); }
  return [...n].map(([k, count]) => { const [de, vers] = k.split(">"); return { de, vers, n: count }; });
}
// Activité réelle de l'hippocampe : souvenirs enregistrés (clôtures de mission, mémorisations d'agents, leçons du pipeline).
function hippocampusStats() {
  const rows = D.memories || [], now = Date.now();
  const ts = rows.map((m) => Date.parse(m.created_at)).filter(Number.isFinite);
  const n15 = ts.filter((t) => now - t < 15 * 60e3).length, n1h = ts.filter((t) => now - t < 3600e3).length, n24h = ts.filter((t) => now - t < 86400e3).length;
  const lastAt = ts.length ? Math.max(...ts) : null;
  const st = n15 ? ["consolidation", "En consolidation", 1, "#FFD18A"] : n1h ? ["actif", "Actif", .6, "#FBBF24"] : n24h ? ["veille", "En veille", .32, "#B7791F"] : ["repos", "Au repos", .12, "#7893AD"];
  const maxId = rows.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
  const fresh = D.hippoLastId == null ? 0 : rows.filter((r) => Number(r.id) > D.hippoLastId).length;
  D.hippoLastId = maxId;
  return { n15, n1h, n24h, lastAt, key: st[0], label: st[1], intensity: st[2], color: st[3], newCount: Math.min(fresh, 3) };
}
function hippocampusSummary(h) {
  return `${h.label} · ${h.n15} souvenir(s) en 15 min · ${h.n1h} en 1 h · ${h.n24h} en 24 h` + (h.lastAt ? ` · dernier ${ago(new Date(h.lastAt).toISOString())}` : "");
}
let brainLegendReady = false;
function renderBrainLegend(active) {
  const el = $("#brain-legend"); if (!el) return;
  el.hidden = !active; if (!active || brainLegendReady) return;
  brainLegendReady = true;
  const dot = (c, t) => `<div class="bl-row"><i class="bl-dot" style="--c:${c}"></i><span>${t}</span></div>`, ring = (c, t) => `<div class="bl-row"><i class="bl-ring" style="--c:${c}"></i><span>${t}</span></div>`;
  const bundle = (k, c, t) => `<label><input type="checkbox" data-bundle="${k}" checked><i class="bl-line" style="--c:${c}"></i><span>${t}</span></label>`;
  el.innerHTML = '<h4>SOUVENIRS · POINTS SUR LE CORTEX</h4>' + dot("#34D399", "Validé") + dot("#FBBF24", "À vérifier · propre à un agent") + dot("#A78BFA", "Partagé") + '<small>Taille = importance</small>' +
    '<h4>AGENTS</h4>' + dot("#35E5C0", "Au travail") + dot("#62D9FF", "Disponible") + '<small>Anneau = score moyen des compétences</small>' + ring("#35D89A", "≥ 80") + ring("#50B9FF", "60 à 79") + ring("#FFBD62", "< 60 à renforcer") + ring("#7893AD", "Non évalué") +
    '<h4>HÉMISPHÈRES</h4><div class="bl-row"><span><b>Gauche</b> : exécution et opérations<br><b>Droit</b> : stratégie et intelligence</span></div>' + '<h4>HIPPOCAMPE · MÉMOIRE COLLECTIVE</h4><div id="bl-hippo"></div><small>Pulse = activité réelle ; un anneau part à chaque nouveau souvenir</small>' +
    '<h4>FAISCEAUX NEURONAUX</h4>' + bundle("hippocampe", "#FFC36D", "Agent → hippocampe") + bundle("souvenirs", "#A78BFA", "Agent → ses souvenirs") + bundle("communications", "#7EE7FF", "Échanges entre agents") + '<small>Blanc = 3 échanges ou plus. Les points lumineux qui filent sont des impulsions : plus vite quand les agents sont actifs ou que la mémoire travaille.</small>';
  el.addEventListener("change", (ev) => { const c = ev.target.closest("[data-bundle]"); if (c) memoryBrain3d?.setBundleVisible(c.dataset.bundle, c.checked); });
}
function syncMemoryBrain3D() {
  const requested = relationsMode && relationViewMode === "memory";
  if (requested && !memoryBrain3d) {
    try {
      const host = document.querySelector(".stage");
      if (host) {
        memoryBrain3d = createMemoryBrain3D(host); memoryBrain3d.setCameraSource(() => relationsView?.getCamera?.());
        memoryBrain3d.setLifecycle({ onLost: () => relationsView?.setBrain3D(false), onRestored: () => syncMemoryBrain3D() });   // contexte WebGL perdu : repli sur le cerveau 2D
      }
    } catch (error) {
      console.warn("Cerveau WebGL indisponible, repli sur le cerveau 2D :", error);
    }
  }
  const active = requested && !!memoryBrain3d;
  relationsView?.setBrain3D(active);
  const hippo = hippocampusStats(); lastHippo = hippo;
  memoryBrain3d?.update({ hippocampus: hippo, links: brainLinks(), memories: relationsView?.getMemoryRows ? relationsView.getMemoryRows() : (D.memories || []), agents: D.agents || [], skillAssignments: D.skillAssignments || [], skillCatalog: D.skillCatalog || [], skillEvaluations: D.skillEvaluations || [], skillEvaluationsAvailable: D.skillEvaluationsAvailable });
  memoryBrain3d?.setActive(active);
  renderBrainLegend(active);
  const hl = $("#bl-hippo"); if (hl && lastHippo) hl.innerHTML = `<div class="bl-row"><i class="bl-dot" style="--c:${lastHippo.color}"></i><span><b>${esc(lastHippo.label)}</b></span></div><small>${esc(hippocampusSummary(lastHippo))}</small>`;
}
const relationFilters = { agent: "", product: "", prospect: "" };
function renderRelationAgentOptions() {
  const select = $("#relations-agent"), current = relationFilters.agent;
  const agents = D.agents.filter(a => a.etat !== "archive").slice().sort((a,b) => String(a.nom || a.code).localeCompare(String(b.nom || b.code), "fr"));
  select.innerHTML = '<option value="">Tous les agents</option>' + agents.map(a => '<option value="' + esc(a.id) + '">' + esc(a.nom || a.code || "Agent") + '</option>').join("");
  select.value = agents.some(a => String(a.id) === current) ? current : "";
  if (select.value !== current) relationFilters.agent = select.value;
}
function renderRelationProductOptions() {
  const select = $("#relations-product"), current = relationFilters.product || select.value;
  const products = (D.products || []).filter(p => p.actif !== false).slice().sort((a,b) => String(a.nom).localeCompare(String(b.nom), "fr"));
  select.innerHTML = '<option value="">Tous les logiciels</option>' + products.map(p => `<option value="${esc(p.id)}">${esc(p.nom)}</option>`).join("");
  select.value = products.some(p => String(p.id) === String(current)) ? String(current) : "";
  relationFilters.product = select.value;
}
let relationViewMode = "relations", memoryLoadedAt = 0, memoryLoading = null;
async function loadNeuralMemory(force = false) {
  if (memoryLoading) return memoryLoading;
  if (!force && Date.now() - memoryLoadedAt < 30000) return;
  memoryLoading = (async () => {
    const [mem, tasks, trust] = await Promise.all([
      safe(sb.from("ai_agent_memory").select("id,agent_id,contenu,tags,importance,created_at,task_id,statut,source,niveau_preuve").order("created_at", { ascending: false }).limit(180), { data: [] }),
      safe(sb.from("ai_agent_tasks").select("id,agent_id,prospect_id,produit,titre,statut").gte("created_at", since(180)).not("prospect_id", "is", null).limit(1200), { data: [] }),
      safe(sb.rpc("ai_memoire_liste", { p_n: 180 }), { data: [] }),
    ]);
    const trustById = new Map((trust?.data ?? []).map((r) => [String(r.id), r]));
    D.memories = (mem?.data ?? []).map((m) => {
      const score = trustById.get(String(m.id));
      return { ...m, fiabilite: score?.fiabilite ?? null, a_revalider: score?.a_revalider ?? false,
        niveau_preuve: score?.niveau_preuve ?? m.niveau_preuve };
    });
    D.memoryTasks = tasks?.data ?? []; memoryLoadedAt = Date.now();
  })().finally(() => { memoryLoading = null; });
  return memoryLoading;
}
function updateRelationFilters() {
  relationFilters.agent = $("#relations-agent").value;
  relationFilters.product = $("#relations-product").value;
  relationFilters.prospect = $("#relations-prospect").value.trim();
  relationsView?.update({ agents: D.agents, prospects: D.salesRows || [], activities: D.relationRows || [], tasks: D.memoryTasks?.length ? D.memoryTasks : (D.tasks || []), memories: D.memories || [], mode: relationViewMode, products: D.products || [], aliases: D.productAliases || [], filters: relationFilters });
  syncMemoryBrain3D();
}
const relationsCanvas = $("#relations-canvas");
const api3d = {
  get D() { return D; }, STATES, clip, agentState, deptColor, onSelect: (id) => { D.sel = id; renderDetail(); },
  onProspect: (p) => { D.relationSel = null; D.sel = null; D.prospectNetworkOrigin = { relation: null }; D.prospectSel = p; D.prospectHistory = null; renderDetail(); $("#detail")?.scrollIntoView?.({ behavior: "smooth", block: "nearest" }); },
  onAgent: (a) => { D.relationSel = null; D.prospectSel = null; D.sel = a.id; renderDetail(); },
  onMemory: (m) => { const el = $("#relations-memory-detail"); if (!el) return; const status = m.statut === "valide" ? "Connaissance validée" : "Expérience / à vérifier"; const tags = Array.isArray(m.tags) ? m.tags : []; const trust = m.fiabilite == null ? "non calculé" : `${m.fiabilite}/100 (indice indicatif, pas une probabilité)`; el.innerHTML = `<button type="button" class="memory-detail-close" data-memory-close aria-label="Fermer">×</button><b>🧠 MÉMOIRE ACTIVE · #${esc(m.id)}</b><p>${esc(m.contenu || "Souvenir sans contenu")}</p><small>${esc(m.agent_nom || (m.agent_id ? nameOf(m.agent_id) : "Mémoire partagée"))} · ${esc(status)} · importance ${esc(m.importance ?? "—")}</small><small>Fiabilité : ${esc(trust)}${m.a_revalider ? " · à revalider" : ""}</small><small>Preuve : ${esc(m.niveau_preuve ?? "non renseignée")} · ${esc(m.source || "source non renseignée")}</small>${tags.length ? `<small>Tags : ${esc(tags.join(" · "))}</small>` : ""}<small>${esc(ago(m.created_at))}${m.task_id ? ` · Mission ${esc(m.task_id)}` : ""}</small>`; el.hidden = false; },
  onRelation: (r) => { D.relationSel = r; if (r) { D.sel = r.agent.id; D.prospectNetworkOrigin = { relation: r }; D.prospectSel = r.prospect; renderDetail(); window.__jarvis?.explainRelation?.(r); } else { D.relationSel = null; } },
  onBrainPick: (x, y) => {
    const r = memoryBrain3d?.pick(x, y); if (!r) return false;
    if (r.type === "agent") { api3d.onAgent(r.agent); return true; }
    if (r.type === "memory") { api3d.onMemory(r.memory); return true; }
    if (r.type === "hippocampus") {
      const el = $("#relations-memory-detail"); if (!el) return false; const h = lastHippo || hippocampusStats();
      el.innerHTML = `<button type="button" class="memory-detail-close" data-memory-close aria-label="Fermer">×</button><b>🧠 HIPPOCAMPE ${r.side < 0 ? "GAUCHE" : "DROIT"} · MÉMOIRE COLLECTIVE</b><small>${esc(hippocampusSummary(h))}</small><p>Il consolide les souvenirs : expériences de mission clôturées, mémorisations des agents et leçons du pipeline commercial. Les souvenirs validés par la direction y gagnent en fiabilité.</p>` + (D.memories || []).slice(0, 5).map((m) => `<small>• ${esc(ago(m.created_at))} · ${esc(clip(m.contenu, 100))}</small>`).join("");
      el.hidden = false; return true;
    }
    const el = $("#relations-memory-detail"); if (!el) return false;
    const ok = r.memories.filter((m) => m.statut === "valide").length, shared = r.memories.filter((m) => !m.agent_id).length;
    el.innerHTML = `<button type="button" class="memory-detail-close" data-memory-close aria-label="Fermer">×</button><b>🧠 HÉMISPHÈRE ${r.side < 0 ? "GAUCHE · exécution et opérations (développement, finance, gestion, data, juridique)" : "DROIT · stratégie et intelligence (prospection, commercial, marketing, communication, stratégie)"}</b><small>${r.agents.length} agent(s) · ${r.memories.length} souvenir(s) · ${ok} validé(s) · ${r.memories.length - ok} à vérifier · ${shared} partagé(s)</small>`
      + (r.agents.length ? `<p>${r.agents.slice(0, 12).map((a) => esc(a.nom || a.code || "Agent")).join(" · ")}</p>` : "")
      + r.memories.slice(0, 5).map((m) => `<small>• ${esc(clip(m.contenu, 110))}</small>`).join("")
      + `<small>Touchez un agent ou un neurone doré pour son détail.</small>`;
    el.hidden = false; return true;
  },
  onRotate: (dx, dy) => memoryBrain3d?.rotate(dx, dy),
  onReset: () => memoryBrain3d?.resetView(),
  onClearSelection: () => { D.relationSel = null; D.prospectSel = null; D.prospectNetworkOrigin = null; D.sel = null; $("#detail").hidden = true; renderDetail(); },
  onLegend: (items) => { const el=$("#relations-legend"); if(!el)return; el.innerHTML=items.map(item=>`<span class="relations-legend-item"><i class="relations-legend-dot ${esc(item.type)}" style="--legend-color:${esc(item.color)}"></i><b>${esc(item.label)}</b>${item.count!=null?`<small>${item.count}</small>`:""}</span>`).join(""); },
  onHover: (h) => { if (!h) { tip.hidden = true; return; } const n = h.n, cur = D.tasks.find((t) => t.agent_id === n.id && t.statut === "en_cours") ?? D.tasks.find((t) => t.agent_id === n.id && OPENS.includes(t.statut));
    tip.innerHTML = `<b>${esc(n.a.nom)}</b><span class="muted">${esc(n.a.fonction ?? "")}</span><br><span class="tag" style="--c:${STATES[n.st][1]}">${esc(STATES[n.st][0])}</span>${cur ? `<br>${esc(clip(cur.titre, 90))}` : ""}`; tip.hidden = false; tip.style.left = Math.min(W - 290, h.x + 14) + "px"; tip.style.top = Math.max(6, h.y - 10) + "px"; },
};
async function init3d() {
  if (/[?&]2d/.test(location.search)) return;
  try { const m = await import("./live3d.js"); view3d = m.create($("#stage3d"), api3d); cv.hidden = true; new ResizeObserver(() => view3d?.resize()).observe($("#stage3d")); }
  catch (e) { console.warn("Vue 3D indisponible, repli sur la vue 2D :", e.message); view3d = null; $("#ctl").hidden = true; $("#hint").hidden = true; }
}
function initControls() {
  $("#relations-agent").addEventListener("change", updateRelationFilters);
  $("#relations-product").addEventListener("change", updateRelationFilters);
  $("#relations-prospect").addEventListener("input", updateRelationFilters);
  $("#relations-mode").addEventListener("change", async (ev) => { relationViewMode = ev.target.value; if (relationViewMode === "memory") await loadNeuralMemory(true); updateRelationFilters(); relationsView?.reset(); syncMemoryBrain3D(); });
  $("#relations-memory-detail").addEventListener("click", (ev) => { if (ev.target.closest("[data-memory-close]")) $("#relations-memory-detail").hidden = true; });
  $("#relations-reset").addEventListener("click", () => {
    relationFilters.agent = ""; relationFilters.product = ""; relationFilters.prospect = "";
    $("#relations-agent").value = ""; $("#relations-product").value = ""; $("#relations-prospect").value = "";
    updateRelationFilters(); relationsView?.reset(); relationsView?.clearSelection();
  });
  $("#relations-filters").addEventListener("click", (ev) => { const b=ev.target.closest("[data-rel-camera]");if(!b||!relationsView)return;const action=b.dataset.relCamera;if(action==="in")relationsView.zoom(1.22);else if(action==="out")relationsView.zoom(.82);else if(action==="reset")relationsView.reset();else if(action==="spin"&&memoryBrain3d){const on=memoryBrain3d.setAutoRotate(!memoryBrain3d.isAutoRotate());b.setAttribute("aria-pressed",String(on));b.classList.toggle("on",on);} });
  $("#ctl").addEventListener("click", async (ev) => { const b = ev.target.closest("button[data-c]"); if (!b) return; const c = b.dataset.c;
    if (c === "relations") {
      relationsMode = !relationsMode; b.classList.toggle("on", relationsMode);
      $("#stage3d").hidden = relationsMode; cv.hidden = relationsMode || !!view3d; relationsCanvas.hidden = !relationsMode; $("#relations-filters").hidden = !relationsMode; $("#relations-legend").hidden = !relationsMode;
      if (relationsMode) { renderRelationAgentOptions(); renderRelationProductOptions(); relationsView ??= createProspectRelations(relationsCanvas, { ...api3d, onFilterCount: (n, total) => { $("#relations-filter-count").textContent = n + " / " + total + " éléments"; } }); if (relationViewMode === "memory") await loadNeuralMemory(true); relationsView.update({ agents: D.agents, prospects: D.salesRows || [], activities: D.relationRows || [], tasks: D.memoryTasks?.length ? D.memoryTasks : (D.tasks || []), memories: D.memories || [], mode: relationViewMode, products: D.products || [], aliases: D.productAliases || [], filters: relationFilters }); relationsView.resize(); syncMemoryBrain3D(); } else { syncMemoryBrain3D(); view3d?.resize(); }
      return;
    }
    if (!view3d) return;
    if (c === "in") view3d.zoom(.72); else if (c === "out") view3d.zoom(1.4); else if (c === "reset") view3d.reset(); else if (c === "auto") b.classList.toggle("on", view3d.toggleAuto()); else if (c === "dyn") b.classList.toggle("on", view3d.toggleDynamic());
    else if (c === "focus") { document.body.classList.toggle("focus"); setTimeout(() => view3d.resize(), 60); } });
  // Scène épurée : un seul panneau (Workflow ou Opérations) ouvert à la demande, légende à part ; panneaux de droite repliés (accordéon mémorisé).
  { const stage = $(".stage"), bar = $("#ov-bar");
    $("#ov-menu")?.addEventListener("click", (ev) => { const o = $("#ov-bar").classList.toggle("open"); ev.currentTarget.setAttribute("aria-expanded", String(o)); });
    $("#ov-bar")?.addEventListener("click", (ev) => { if (ev.target.closest("button[data-ov]")) { $("#ov-bar").classList.remove("open"); $("#ov-menu")?.setAttribute("aria-expanded", "false"); } });
    bar?.addEventListener("click", (ev) => { const b = ev.target.closest("button[data-ov]"); if (!b) return; const k = b.dataset.ov;
      if (k === "legend") stage.classList.toggle("legend-on"); else stage.dataset.ov = stage.dataset.ov === k ? "" : k;
      bar.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.ov === "legend" ? stage.classList.contains("legend-on") : stage.dataset.ov === x.dataset.ov))); setTimeout(() => (relationsMode ? null : view3d?.resize()), 40); });
    document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && stage.dataset.ov) { stage.dataset.ov = ""; bar.querySelectorAll("button[data-ov]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.ov === "legend" && stage.classList.contains("legend-on")))); } });
    const rf = $("#relations-filters"); if (rf && window.ResizeObserver) new ResizeObserver(() => { if (!rf.hidden) stage.style.setProperty("--rel-top", Math.ceil(rf.offsetTop + rf.offsetHeight + 8) + "px"); }).observe(rf);   // les filtres peuvent passer sur deux lignes : la scène démarre toujours dessous
    const KEY = "sanix_live_acc", IDS = ["business-panel", "finance-panel", "whatsapp-panel", "performance-panel", "ops-panel", "bi-panel", "forecast-panel", "executive-panel"];
    let open = new Set(); try { open = new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch { /* aucune préférence */ }
    for (const id of IDS) { const el = document.getElementById(id); if (el) { el.classList.add("acc"); el.classList.toggle("collapsed", !open.has(id)); } }
    $(".col.right")?.addEventListener("click", (ev) => { const head = ev.target.closest(".panel-head,.acc>h2"); const card = head?.closest(".acc"); if (!card || ev.target.closest("a,button,select,input")) return;
      card.classList.toggle("collapsed"); const now = new Set(IDS.filter((id) => document.getElementById(id) && !document.getElementById(id).classList.contains("collapsed"))); try { localStorage.setItem(KEY, JSON.stringify([...now])); } catch { /* mémoire indisponible */ } });
  }
  setTimeout(() => $("#hint")?.classList.add("off"), 9000);
}

// ───────── Boucle principale ─────────
function tick() {
  const f = new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Abidjan", hour: "2-digit", minute: "2-digit", second: "2-digit" }); $("#clock").textContent = f.format(new Date());
  document.querySelectorAll("[data-start]").forEach((el) => { el.textContent = " · " + dur(Date.now() - Date.parse(el.dataset.start)); });
}
async function cycle() {
  try {
    await pull(); D.fails = 0; conn("ok", `En direct · ${new Date().toLocaleTimeString("fr-FR", { timeZone: "Africa/Abidjan" })}`);
    layout(); view3d?.update(); if (relationsMode) { renderRelationAgentOptions(); renderRelationProductOptions(); if (relationViewMode === "memory") await loadNeuralMemory(); relationsView?.update({ agents: D.agents, prospects: D.salesRows || [], activities: D.relationRows || [], tasks: D.memoryTasks?.length ? D.memoryTasks : (D.tasks || []), memories: D.memories || [], mode: relationViewMode, filters: relationFilters }); } renderKpis(); renderWorkflow(); renderMissions(); renderFeed(!D.first); renderWorkfloor(); if (!$("#wf-journal")?.hidden) renderJournal(); renderAlerts(); renderHealth(); renderBusiness(); renderFinance(); renderWhatsApp(); renderAgentPerformance(); renderOperationsDirector(); renderBusinessIntelligence(); renderPredictiveDirector(); renderExecutiveCommandCenter(); renderTicker(); renderDetail(); D.first = false;
  } catch (e) { D.fails++; conn("bad", D.fails > 1 ? "Reconnexion… (session ou réseau)" : "Rafraîchissement…"); if (D.fails > 2) askSession(); }
}
async function boot() {
  if (new URLSearchParams(location.search).has("kiosk")) document.body.classList.add("kiosk");
  const cfg = readConfig(); if (!cfg || !window.supabase) { gate("Configuration Supabase introuvable : ouvrez d'abord le Bureau SANIX AI."); return; }
  sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, storage: window.sessionStorage } });
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { gate("Session absente : ouvrez cette fenêtre depuis le Bureau SANIX AI (bouton « Salle de contrôle »)."); return; }
  $("#gate").hidden = true; $("#live").hidden = false; renderLegend(); resize(); new ResizeObserver(resize).observe(cv.parentElement);
  const execToggle = $("#exec-view-toggle");
  const setExecutiveView = (on) => {
    document.body.classList.toggle("exec-view", on);
    if (execToggle) { execToggle.setAttribute("aria-pressed", String(on)); execToggle.textContent = on ? "← Retour salle" : "▦ Pilotage DG"; execToggle.title = on ? "Revenir à la salle de contrôle" : "Ouvrir le tableau de pilotage du Directeur général"; }
    if (on) $("#executive-panel")?.scrollIntoView?.({behavior:"smooth",block:"start"});
  };
  execToggle?.addEventListener("click", () => setExecutiveView(!document.body.classList.contains("exec-view")));
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && document.body.classList.contains("exec-view")) setExecutiveView(false); });
  $("#fs").addEventListener("click", () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()));
  requestAnimationFrame(draw); tick(); setInterval(tick, 1000); askSession(); setInterval(askSession, 20 * 60000);
  await init3d(); initControls();
  window.__brain3d = () => memoryBrain3d;
  window.__jarvisApi = { D, sb, STATES, health, agentState, nameOf, agentById, OPENS, TASK_L, targetOf, get view() { return view3d; }, setFocus: (on) => { document.body.classList.toggle("focus", on); setTimeout(() => view3d?.resize(), 60); }, isFocus: () => document.body.classList.contains("focus"), fullscreen: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()), refresh: () => cycle() };
  initJarvis(window.__jarvisApi, $("#stage3d").parentElement);
  initSkillsPanel(sb);
  await cycle(); setInterval(() => cycle(), /[?&]fast/.test(location.search) ? 800 : 6000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) cycle(); });
}
if (/[?&]debug/.test(location.search)) window.__live = { D, nodes: () => nodes, cycle, get view3d() { return view3d; } };
boot();
