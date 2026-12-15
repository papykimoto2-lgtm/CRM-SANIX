/* Carnet d'entretien numérique — onglet « 📘 Carnet » de la Fiche de vie.
   - Plan d'entretien par véhicule : prochaine échéance (km ou date) de chaque opération, alerte retard / bientôt.
   - Historique : saisies du carnet + entretiens « faits » + interventions terminées (lecture seule).
   - Données dans v.carnet = { entries: [...], kmLog: [...] } (persisté avec le véhicule via saveData()).
   - Impression du carnet (PDF via la boîte d'impression du navigateur). */
(function () {
  'use strict';

  /* Opérations suivies : km = intervalle en km (0 = non suivi par km), mois = intervalle en mois (0 = non suivi par date). */
  var OPS = [
    { k: 'vidange',   l: 'Vidange moteur + filtre à huile', km: 10000,  mois: 6,  re: /vidange|huile/i },
    { k: 'filtre_air', l: 'Filtre à air',                    km: 20000,  mois: 12, re: /filtre.*air/i },
    { k: 'filtre_hab', l: "Filtre d'habitacle",              km: 15000,  mois: 12, re: /habitacle|filtre.*(pollen|clim)/i },
    { k: 'freins',    l: 'Plaquettes / disques de frein',    km: 30000,  mois: 24, re: /frein|plaquette|disque/i },
    { k: 'liq_frein', l: 'Liquide de frein',                 km: 0,      mois: 24, re: /liquide.*frein/i },
    { k: 'pneus',     l: 'Pneus (contrôle / permutation)',   km: 10000,  mois: 6,  re: /pneu|gomme|g[ée]om[ée]trie|[ée]quilibr/i },
    { k: 'courroie',  l: 'Courroie de distribution',         km: 100000, mois: 60, re: /courroie|distribution|cha[iî]ne/i },
    { k: 'batterie',  l: 'Batterie',                         km: 0,      mois: 48, re: /batterie/i },
    { k: 'clim',      l: 'Climatisation (contrôle / recharge)', km: 0,   mois: 12, re: /clim/i },
    { k: 'revision',  l: 'Révision générale',                km: 15000,  mois: 12, re: /r[ée]vision/i }
  ];
  /* L'ordre compte : « liquide de frein » doit être testé avant « frein ». */
  var MATCH_ORDER = ['liq_frein', 'filtre_air', 'filtre_hab', 'vidange', 'freins', 'pneus', 'courroie', 'batterie', 'clim', 'revision'];

  var _id = null; /* véhicule affiché */

  /* ── Utilitaires ───────────────────────────────────────── */
  function esc(s) { return s == null ? '' : String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function fd(d) { if (!d) return '—'; var p = String(d).slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : esc(d); }
  function fn(n) { return (Number(n) || 0).toLocaleString('fr-FR'); }
  function opOf(k) { for (var i = 0; i < OPS.length; i++) if (OPS[i].k === k) return OPS[i]; return null; }
  function veh(id) { return (DB.vehicles || []).filter(function (x) { return x.id == id; })[0]; }
  function addMonths(iso, m) { var p = String(iso).slice(0, 10).split('-'); if (p.length !== 3) return null; var d = new Date(+p[0], +p[1] - 1 + m, +p[2]); return isNaN(d) ? null : d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000); }
  function toastS(m, t) { if (typeof toast === 'function') toast(m, t || 'info'); }
  function persist() { try { if (typeof saveData === 'function') saveData(); } catch (e) { console.error('[Carnet] save', e); } }
  function carnet(v) { if (!v.carnet || typeof v.carnet !== 'object') v.carnet = {}; if (!Array.isArray(v.carnet.entries)) v.carnet.entries = []; if (!Array.isArray(v.carnet.kmLog)) v.carnet.kmLog = []; return v.carnet; }

  function guessOp(text) {
    var t = String(text || '');
    for (var i = 0; i < MATCH_ORDER.length; i++) { var o = opOf(MATCH_ORDER[i]); if (o && o.re.test(t)) return o.k; }
    return null;
  }

  /* ── Historique fusionné ───────────────────────────────── */
  function history(v) {
    var out = [], c = carnet(v);
    c.entries.forEach(function (e) { out.push({ src: 'carnet', id: e.id, op: e.op, date: e.date, km: e.km, detail: e.detail, montant: e.montant, tech: e.tech }); });
    (typeof DB_ENTRETIEN !== 'undefined' ? DB_ENTRETIEN : []).forEach(function (e) {
      if ((e.vehicle_id == v.id || e.vehicle === v.plaque) && (e.statut === 'fait' || e.statut === 'Fait')) {
        var op = guessOp(e.type); if (op) out.push({ src: 'entretien', id: e.id, op: op, date: e.date, km: Number(e.km) || 0, detail: e.type, montant: e.montant, tech: e.tech });
      }
    });
    (DB.interventions || []).forEach(function (o) {
      var fini = o.statut === 'Terminé' || o.statut === 'Termine' || o.statut === 'Cloture';
      if (fini && (o.vehicle_id == v.id || o.vehicleId == v.id || o.plaque === v.plaque)) {
        var op = guessOp(o.type || o.description); if (op) out.push({ src: 'or', id: o.id, op: op, date: String(o.date || o.dateOuverture || '').slice(0, 10), km: Number(o.km) || 0, detail: o.type || o.description, montant: o.montant || o.total, tech: o.tech || o.meca });
      }
    });
    out.sort(function (a, b) { return (b.date || '') > (a.date || '') ? 1 : (b.date || '') < (a.date || '') ? -1 : 0; });
    return out;
  }

  /* ── Plan d'entretien : échéances ──────────────────────── */
  function plan(v) {
    var h = history(v), cur = Number(v.km) || 0, t = today();
    return OPS.map(function (o) {
      var last = null;
      for (var i = 0; i < h.length; i++) if (h[i].op === o.k) { last = h[i]; break; } /* h trié du plus récent au plus ancien */
      var r = { op: o, last: last, dueKm: null, dueDate: null, resteKm: null, resteJ: null, statut: 'inconnu' };
      if (!last) return r;
      if (o.km > 0 && Number(last.km) > 0) { r.dueKm = Number(last.km) + o.km; r.resteKm = r.dueKm - cur; }
      if (o.mois > 0 && last.date) { r.dueDate = addMonths(last.date, o.mois); if (r.dueDate) r.resteJ = daysBetween(t, r.dueDate); }
      var retard = (r.resteKm != null && r.resteKm <= 0) || (r.resteJ != null && r.resteJ < 0);
      var bientot = (r.resteKm != null && r.resteKm <= 1000) || (r.resteJ != null && r.resteJ <= 30);
      r.statut = retard ? 'retard' : bientot ? 'bientot' : 'ok';
      return r;
    });
  }
  var ORD = { retard: 0, bientot: 1, inconnu: 2, ok: 3 };
  var SL = { retard: ['En retard', 'var(--red)', 'var(--red-soft)'], bientot: ['Bientôt', 'var(--yellow)', 'var(--yellow-soft)'], ok: ['À jour', 'var(--green)', 'var(--green-soft)'], inconnu: ['À renseigner', 'var(--text-dim)', 'var(--bg-base)'] };
  function badge(s) { var x = SL[s]; return '<span style="display:inline-block;font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:10px;color:' + x[1] + ';background:' + x[2] + ';border:1px solid ' + x[1] + '33">' + x[0] + '</span>'; }
  function reste(p) {
    var a = [];
    if (p.resteKm != null) a.push(p.resteKm <= 0 ? 'dépassé de ' + fn(-p.resteKm) + ' km' : fn(p.resteKm) + ' km');
    if (p.resteJ != null) a.push(p.resteJ < 0 ? 'dépassé de ' + (-p.resteJ) + ' j' : p.resteJ + ' j');
    return a.length ? a.join(' · ') : '—';
  }
  window.carnetAlertes = function (vehId) { var v = veh(vehId); if (!v) return 0; return plan(v).filter(function (p) { return p.statut === 'retard'; }).length; };

  /* ── Rendu de l'onglet ─────────────────────────────────── */
  function render() {
    var el = document.getElementById('fv-tab-carnet'); if (!el) return;
    var v = veh(_id); if (!v) { el.innerHTML = ''; return; }
    var p = plan(v).sort(function (a, b) { return ORD[a.statut] - ORD[b.statut]; });
    var nR = p.filter(function (x) { return x.statut === 'retard'; }).length, nB = p.filter(function (x) { return x.statut === 'bientot'; }).length;
    var h = '';
    h += '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px">'
      + '<div style="flex:1;min-width:200px"><div style="font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:var(--text-dim);font-weight:700">Kilométrage actuel</div>'
      + '<div style="font-size:22px;font-weight:800;font-family:var(--font-mono)">' + fn(v.km) + ' km</div></div>'
      + '<div style="display:flex;gap:6px;align-items:center"><input type="number" id="cn-km" min="0" max="2000000" step="1" placeholder="Nouveau km" class="form-control" style="width:130px">'
      + '<button class="btn btn-secondary btn-sm" onclick="carnetMajKm()">Mettre à jour</button></div></div>';
    h += '<div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">'
      + '<span style="font-size:12.5px;color:' + (nR ? 'var(--red)' : 'var(--green)') + ';font-weight:700">' + (nR ? '⚠ ' + nR + ' opération(s) en retard' : '✔ Aucun retard') + '</span>'
      + (nB ? '<span style="font-size:12.5px;color:var(--yellow);font-weight:700">· ' + nB + ' bientôt à prévoir</span>' : '') + '</div>';
    h += '<div style="overflow-x:auto"><table class="fv-table"><thead><tr><th>Opération</th><th>Dernière fois</th><th>Prochaine échéance</th><th>Reste</th><th>État</th></tr></thead><tbody>';
    p.forEach(function (x) {
      var last = x.last ? fd(x.last.date) + (x.last.km ? ' · ' + fn(x.last.km) + ' km' : '') : '—';
      var due = []; if (x.dueKm != null) due.push(fn(x.dueKm) + ' km'); if (x.dueDate) due.push(fd(x.dueDate));
      h += '<tr><td>' + esc(x.op.l) + '</td><td style="white-space:nowrap;color:var(--text-sub)">' + last + '</td><td style="white-space:nowrap">' + (due.join(' / ') || '—') + '</td><td style="white-space:nowrap;color:var(--text-sub)">' + reste(x) + '</td><td>' + badge(x.statut) + '</td></tr>';
    });
    h += '</tbody></table></div>';

    /* Formulaire de saisie */
    h += '<div style="margin-top:16px;border:1px solid var(--border);border-radius:8px;padding:12px 14px;background:var(--bg-base)">'
      + '<div style="font-weight:700;margin-bottom:8px">➕ Enregistrer un entretien effectué</div>'
      + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px">'
      + '<select id="cn-op" class="form-control">' + OPS.map(function (o) { return '<option value="' + o.k + '">' + esc(o.l) + '</option>'; }).join('') + '</select>'
      + '<input type="date" id="cn-date" class="form-control" max="' + today() + '" value="' + today() + '">'
      + '<input type="number" id="cn-ekm" class="form-control" min="0" max="2000000" step="1" placeholder="Km" value="' + (Number(v.km) || '') + '">'
      + '<input type="number" id="cn-mont" class="form-control" min="0" step="1" placeholder="Montant (F)">'
      + '<input type="text" id="cn-tech" class="form-control" maxlength="60" placeholder="Mécanicien">'
      + '<input type="text" id="cn-det" class="form-control" maxlength="200" placeholder="Détail (pièces, huile…)">'
      + '</div><div style="margin-top:8px"><button class="btn btn-primary btn-sm" onclick="carnetAjouter()">Enregistrer</button></div></div>';

    /* Historique */
    var hist = history(v);
    h += '<div style="margin-top:16px;font-weight:700;margin-bottom:6px">Historique d\'entretien (' + hist.length + ')</div>';
    if (!hist.length) h += '<div style="text-align:center;padding:20px;color:var(--text-dim)">Aucun entretien enregistré</div>';
    else {
      h += '<div style="overflow-x:auto"><table class="fv-table"><thead><tr><th>Date</th><th>Opération</th><th>Km</th><th>Détail</th><th>Montant</th><th>Source</th><th></th></tr></thead><tbody>';
      hist.forEach(function (e) {
        var o = opOf(e.op), src = e.src === 'carnet' ? 'Carnet' : e.src === 'or' ? 'Ordre de réparation' : 'Entretien';
        h += '<tr><td style="white-space:nowrap">' + fd(e.date) + '</td><td>' + esc(o ? o.l : e.op) + '</td><td>' + (e.km ? fn(e.km) : '—') + '</td><td>' + esc(e.detail || '') + (e.tech ? ' <span style="color:var(--text-dim)">· ' + esc(e.tech) + '</span>' : '') + '</td><td>' + (Number(e.montant) ? fn(e.montant) + ' F' : '—') + '</td><td style="color:var(--text-dim);font-size:11px">' + src + '</td><td>'
          + (e.src === 'carnet' ? '<button class="btn-icon" title="Supprimer" onclick="carnetSupprimer(\'' + esc(e.id) + '\')" style="color:var(--red)">🗑️</button>' : '') + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }
    h += '<div style="margin-top:14px"><button class="btn btn-secondary btn-sm" onclick="carnetImprimer()">🖨️ Imprimer le carnet</button></div>';
    el.innerHTML = h;
    refreshTab(v);
  }

  function refreshTab(v) {
    var b = document.querySelector('.fv-tab[data-tab="carnet"]'); if (!b) return;
    var n = plan(v).filter(function (x) { return x.statut === 'retard'; }).length;
    b.innerHTML = '📘 Carnet' + (n ? ' <span style="background:var(--red);color:#fff;border-radius:9px;padding:0 6px;font-size:10px;font-weight:700">' + n + '</span>' : '');
  }

  /* ── Actions ───────────────────────────────────────────── */
  window.carnetMajKm = function () {
    var v = veh(_id); if (!v) return;
    var n = parseInt((document.getElementById('cn-km') || {}).value, 10);
    if (!(n >= 0) || n > 2000000) { toastS('Kilométrage invalide', 'error'); return; }
    if (n < (Number(v.km) || 0)) { toastS('Le kilométrage ne peut pas diminuer', 'error'); return; }
    v.km = n; carnet(v).kmLog.push({ date: today(), km: n });
    persist(); if (typeof renderVehicles === 'function') try { renderVehicles(); } catch (e) { /* ignoré */ }
    render(); toastS('Kilométrage mis à jour ✔', 'success');
  };

  window.carnetAjouter = function () {
    var v = veh(_id); if (!v) return;
    var g = function (id) { return (document.getElementById(id) || {}).value || ''; };
    var op = g('cn-op'), date = g('cn-date'), km = parseInt(g('cn-ekm'), 10), mont = parseInt(g('cn-mont'), 10) || 0;
    if (!opOf(op)) { toastS('Opération invalide', 'error'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today()) { toastS('Date invalide (pas dans le futur)', 'error'); return; }
    if (!(km >= 0) || km > 2000000) { toastS('Kilométrage invalide', 'error'); return; }
    if (mont < 0) { toastS('Montant invalide', 'error'); return; }
    var c = carnet(v);
    c.entries.push({ id: 'CN-' + Date.now() + '-' + Math.floor(Math.random() * 1000), op: op, date: date, km: km, montant: mont, tech: g('cn-tech').trim().slice(0, 60), detail: g('cn-det').trim().slice(0, 200) });
    if (km > (Number(v.km) || 0)) { v.km = km; c.kmLog.push({ date: date, km: km }); }
    persist(); if (typeof renderVehicles === 'function') try { renderVehicles(); } catch (e) { /* ignoré */ }
    render(); toastS('Entretien enregistré dans le carnet ✔', 'success');
  };

  window.carnetSupprimer = function (id) {
    var v = veh(_id); if (!v) return;
    if (!confirm('Supprimer cette ligne du carnet ?')) return;
    var c = carnet(v); c.entries = c.entries.filter(function (e) { return e.id !== id; });
    persist(); render(); toastS('Ligne supprimée', 'success');
  };

  window.carnetImprimer = function () {
    var v = veh(_id); if (!v) return;
    var cli = (DB.clients || []).filter(function (c) { return c.id == v.client_id; })[0] || {};
    var p = plan(v), hist = history(v);
    var css = 'body{font:13px/1.45 Arial,sans-serif;color:#111;margin:24px}h1{font-size:20px;margin:0}h2{font-size:14px;margin:18px 0 6px;border-bottom:2px solid #f97316;padding-bottom:3px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #bbb;padding:4px 6px;text-align:left}th{background:#f3f3f3}.r{color:#b91c1c;font-weight:700}.b{color:#b45309;font-weight:700}.o{color:#15803d}.m{color:#555;font-size:11px}';
    var w = window.open('', '_blank'); if (!w) { toastS('Autorisez les fenêtres pop-up pour imprimer', 'error'); return; }
    var rows = p.map(function (x) {
      var due = []; if (x.dueKm != null) due.push(fn(x.dueKm) + ' km'); if (x.dueDate) due.push(fd(x.dueDate));
      var c = x.statut === 'retard' ? 'r' : x.statut === 'bientot' ? 'b' : x.statut === 'ok' ? 'o' : 'm';
      return '<tr><td>' + esc(x.op.l) + '</td><td>' + (x.last ? fd(x.last.date) + (x.last.km ? ' · ' + fn(x.last.km) + ' km' : '') : '—') + '</td><td>' + (due.join(' / ') || '—') + '</td><td class="' + c + '">' + SL[x.statut][0] + '</td></tr>';
    }).join('');
    var hrows = hist.map(function (e) { var o = opOf(e.op); return '<tr><td>' + fd(e.date) + '</td><td>' + esc(o ? o.l : e.op) + '</td><td>' + (e.km ? fn(e.km) : '—') + '</td><td>' + esc(e.detail || '') + '</td><td>' + (Number(e.montant) ? fn(e.montant) + ' F' : '—') + '</td></tr>'; }).join('') || '<tr><td colspan="5">Aucun entretien enregistré</td></tr>';
    w.document.write('<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Carnet d\'entretien — ' + esc(v.plaque) + '</title><style>' + css + '</style></head><body>'
      + '<h1>Carnet d\'entretien</h1><div class="m">Édité le ' + fd(today()) + '</div>'
      + '<h2>Véhicule</h2><div><b>' + esc(v.plaque) + '</b> — ' + esc(v.marque) + ' ' + esc(v.modele || '') + (v.annee ? ' (' + esc(v.annee) + ')' : '') + (v.carbu ? ' · ' + esc(v.carbu) : '') + '<br>Propriétaire : ' + esc(cli.nom || '—') + ' · Kilométrage : <b>' + fn(v.km) + ' km</b></div>'
      + '<h2>Plan d\'entretien</h2><table><thead><tr><th>Opération</th><th>Dernière fois</th><th>Prochaine échéance</th><th>État</th></tr></thead><tbody>' + rows + '</tbody></table>'
      + '<h2>Historique</h2><table><thead><tr><th>Date</th><th>Opération</th><th>Km</th><th>Détail</th><th>Montant</th></tr></thead><tbody>' + hrows + '</tbody></table>'
      + '</body></html>');
    w.document.close(); w.focus(); setTimeout(function () { try { w.print(); } catch (e) { /* ignoré */ } }, 300);
  };

  /* ── Branchement sur la Fiche de vie ───────────────────── */
  function hook() {
    if (typeof window.openFicheVie !== 'function' || typeof window.switchFvTab !== 'function') return false;
    var oOpen = window.openFicheVie, oSwitch = window.switchFvTab;
    window.openFicheVie = function (vehId) { _id = vehId; oOpen.apply(this, arguments); var v = veh(vehId); if (v) { try { render(); } catch (e) { console.error('[Carnet]', e); } } };
    window.switchFvTab = function (tab) {
      oSwitch.apply(this, arguments);
      var el = document.getElementById('fv-tab-carnet'); if (el) el.style.display = (tab === 'carnet' ? '' : 'none');
    };
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 40) clearInterval(t); }, 250); }
})();
