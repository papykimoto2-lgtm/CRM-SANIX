/* SANIX CRM — Registre des factures et recouvrement préventif. */
(function(G){
 'use strict';
 var state={factures:[],clients:[],config:{actif:false,mode_envoi:'validation'},loading:false};
 var esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 var money=n=>Math.round(Number(n)||0).toLocaleString('fr-FR')+' FCFA';
 var today=()=>new Date().toISOString().slice(0,10);
 function config(){return typeof SB_CONFIG!=='undefined'&&SB_CONFIG&&SB_CONFIG.url&&SB_CONFIG.key?SB_CONFIG:null;}
 function session(){try{var s=JSON.parse(sessionStorage.getItem('sanix_ais_session')||'null');return s&&s.exp>Date.now()+15000?s:null;}catch(e){return null;}}
 async function api(action,payload){
  var c=config(),s=session(); if(!c||!s) throw new Error('Session CRM/Supabase absente. Reconnectez-vous puis réessayez.');
  var r=await fetch(c.url+'/functions/v1/crm-recouvrement',{method:'POST',headers:{apikey:c.key,Authorization:'Bearer '+s.t,'Content-Type':'application/json'},body:JSON.stringify(Object.assign({action},payload||{}))});
  var j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||('Erreur serveur '+r.status));return j;
 }
 function root(){return document.getElementById('recouvrement-root');}
 function daysLate(f){return Math.floor((Date.parse(today()+'T00:00:00Z')-Date.parse(f.date_echeance+'T00:00:00Z'))/864e5);}
 function nextStage(f){var d=daysLate(f),last=Number(f.dernier_palier||0);return [15,30,45,60,90].find(x=>d>=x&&x>last)||null;}
 function dueLabel(f){var d=daysLate(f);if(d<0)return 'Échéance dans '+Math.abs(d)+' j';if(d===0)return 'Échéance aujourd’hui';return 'Retard '+d+' j';}
 function render(){
  var el=root();if(!el)return;
  var rows=state.factures.filter(f=>['impayee','partielle'].includes(f.statut));
  var total=rows.reduce((s,f)=>s+Number(f.montant_ttc)-Number(f.montant_regle),0);
  var overdue=rows.filter(f=>daysLate(f)>0);
  var lateSum=overdue.reduce((s,f)=>s+Number(f.montant_ttc)-Number(f.montant_regle),0);
  el.innerHTML=`
   <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:10px;margin-bottom:16px">
    <div><h1 class="page-title">⚖️ Recouvrement & factures</h1><p class="page-sub">Préavis progressifs · suivi des soldes · historique WhatsApp · règlements</p></div>
    <div class="flex gap-2"><button class="btn btn-outline btn-sm" onclick="recouvrementLoad()">↻ Actualiser</button><button class="btn btn-primary" onclick="recouvrementNew()">＋ Enregistrer une facture</button></div>
   </div>
   <div class="stats-grid" style="grid-template-columns:repeat(4,minmax(0,1fr))">
    <div class="stat-card blue"><div class="stat-icon">🧾</div><div class="stat-val">${state.factures.length}</div><div class="stat-label">Factures suivies</div></div>
    <div class="stat-card orange"><div class="stat-icon">⏳</div><div class="stat-val">${rows.length}</div><div class="stat-label">Factures non réglées</div></div>
    <div class="stat-card red"><div class="stat-icon">⚠️</div><div class="stat-val">${money(lateSum)}</div><div class="stat-label">Solde en retard</div></div>
    <div class="stat-card teal"><div class="stat-icon">💰</div><div class="stat-val">${money(total)}</div><div class="stat-label">Solde total restant</div></div>
   </div>
   <div class="card" style="margin-bottom:16px">
    <div class="card-header"><span class="card-title">Automatisation des relances</span><span class="badge ${state.config.actif&&state.config.mode_envoi==='automatique'?'badge-success':'badge-warning'}">${state.config.actif&&state.config.mode_envoi==='automatique'?'Automatique actif':'En validation manuelle'}</span></div>
    <p class="muted text-sm" style="margin-bottom:12px">Les envois automatiques sont désactivés par défaut. Activez-les seulement après approbation des cinq modèles WhatsApp Meta et vérification du consentement client.</p>
    <button class="btn ${state.config.actif&&state.config.mode_envoi==='automatique'?'btn-danger':'btn-primary'}" onclick="recouvrementToggleAuto()">${state.config.actif&&state.config.mode_envoi==='automatique'?'⏸ Mettre en pause':'▶ Activer les relances automatiques'}</button>
   </div>
   <div class="card" style="margin-bottom:16px">
    <div class="card-header"><span class="card-title">Envoi des factures aux clients</span><span class="badge ${state.config.facture_auto?'badge-success':'badge-warning'}">${state.config.facture_auto?'Automatique actif':'Manuel (bouton 📤 Envoyer)'}</span></div>
    <p class="muted text-sm" style="margin-bottom:12px">Le client reçoit un lien personnel vers sa facture (impression / PDF). Automatique : chaque facture impayée est envoyée une seule fois, aux heures d’envoi, par le canal choisi. WhatsApp exige le consentement du client et le modèle Meta « sanix_facture_envoi » approuvé.</p>
    <div class="flex gap-2" style="flex-wrap:wrap;align-items:center"><select id="rec-fcanal" class="form-input" style="max-width:260px" onchange="recouvrementFactureCfg()"><option value="email">E-mail</option><option value="whatsapp">WhatsApp</option><option value="email_puis_whatsapp">E-mail, sinon WhatsApp</option></select>
    <button class="btn ${state.config.facture_auto?'btn-danger':'btn-primary'}" onclick="recouvrementFactureAuto()">${state.config.facture_auto?'⏸ Arrêter l’envoi automatique':'▶ Activer l’envoi automatique'}</button></div>
   </div>
   <div class="card" style="margin-bottom:16px">
    <div class="card-header"><span class="card-title">Échéancier des préavis</span><span class="muted text-sm">Jours après échéance de facture</span></div>
    <div class="grid-auto">
     ${[[15,'Étape','Avertissement, support suspendu'],[30,'Étape','Mode lecture seule'],[45,'Étape','Création de documents bloquée'],[60,'Étape','Licence suspendue (export seul)'],[90,'Étape','Recouvrement (injonction de payer)']].map((x,i)=>`<div style="padding:12px;border:1px solid var(--border);border-radius:10px"><b>J+${x[0]} · ${x[1]}</b><div class="muted text-sm" style="margin-top:4px">${x[2]}</div></div>`).join('')}
    </div>
    <p class="muted text-xs" style="margin-top:10px">Les préavis WhatsApp sont envoyés uniquement avec consentement enregistré et modèles Meta préalablement approuvés. Mêmes étapes et mêmes mots que le bandeau affiché dans le logiciel du client. Les restrictions logicielles et actions contentieuses ne sont pas déclenchées automatiquement par cette version.</p>
   </div>
   <div class="card">
    <div class="card-header"><span class="card-title">Registre des factures</span><input id="rec-q" class="form-input" placeholder="Rechercher client ou facture…" style="max-width:260px" oninput="recouvrementRenderRows()"></div>
    <div id="rec-table" style="overflow-x:auto"></div>
   </div>
   <div id="rec-modal-host"></div>`;
  var sel=document.getElementById('rec-fcanal');if(sel)sel.value=state.config.facture_canal||'email';
  renderRows();
 }
 function envoiLabel(f){var e=f.dernier_envoi;if(!e)return '';var d=String(e.created_at||'').slice(0,10).split('-').reverse().join('/');return '<br><span class="text-xs '+(e.statut==='envoye'?'muted':'text-danger')+'">'+(e.statut==='envoye'?'📤 envoyée ':'⚠️ échec ')+(e.canal==='email'?'par e-mail':'par WhatsApp')+' le '+esc(d)+(e.mode==='automatique'?' (auto)':'')+'</span>';}
 function renderRows(){
  var host=document.getElementById('rec-table');if(!host)return;
  var q=(document.getElementById('rec-q')?.value||'').toLowerCase();
  var rows=state.factures.filter(f=>(f.numero+' '+(f.client?.nom||'')).toLowerCase().includes(q));
  host.innerHTML=rows.length?`<table class="client-table"><thead><tr><th>Facture / client</th><th>Échéance</th><th>Montant</th><th>Réglé</th><th>Solde</th><th>Situation</th><th>Prochain préavis</th><th>Actions</th></tr></thead><tbody>${rows.map(f=>{
   var solde=Number(f.montant_ttc)-Number(f.montant_regle),pal=nextStage(f),late=daysLate(f);
   return `<tr><td><b>${esc(f.numero)}</b><br><span class="muted text-xs">${esc(f.client?.nom||f.client_rid)}</span>${envoiLabel(f)}</td><td>${esc(f.date_echeance)}<br><span class="text-xs ${late>0?'text-danger':'muted'}">${esc(dueLabel(f))}</span></td><td>${money(f.montant_ttc)}</td><td>${money(f.montant_regle)}</td><td><b>${money(solde)}</b></td><td><span class="badge ${f.statut==='reglee'?'badge-success':f.statut==='partielle'?'badge-warning':'badge-danger'}">${esc(f.statut)}</span></td><td>${pal?'J+'+pal:late>=90?'Contentieux à examiner':late<15?'J+15 dans '+Math.max(0,15-late)+' j':'À vérifier'}</td><td><div class="flex gap-2" style="flex-wrap:wrap">${solde>0?`<button class="btn btn-outline btn-sm" onclick="recouvrementPayment('${esc(f.id)}')">＋ Paiement</button>`:''}${pal&&f.whatsapp_consent&&f.whatsapp_phone?`<button class="btn btn-primary btn-sm" onclick="recouvrementSend('${esc(f.id)}',${pal})">Préavis J+${pal}</button>`:''}<button class="btn btn-outline btn-sm" onclick="recouvrementFacture('${esc(f.numero)}')">🧾 Facture</button>${solde>0?`<button class="btn btn-primary btn-sm" onclick="recouvrementEnvoi('${esc(f.id)}')">📤 Envoyer</button>`:''}<button class="btn btn-outline btn-sm" onclick="recouvrementHistory('${esc(f.id)}')">Historique</button></div></td></tr>`;
  }).join('')}</tbody></table>`:'<div class="muted" style="padding:28px;text-align:center">Aucune facture enregistrée. Utilisez « Enregistrer une facture » pour démarrer le suivi.</div>';
 }
 function renderModal(html){var h=document.getElementById('rec-modal-host');if(h)h.innerHTML='<div style="position:fixed;inset:0;background:#11182788;z-index:1200;display:grid;place-items:center;padding:16px" onclick="if(event.target===this)this.remove()"><div class="card" style="width:min(620px,100%);max-height:90vh;overflow:auto">'+html+'</div></div>';}
 function newInvoice(){
  renderModal(`<div class="card-header"><b>Nouvelle facture à recouvrer</b><button class="btn btn-outline btn-sm" onclick="document.getElementById('rec-modal-host').innerHTML=''">✕</button></div>
   <form onsubmit="recouvrementCreate(event)">
    <label class="form-label">Client CRM</label><select id="rec-client" class="form-input" required><option value="">Choisir un client…</option>${state.clients.map(c=>'<option value="'+esc(c.rid)+'">'+esc(c.nom)+'</option>').join('')}</select>
    <div class="grid-2"><div><label class="form-label">Numéro de facture</label><input id="rec-numero" class="form-input" required></div><div><label class="form-label">Montant TTC (FCFA)</label><input id="rec-montant" type="number" min="1" step="1" class="form-input" required></div></div>
    <label class="form-label">Désignation</label><input id="rec-designation" class="form-input" placeholder="Licence, abonnement, prestation…">
    <div class="grid-2"><div><label class="form-label">Date d'émission</label><input id="rec-emission" type="date" class="form-input" value="${today()}" required></div><div><label class="form-label">Date d'échéance</label><input id="rec-echeance" type="date" class="form-input" required></div></div>
    <label class="form-label">Téléphone WhatsApp (format international)</label><input id="rec-phone" class="form-input" placeholder="+2250700000000">
    <label style="display:flex;gap:8px;align-items:flex-start;margin:12px 0"><input id="rec-consent" type="checkbox" style="margin-top:4px"><span class="text-sm">Le client a expressément accepté de recevoir les notifications WhatsApp de facturation.</span></label>
    <div class="flex justify-between"><button type="button" class="btn btn-outline" onclick="document.getElementById('rec-modal-host').innerHTML=''">Annuler</button><button class="btn btn-primary" type="submit">Enregistrer la facture</button></div>
   </form>`);
  document.getElementById('rec-client')?.addEventListener('change',function(){var c=state.clients.find(x=>x.rid===this.value);if(c&&!document.getElementById('rec-phone').value)document.getElementById('rec-phone').value=c.phone||'';});
 }
 async function createInvoice(e){e.preventDefault();var b={client_rid:document.getElementById('rec-client').value,numero:document.getElementById('rec-numero').value,montant_ttc:document.getElementById('rec-montant').value,designation:document.getElementById('rec-designation').value,date_emission:document.getElementById('rec-emission').value,date_echeance:document.getElementById('rec-echeance').value,whatsapp_phone:document.getElementById('rec-phone').value,whatsapp_consent:document.getElementById('rec-consent').checked};try{await api('create',b);document.getElementById('rec-modal-host').innerHTML='';await load();G.showToast?.('Facture enregistrée dans le registre de recouvrement.');}catch(x){alert(x.message);}}
 function paymentModal(id){var f=state.factures.find(x=>x.id===id);if(!f)return;renderModal(`<div class="card-header"><b>Enregistrer un règlement · ${esc(f.numero)}</b><button class="btn btn-outline btn-sm" onclick="document.getElementById('rec-modal-host').innerHTML=''">✕</button></div><p class="muted text-sm">Solde restant : <b>${money(Number(f.montant_ttc)-Number(f.montant_regle))}</b></p><form onsubmit="recouvrementSavePayment(event,'${id}')"><label class="form-label">Montant reçu (FCFA)</label><input id="rec-pay-amount" class="form-input" type="number" min="1" max="${Number(f.montant_ttc)-Number(f.montant_regle)}" required><div class="grid-2"><div><label class="form-label">Date du paiement</label><input id="rec-pay-date" type="date" value="${today()}" class="form-input" required></div><div><label class="form-label">Mode</label><select id="rec-pay-mode" class="form-input"><option value="virement">Virement</option><option value="mobile_money">Mobile Money</option><option value="especes">Espèces</option><option value="cheque">Chèque</option><option value="autre">Autre</option></select></div></div><label class="form-label">Référence / preuve</label><input id="rec-pay-ref" class="form-input"><div class="flex justify-between" style="margin-top:14px"><button type="button" class="btn btn-outline" onclick="document.getElementById('rec-modal-host').innerHTML=''">Annuler</button><button class="btn btn-primary">Confirmer le règlement</button></div></form>`);}
 async function savePayment(e,id){e.preventDefault();try{await api('payment',{facture_id:id,montant:document.getElementById('rec-pay-amount').value,date_paiement:document.getElementById('rec-pay-date').value,mode:document.getElementById('rec-pay-mode').value,reference:document.getElementById('rec-pay-ref').value});document.getElementById('rec-modal-host').innerHTML='';await load();G.showToast?.('Paiement enregistré. Les prochains préavis sont annulés si le solde est soldé.');}catch(x){alert(x.message);}}
 async function send(id,palier){var f=state.factures.find(x=>x.id===id);if(!f)return;if(!confirm('Envoyer le préavis WhatsApp J+'+palier+' à '+(f.client?.nom||'ce client')+' ?\nLe modèle Meta correspondant doit être approuvé.'))return;try{await api('send_stage',{facture_id:id,palier});await load();G.showToast?.('Préavis WhatsApp transmis.');}catch(x){alert(x.message);}}
 async function history(id){try{var c=config(),s=session();var r=await fetch(c.url+'/rest/v1/crm_recouvrement_relances?facture_id=eq.'+encodeURIComponent(id)+'&select=*&order=created_at.desc',{headers:{apikey:c.key,Authorization:'Bearer '+s.t}});var a=await r.json();renderModal('<div class="card-header"><b>Historique des relances</b><button class="btn btn-outline btn-sm" onclick="document.getElementById(\'rec-modal-host\').innerHTML=\'\'">✕</button></div>'+(a.length?a.map(x=>'<div style="padding:10px 0;border-bottom:1px solid var(--border)"><b>J+'+x.palier+'</b> · '+esc(x.statut)+'<p class="text-sm">'+esc(x.contenu)+'</p><span class="muted text-xs">'+esc(x.sent_at||x.created_at)+'</span>'+(x.erreur?'<p class="text-danger text-xs">'+esc(x.erreur)+'</p>':'')+'</div>').join(''):'<p class="muted">Aucune relance enregistrée.</p>'));}catch(e){alert('Historique indisponible : '+e.message);}}
 async function toggleAuto(){var active=!(state.config.actif&&state.config.mode_envoi==='automatique');if(!confirm(active?'Activer les envois WhatsApp automatiques ? Vérifiez que les 5 modèles Meta sont approuvés et que le consentement client est enregistré.':'Mettre en pause les relances automatiques ?'))return;try{var d=await api('config',{update:true,actif:active,mode_envoi:active?'automatique':'validation'});state.config=d.config||state.config;render();G.showToast?.(active?'Relances automatiques activées.':'Relances automatiques mises en pause.');}catch(e){alert(e.message);}}
 // Retrouve la commande de la facture officielle ; refuse si elle a changé depuis l'émission (imprimer/envoyer créerait un NOUVEAU numéro).
 function trouver(num){
  var cmds=typeof COMMANDES!=='undefined'?COMMANDES:[];
  var c=cmds.find(function(x){return (x.facG&&x.facG.num===num)||(x.fac&&x.fac.num===num);});
  if(!c)return {err:'Facture '+num+' introuvable dans les commandes du CRM : émettez-la depuis Commandes → 🧾 Facture.'};
  var grouped=!!(c.facG&&c.facG.num===num), champ=grouped?c.facG:c.fac;
  var lot=grouped&&typeof _facGroupe==='function'?_facGroupe(c):[c];
  var total=lot.reduce(function(t,o){return t+(o.ttc||0);},0), verse=lot.reduce(function(t,o){return t+Math.min(o.acompte||0,o.ttc||0);},0);
  if(champ.total!==total||champ.verse!==verse)return {err:'La commande a changé depuis l’émission de la facture '+num+' (total ou règlements différents). Opération bloquée : elle créerait un nouveau numéro. Vérifiez la commande avant de continuer.'};
  return {c:c,grouped:grouped};
 }
 function openInvoice(num){
  var toast=function(m){if(typeof showToast==='function')showToast(m);else alert(m);};
  try{var t=trouver(num);if(t.err)return toast(t.err);imprimerFacture(t.c.id,!t.c.sansTva,t.grouped);}
  catch(e){toast('Impossible d’ouvrir la facture : '+e.message);}
 }
 function snapshot(num){var t=trouver(num);if(t.err)throw new Error(t.err);var d=factureDonnees(t.c.id,!t.c.sansTva,t.grouped);if(!d||d.num!==num)throw new Error('Numéro de facture incohérent : envoi bloqué.');return factureHtml(d);}
 var base=function(){return location.origin;};   // le serveur n'accepte qu'une adresse https
 // Instantanés des factures impayées : conservés pour que l'envoi automatique puisse partir sans ouvrir le CRM.
 async function capturer(){
  for(var f of state.factures){if(!['impayee','partielle'].includes(f.statut)||f.a_lien)continue;try{await api('invoice_prepare',{facture_id:f.id,html:snapshot(f.numero),base:base()});f.a_lien=true;}catch(e){}}
 }
 var CANAL_LIB={email:'E-mail',whatsapp:'WhatsApp'};
 async function envoiModal(id){
  var f=state.factures.find(function(x){return x.id===id;});if(!f)return;
  var p;try{p=await api('invoice_prepare',{facture_id:id,html:snapshot(f.numero),base:base()});}catch(e){return alert('Préparation impossible : '+e.message);}
  var ok=p.canaux||[],first=ok[0]||'';
  var opt=function(c,to,why){var on=ok.indexOf(c)>=0;return '<label style="display:flex;gap:8px;align-items:center;margin:6px 0;'+(on?'':'opacity:.5')+'"><input type="radio" name="rec-canal" value="'+c+'" '+(on?'':'disabled')+(c===first?' checked':'')+' onchange="recouvrementEnvoiApercu()"> <b>'+CANAL_LIB[c]+'</b> <span class="muted text-sm">'+(on?esc(to):why)+'</span></label>';};
  state.prep=p;
  renderModal('<div class="card-header"><b>📤 Envoyer la facture · '+esc(f.numero)+'</b><button class="btn btn-outline btn-sm" onclick="document.getElementById(\'rec-modal-host\').innerHTML=\'\'">✕</button></div>'+
   '<p class="muted text-sm">Client : <b>'+esc(f.client&&f.client.nom||f.client_rid)+'</b> · solde <b>'+money(Number(f.montant_ttc)-Number(f.montant_regle))+'</b></p>'+
   opt('email',p.email.to,'aucune adresse e-mail valide sur la fiche client')+opt('whatsapp',p.whatsapp.to,'numéro ou consentement WhatsApp manquant')+
   '<p class="text-sm" style="margin-top:10px">Type de message : <b>'+esc(p.niveau_libelle||'')+'</b>'+(p.retard>0?' · retard '+p.retard+' j':'')+'</p><details'+(ok.length?'':' open')+' style="margin:10px 0"><summary class="text-sm" style="cursor:pointer"><b>Contacts du client</b> (saisir ou corriger)</summary>'+
   '<div class="grid-2" style="margin-top:8px"><div><label class="form-label">E-mail</label><input id="rec-c-mail" class="form-input" type="email" value="'+esc(p.contact.email)+'" placeholder="client@exemple.ci"></div><div><label class="form-label">Téléphone WhatsApp (international)</label><input id="rec-c-tel" class="form-input" value="'+esc(p.contact.phone)+'" placeholder="+2250700000000"></div></div>'+
   '<label style="display:flex;gap:8px;align-items:flex-start;margin:8px 0"><input id="rec-c-consent" type="checkbox" '+(p.contact.consent?'checked':'')+' style="margin-top:4px"><span class="text-sm">Le client a expressément accepté de recevoir les notifications WhatsApp de facturation.</span></label>'+
   '<button class="btn btn-outline btn-sm" onclick="recouvrementContactSave(\''+id+'\')">Enregistrer les contacts</button></details>'+
   '<label class="form-label">Message envoyé (aperçu)</label><textarea id="rec-apercu" class="form-input" rows="8" readonly></textarea>'+
   '<p class="text-xs muted">Lien personnel valable 90 jours : <a href="'+esc(p.url)+'" target="_blank" rel="noopener">ouvrir</a></p>'+
   '<div class="flex justify-between" style="margin-top:12px"><button class="btn btn-outline" onclick="document.getElementById(\'rec-modal-host\').innerHTML=\'\'">Annuler</button><button id="rec-envoyer" class="btn btn-primary" onclick="recouvrementEnvoiConfirmer(\''+id+'\')" '+(first?'':'disabled')+'>Envoyer maintenant</button></div>');
  envoiApercu();
 }
 function canalChoisi(){var r=document.querySelector('input[name="rec-canal"]:checked');return r?r.value:'';}
 function envoiApercu(){var p=state.prep,t=document.getElementById('rec-apercu');if(!p||!t)return;var c=canalChoisi();t.value=c==='whatsapp'?p.whatsapp.texte:c==='email'?'Objet : '+p.email.subject+'\n\n'+p.email.body:'Aucun canal disponible : complétez la fiche client.';}
 async function contactSave(id){
  try{await api('contact_save',{facture_id:id,email:document.getElementById('rec-c-mail').value,phone:document.getElementById('rec-c-tel').value,whatsapp_consent:document.getElementById('rec-c-consent').checked});G.showToast?.('Contacts enregistrés.');await load();await envoiModal(id);}
  catch(e){alert(e.message);}
 }
 async function envoiConfirmer(id){
  var c=canalChoisi(),f=state.factures.find(function(x){return x.id===id;});if(!c||!f)return;
  var btn=document.getElementById('rec-envoyer');if(btn){btn.disabled=true;btn.textContent='Envoi…';}
  try{var r=await api('invoice_send',{facture_id:id,canal:c});document.getElementById('rec-modal-host').innerHTML='';await load();G.showToast?.('Facture envoyée par '+(c==='email'?'e-mail':'WhatsApp')+' à '+r.destinataire+'.');}
  catch(e){if(btn){btn.disabled=false;btn.textContent='Envoyer maintenant';}alert(e.message);}
 }
 async function factureAuto(){
  var on=!state.config.facture_auto,canal=(document.getElementById('rec-fcanal')||{}).value||'email';
  if(!confirm(on?'Activer l’envoi AUTOMATIQUE des factures impayées par '+({email:'e-mail',whatsapp:'WhatsApp',email_puis_whatsapp:'e-mail (sinon WhatsApp)'})[canal]+' ?\nChaque facture n’est envoyée qu’une fois.':'Arrêter l’envoi automatique des factures ?'))return;
  try{var d=await api('config',{update:true,facture_auto:on,facture_canal:canal,base:base()});state.config=d.config||state.config;render();G.showToast?.(on?'Envoi automatique des factures activé.':'Envoi automatique arrêté.');}catch(e){alert(e.message);}
 }
 async function factureCfg(){var canal=(document.getElementById('rec-fcanal')||{}).value;if(!state.config.facture_auto)return;try{var d=await api('config',{update:true,facture_canal:canal});state.config=d.config||state.config;G.showToast?.('Canal enregistré.');}catch(e){alert(e.message);}}
 async function load(){if(state.loading)return;state.loading=true;try{var d=await api('list'),c=await api('config');state.factures=d.factures||[];state.clients=d.clients||[];state.config=c.config||state.config;render();capturer();}catch(e){var el=root();if(el)el.innerHTML='<div class="card"><b>Impossible de charger le recouvrement</b><p class="muted">'+esc(e.message)+'</p><button class="btn btn-primary" onclick="recouvrementLoad()">Réessayer</button></div>';}finally{state.loading=false;}}
 G.recouvrementEnvoi=envoiModal;G.recouvrementEnvoiApercu=envoiApercu;G.recouvrementContactSave=contactSave;G.recouvrementEnvoiConfirmer=envoiConfirmer;G.recouvrementFactureAuto=factureAuto;G.recouvrementFactureCfg=factureCfg;G.recouvrementLoad=load;G.recouvrementFacture=openInvoice;G.recouvrementRenderRows=renderRows;G.recouvrementNew=newInvoice;G.recouvrementCreate=createInvoice;G.recouvrementPayment=paymentModal;G.recouvrementSavePayment=savePayment;G.recouvrementSend=send;G.recouvrementHistory=history;G.recouvrementToggleAuto=toggleAuto;
 G.SanixRecouvrement={load:load};
 // Chargement dès que l'écran devient visible, quel que soit le chemin d'accès (onglet, menu, lien direct) ; en plus, filet si « Chargement… » dure trop.
 function watch(){
  var v=document.getElementById('view-recouvrement');if(!v)return;
  var vu=function(){return !v.classList.contains('hidden');};
  if(vu())setTimeout(load,0);
  new MutationObserver(function(){if(vu()&&/Chargement du module/.test((root()||{}).innerText||''))setTimeout(load,0);}).observe(v,{attributes:true,attributeFilter:['class']});
  setInterval(function(){var el=root();if(el&&vu()&&!state.loading&&/Chargement du module/.test(el.innerText||''))load();},4000);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',watch);else watch();
})(window);
