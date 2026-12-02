// SANIX CRM — facturation et recouvrement préventif.
import { cors, errMsg, HttpError, json, requireOperator, db, cronSecret, safeEqual } from "../_shared/core.ts";
import { sendTemplate, sendText, normPhone, FENETRE_MS, WaError } from "../_shared/wacrm.ts";
import { deps } from "../_shared/wacrm_store.ts";
import { GmailError, sendMail } from "../_shared/gmail.ts";
import { gmailDeps } from "../_shared/gmail_store.ts";
import { canalAuto, canauxDisponibles, emailValide, telValide, lienFacture, LIBELLE_NIVEAU, messageEmail, retardJours, MODELE_WA_FACTURE, texteWhatsapp, varsWhatsapp, type Canal, type CanalCfg } from "../_shared/facture_envoi.ts";

const PALIERS = [15,30,45,60,90] as const;
const MODELES: Record<number,string> = {
  15:"sanix_recouvrement_j15", 30:"sanix_recouvrement_j30", 45:"sanix_recouvrement_j45",
  60:"sanix_recouvrement_j60", 90:"sanix_recouvrement_j90"
};
// Préavis WhatsApp : mêmes étapes et mêmes mots que le bandeau du logiciel client (J+15 avertissement/support · J+30 lecture seule · J+45 création bloquée · J+60 licence suspendue · J+90 recouvrement).
const AIDE=" Erreur ou litige : contestez sous 5 jours ouvrés. Échéancier : demande écrite à la comptabilité.";
const FR: Record<number,(v:any)=>string> = {
  15:v=>`Bonjour ${v.nom}, votre facture ${v.numero} de ${v.reste} FCFA est impayée depuis 15 jours : avertissement, support suspendu. Prochaine étape le ${v.prochaine} : mode lecture seule.${AIDE} Le logiciel reste pleinement utilisable, aucune donnée n'est supprimée. SANIX AFRICA.`,
  30:v=>`Bonjour ${v.nom}, votre facture ${v.numero} de ${v.reste} FCFA est impayée depuis 30 jours : mode lecture seule. Prochaine étape le ${v.prochaine} : création de documents bloquée.${AIDE} Aucune donnée n'est supprimée. SANIX AFRICA.`,
  45:v=>`Bonjour ${v.nom}, votre facture ${v.numero} de ${v.reste} FCFA est impayée depuis 45 jours : création de documents bloquée. Prochaine étape le ${v.prochaine} : licence suspendue (export seul).${AIDE} Aucune donnée n'est supprimée. SANIX AFRICA.`,
  60:v=>`Bonjour ${v.nom}, votre facture ${v.numero} de ${v.reste} FCFA est impayée depuis 60 jours : licence suspendue (export seul). Prochaine étape le ${v.prochaine} : recouvrement (injonction de payer).${AIDE} Aucune donnée n'est supprimée. SANIX AFRICA.`,
  90:v=>`Bonjour ${v.nom}, votre facture ${v.numero} de ${v.reste} FCFA est impayée depuis 90 jours : recouvrement (injonction de payer). Contactez immédiatement notre Direction pour une dernière tentative amiable.${AIDE} SANIX AFRICA.`
};
const fail=(req:Request,e:unknown)=>e instanceof HttpError||e instanceof WaError||e instanceof GmailError?json(req,{error:e.message},e.status):(console.error("crm-recouvrement",errMsg(e)),json(req,{error:"Erreur interne"},500));
const clean=(v:unknown,n=180)=>String(v??"").trim().slice(0,n);
const day=(n:number)=>new Date(Date.now()+n*864e5).toISOString().slice(0,10);

