// Agenda (créneaux, événement idempotent) et CinetPay (lien, vérification, écart) : node agenda_paiement_node_test.cjs <agenda.cjs> <cinetpay.cjs>
const assert = require("assert"); const A = require(process.argv[2]), C = require(process.argv[3]);

// ── Agenda : créneaux libres (heures ouvrées, hors occupé, hors week-end)
const occupe = [{ start: "2026-12-07T09:00:00Z", end: "2026-12-07T10:30:00Z" }];   // lundi 7 déc. 2026
const cr = A.calculerCreneaux(occupe, "2026-12-05T10:00:00Z" /* samedi */, "2026-12-08T00:00:00Z", 60);
assert(cr.length > 0 && cr[0].debut === "2026-12-07T08:00:00.000Z", "le premier créneau est lundi 8 h : " + JSON.stringify(cr[0]));
assert(!cr.some((c) => c.debut === "2026-12-07T09:00:00.000Z" || c.debut === "2026-12-07T10:00:00.000Z"), "aucun créneau ne chevauche l'occupé");
assert(cr.some((c) => c.debut === "2026-12-07T11:00:00.000Z"), "créneau libre dès la fin de l'occupé (11 h)");
assert(cr.every((c) => !c.debut.startsWith("2026-12-05") && !c.debut.startsWith("2026-12-06")), "pas de week-end");
assert(cr.every((c) => { const h = new Date(c.debut).getUTCHours(); return h >= 8 && h < 18; }), "heures ouvrées uniquement");
assert.strictEqual(A.calculerCreneaux([], "2026-12-07T00:00:00Z", "2026-12-14T00:00:00Z", 30, { max: 3 }).length, 3, "plafond de créneaux");

// ── Agenda : événement (identifiant déterministe = idempotence), droits, erreurs
const d = { id: "3f2b8c1e-9a4d-4b7e-8c21-0a1b2c3d4e5f", titre: "Démo SANIX Garage", debut: "2026-12-08T10:00:00Z", fin: "2026-12-08T11:00:00Z", description: "Présentation", invite_email: "client@garage.ci" };
const ev = A.corpsEvenement(d); assert.strictEqual(ev.id, A.idEvenement(d.id)); assert(/^sx[0-9a-f]+$/.test(ev.id), "identifiant hexadécimal accepté par Google");
assert.strictEqual(ev.start.timeZone, "Africa/Abidjan"); assert.deepStrictEqual(ev.attendees, [{ email: "client@garage.ci" }]); assert(ev.description.includes("confirmation de la direction"));
assert(!("attendees" in A.corpsEvenement({ ...d, invite_email: null })), "sans invité : pas de participants");
assert(A.agendaAutorise(A.SCOPES_AGENDA + " x") && !A.agendaAutorise("gmail.send"), "droits Agenda détectés");
(async () => {
  let appels = []; const f = (code, body) => async (u, i) => { appels.push([u, i]); return { ok: code < 400, status: code, json: async () => body }; };
  const ok = await A.creerEvenement(f(200, { id: "abc", htmlLink: "https://calendar.google.com/x" }), "tok", d);
  assert.deepStrictEqual([ok.id, ok.deja, ok.lien], ["abc", false, "https://calendar.google.com/x"]); assert(appels[0][0].includes("sendUpdates=all") && appels[0][1].headers.Authorization === "Bearer tok");
  const dup = await A.creerEvenement(f(409, {}), "tok", d); assert.strictEqual(dup.deja, true, "409 = déjà créé : pas de doublon");
  await assert.rejects(A.creerEvenement(f(403, {}), "tok", d), /reconnectez Google/); await assert.rejects(A.creerEvenement(f(500, {}), "tok", d), /indisponible|refusée/);
  const libres = await A.creneauxLibres(f(200, { calendars: { primary: { busy: [] } } }), "tok", { jours: 7, dureeMin: 60, maintenant: new Date("2026-12-07T06:00:00Z") });
  assert(libres.length > 0 && libres.length <= 12, "créneaux libres via freeBusy");
  await assert.rejects(A.creneauxLibres(f(403, {}), "tok", { jours: 7, dureeMin: 60, maintenant: new Date() }), /reconnectez Google/);

  // ── CinetPay : montants, transaction, corps d'initialisation, lien, vérification
  assert(C.montantValide(5000) && C.montantValide(100) && C.montantValide(5000000), "montants valides");
  for (const m of [99, 101, 5000005, 1500.5, "5000", NaN, -500, 0]) assert(!C.montantValide(m), "montant refusé : " + m);
  const tx = C.nouvelleTransaction(1796000000000, () => 0.5); assert(C.TX_RE.test(tx), "transaction conforme : " + tx);
  const cfg = { apikey: "K", siteId: "S", notifyUrl: "https://x.supabase.co/functions/v1/ai-connectors", returnUrl: "https://crm-sanix.vercel.app/" };
  const corps = C.corpsInitialisation(cfg, { transaction_id: tx, montant: 25000, objet: "Licence <script>alert(1)</script> Garage Pro" });
  assert.strictEqual(corps.currency, "XOF"); assert.strictEqual(corps.amount, 25000); assert(!/[<>]/.test(corps.description), "description nettoyée");
  assert.throws(() => C.corpsInitialisation(cfg, { transaction_id: "bad id", montant: 5000, objet: "x" }), /transaction/); assert.throws(() => C.corpsInitialisation(cfg, { transaction_id: tx, montant: 1234, objet: "x" }), /Montant/);
  const reponse = (code, body) => async () => ({ ok: code < 400, status: code, text: async () => JSON.stringify(body) });
  const lien = await C.initierPaiement(reponse(200, { code: "201", message: "CREATED", data: { payment_url: "https://checkout.cinetpay.com/payment/abc", payment_token: "t" } }), cfg, { transaction_id: tx, montant: 5000, objet: "Test" });
  assert.strictEqual(lien.lien, "https://checkout.cinetpay.com/payment/abc");
  await assert.rejects(C.initierPaiement(reponse(200, { code: "1003", message: "INVALID_PARAMS" }), cfg, { transaction_id: tx, montant: 5000, objet: "Test" }), /refusé/);
  await assert.rejects(C.initierPaiement(reponse(200, { code: "201", data: { payment_url: "http://pas-https" } }), cfg, { transaction_id: tx, montant: 5000, objet: "Test" }), /refusé/, "un lien non https est refusé");
  const v = await C.verifierPaiement(reponse(200, { code: "00", data: { status: "ACCEPTED", amount: "25000", currency: "XOF", payment_method: "OM", payment_date: "2026-12-02 10:15:00" } }), cfg, tx);
  assert.deepStrictEqual([v.statut, v.montant, v.devise, v.methode, v.paye_at], ["accepte", 25000, "XOF", "OM", "2026-12-02T10:15:00.000Z"]);
  assert.strictEqual(C.lireVerification({ code: "600", data: { status: "REFUSED" } }).statut, "refuse"); assert.strictEqual(C.lireVerification({ code: "662", data: {} }).statut, "attente");
  assert.strictEqual(C.lireVerification({ code: "801" }).statut, "inconnu", "transaction introuvable ≠ accepté"); assert.strictEqual(C.lireVerification(null).statut, "inconnu");
  await assert.rejects(C.verifierPaiement(reponse(200, {}), cfg, "../../etc"), /transaction/, "identifiant forgé refusé avant tout appel");
  console.log("agenda + paiement (modules purs) : OK");
})().catch((e) => { console.error(e); process.exit(1); });
