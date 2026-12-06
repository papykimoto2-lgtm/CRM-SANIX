// Module ERP : requêtes émises (en-tête de clé, corps) sans réseau. node demo_activation_node_test.cjs
(async () => {
  const { creerDemoActivation } = await import('../../erp-sdk/demo-activation.js');
  const calls = [];
  const fetchImpl = async (u, o) => { calls.push({ u, o, b: JSON.parse(o.body) }); return { status: 200, ok: true, json: async () => ({ ok: true, statut: 'code_envoye' }) }; };
  const d = creerDemoActivation({ url: 'https://x.supabase.co/', cle: 'sdk_' + 'a'.repeat(64), logiciel: 'hotelsuite-erp', nomLogiciel: 'HotelSuite', fetchImpl });
  const a = await d.inscrire({ erpRef: 'u1', email: 'a@b.ci', canal: 'email' });
  const b = await d.activer({ erpRef: 'u1', code: 123456 });
  const eq = (x, y, m) => { if (x !== y) { console.error('✗', m, x, y); process.exit(1); } console.log('  ✓', m); };
  eq(calls[0].u, 'https://x.supabase.co/functions/v1/demo-activation', 'adresse de la fonction');
  eq(calls[0].o.headers['x-demo-key'].length, 68, 'clé dans l\'en-tête');
  eq(calls[0].b.action + calls[0].b.logiciel + calls[0].b.erp_ref, 'registerhotelsuite-erpu1', 'inscription');
  eq(calls[1].b.code, '123456', 'code en texte');
  eq(a.ok && b.ok, true, 'réponses');
  let err = ''; try { creerDemoActivation({ url: '', cle: '', logiciel: '' }); } catch (e) { err = e.message; }
  eq(/requis/.test(err), true, 'configuration obligatoire');
})();