async function listFactures(){
 const {data,error}=await db().from("crm_recouvrement_factures").select("*").order("date_echeance",{ascending:true}).limit(500);
 if(error) throw new Error(error.message);
 const ids=(data??[]).map((x:any)=>x.client_rid).filter(Boolean);
 const clients=ids.length?await db().from("crm_records").select("rid,data").eq("entity","clients").in("rid",[...new Set(ids)]).is("deleted_at",null):{data:[]};
 const map=new Map((clients.data??[]).map((x:any)=>[x.rid,x.data]));
 return (data??[]).map((x:any)=>({...x,client:map.get(x.client_rid)??{}}));
}
async function createFacture(b:any,op:any){
 const client_rid=clean(b.client_rid,100), numero=clean(b.numero,80), designation=clean(b.designation,240);
 const montant_ttc=Math.round(Number(b.montant_ttc)), date_echeance=clean(b.date_echeance,10);
 if(!client_rid||!numero||!Number.isSafeInteger(montant_ttc)||montant_ttc<=0||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date_echeance)) throw new HttpError(400,"Client, numéro, montant et échéance valides obligatoires.");
 const {data:client}=await db().from("crm_records").select("rid,data").eq("entity","clients").eq("rid",client_rid).is("deleted_at",null).maybeSingle();
 if(!client) throw new HttpError(404,"Fiche client introuvable.");
 const phone=clean(b.whatsapp_phone||client.data?.phone,30).replace(/\D/g,"");
 if(b.whatsapp_consent===true&&!/^[0-9]{8,15}$/.test(phone)) throw new HttpError(400,"Numéro WhatsApp international valide requis pour enregistrer le consentement.");
 if(b.date_emission&&b.date_emission>date_echeance) throw new HttpError(400,"La date d'émission ne peut pas être postérieure à l'échéance.");
 const {data,error}=await db().from("crm_recouvrement_factures").insert({
   numero,client_rid,designation,montant_ttc,date_emission:b.date_emission||day(0),date_echeance,
   whatsapp_consent:b.whatsapp_consent===true,whatsapp_phone:phone||null,created_by:op.user_id
 }).select("*").single();
 if(error) throw new HttpError(error.code==="23505"?409:400,error.message);
 return data;
}
async function payment(b:any,op:any){
 const id=clean(b.facture_id,60), montant=Math.round(Number(b.montant)), mode=clean(b.mode,30);
 if(!id||!Number.isSafeInteger(montant)||montant<=0||!["especes","mobile_money","virement","cheque","autre"].includes(mode)) throw new HttpError(400,"Paiement invalide.");
 const {data,error}=await db().rpc("crm_recouvrement_enregistrer_paiement",{
  p_facture_id:id,p_montant:montant,p_date_paiement:b.date_paiement||day(0),p_mode:mode,
  p_reference:clean(b.reference,100)||null,p_note:clean(b.note,500)||null,p_user_id:op.user_id
 });
 if(error) throw new HttpError(409,error.message);
 return data;
}
async function sendStage(f:any,palier:number,op:any){
 if(!PALIERS.includes(palier as any)) throw new HttpError(400,"Palier inconnu.");
 const joursRetard=Math.floor((Date.now()-Date.parse(f.date_echeance+"T00:00:00Z"))/864e5);
 if(joursRetard<palier||palier<=Number(f.dernier_palier||0)) throw new HttpError(409,"Ce palier n'est pas encore dû ou a déjà été traité.");
 if(!f.whatsapp_consent||!f.whatsapp_phone) throw new HttpError(409,"Consentement WhatsApp ou numéro manquant.");
 const {data:client}=await db().from("crm_records").select("rid,data").eq("entity","clients").eq("rid",f.client_rid).is("deleted_at",null).maybeSingle();
 if(!client) throw new HttpError(404,"Fiche client introuvable.");
 const {data:reservation,error:reserveError}=await db().rpc("crm_recouvrement_reserver_relance",{p_facture_id:f.id,p_palier:palier,p_modele:MODELES[palier],p_user_id:op?.user_id??null});
 if(reserveError) throw new HttpError(409,reserveError.message);
 const nom=clean(client.data?.nom||"Client",100), reste=Number(f.montant_ttc)-Number(f.montant_regle);
 const next=palier===90?null:day((palier===60?30:15));
 const vars=[nom,f.numero,String(reste),next||""].filter(Boolean);
 const preview=FR[palier]({nom,numero:f.numero,reste:reste.toLocaleString("fr-FR"),prochaine:next||"immédiatement"});
 let result:any;
 try {
  result=await sendTemplate(deps,{user_id:op?.user_id??null,nom:op?.nom||"SANIX Recouvrement"},{client_rid:f.client_rid,to:f.whatsapp_phone,template:MODELES[palier],lang:"fr",params:vars,preview,consent:true});
 } catch(e) {
  await db().from("crm_recouvrement_relances").update({statut:"echec",erreur:errMsg(e),contenu:preview}).eq("id",reservation);
  throw e;
 }
 const {error}=await db().from("crm_recouvrement_relances").update({contenu:preview,statut:"envoye",wa_message_id:result.wa_message_id,date_prochaine_etape:next,envoye_par:op?.user_id||null,sent_at:new Date().toISOString()}).eq("id",reservation);
 if(error) throw new Error(error.message);
 await db().from("crm_recouvrement_factures").update({dernier_palier:palier,prochaine_relance_at:next?new Date(next+"T09:00:00Z").toISOString():null,updated_at:new Date().toISOString()}).eq("id",f.id);
 return {ok:true,wa_message_id:result.wa_message_id,preview,next};
}

