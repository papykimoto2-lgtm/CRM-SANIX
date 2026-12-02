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
    <div class="card-header"><span class="card-title">Envoi des factures aux clients</span><span class="badge ${state.config.facture_auto?'badge-success':'badge-warning'}">${state.config.facture_auto?(state.config.facture_validation!==false?'Automatique · avec validation':'Automatique direct'):'Un par un (manuel)'}</span></div>
    <div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap"><button class="btn ${state.config.facture_auto?'btn-outline':'btn-primary'} btn-sm" style="font-size:11px" onclick="recouvrementFactureAuto(false)">👆 Un par un (manuel)</button><button class="btn ${state.config.facture_auto?'btn-primary':'btn-outline'} btn-sm" style="font-size:11px" onclick="recouvrementFactureAuto(true)">⚡ Automatique</button></div>
    ${state.config.facture_auto?`<div class="msg-channel" style="margin-bottom:8px"><select id="rec-fcanal" class="form-input" style="max-width:280px" onchange="recouvrementFactureCfg()"><option value="email">📧 E-mail</option><option value="whatsapp">📱 WhatsApp</option><option value="email_puis_whatsapp">📧 E-mail, sinon 📱 WhatsApp</option></select></div>
     <label style="display:flex;gap:6px;align-items:center;font-size:12px;margin-bottom:8px"><input type="checkbox" id="rec-fvalid" ${state.config.facture_validation!==false?'checked':''} onchange="recouvrementFactureCfg()"> Je valide chaque message avant son envoi (recommandé)</label>
     <div class="msg-note ${state.config.facture_validation!==false?'msg-ok':''}">${state.config.facture_validation!==false?'✅ Le CRM prépare le message de chaque facture impayée et vous le montre ci-dessous : <b>rien ne part sans votre accord</b>.':'⚡ Chaque facture impayée est envoyée directement, une seule fois, aux heures d’envoi.'}</div>`
     :'<div class="msg-note">👆 Chaque facture s’envoie depuis le bouton « 📤 Envoyer » de sa ligne : vous voyez le message, vous choisissez le canal. Passez en automatique pour que le CRM prépare les envois lui-même.</div>'}
   </div>
   ${(state.file||[]).length?`<div class="card" style="margin-bottom:16px"><div class="card-header"><span class="card-title">✉️ Messages à valider</span><span class="badge badge-warning">${state.file.length}</span></div>${state.file.map(fileItem).join('')}</div>`:''}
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
   `;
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
 // Les fenêtres sont rattachées à <body> : la vue Recouvrement est animée (.fade-in → transform) et un parent transformé ferait calculer « position:fixed » par rapport à la vue, donc hors de l'écran.
 function modalHost(){var h=document.getElementById('rec-modal-host');if(!h){h=document.createElement('div');h.id='rec-modal-host';document.body.appendChild(h);}return h;}
 function renderModal(html){modalHost().innerHTML='<div style="position:fixed;inset:0;background:#11182788;z-index:10000;display:grid;place-items:center;padding:16px" onclick="if(event.target===this)this.remove()"><div class="card" style="width:min(620px,100%);max-height:90vh;overflow:auto;margin:0">'+html+'</div></div>';}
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
 var sel={canal:'',mode:'direct',type:'facture',palier:0};
 var gmailOk=function(){return typeof gmailConnecte==='function'&&gmailConnecte();};
 var waOk=function(){return typeof waConfigure==='function'&&waConfigure();};
 var fcfa=function(n){return Math.round(Number(n)||0).toLocaleString('fr-FR')+' FCFA';};
 // Message en attente de validation (envoi automatique avec validation) : texte exact, tel que le client le lira.
 function fileItem(q){var f=state.factures.find(function(x){return x.id===q.facture_id;})||{};return '<div class="msg-file" style="margin-bottom:10px"><div class="msg-sous"><b>'+esc(f.client&&f.client.nom||'Client')+'</b> · '+esc(f.numero||'')+' · '+(q.type_message==='relance'?'🔔 Relance J+'+q.palier:'📄 Facture')+' · '+(q.canal==='email'?'📧 e-mail':'📱 WhatsApp')+' → '+esc(q.destinataire)+' · solde '+fcfa(q.reste)+'</div><div class="msg-apercu">'+(q.objet?'<div><b>Objet :</b> '+esc(q.objet)+'</div>':'')+'<div style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto">'+esc(q.corps)+'</div></div>'+(q.erreur?'<div class="msg-erreur">⚠️ '+esc(q.erreur)+'</div>':'')+'<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button class="btn btn-primary btn-sm" onclick="recouvrementFileEnvoyer(\''+esc(q.id)+'\')">⚡ Envoyer ce message</button><button class="btn btn-outline btn-sm" onclick="recouvrementFileRejeter(\''+esc(q.id)+'\')">Rejeter</button></div></div>';}
 async function fileEnvoyer(id){if(!confirm('Envoyer ce message au client ?'))return;try{var r=await api('queue_send',{id:id});await load();G.showToast?.('Message envoyé à '+r.destinataire+'.');}catch(e){alert(e.message);await load();}}
 async function fileRejeter(id){if(!confirm('Rejeter ce message ? Il ne sera pas renvoyé automatiquement.'))return;try{await api('queue_reject',{id:id});await load();}catch(e){alert(e.message);}}
 // Fenêtre « Envoyer la facture » : mêmes étapes que la Messagerie commerciale (1 · Canal, 2 · Destinataire, 3 · Message), mêmes modes (Envoi direct / Un par un).
 async function envoiModal(id,garder){
  var f=state.factures.find(function(x){return x.id===id;});if(!f)return;
  var p;try{p=await api('invoice_prepare',{facture_id:id,html:snapshot(f.numero),base:base()});}catch(e){return alert('Préparation impossible : '+e.message);}
  state.prep=p;state.prepId=id;var ok=p.canaux||[];
  if(!garder){sel.type=p.palier_du?'relance':'facture';sel.palier=p.palier_du||0;}
  if(!garder||ok.indexOf(sel.canal)<0)sel.canal=ok[0]||'';
  if(sel.canal==='email'&&!gmailOk())sel.mode='manuel';else if(sel.canal==='whatsapp'&&!waOk())sel.mode='manuel';else if(!garder)sel.mode='direct';
  var X='document.getElementById(\'rec-modal-host\').innerHTML=\'\'';
  renderModal('<div class="card-header"><b>📤 Envoyer la facture · '+esc(f.numero)+'</b><button class="btn btn-outline btn-sm" onclick="'+X+'">✕</button></div>'+
   '<p class="msg-sous" style="margin:0 0 6px">Chaque message est personnalisé pour son destinataire, rien ne part sans votre accord.</p>'+
   '<div class="card-header" style="margin-top:8px"><span class="card-title">1 · Canal</span></div>'+
   '<div class="msg-channel" style="margin-bottom:8px"><button class="channel-btn wa" id="rec-ch-whatsapp" onclick="recouvrementCanal(\'whatsapp\')">📱 WhatsApp</button><button class="channel-btn email" id="rec-ch-email" onclick="recouvrementCanal(\'email\')">📧 Email</button></div><div id="rec-ligne-mode"></div>'+
   '<div class="card-header" style="margin-top:10px"><span class="card-title">2 · Destinataire</span></div>'+
   '<p class="msg-sous" style="margin:0">Client : <b>'+esc(f.client&&f.client.nom||f.client_rid)+'</b> · solde <b>'+fcfa(Number(f.montant_ttc)-Number(f.montant_regle))+'</b></p>'+
   '<details'+(ok.length?'':' open')+' style="margin:8px 0"><summary class="text-sm" style="cursor:pointer"><b>Contacts du client</b> (saisir ou corriger)</summary>'+
   '<div class="grid-2" style="margin-top:8px"><div><label class="form-label">E-mail</label><input id="rec-c-mail" class="form-input" type="email" value="'+esc(p.contact.email)+'" placeholder="client@exemple.ci"></div><div><label class="form-label">Téléphone WhatsApp (international)</label><input id="rec-c-tel" class="form-input" value="'+esc(p.contact.phone)+'" placeholder="+2250700000000"></div></div>'+
   '<label style="display:flex;gap:8px;align-items:flex-start;margin:8px 0"><input id="rec-c-consent" type="checkbox" '+(p.contact.consent?'checked':'')+' style="margin-top:4px"><span class="text-sm">Le client a expressément accepté de recevoir les notifications WhatsApp de facturation.</span></label>'+
   '<button class="btn btn-outline btn-sm" onclick="recouvrementContactSave(\''+id+'\')">Enregistrer les contacts</button></details>'+
   '<div class="card-header" style="margin-top:10px"><span class="card-title">3 · Message</span></div>'+
   '<p class="msg-sous" style="margin:0 0 6px">Retard : <b>'+(p.retard>0?p.retard+' j':'aucun')+'</b> · dernier palier traité : <b>'+(p.dernier_palier?'J+'+p.dernier_palier:'aucun')+'</b></p><div id="rec-type"></div>'+
   '<div id="rec-apercu"></div><div id="rec-envoi" style="margin-top:12px"></div>');
  envoiRendu();
 }
 function envoiRendu(){
  var p=state.prep,id=state.prepId;if(!p)return;var ok=p.canaux||[],c=sel.canal,email=c==='email';
  ['whatsapp','email'].forEach(function(k){var b=document.getElementById('rec-ch-'+k);if(!b)return;b.classList.toggle('active',k===c);var off=ok.indexOf(k)<0;b.setAttribute('aria-disabled',off?'true':'false');b.style.opacity=off?'.5':'';b.title=off?(k==='email'?'Aucune adresse e-mail valide sur la fiche client':'Numéro valide et consentement WhatsApp requis'):'';});
  var peutDirect=email?gmailOk():waOk(),direct=sel.mode==='direct'&&peutDirect;
  var choix=c?'<div style="display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap"><button class="btn '+(direct?'btn-primary':'btn-outline')+' btn-sm" style="font-size:11px" '+(peutDirect?'':'disabled')+' onclick="recouvrementMode(\'direct\')">⚡ Envoi direct (API)</button><button class="btn '+(!direct?'btn-primary':'btn-outline')+' btn-sm" style="font-size:11px" onclick="recouvrementMode(\'manuel\')">👆 Un par un (manuel)</button></div>':'';
  var note='';
  if(!c)note='<div class="msg-erreur">⚠️ Aucun canal disponible : saisissez les contacts du client ci-dessous.</div>';
  else if(email)note=gmailOk()?(direct?'<div class="msg-note msg-ok">✅ Envoi direct depuis <b>'+esc((typeof _gmail!=='undefined'&&_gmail.etat&&_gmail.etat.email)||'Gmail')+'</b> : le message part sans quitter le CRM et les réponses sont suivies automatiquement.</div>':'<div class="msg-note">Le message s’ouvrira dans votre messagerie, prêt à envoyer : vous appuyez sur « Envoyer ».</div>'):'<div class="msg-note">📧 Gmail n’est pas connecté : le message s’ouvrira dans votre messagerie. <button class="btn btn-outline btn-sm" style="font-size:11px" onclick="gmailConnecter()">🔗 Connecter Gmail</button></div>';
  else note=direct?'<div class="msg-note msg-ok">⚡ Envoi direct par l’API officielle de WhatsApp, avec le <b>modèle approuvé par Meta « '+esc((sel.type==='relance'&&sel.palier&&(p.relances||[]).find(function(r){return r.palier===sel.palier;}))?(p.relances.find(function(r){return r.palier===sel.palier;}).whatsapp.modele):p.whatsapp.modele)+' »</b>. Vous suivez « remis », « lu » et les réponses dans la Messagerie.</div>':'<div class="msg-note">WhatsApp : le chat s’ouvre avec le message prêt, vous appuyez sur « Envoyer » dans WhatsApp.'+(waOk()?'':' Pour un envoi direct, configurez l’API (Paramétrage → WhatsApp).')+'</div>';
  var l=document.getElementById('rec-ligne-mode');if(l)l.innerHTML=choix+note;
  var rel=(p.relances||[]).find(function(r){return r.palier===sel.palier;}),isRel=sel.type==='relance'&&rel;
  var tp=document.getElementById('rec-type');
  if(tp){var opts=(p.relances||[]).map(function(r){return '<option value="'+r.palier+'" '+(r.palier===sel.palier?'selected':'')+(r.envoyable?'':' disabled')+'>'+esc(r.libelle)+(r.deja?' (déjà traité)':r.envoyable?(r.palier===p.palier_du?' — recommandé':''):' (pas encore dû)')+'</option>';}).join('');
   tp.innerHTML='<div style="display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap"><button class="btn '+(isRel?'btn-outline':'btn-primary')+' btn-sm" style="font-size:11px" onclick="recouvrementType(\'facture\')">📄 Envoyer la facture</button><button class="btn '+(isRel?'btn-primary':'btn-outline')+' btn-sm" style="font-size:11px" '+(p.palier_du?'':'aria-disabled="true"')+' onclick="recouvrementType(\'relance\')">🔔 Relance de recouvrement</button></div>'+
    (isRel?'<select id="rec-palier" class="form-input" style="margin-bottom:6px" onchange="recouvrementPalier(this.value)">'+opts+'</select><div class="msg-note">Relance adaptée au retard du client : le texte de la Direction pour ce palier, avec un lien vers la facture et la procédure de régularisation.</div>'
     :(p.palier_du?'<div class="msg-note">ℹ️ Le client a <b>'+p.retard+' jours</b> de retard : la relance <b>J+'+p.palier_du+'</b> est due. Choisissez « 🔔 Relance de recouvrement » pour l’envoyer.</div>':'<div class="msg-note">Facture à jour ou retard inférieur à 15 jours : aucune relance de recouvrement n’est encore due (première relance à J+15).</div>'));}
  var ap=document.getElementById('rec-apercu'),mo=isRel?rel[email?'email':'whatsapp']:null;
  if(ap)ap.innerHTML=c?'<div class="msg-apercu"><div class="msg-sous">Aperçu pour <b>'+esc((state.factures.find(function(x){return x.id===id;})||{client:{}}).client.nom||'')+'</b> ('+esc(email?p.email.to:p.whatsapp.to)+') :</div>'+(email?'<div><b>Objet :</b> '+esc(isRel?mo.subject:p.email.subject)+'</div>':'')+'<div style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:280px;overflow:auto">'+esc(isRel?(email?mo.body:mo.texte):(email?p.email.body:p.whatsapp.texte))+'</div></div>':'';
  var lib=!c?'':isRel?(direct?(email?'📤 Envoyer la relance J+'+sel.palier+' depuis Gmail':'⚡ Envoyer la relance J+'+sel.palier+' par WhatsApp (API)'):(email?'📧 Préparer la relance J+'+sel.palier+' (un par un)':'📱 Préparer la relance J+'+sel.palier+' WhatsApp (un par un)')):direct?(email?'📤 Envoyer la facture depuis Gmail':'⚡ Envoyer la facture par WhatsApp (API)'):(email?'📧 Préparer l’e-mail (un par un)':'📱 Préparer le message WhatsApp (un par un)');
  var e=document.getElementById('rec-envoi');if(e)e.innerHTML=c?'<button class="btn btn-primary" id="rec-envoyer" onclick="recouvrementEnvoiConfirmer(\''+id+'\')">'+lib+'</button>':'';
 }
 function envoiCanal(c){var ok=(state.prep&&state.prep.canaux)||[];
  if(ok.indexOf(c)<0){   // canal indisponible : on dit pourquoi et on ouvre la saisie des contacts
   var l=document.getElementById('rec-ligne-mode'),d=document.querySelector('#rec-modal-host details');if(d)d.open=true;
   if(l)l.insertAdjacentHTML('afterbegin','<div class="msg-erreur" id="rec-canal-off">⚠️ '+(c==='email'?'Aucune adresse e-mail valide sur la fiche du client : saisissez-la dans « Contacts du client » ci-dessous.':'WhatsApp exige un numéro valide ET le consentement du client : renseignez-les dans « Contacts du client » ci-dessous.')+'</div>');
   var o=document.getElementById('rec-canal-off');if(o&&o.parentNode.querySelectorAll('#rec-canal-off').length>1)o.remove();
   return;}
  sel.canal=c;if(c==='email'&&!gmailOk())sel.mode='manuel';else if(c==='whatsapp'&&!waOk())sel.mode='manuel';else sel.mode='direct';envoiRendu();}
 function envoiType(t){var p=state.prep;if(!p)return;if(t==='relance'){if(!p.palier_du)return;sel.type='relance';if(!sel.palier||!(p.relances||[]).some(function(r){return r.palier===sel.palier&&r.envoyable;}))sel.palier=p.palier_du;}else sel.type='facture';envoiRendu();}
 function envoiPalier(v){sel.palier=Number(v);envoiRendu();}
 function envoiMode(m){sel.mode=m;envoiRendu();}
 async function contactSave(id){
  try{await api('contact_save',{facture_id:id,email:document.getElementById('rec-c-mail').value,phone:document.getElementById('rec-c-tel').value,whatsapp_consent:document.getElementById('rec-c-consent').checked});G.showToast?.('Contacts enregistrés.');await load();await envoiModal(id,true);}
  catch(e){alert(e.message);}
 }
 async function envoiConfirmer(id){
  var c=sel.canal,f=state.factures.find(function(x){return x.id===id;}),p=state.prep;if(!c||!f||!p)return;
  var email=c==='email',direct=sel.mode==='direct'&&(email?gmailOk():waOk());
  if(!direct){   // un par un : la messagerie / WhatsApp s'ouvre avec le message prêt ; l'envoi est consigné après confirmation
   var R=sel.type==='relance'?(p.relances||[]).find(function(r){return r.palier===sel.palier;}):null;
   var txt=R?(email?R.email.body:R.whatsapp.texte):(email?p.email.body:p.whatsapp.texte),subj=R?R.email.subject:p.email.subject;
   if(email)window.location.href='mailto:'+encodeURIComponent(p.email.to).replace(/%40/g,'@')+'?subject='+encodeURIComponent(subj)+'&body='+encodeURIComponent(txt);
   else{var u='https://wa.me/'+String(p.whatsapp.to).replace(/\D/g,'')+'?text='+encodeURIComponent(txt);if(typeof _openWA==='function')_openWA(u);else window.open(u,'_blank','noopener');}
   var e=document.getElementById('rec-envoi');if(e)e.innerHTML='<div class="msg-note">Message ouvert. Une fois envoyé depuis votre '+(email?'messagerie':'WhatsApp')+', confirmez pour l’enregistrer dans l’historique.</div><button class="btn btn-primary" id="rec-fait" onclick="recouvrementEnvoiFait(\''+id+'\')">✅ C’est envoyé</button>';
   return;
  }
  var btn=document.getElementById('rec-envoyer');if(btn){btn.disabled=true;btn.textContent='Envoi…';}
  try{var r=await api('invoice_send',{facture_id:id,canal:c,palier:sel.type==='relance'?sel.palier:null});document.getElementById('rec-modal-host').innerHTML='';await load();G.showToast?.((sel.type==='relance'?'Relance J+'+sel.palier:'Facture')+' envoyée par '+(email?'e-mail':'WhatsApp')+' à '+r.destinataire+'.');}
  catch(e){if(btn){btn.disabled=false;btn.textContent='Réessayer';}alert(e.message);}
 }
 async function envoiFait(id){try{await api('invoice_manual_log',{facture_id:id,canal:sel.canal,palier:sel.type==='relance'?sel.palier:null});document.getElementById('rec-modal-host').innerHTML='';await load();G.showToast?.('Envoi enregistré dans l’historique.');}catch(e){alert(e.message);}}
 async function factureAuto(on){
  if(!!on===!!state.config.facture_auto)return;
  var canal=(document.getElementById('rec-fcanal')||{}).value||state.config.facture_canal||'email';
  if(!confirm(on?'Passer en envoi AUTOMATIQUE des factures impayées ?\nAvec validation : le CRM prépare chaque message et vous le montre avant tout envoi.':'Revenir à l’envoi un par un (manuel) ?'))return;
  try{var d=await api('config',{update:true,facture_auto:!!on,facture_canal:canal,facture_validation:true,base:base()});state.config=d.config||state.config;render();G.showToast?.(on?'Envoi automatique activé (avec validation).':'Envoi automatique arrêté.');}catch(e){alert(e.message);}
 }
 async function factureCfg(){
  var canal=(document.getElementById('rec-fcanal')||{}).value,v=document.getElementById('rec-fvalid');
  var valid=v?v.checked:true;
  if(v&&!valid&&!confirm('Désactiver la validation ? Les factures impayées seront envoyées directement, sans que vous voyiez le message avant.'))return render();
  try{var d=await api('config',{update:true,facture_canal:canal,facture_validation:valid});state.config=d.config||state.config;render();G.showToast?.('Réglage enregistré.');}catch(e){alert(e.message);}
 }
 async function load(){if(state.loading)return;state.loading=true;try{var d=await api('list'),c=await api('config');state.factures=d.factures||[];state.clients=d.clients||[];state.file=d.file||[];state.config=c.config||state.config;render();capturer();}catch(e){var el=root();if(el)el.innerHTML='<div class="card"><b>Impossible de charger le recouvrement</b><p class="muted">'+esc(e.message)+'</p><button class="btn btn-primary" onclick="recouvrementLoad()">Réessayer</button></div>';}finally{state.loading=false;}}
 G.recouvrementEnvoi=envoiModal;G.recouvrementCanal=envoiCanal;G.recouvrementType=envoiType;G.recouvrementPalier=envoiPalier;G.recouvrementMode=envoiMode;G.recouvrementEnvoiFait=envoiFait;G.recouvrementFileEnvoyer=fileEnvoyer;G.recouvrementFileRejeter=fileRejeter;G.recouvrementContactSave=contactSave;G.recouvrementEnvoiConfirmer=envoiConfirmer;G.recouvrementFactureAuto=factureAuto;G.recouvrementFactureCfg=factureCfg;G.recouvrementLoad=load;G.recouvrementFacture=openInvoice;G.recouvrementRenderRows=renderRows;G.recouvrementNew=newInvoice;G.recouvrementCreate=createInvoice;G.recouvrementPayment=paymentModal;G.recouvrementSavePayment=savePayment;G.recouvrementSend=send;G.recouvrementHistory=history;G.recouvrementToggleAuto=toggleAuto;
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
