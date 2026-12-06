// SANIX — module d'activation des comptes démo, à copier dans le SERVEUR de chaque ERP (Edge Function, route API Node 18+, Deno). Jamais dans le navigateur : la clé est un secret.
// Configuration (secrets de l'ERP, pas dans le code) : SANIX_CRM_URL (https://<projet>.supabase.co), SANIX_DEMO_KEY (clé du logiciel, créée dans le CRM → Présentations & Démos), SANIX_LOGICIEL (identifiant, ex. hotelsuite-erp).
// Usage :
//   const demo = creerDemoActivation({ url, cle, logiciel: 'hotelsuite-erp', nomLogiciel: 'HotelSuite ERP' });
//   await demo.inscrire({ erpRef: user.id, nom, entreprise, email, telephone, canal: 'whatsapp' });   // envoie le code au prospect
//   const r = await demo.activer({ erpRef: user.id, code });                                          // r.ok === true → activer le compte dans l'ERP
//   await demo.etat({ erpRef: user.id });                                                              // { statut: 'inconnu'|'cree'|'code_envoye'|'active'|'converti' }
export function creerDemoActivation({ url, cle, logiciel, nomLogiciel, fetchImpl = fetch, delaiMs = 15000 }) {
  if (!url || !cle || !logiciel) throw new Error('SANIX demo : url, cle et logiciel requis');
  const base = String(url).replace(/\/$/, '') + '/functions/v1/demo-activation';
  async function appel(action, corps) {
    const r = await fetchImpl(base, {
      method: 'POST', signal: AbortSignal.timeout(delaiMs),
      headers: { 'Content-Type': 'application/json', 'x-demo-key': cle },
      body: JSON.stringify({ action, logiciel, logiciel_nom: nomLogiciel, ...corps }),
    });
    const j = await r.json().catch(() => ({}));
    return { http: r.status, ...j, ok: r.ok && j.ok !== false };
  }
  return {
    inscrire: ({ erpRef, nom, entreprise, email, telephone, canal, tenantRef }) => appel('register', { erp_ref: erpRef, nom, entreprise, email, telephone, canal, tenant_ref: tenantRef }),
    activer: ({ erpRef, code }) => appel('activate', { erp_ref: erpRef, code: String(code ?? '') }),
    etat: ({ erpRef }) => appel('status', { erp_ref: erpRef }),
  };
}