// ───────────── Envoi de la facture au client (e-mail / WhatsApp) ─────────────
const BASE_OK=/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/;
async function baseLien(b?:string){
 const {data:cfg}=await db().from("crm_recouvrement_config").select("lien_base").eq("id",1).single();
 if(b&&BASE_OK.test(b)&&b!==cfg?.lien_base){await db().from("crm_recouvrement_config").update({lien_base:b,updated_at:new Date().toISOString()}).eq("id",1);return b;}
 return cfg?.lien_base||Deno.env.get("APP_URL")?.replace(/\/$/,"")||"";
}
async function chargerFacture(id:string){
 const {data:f,error}=await db().from("crm_recouvrement_factures").select("*").eq("id",id).maybeSingle();
 if(error||!f) throw new HttpError(404,"Facture introuvable.");
 const {data:client}=await db().from("crm_records").select("rid,data").eq("entity","clients").eq("rid",f.client_rid).is("deleted_at",null).maybeSingle();
 return {f,client,contact:{email:String(client?.data?.email||""),phone:String(f.whatsapp_phone||client?.data?.phone||""),whatsapp_consent:f.whatsapp_consent===true}};
}
async function dernierLien(fid:string){
 const {data}=await db().from("crm_facture_liens").select("id,token,expire_at").eq("facture_id",fid).gt("expire_at",new Date(Date.now()+7*864e5).toISOString()).order("created_at",{ascending:false}).limit(1).maybeSingle();
 return data as {id:string;token:string;expire_at:string}|null;
}
const msgVars=(f:any,client:any,url:string)=>({nom:clean(client?.data?.nom||"Client",100),numero:f.numero,reste:Number(f.montant_ttc)-Number(f.montant_regle),echeance:String(f.date_echeance),lien:url});
/** Saisie des contacts du client depuis le registre : fiche client (e-mail, téléphone) + consentement WhatsApp (valable pour toutes ses factures). */
async function enregistrerContacts(b:any,op:any){
 const {f}=await chargerFacture(clean(b.facture_id,60));
 const email=clean(b.email,254).toLowerCase(), phone=clean(b.phone,30).replace(/[^\d]/g,"");
 if(email&&!emailValide(email)) throw new HttpError(400,"Adresse e-mail invalide.");
 if(phone&&!telValide(phone)) throw new HttpError(400,"Numéro invalide : format international, 8 à 15 chiffres (ex. 2250700000000).");
 if(b.whatsapp_consent===true&&!phone) throw new HttpError(400,"Le consentement WhatsApp exige un numéro.");
 const patch:Record<string,string>={}; if(email) patch.email=email; if(phone) patch.phone="+"+phone;
 if(Object.keys(patch).length){
  const {error}=await db().rpc("crm_put",{p_entity:"clients",p_rid:f.client_rid,p_patch:patch,p_origin:"crm",p_actor:op.nom||"recouvrement",p_protect:false,p_base:null,p_client_ts:null,p_natural:false});
  if(error) throw new HttpError(409,"Fiche client non modifiée : "+error.message);
 }
 const maj:any={updated_at:new Date().toISOString()};
 if(phone) maj.whatsapp_phone=phone;
 if(typeof b.whatsapp_consent==="boolean") maj.whatsapp_consent=b.whatsapp_consent&&!!phone;
 await db().from("crm_recouvrement_factures").update(maj).eq("client_rid",f.client_rid).in("statut",["impayee","partielle"]);
 const {contact}=await chargerFacture(f.id);
 return {ok:true,canaux:canauxDisponibles(contact)};
}
/** Enregistre l'instantané de la facture émise (réutilise le lien existant si le contenu est identique : un lien déjà envoyé reste valable). */
async function preparerFacture(b:any,op:any){
 const {f,client,contact}=await chargerFacture(clean(b.facture_id,60));
 const html=String(b.html||"");
 if(!/^<!DOCTYPE html>/i.test(html)||html.length<1000||html.length>800000||!html.includes(f.numero)) throw new HttpError(400,"Instantané de facture invalide ou ne correspondant pas à la facture.");
 const base=await baseLien(clean(b.base,120));
 if(!base) throw new HttpError(409,"Adresse publique du CRM inconnue : ouvrez le registre depuis l'adresse https du CRM.");
 const {data:last}=await db().from("crm_facture_liens").select("id,token,html,expire_at").eq("facture_id",f.id).gt("expire_at",new Date(Date.now()+7*864e5).toISOString()).order("created_at",{ascending:false}).limit(1).maybeSingle();
 let lien=last&&last.html===html?last:null;
 if(!lien){
  const raw=crypto.getRandomValues(new Uint8Array(24)); const token=[...raw].map(x=>x.toString(16).padStart(2,"0")).join("");
  const {data,error}=await db().from("crm_facture_liens").insert({facture_id:f.id,token,html,cree_par:op?.user_id??null}).select("id,token,expire_at").single();
  if(error) throw new Error(error.message); lien=data as any;
 }
 const url=lienFacture(base,lien!.token), v=msgVars(f,client,url);
 const em=messageEmail(v,Date.now(),await premierEnvoi(f.id)); return {lien_id:lien!.id,url,niveau:em.niveau,niveau_libelle:LIBELLE_NIVEAU[em.niveau],retard:retardJours(v.echeance),canaux:canauxDisponibles(contact),contact:{email:contact.email,phone:contact.phone,consent:contact.whatsapp_consent},email:{to:contact.email,subject:em.subject,body:em.body},whatsapp:{to:contact.phone,texte:texteWhatsapp(v),modele:MODELE_WA_FACTURE}};
}
type Msg={objet:string|null;corps:string;params:string[]|null};
/** Compose le message EXACT (objet, texte, variables) qui sera envoyé : c'est ce texte que la Direction voit avant l'envoi. */
async function composer(factureId:string,canal:Canal){
 const {f,client,contact}=await chargerFacture(factureId);
 if(!["impayee","partielle"].includes(f.statut)) throw new HttpError(409,"Cette facture n'est plus à régler : rien à envoyer.");
 if(!canauxDisponibles(contact).includes(canal)) throw new HttpError(409,canal==="email"?"Aucune adresse e-mail valide sur la fiche client.":"WhatsApp : numéro valide et consentement du client requis.");
 const lien=await dernierLien(f.id); if(!lien) throw new HttpError(409,"Aucun instantané valide de la facture : ouvrez le registre pour le générer.");
 const base=await baseLien(); if(!base) throw new HttpError(409,"Adresse publique du CRM inconnue.");
 const v=msgVars(f,client,lienFacture(base,lien.token)), dest=canal==="email"?contact.email.trim():normPhone(contact.phone);
 const msg:Msg=canal==="email"?(()=>{const m=messageEmail(v,Date.now(),true);return {objet:m.subject,corps:m.body,params:null};})():{objet:null,corps:texteWhatsapp(v),params:varsWhatsapp(v)};
 return {f,lien,dest,msg};
}
/** Expédie le message tel quel et journalise (envoyé ou échec). */
async function expedier(f:any,lienId:string,canal:Canal,dest:string,msg:Msg,mode:"manuel"|"automatique",op:any){
 const actor={user_id:op?.user_id??null,nom:op?.nom||"Envoi automatique des factures"};
 try{
  if(canal==="email") await sendMail(await gmailDeps(),actor,{client_rid:f.client_rid,to:dest,subject:msg.objet||"",body:msg.corps,from_name:"SANIX AFRICA",relance_jours:7});
  else{
   const last=await deps.store.lastInboundAt(dest);
   if(op?.user_id&&last&&Date.now()-Date.parse(last)<FENETRE_MS) await sendText(deps,{user_id:op.user_id,nom:actor.nom},{client_rid:f.client_rid,to:dest,text:msg.corps});
   else await sendTemplate(deps,actor,{client_rid:f.client_rid,to:dest,template:MODELE_WA_FACTURE,lang:"fr",params:msg.params||[],preview:msg.corps,consent:true});
  }
 }catch(e){
  await db().from("crm_facture_envois").insert({facture_id:f.id,lien_id:lienId,canal,mode,destinataire:dest,statut:"echec",erreur:errMsg(e).slice(0,300),envoye_par:op?.user_id??null});
  throw e;
 }
 await db().from("crm_facture_envois").insert({facture_id:f.id,lien_id:lienId,canal,mode,destinataire:dest,statut:"envoye",envoye_par:op?.user_id??null});
 return {ok:true,canal,destinataire:dest};
}
/** Envoi manuel : l'opérateur a vu l'aperçu dans la fenêtre d'envoi et clique sur « Envoyer maintenant ». */
async function envoyerFacture(factureId:string,canal:Canal,mode:"manuel"|"automatique",op:any){
 const c=await composer(factureId,canal);
 return expedier(c.f,c.lien.id,canal,c.dest,c.msg,mode,op);
}
/** Envoi automatique AVEC validation : le message exact est mis en file, rien ne part avant l'accord de la Direction. */
async function mettreEnFile(factureId:string,canal:Canal){
 const c=await composer(factureId,canal);
 const {error}=await db().from("crm_facture_file").insert({facture_id:c.f.id,lien_id:c.lien.id,canal,destinataire:c.dest,objet:c.msg.objet,corps:c.msg.corps,params:c.msg.params,reste:Number(c.f.montant_ttc)-Number(c.f.montant_regle)});
 if(error&&error.code!=="23505") throw new Error(error.message);
}
/** La Direction valide : envoi du texte exact qu'elle a lu (jamais recomposé). Périmé si la facture a changé entre-temps. */
async function envoyerDeLaFile(id:string,op:any){
 const {data:q}=await db().from("crm_facture_file").select("*").eq("id",id).maybeSingle();
 if(!q) throw new HttpError(404,"Message introuvable.");
 if(q.statut!=="a_valider") throw new HttpError(409,"Ce message n'est plus en attente.");
 const {f}=await chargerFacture(q.facture_id);
 const maj=(patch:any)=>db().from("crm_facture_file").update({...patch,decide_par:op.user_id,decide_at:new Date().toISOString()}).eq("id",id);
 if(!["impayee","partielle"].includes(f.statut)||Number(f.montant_ttc)-Number(f.montant_regle)!==Number(q.reste)){
  await maj({statut:"periime"}); throw new HttpError(409,"La facture a changé depuis la préparation du message (paiement ou statut) : message annulé, un nouveau sera préparé.");
 }
 try{
  const r=await expedier(f,q.lien_id,q.canal as Canal,q.destinataire,{objet:q.objet,corps:q.corps,params:q.params},"automatique",op);
  await maj({statut:"envoye",erreur:null}); return r;
 }catch(e){await db().from("crm_facture_file").update({erreur:errMsg(e).slice(0,300)}).eq("id",id); throw e;}
}
/** Passage automatique : factures impayées avec instantané, jamais envoyées, selon le canal configuré. */
async function envoiAutoFactures(canalCfg:CanalCfg,validation:boolean){
 let envoyees=0,ignorees=0,erreurs=0,preparees=0;
 const {data}=await db().rpc("crm_facture_a_envoyer",{p_n:10});
 for(const r of (data??[]) as {facture_id:string}[]){
  try{
   const {contact}=await chargerFacture(r.facture_id); const canal=canalAuto(canalCfg,contact);
   if(!canal){ignorees++;continue;}
   if(validation){await mettreEnFile(r.facture_id,canal);preparees++;} else {await envoyerFacture(r.facture_id,canal,"automatique",null); envoyees++;}
  }catch(e){erreurs++;console.error("envoi facture auto",r.facture_id,errMsg(e));}
 }
 return {factures_a_valider:preparees,factures_envoyees:envoyees,factures_ignorees:ignorees,factures_erreurs:erreurs};
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS") return new Response(null,{headers:cors(req)});
 if(req.method!=="POST") return json(req,{error:"Méthode non autorisée"},405);
 try{
  const b=await req.json().catch(()=>({})) as Record<string,any>, action=String(b.action||"");
  if(action==="facture_publique"){
   const {data,error}=await db().rpc("crm_facture_lien_lire",{p_token:clean(b.token,60)});
   if(error) throw new Error(error.message);
   if(!data) throw new HttpError(404,"Lien invalide ou expiré.");
   return json(req,data);
  }
  if(action==="run_due"){
   const expected=await cronSecret(); if(!expected||!safeEqual(req.headers.get("x-cron-secret")||"",expected)) throw new HttpError(401,"Secret planificateur invalide.");
   const {data:cfg}=await db().from("crm_recouvrement_config").select("actif,mode_envoi,heure_envoi,facture_auto,facture_canal,facture_validation").eq("id",1).single();
   const h=new Date().getUTCHours(), debut=Number(cfg?.heure_envoi||9);
   if(h<debut||h>=debut+8) return json(req,{ok:true,statut:"hors_horaire",sent:0,skipped:0,errors:0});
   const auto=cfg?.facture_auto===true?await envoiAutoFactures((cfg.facture_canal||"email") as CanalCfg,cfg.facture_validation!==false):{factures_a_valider:0,factures_envoyees:0,factures_ignorees:0,factures_erreurs:0};
   if(!cfg?.actif||cfg.mode_envoi!=="automatique") return json(req,{ok:true,statut:"pause",sent:0,skipped:0,errors:0,...auto});
   const rows=await listFactures(); let sent=0,skipped=0,errors=0;
   for(const f of rows){
    if(!["impayee","partielle"].includes(f.statut)||f.montant_regle>=f.montant_ttc) continue;
    const days=Math.floor((Date.now()-Date.parse(f.date_echeance+"T00:00:00Z"))/864e5);
    const palier=[...PALIERS].reverse().find(p=>days>=p&&p>Number(f.dernier_palier||0));
    if(!palier) continue;
    try{await sendStage(f,palier,null);sent++;}catch(e){errors++;console.error("relance facture",f.id,errMsg(e));}
   }
   return json(req,{ok:true,sent,skipped,errors,...auto});
  }
  const op=await requireOperator(req);
  if(!["direction","admin"].includes(op.role)) throw new HttpError(403,"Accès au recouvrement réservé à la Direction et à l administration.");
  if(action==="config"){
   const patch:any={};
   if(typeof b.actif==="boolean") patch.actif=b.actif;
   if(["validation","automatique"].includes(String(b.mode_envoi))) patch.mode_envoi=b.mode_envoi;
   if(["email","whatsapp","email_puis_whatsapp"].includes(String(b.facture_canal))) patch.facture_canal=b.facture_canal;
   if(typeof b.facture_validation==="boolean") patch.facture_validation=b.facture_validation;
   if(typeof b.facture_auto==="boolean"){
    if(b.facture_auto&&!(await baseLien(clean(b.base,120)))) throw new HttpError(409,"Adresse publique du CRM inconnue : activez depuis l'adresse https du CRM.");
    patch.facture_auto=b.facture_auto;
   }
   if(b.update===true){
    const {data,error}=await db().from("crm_recouvrement_config").update({...patch,updated_at:new Date().toISOString()}).eq("id",1).select("*").single();
    if(error) throw new Error(error.message); return json(req,{config:data});
   }
   const {data,error}=await db().from("crm_recouvrement_config").select("*").eq("id",1).single();
   if(error) throw new Error(error.message); return json(req,{config:data});
  }
  if(action==="list"){
   const factures=await listFactures();
   const ids=factures.map((x:any)=>x.id);
   const [lk,ev]=ids.length?await Promise.all([db().from("crm_facture_liens").select("facture_id").in("facture_id",ids).gt("expire_at",new Date(Date.now()+7*864e5).toISOString()),db().from("crm_facture_envois").select("facture_id,canal,mode,statut,created_at").in("facture_id",ids).order("created_at",{ascending:false}).limit(500)]):[{data:[]},{data:[]}];
   const avecLien=new Set((lk.data??[]).map((x:any)=>x.facture_id)); const dernier=new Map<string,any>();
   for(const e of (ev.data??[]) as any[]) if(!dernier.has(e.facture_id)) dernier.set(e.facture_id,e);
   for(const x of factures as any[]){x.a_lien=avecLien.has(x.id);x.dernier_envoi=dernier.get(x.id)??null;}
   const {data:file}=await db().from("crm_facture_file").select("id,facture_id,canal,destinataire,objet,corps,reste,erreur,created_at").eq("statut","a_valider").order("created_at",{ascending:true}).limit(100);
   const {data:rows,error}=await db().from("crm_records").select("rid,data").eq("entity","clients").is("deleted_at",null).order("updated_at",{ascending:false}).limit(1500);
   if(error) throw new Error(error.message);
   const clients=(rows??[]).map((x:any)=>({rid:x.rid,nom:String(x.data?.nom||""),phone:String(x.data?.phone||""),email:String(x.data?.email||"")})).filter((x:any)=>x.nom);
   return json(req,{factures,clients,file:file??[]});
  }
  if(action==="contact_save") return json(req,await enregistrerContacts(b,op));
  if(action==="invoice_manual_log"){   // « Un par un (manuel) » : l'opérateur a envoyé lui-même depuis sa messagerie / WhatsApp : on le consigne
   if(!["email","whatsapp"].includes(String(b.canal))) throw new HttpError(400,"Canal inconnu.");
   const c=await composer(clean(b.facture_id,60),b.canal as Canal);
   await db().from("crm_facture_envois").insert({facture_id:c.f.id,lien_id:c.lien.id,canal:b.canal,mode:"manuel",destinataire:c.dest,statut:"envoye",envoye_par:op.user_id});
   return json(req,{ok:true});
  }
  if(action==="queue_send") return json(req,await envoyerDeLaFile(clean(b.id,60),op));
  if(action==="queue_reject"){
   const {error}=await db().from("crm_facture_file").update({statut:"rejete",decide_par:op.user_id,decide_at:new Date().toISOString()}).eq("id",clean(b.id,60)).eq("statut","a_valider");
   if(error) throw new Error(error.message); return json(req,{ok:true});
  }
  if(action==="invoice_prepare") return json(req,await preparerFacture(b,op));
  if(action==="invoice_send"){
   if(!["email","whatsapp"].includes(String(b.canal))) throw new HttpError(400,"Canal inconnu.");
   return json(req,await envoyerFacture(clean(b.facture_id,60),b.canal as Canal,"manuel",op));
  }
  if(action==="create") return json(req,{facture:await createFacture(b,op)});
  if(action==="payment") return json(req,{facture:await payment(b,op)});
  if(action==="send_stage"){
   const {data:f,error}=await db().from("crm_recouvrement_factures").select("*").eq("id",clean(b.facture_id,60)).maybeSingle();
   if(error||!f) throw new HttpError(404,"Facture introuvable.");
   if(!["impayee","partielle"].includes(f.statut)) throw new HttpError(409,"Cette facture ne nécessite plus de relance.");
   return json(req,await sendStage(f,Number(b.palier),op));
  }
  throw new HttpError(400,"Action inconnue.");
 }catch(e){return fail(req,e);}
});
