// SANIX AI · Skills catalogue overlay — lecture seule, données Supabase réelles.
const $ = (s, root = document) => root.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const CATEGORIES = ["intelligence","developpement","prospection","commercial","marketing","finance","juridique","gestion","data","communication","strategie","apprentissage","transversal"];
const LABELS = { intelligence:"Intelligence",developpement:"Développement",prospection:"Prospection",commercial:"Commercial",marketing:"Marketing",finance:"Finance",juridique:"Juridique",gestion:"Gestion",data:"Data",communication:"Communication",strategie:"Stratégie",apprentissage:"Apprentissage",transversal:"Transversal" };
export function initSkillsPanel(sb) {
  const panel = $("#skills-panel"), toggle = $("#skills-toggle"), list = $("#skills-list"), detail = $("#skills-detail");
  if (!panel || !toggle || !list || !detail) return;
  let skills = [], links = [], agents = [], evaluations = [], evaluationAvailable = false, selected = "", loaded = false, category = "", query = "";
  const close = () => { panel.hidden = true; toggle.setAttribute("aria-expanded","false"); };
  const open = async () => { panel.hidden = false; toggle.setAttribute("aria-expanded","true"); if (!loaded) await load(); loadProposals(); $("#skills-search")?.focus(); };
  // Revue des propositions : lecture par RPC direction ; décision par l'action serveur skill_review (examinateur = utilisateur authentifié).
  let proposals = [], reviewOpen = false;
  const reviewEl = $("#skills-review"), bodyEl = $("#skills-body"), reviewBtn = $("#skills-review-toggle");
  async function loadProposals() {
    const r = await sb.rpc("ai_skill_proposals_list");
    proposals = r.error ? [] : (r.data || []);
    const n = proposals.filter(p => p.statut === "soumise" || p.statut === "en_test").length;
    const c = $("#skills-review-count"); if (c) c.textContent = String(n);
    if (reviewOpen) renderReview(r.error ? "Lecture des propositions refusée (droits direction requis)." : "");
  }
  const lst = (v) => Array.isArray(v) && v.length ? "<ul>" + v.map(x => "<li>" + esc(typeof x === "string" ? x : JSON.stringify(x)) + "</li>").join("") + "</ul>" : '<p class="sk-muted">Non renseigné.</p>';
  function renderReview(error) {
    if (!reviewEl) return;
    const STATUT = { soumise: "En attente", en_test: "En test", approuvee: "Approuvée", refusee: "Refusée" };
    reviewEl.innerHTML = (error ? '<p class="sk-empty">' + esc(error) + "</p>" : "") + (proposals.length ? proposals.map(p => {
      const pending = p.statut === "soumise" || p.statut === "en_test";
      return '<article class="sk-card ' + (pending ? "" : "done") + '" data-proposal="' + esc(p.id) + '"><span class="sk-kicker">' + esc(LABELS[p.categorie] || "Transversal") + " · " + esc(STATUT[p.statut] || p.statut) + " · proposée par " + esc(p.agent_nom || "—") + "</span><h3>" + esc(p.nom) + " <small>" + esc(p.code) + "</small></h3>" +
        "<p>" + esc(p.description) + "</p><p><b>Motif :</b> " + esc(p.motif) + "</p>" +
        "<details><summary>MÉTHODE</summary><p>" + esc(p.contenu).replace(/\n/g, "<br>") + "</p></details>" +
        "<details><summary>CAS D’USAGE · TESTS · CONDITIONS</summary><b>Cas d’usage</b>" + lst(p.cas_usage) + "<b>Tests proposés</b>" + lst(p.tests_proposes) + "<b>Conditions d’utilisation</b>" + lst(p.conditions_usage) + "</details>" +
        (pending ? '<textarea placeholder="Commentaire de décision (facultatif)" aria-label="Commentaire de décision"></textarea><div class="sk-actions"><button type="button" class="btn" data-decision="approuver">Approuver et publier</button><button type="button" class="btn" data-decision="refuser">Refuser</button></div><div class="sk-status" aria-live="polite"></div>'
          : "<p class=\"sk-muted\">" + esc(p.examine_par ? "Décision de " + p.examine_par : "") + (p.commentaire_validation ? " · " + esc(p.commentaire_validation) : "") + "</p>") + "</article>";
    }).join("") : '<p class="sk-empty">Aucune proposition de compétence.</p>');
    reviewEl.querySelectorAll("[data-decision]").forEach(b => b.addEventListener("click", async () => {
      const card = b.closest("[data-proposal]"), status = card.querySelector(".sk-status"), decision = b.dataset.decision;
      if (decision === "approuver" && !confirm("Publier cette compétence dans le catalogue ? Elle sera immédiatement utilisable par les agents auxquels elle est affectée.")) return;
      card.querySelectorAll("button").forEach(x => x.disabled = true); status.textContent = "Décision en cours…";
      const { data, error } = await sb.functions.invoke("ai-company", { body: { action: "skill_review", proposal_id: card.dataset.proposal, decision, commentaire: card.querySelector("textarea").value.trim().slice(0, 1000) } });
      if (error || data?.error) { status.textContent = String(data?.error || error?.message || "Décision refusée").slice(0, 220); card.querySelectorAll("button").forEach(x => x.disabled = false); return; }
      loaded = false; await load(); await loadProposals();
    }));
  }
  reviewBtn?.addEventListener("click", async () => {
    reviewOpen = !reviewOpen; reviewBtn.setAttribute("aria-expanded", String(reviewOpen));
    if (reviewEl) reviewEl.hidden = !reviewOpen; if (bodyEl) bodyEl.hidden = reviewOpen;
    if (reviewOpen) { await loadProposals(); renderReview(); }
  });
  async function load() {
    list.innerHTML = '<p class="sk-empty">Lecture du catalogue…</p>';
    const [s,a,k,e] = await Promise.all([
      sb.from("ai_skills").select("*").order("nom"),
      sb.from("ai_agents").select("id,code,nom,etat").neq("etat","archive"),
      sb.from("ai_agent_skills").select("agent_id,skill_code,ordre").order("ordre"),
      sb.from("ai_skill_evaluations").select("skill_code,agent_id,resultat,score,latence_ms,cout_usd,created_at").gte("created_at", new Date(Date.now()-90*864e5).toISOString()).order("created_at", { ascending: false }).limit(2000)
    ]);
    if (s.error || a.error || k.error) {
      list.innerHTML = '<p class="sk-empty">Catalogue indisponible. Vérifiez les droits de lecture de la direction.</p>';
      detail.innerHTML = '<p class="sk-empty">Les données n’ont pas pu être chargées.</p>';
      return;
    }
    skills = s.data || []; agents = a.data || []; links = k.data || []; evaluationAvailable = Array.isArray(e?.data); evaluations = e?.data || []; loaded = true;
    $("#skills-total").textContent = String(skills.length);
    $("#skills-assigned").textContent = String(links.length);
    $("#skills-agents").textContent = String(agents.length);
    const cats = [...new Set(skills.map(x=>x.categorie || "transversal"))];
    $("#skills-categories").textContent = String(cats.length);
    $("#skills-evaluations").textContent = evaluationAvailable ? String(evaluations.length) : "—";
    const sel = $("#skills-category");
    sel.innerHTML = '<option value="">Toutes les familles</option>' + CATEGORIES.filter(c=>cats.includes(c)).map(c=>'<option value="'+c+'">'+LABELS[c]+'</option>').join("");
    render();
  }
  function render() {
    const filtered = skills.filter(s => (!category || (s.categorie || "transversal") === category) &&
      (!query || [s.nom,s.description,s.code,s.contenu,s.categorie].join(" ").toLocaleLowerCase("fr").includes(query)));
    list.innerHTML = filtered.length ? filtered.map(s => {
      const n = links.filter(x=>x.skill_code===s.code).length;
      return '<button type="button" class="sk-item '+(selected===s.code?'active':'')+'" data-skill="'+esc(s.code)+'"><span class="sk-item-top"><b>'+esc(s.nom)+'</b><small>'+esc(LABELS[s.categorie] || "Transversal")+'</small></span><span class="sk-item-meta">'+esc(s.code)+' · v'+esc(s.version || 1)+' · '+n+' agent(s)</span></button>';
    }).join("") : '<p class="sk-empty">Aucune compétence ne correspond à cette recherche.</p>';
    list.querySelectorAll("[data-skill]").forEach(b=>b.addEventListener("click",()=>{selected=b.dataset.skill;render();renderDetail();}));
    if (!selected || !filtered.some(s=>s.code===selected)) selected = filtered[0]?.code || "";
    renderDetail();
  }
  function renderDetail() {
    const s = skills.find(x=>x.code===selected);
    if (!s) { detail.innerHTML='<p class="sk-empty">Sélectionnez une compétence pour consulter sa méthode.</p>'; return; }
    const assigned = links.filter(x=>x.skill_code===s.code).sort((a,b)=>a.ordre-b.ordre).map(x=>agents.find(a=>a.id===x.agent_id)).filter(Boolean);
    const scored = evaluations.filter(x=>x.skill_code===s.code && Number.isFinite(Number(x.score)));
    const mean = scored.length ? Math.round(scored.reduce((sum,x)=>sum+Number(x.score),0)/scored.length) : null;
    const success = evaluations.filter(x=>x.skill_code===s.code && x.resultat==="reussi").length;
    const own = evaluations.filter(x=>x.skill_code===s.code && x.resultat!=="non_applicable");
    const avg = (k) => { const v = own.map(x=>Number(x[k])).filter(Number.isFinite); return v.length ? v.reduce((t,x)=>t+x,0)/v.length : null; };
    const lat = avg("latence_ms"), cost = avg("cout_usd");
    const perf = (own.length ? ' · réussite '+Math.round(100*success/own.length)+' %' : '') + (lat!==null ? ' · '+(lat/1000).toFixed(1)+' s' : '') + (cost!==null ? ' · '+cost.toFixed(3)+' $/éval.' : '');
    const jsonList = (v) => Array.isArray(v) && v.length ? '<ul>'+v.map(x=>'<li>'+esc(typeof x==="string"?x:(x.nom || JSON.stringify(x)))+'</li>').join("")+'</ul>' : '<p class="sk-muted">Non renseigné dans cette fiche.</p>';
    detail.innerHTML = '<div class="sk-detail-head"><div><span class="sk-kicker">'+esc(LABELS[s.categorie] || "Transversal")+' · '+esc(s.niveau || "intermediaire")+'</span><h3>'+esc(s.nom)+'</h3><p>'+esc(s.description)+'</p></div><span class="sk-version">v'+esc(s.version || 1)+'</span></div>'+
      '<div class="sk-evaluation"><b>ÉVALUATION RÉELLE · 90 DERNIERS JOURS</b><span>'+(scored.length ? mean+'/100 · '+scored.length+' évaluation(s) · '+success+' réussite(s)'+perf : (evaluationAvailable ? 'Aucune évaluation enregistrée' : 'Mesures protégées · accès direction requis'))+'</span></div>'+
      '<div class="sk-method"><b>MÉTHODE OPÉRATIONNELLE</b><p>'+esc(s.contenu || "Aucune méthode renseignée.").replace(/\n/g,"<br>")+'</p></div>'+
      '<div class="sk-detail-grid"><section><b>ENTRÉES</b>'+jsonList(s.entrees)+'</section><section><b>RÉSULTATS</b>'+jsonList(s.sorties)+'</section><section><b>CRITÈRES QUALITÉ</b>'+jsonList(s.criteres_qualite)+'</section><section><b>TESTS</b>'+jsonList(s.tests_acceptation)+'</section><section><b>CONDITIONS D’UTILISATION</b>'+jsonList(s.conditions_usage)+'</section></div>'+
      '<section class="sk-agents"><b>AGENTS DOTÉS DE CETTE COMPÉTENCE · '+assigned.length+'</b><div>'+(assigned.length?assigned.map(a=>'<span>'+esc(a.nom)+' <small>'+esc(a.code)+'</small></span>').join(""):'<p class="sk-muted">Aucun agent affecté.</p>')+'</div></section>';
  }
  toggle.addEventListener("click",()=>panel.hidden?open():close());
  $("#skills-close")?.addEventListener("click",close);
  $("#skills-search")?.addEventListener("input",e=>{query=e.target.value.trim().toLocaleLowerCase("fr");render();});
  $("#skills-category")?.addEventListener("change",e=>{category=e.target.value;render();});
  panel.addEventListener("click",e=>{if(e.target===panel)close();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!panel.hidden)close();});
}
