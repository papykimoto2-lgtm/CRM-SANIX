# Activation des comptes démo (tous les logiciels)

## Flux des démos publiques : activation manuelle (le plus simple, sans clé)
1. Le prospect (contacté par un commercial ou un agent, puis arrivé par la landing page) ouvre `demo/<logiciel>.html` et crée son compte démo (nom, contact WhatsApp ou e-mail).
2. Après sa demande, la page lui propose **📲 Envoyer ma demande sur WhatsApp** : il vous écrit directement (hors application) avec son nom et son contact. Vous êtes aussi alerté, en option : e-mail (`DEMO_NOTIF_EMAIL`) et/ou WhatsApp (`DEMO_NOTIF_WHATSAPP` + modèle `DEMO_NOTIF_WA_TEMPLATE` à 2 variables : prospect, logiciel). Dans tous les cas la demande apparaît dans le CRM : *Campagnes & Démos → Démos → Comptes démo* (ligne ⏳ À activer).
3. Vous cliquez **✅ Activer et envoyer** (le code part tout seul par le canal du prospect) ou **📲 Envoyer moi-même** (message prêt avec le lien d'activation, bouton WhatsApp).
4. Le prospect clique le lien (`…/demo/<logiciel>.html?a=<session>.<code>`) ou saisit le code : compte activé, compté dans les stats. Code valable 24 h, 5 essais.
5. Quand il commande : bouton **Convertir en client**.

Réglages (secrets Supabase → Edge Functions) : `DEMO_NOTIF_EMAIL`, `DEMO_NOTIF_WHATSAPP`, `DEMO_NOTIF_WA_TEMPLATE` (facultatif), `DEMO_BASE_URL` (défaut `https://crm-sanix.vercel.app`). Aucune variable Vercel obligatoire ; `DEMO_GATE_OFF=1` coupe la barrière. Les clés API ci-dessous ne servent que pour les ERP réels (serveur à serveur).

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

## Pilote : démos publiques (`demo/<logiciel>.html`) — HotelSuite ERP en premier
Les 19 démos publiques portent une **barrière d'inscription**, active seulement pour les logiciels dont la clé est configurée sur Vercel. Sans clé : la démo reste libre, comme avant.
1. Appliquer la migration `20270135000000_demo_activation_antiabus_v1.sql` (3 comptes par contact et par heure, 100 nouveaux comptes par logiciel et par heure).
2. CRM → Présentations & Démos → *Comptes démo* → créer la clé de `hotelsuite-erp`.
3. Vercel → projet → Settings → Environment Variables : `DEMO_KEY_HOTELSUITE_ERP` = la clé (Production). Redéployer. Autre logiciel : `DEMO_KEY_<SLUG_EN_MAJUSCULES_TIRETS_BAS>` (ex. `DEMO_KEY_SANIX_COMPTAPRO`).
4. Ouvrir `/demo/hotelsuite-erp.html` : nom + WhatsApp ou e-mail → code → démo débloquée. L'activation apparaît dans le CRM.
La clé reste côté serveur (`api/demo-activation.js`) ; le navigateur ne parle qu'à `/api/demo-activation`. Régénérer la barrière dans les démos après modification du gabarit : `node scripts/ajouter_barriere_demos.js`.

## Activer tous les logiciels d'un coup
Sur votre poste (les clés n'existent que dans votre terminal) : `node scripts/activer_demos.js --vercel` (ou sans `--vercel` pour ajouter les variables à la main). Il génère une clé par logiciel, écrit `cles_demo.sql` (hachés, à coller dans Supabase → SQL Editor) et pousse `DEMO_KEY_<LOGICIEL>` (production) avec la CLI Vercel connectée. Redéployer ensuite, puis supprimer `cles_demo.env`.

## Message WhatsApp de validation (modèle Meta)
Meta impose un modèle approuvé pour écrire le premier. Créer dans WhatsApp Manager → Modèles de messages (nom `code_activation_demo`, langue français). Deux options :
- **Authentification** (recommandé pour un code : approbation rapide, bouton « Copier le code »). Meta fixe le texte : « *{{1}} est votre code de vérification.* » + validité du code. Ajouter le secret Edge `DEMO_WA_AUTH=1`.
- **Utilitaire** : « *SANIX AFRICA : votre code d'activation pour la démo {{2}} est {{1}}. Il est valable 15 minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.* » (exemples : `482915`, `HotelSuite ERP`). Sans secret supplémentaire. Meta peut le reclasser en Authentification : dans ce cas, utiliser l'option précédente.
Autres secrets facultatifs : `DEMO_WA_TEMPLATE` (autre nom), `DEMO_WA_LANG` (autre langue, ex. `fr_FR`). Une fois le modèle **Approuvé**, le canal WhatsApp fonctionne ; pour le proposer par défaut, le dire et on repasse l'ordre des options dans le gabarit.
