# Activation des comptes démo (tous les logiciels)

Parcours : le prospect s'inscrit sur la démo d'un ERP → le CRM lui envoie un code à 6 chiffres (e-mail ou WhatsApp) → il le saisit dans l'ERP → le compte est **activé** et compté dans le CRM → après la vente, **Convertir en client**.

## Côté CRM (une fois)
1. SQL Editor : coller `setup_all.sql` (migration `20270134000000_demo_activation_v1.sql`).
2. Edge Functions → `demo-activation`, fichier `supabase/deploy/demo-activation/index.ts`, **Verify JWT désactivé**.
3. E-mail : Gmail connecté (`GMAIL.md`). WhatsApp : secrets de `WHATSAPP.md` + modèle approuvé par Meta `code_activation_demo` (langue `fr`, catégorie *Authentification* ou *Utilitaire*, 2 variables : `{{1}}` code, `{{2}}` logiciel). Autre nom : secret `DEMO_WA_TEMPLATE`.
4. CRM → Présentations & Démos → *Comptes démo* → **Créer la clé** du logiciel. Elle s'affiche une seule fois : la coller dans les secrets de l'ERP (`SANIX_DEMO_KEY`).

## Côté chaque ERP
Copier `supabase/erp-sdk/demo-activation.js` dans le **serveur** de l'ERP (la clé ne doit jamais atteindre le navigateur) :
```js
const demo = creerDemoActivation({ url: SANIX_CRM_URL, cle: SANIX_DEMO_KEY, logiciel: 'hotelsuite-erp', nomLogiciel: 'HotelSuite ERP' });
await demo.inscrire({ erpRef: user.id, nom, entreprise, email, telephone, canal: 'whatsapp' }); // inscription et renvoi du code
const r = await demo.activer({ erpRef: user.id, code });                                         // r.ok → débloquer la démo
```
Réponses : `inscrire` → `{statut:'code_envoye', canal, expire_min:15}` ; `429` si renvoi < 60 s ou plus de 5 codes par heure. `activer` → `{ok:true}` ou `{ok:false, erreur:'code_invalide'|'expire'|'trop_essais'|'introuvable'}`.

## Isolation des données (modèle SaaS)
Tous les prospects d'un logiciel partagent la même base, jamais les mêmes données : chaque table métier de l'ERP porte `tenant_id` (= `user.id` ou `tenant_ref` envoyé au CRM) et le RLS filtre dessus. Au passage en client, migrer ce tenant vers sa base dédiée.

## Sécurité
Clé par logiciel (hachée SHA-256, révocable) · code jamais renvoyé ni stocké en clair (HMAC) · 15 min de validité · 5 essais par code · renvoi 60 s · fiche prospect créée avec consentement daté · lecture opérateurs sans accès aux hachés.
