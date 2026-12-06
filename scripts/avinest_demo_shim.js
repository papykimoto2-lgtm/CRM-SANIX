/* Démo AviNest Pro : faux client Supabase 100 % local (aucun réseau).
   Les données vivent dans le navigateur du prospect (localStorage), donc isolées d'un prospect à l'autre.
   Injecté avant l'application par scripts/build_demo_avinest.js. */
(function () {
  "use strict";
  var KEY = "avi_demo_db_v1", SESS = "avi_demo_session", ORG = "demo", USER = "demo", PWD = "Demo@Avi2026";
  var ME = { id: "demo-user-0001", email: USER + "@avinest.local" };
  try { localStorage.setItem("sanixavi_supabase_config", JSON.stringify({ url: "https://demo.invalid", key: "demo", org: ORG })); localStorage.setItem("sanixavi_last_email", USER); localStorage.setItem("prodGuideShown", "1"); } catch (e) {}

  var db = null;
  function load() { if (db) return db; try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) {} if (!db || !db.rows) { db = { next: 1, rows: [] }; seed(); save(); } return db; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} }
  function add(store, data) { var r = { id: db.next++, store: store, org_id: ORG, data: data, version: 1, deleted_at: null, updated_at: new Date().toISOString() }; db.rows.push(r); return r; }

  /* ── Données fictives (relatives à aujourd'hui) ── */
  function day(n) { var d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
  function seed() {
    add("app_settings", { key: "exploitation", nomExploitation: "Ferme Avicole Démo", slogan: "Données fictives de démonstration", adresse: "Zone agricole, Abidjan", ville: "Abidjan", pays: "Côte d'Ivoire", telephone: "0700000000", email: "", responsable: "Démo Responsable", devise: "FCFA", tvaApplicable: true, tauxTva: 18 });
    var lay = add("flocks", { nom: "Pondeuses Bâtiment A", type: "layer", breed: "Isa Brown", startDate: day(-150), initialStock: 1200, costPerChick: 850 }).id;
    var brl = add("flocks", { nom: "Chair Bande 1", type: "broiler", breed: "Ross 308", startDate: day(-24), initialStock: 500, costPerChick: 600 }).id;
    for (var i = -21; i <= 0; i++) {
      var lj = 1200 - Math.round((i + 21) * 0.4);
      add("egg_prod", { flockId: lay, date: day(i), eggCount: Math.round(lj * (0.88 + ((i * 7) % 5) / 200)), eggsBroken: 6 + (i % 4 + 4) % 4, mortality: 0 });
      add("feeding", { flockId: lay, date: day(i), quantityKg: Math.round(lj * 0.115), feedType: "Aliment" });
      add("feeding", { flockId: brl, date: day(i), quantityKg: Math.round(500 * (0.07 + (i + 21) * 0.003)), feedType: "Aliment" });
      if (i % 3 === 0) { add("mortalite", { flockId: lay, date: day(i), nbMorts: 1 + ((i + 21) % 2), cause: "inconnu", observations: "" }); add("mortalite", { flockId: brl, date: day(i), nbMorts: 2 + ((i + 21) % 3), cause: "stress thermique", observations: "" }); }
      if (i % 7 === 0) add("growth_prod", { flockId: brl, date: day(i), avgWeight: Math.round(0.9 + (i + 21) * 0.075 * 100) / 100, mortality: 0 });
    }
    var dA = add("depots", { nom: "Magasin aliments", type: "aliment", responsable: "Démo Magasinier", localisation: "Bâtiment central", capacite: 20000, description: "" }).id;
    var dB = add("depots", { nom: "Magasin pharmacie vétérinaire", type: "general", responsable: "Démo Magasinier", localisation: "Bâtiment central", capacite: 5000, description: "" }).id;
    var P = {};
    [["mais", "Maïs grain", "aliment", dA, "kg", 220, 500], ["soja", "Tourteau de soja", "aliment", dA, "kg", 420, 500], ["ponte", "Aliment ponte", "aliment", dA, "kg", 380, 1500], ["vacc", "Vaccin Newcastle", "pharmacie", dB, "dose", 12, 1000]]
      .forEach(function (x) { P[x[0]] = add("produits", { nom: x[1], categorie: x[2], stade: "matiere_premiere", depotAffecteId: x[3], unite: x[4], prix: x[5], seuil: x[6], description: "" }).id; });
    [["mais", dA, 3000, -12], ["soja", dA, 650, -12], ["ponte", dA, 4200, -9], ["vacc", dB, 1800, -9]].forEach(function (m, i) {
      var pr = db.rows.filter(function (r) { return r.id === P[m[0]]; })[0].data;
      add("stock_mvts", { type: "entree", produitId: P[m[0]], depotSrcId: null, depotDestId: m[1], quantite: m[2], unite: pr.unite, prixUnit: pr.prix, ref: "AUTO", motif: "Réception fournisseur (démo)", date: day(m[3]), cadre: "manuel", cadreLabel: "Saisie manuelle", piece: "DEMO-" + (i + 1), auteurId: ME.id, auteur: "Démonstration", ts: Date.now() + i });
    });
    add("stock_mvts", { type: "sortie", produitId: P.ponte, depotSrcId: dA, depotDestId: null, quantite: 3100, unite: "kg", prixUnit: 380, ref: "AUTO", motif: "Distribution lots (démo)", date: day(-1), cadre: "manuel", cadreLabel: "Saisie manuelle", piece: "DEMO-5", auteurId: ME.id, auteur: "Démonstration", ts: Date.now() + 9 });
    add("stock_mvts", { type: "sortie", produitId: P.mais, depotSrcId: dA, depotDestId: null, quantite: 2400, unite: "kg", prixUnit: 220, ref: "AUTO", motif: "Fabrication aliment (démo)", date: day(-2), cadre: "manuel", cadreLabel: "Saisie manuelle", piece: "DEMO-6", auteurId: ME.id, auteur: "Démonstration", ts: Date.now() + 10 });
    [["Supermarché Étoile", "grossiste", "M. Koffi", "0700000101", "Abidjan", "credit15"], ["Restaurant Le Palmier", "resto", "Mme Awa", "0700000102", "Abidjan", "credit7"], ["Hôtel Lagune Démo", "hotel", "M. Yao", "0700000103", "Cocody", "credit30"], ["Boutique Fatou", "detail", "Fatou", "0700000104", "Yopougon", "comptant"]]
      .forEach(function (c) { add("clients", { nom: c[0], type: c[1], contact: c[2], tel: c[3], email: "", ville: c[4], ncc: "", paie: c[5], credit: 0, adresse: "", notes: "Client fictif" }); });
  }

  /* ── Requêtes (sous-ensemble de postgrest-js utilisé par l'application) ── */
  function Q(t) { this.t = t; this.f = []; this.op = "select"; this.ord = null; this.rg = null; this.lim = null; this.ret = false; this.one = null; this.opts = {}; }
  Q.prototype.select = function (c, o) { if (this.op === "select") { this.cols = c; this.opts = o || {}; } else { this.ret = true; this.cols = c; } return this; };
  Q.prototype.insert = function (p) { this.op = "insert"; this.p = p; return this; };
  Q.prototype.update = function (p) { this.op = "update"; this.p = p; return this; };
  Q.prototype.delete = function () { this.op = "delete"; return this; };
  [["eq", function (a, b) { return a === b; }], ["neq", function (a, b) { return a !== b; }], ["gt", function (a, b) { return a > b; }], ["gte", function (a, b) { return a >= b; }], ["lt", function (a, b) { return a < b; }], ["lte", function (a, b) { return a <= b; }]]
    .forEach(function (x) { Q.prototype[x[0]] = function (c, v) { this.f.push(function (r) { return x[1](r[c], v); }); return this; }; });
  Q.prototype.is = function (c, v) { this.f.push(function (r) { return v === null ? r[c] == null : r[c] === v; }); return this; };
  Q.prototype.in = function (c, a) { this.f.push(function (r) { return a.indexOf(r[c]) >= 0; }); return this; };
  Q.prototype.order = function (c, o) { this.ord = [c, !o || o.ascending !== false]; return this; };
  Q.prototype.range = function (a, b) { this.rg = [a, b]; return this; };
  Q.prototype.limit = function (n) { this.lim = n; return this; };
  Q.prototype.single = function () { this.one = "single"; return this; };
  Q.prototype.maybeSingle = function () { this.one = "maybe"; return this; };
  Q.prototype.then = function (ok, ko) { var s = this; return new Promise(function (res) { res(s.run()); }).then(ok, ko); };
  function pick(r, cols) { if (!cols || cols === "*") return JSON.parse(JSON.stringify(r)); var o = {}; cols.split(",").forEach(function (c) { c = c.trim(); if (c) o[c] = r[c] === undefined ? null : JSON.parse(JSON.stringify(r[c])); }); return o; }
  Q.prototype.run = function () {
    var d = load(), self = this, rows;
    if (this.t === "avico_members") {
      rows = [{ user_id: ME.id, org_id: ORG, role: "admin", nom: "Démonstration", email: ME.email, actif: true }].filter(function (r) { return self.f.every(function (fn) { return fn(r); }); });
      return fin(self, rows.map(function (r) { return pick(r, self.cols); }), rows.length);
    }
    if (this.t !== "avico_records") return { data: null, error: { message: "table indisponible en démonstration" } };
    var match = function (r) { return self.f.every(function (fn) { return fn(r); }); };
    if (this.op === "insert") { var n = add(this.p.store, this.p.data); save(); return fin(self, [pick(n, this.cols || "id,version")], 1); }
    if (this.op === "update") { var up = []; d.rows.forEach(function (r) { if (match(r)) { if (self.p.data !== undefined) r.data = self.p.data; if (self.p.deleted_at !== undefined) r.deleted_at = self.p.deleted_at; r.version++; r.updated_at = new Date().toISOString(); up.push(r); } }); save(); return self.ret ? fin(self, up.map(function (r) { return pick(r, self.cols); }), up.length) : { data: null, error: null }; }
    if (this.op === "delete") { d.rows = d.rows.filter(function (r) { return !match(r); }); save(); return { data: null, error: null }; }
    rows = d.rows.filter(match);
    var total = rows.length;
    if (this.ord) { var c = this.ord[0], asc = this.ord[1]; rows = rows.slice().sort(function (a, b) { return (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1); }); }
    if (this.rg) rows = rows.slice(this.rg[0], this.rg[1] + 1); else if (this.lim != null) rows = rows.slice(0, this.lim);
    if (this.opts.head) return { data: null, error: null, count: total };
    return fin(self, rows.map(function (r) { return pick(r, self.cols); }), total);
  };
  function fin(q, data, total) {
    var out = { error: null, count: q.opts && q.opts.count ? total : null };
    if (q.one === "single") { if (!data.length) return { data: null, error: { message: "Aucune ligne" } }; out.data = data[0]; }
    else if (q.one === "maybe") out.data = data[0] || null; else out.data = data;
    return out;
  }

  /* ── Authentification locale ── */
  function sess() { try { return JSON.parse(localStorage.getItem(SESS)); } catch (e) { return null; } }
  var client = {
    from: function (t) { return new Q(t); },
    rpc: function () { return Promise.resolve({ data: null, error: { message: "Indisponible en démonstration" } }); },
    channel: function () { var c = { on: function () { return c; }, subscribe: function (cb) { setTimeout(function () { if (cb) cb("SUBSCRIBED"); }, 0); return c; }, track: function () { return Promise.resolve(); }, untrack: function () { return Promise.resolve(); }, presenceState: function () { return {}; }, unsubscribe: function () { return Promise.resolve(); } }; return c; },
    removeChannel: function () { return Promise.resolve(); },
    auth: {
      signInWithPassword: function (c) {
        if (String(c.email).toLowerCase() === ME.email && c.password === PWD) { var s = { user: ME, access_token: "demo" }; try { localStorage.setItem(SESS, JSON.stringify(s)); } catch (e) {} return Promise.resolve({ data: { session: s, user: ME }, error: null }); }
        return Promise.resolve({ data: { session: null, user: null }, error: { message: "Invalid login credentials" } });
      },
      getSession: function () { return Promise.resolve({ data: { session: sess() }, error: null }); },
      getUser: function () { var s = sess(); return Promise.resolve({ data: { user: s ? s.user : null }, error: null }); },
      signOut: function () { try { localStorage.removeItem(SESS); } catch (e) {} return Promise.resolve({ error: null }); },
      updateUser: function () { return Promise.resolve({ data: { user: ME }, error: null }); },
      onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () {} } } }; }
    }
  };
  window.supabase = { createClient: function () { return client; } };

  /* Bandeau d'aide sur l'écran de connexion */
  document.addEventListener("DOMContentLoaded", function () {
    var ls = document.getElementById("loginScreen"); if (!ls) return;
    var b = document.createElement("div");
    b.style.cssText = "position:fixed;left:0;right:0;bottom:0;background:#fff8e1;color:#5d4037;font:13px/1.4 system-ui,sans-serif;padding:10px 14px;text-align:center;z-index:99999;border-top:1px solid #ffe082";
    b.innerHTML = "Démonstration : identifiant <b>" + USER + "</b> · mot de passe <b>" + PWD + "</b>. Données fictives, enregistrées uniquement sur cet appareil.";
    document.body.appendChild(b);
    var o = document.getElementById("loginEmail"); if (o && !o.value) o.value = USER;
  });
})();
