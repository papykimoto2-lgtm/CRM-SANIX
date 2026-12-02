// SANIX CRM Pro : relance automatique — fenêtre horaire, plafond, texte fixe, adresses mortes, arrêt sur erreur de capacité. node --experimental-strip-types tests/relance_auto_test.js
const ok = (c, m) => { if (!c) throw new Error("ÉCHEC : " + m); console.log("  ✓ " + m); };
const KEY = Buffer.alloc(32, 7).toString("base64");
(async () => {
  const G = await import("../supabase/functions/_shared/gmail.ts");
  const R = await import("../supabase/functions/_shared/relance_auto.ts");
  const ENV = { GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "cs", GMAIL_TOKEN_KEY: KEY };
  const mardi10h = Date.parse("2026-12-01T10:00:00Z");
  let T = mardi10h; const S = { mails: [], account: { email: "sanix@gmail.com", token_enc: await G.encryptToken("REFRESH", KEY), status: "connecte" } };
  const store = {
    getAccount: async () => S.account, markAccountError: async () => {}, insertMail: async (m) => { S.mails.push({ ...m, sent_at: new Date(T).toISOString() }); return "m" + S.mails.length; },
    countSentSince: async () => 0, recentDuplicate: async () => false, recentBounce: async () => false, addInteraction: async () => {}, syncProspectOutbound: async () => {}, marquerAdresse: async (e, s) => { S.marques = [...(S.marques || []), [e, s]]; },
  };
  const sent = []; let sendStatus = 200;
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const fetch = async (url, init = {}) => {
    if (url === "https://oauth2.googleapis.com/token") return res(200, { access_token: "AT", expires_in: 3600 });
    if (url.startsWith("https://dns.google/resolve")) { const dom = decodeURIComponent(url.split("name=")[1].split("&")[0]); return res(200, dom === "mort.invalid" ? { Status: 3 } : { Status: 0, Answer: [{}] }); }
    if (url.endsWith("/messages/send")) { if (sendStatus !== 200) return res(sendStatus, { error: { message: "limite" } }); sent.push(Buffer.from(JSON.parse(init.body).raw, "base64url").toString("utf8")); return res(200, { id: "g" + sent.length, threadId: "t" }); }
    return res(500, {});
  };
  const D = { fetch, now: () => new Date(T), env: (n) => ENV[n], store };
  const cand = (n, extra = {}) => ({ client_rid: "rid" + n, to_email: `c${n}@societe.ci`, subject: `ImmoSuite ERP — échange ${n}`, nb: 1, retard_jours: 6, ...extra });
  const io = (cfg, liste) => { const o = { config: async () => cfg, candidats: async (n) => { o.demande = n; return liste.slice(0, n); } }; return o; };
  const CFG = { actif: true, plafond_jour: 25, heure_debut: 9, heure_fin: 17, envoyes_24h: 0 };

  console.log("▶ Fenêtre horaire");
  ok(R.fenetreOuverte(new Date("2026-12-01T10:00:00Z"), CFG), "mardi 10 h : ouverte");
  ok(!R.fenetreOuverte(new Date("2026-12-01T08:59:00Z"), CFG) && !R.fenetreOuverte(new Date("2026-12-01T17:00:00Z"), CFG), "avant 9 h et à 17 h : fermée");
  ok(!R.fenetreOuverte(new Date("2026-12-05T10:00:00Z"), CFG) && !R.fenetreOuverte(new Date("2026-12-06T10:00:00Z"), CFG), "samedi et dimanche : fermée");

  console.log("▶ Texte fixe");
  const m = R.modeleRelance("Re: Relance : ImmoSuite ERP — suite à notre échange\r\nX");
  ok(m.subject === "Relance : ImmoSuite ERP — suite à notre échange X", "préfixes « Re: » et « Relance : » nettoyés, objet sur une ligne : " + m.subject);
  ok(m.body.includes("« STOP »") && m.body.includes("SANIX AFRICA") && m.body.includes("(« ImmoSuite ERP"), "rappel du premier message, sortie STOP, signature d'équipe");
  ok(!/[A-Z][a-z]+ [A-Z][a-z]+\s*$/.test(m.body.replace("SANIX AFRICA", "")) , "aucun nom de personne inventé");

  console.log("▶ Désactivée / hors fenêtre / Gmail non connecté / plafond");
  let b = await R.relanceAuto(D, io({ ...CFG, actif: false }, [cand(1)])); ok(b.statut === "desactivee" && sent.length === 0, "interrupteur éteint : rien ne part");
  T = Date.parse("2026-12-05T10:00:00Z"); b = await R.relanceAuto(D, io(CFG, [cand(1)])); ok(b.statut === "hors_fenetre" && sent.length === 0, "samedi : rien ne part"); T = mardi10h;
  const acc = S.account; S.account = null; b = await R.relanceAuto(D, io(CFG, [cand(1)])); ok(b.statut === "gmail_non_connecte" && sent.length === 0, "Gmail non connecté : rien ne part"); S.account = acc;
  b = await R.relanceAuto(D, io({ ...CFG, envoyes_24h: 25 }, [cand(1)])); ok(b.statut === "plafond_atteint" && sent.length === 0, "plafond de 25 atteint : rien ne part");

  console.log("▶ Envoi par lots, étalé");
  const liste = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => cand(i));
  const i1 = io({ ...CFG, envoyes_24h: 0 }, liste); b = await R.relanceAuto(D, i1);
  ok(i1.demande === 5 && b.envoyees === 5 && sent.length === 5, "au plus 5 e-mails par passage");
  ok(S.mails.every((x) => x.sent_by === "Relance auto" && x.relance_apres_jours === 4), "chaque envoi est journalisé « Relance auto », prochaine relance dans 4 jours");
  ok(/Subject: =\?UTF-8\?B\?/i.test(sent[0]) || /Subject:/i.test(sent[0]), "e-mail réellement construit et transmis à Gmail");
  const i2 = io({ ...CFG, envoyes_24h: 23 }, liste); b = await R.relanceAuto(D, i2);
  ok(i2.demande === 2, "il reste 2 sur le plafond quotidien : seulement 2 demandés : " + i2.demande);

  console.log("▶ Adresse morte et erreurs");
  const avant = S.mails.length, sentAvant = sent.length;
  b = await R.relanceAuto(D, io(CFG, [cand(9, { to_email: "x@mort.invalid" }), cand(10)]));
  ok(b.ignorees === 1 && b.envoyees === 1, "adresse au domaine inexistant ignorée, le suivant est traité");
  ok(S.mails.some((x) => x.to_email === "x@mort.invalid" && x.status === "echec" && /Adresse non vérifiée/.test(x.error)), "le contact sort de la file (dernier envoi marqué en échec, visible « Adresse à corriger »)");
  ok(S.marques?.some(([e, s]) => e === "x@mort.invalid" && s === "invalide"), "adresse marquée invalide sur la fiche");
  sendStatus = 403; const sentN = sent.length; b = await R.relanceAuto(D, io(CFG, [cand(11), cand(12), cand(13)]));
  ok(b.envoyees === 0 && b.erreurs === 1 && sent.length === sentN, "refus de Gmail : arrêt immédiat, pas d'insistance sur les contacts suivants");
  console.log("\nTous les tests de relance automatique passent.");
})().catch((e) => { console.error(e.message); process.exit(1); });
