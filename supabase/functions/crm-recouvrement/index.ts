// SANIX CRM — facturation et recouvrement préventif.
import { cors, errMsg, HttpError, json, requireOperator, db, cronSecret, safeEqual } from "../_shared/core.ts";
import { sendTemplate, WaError } from "../_shared/wacrm.ts";
import { deps } from "../_shared/wacrm_store.ts";

const PALIERS = [15,30,45,60,90] as const;
const MODELES: Record<number,string> = {
  15:"sanix_recouvrement_j15", 30:"sanix_recouvrement_j30", 45:"sanix_recouvrement_j45",
  60:"sanix_recouvrement_j60", 90:"sanix_recouvrement_j90"
};
const FR: Record<number,(v:any)=>string> = {
  15:v=>`Bonjour ${v.nom}, votre facture ${v.numero} de ${v.reste} FCFA reste impayée. Nous vous prévenons que dans 15 jours, votre compte SANIX CRM passera en mode lecture seule. Régularisez avant le ${v.prochaine} pour éviter cette mesure. Comptabilité SANIX.`,
  30:v=>`Bonjour ${v.nom}, malgré nos précédentes relances, la facture ${v.numero} reste impayée. Dans 15 jours, la création de nouveaux documents dans SANIX CRM sera bloquée. Merci de régulariser avant le ${v.prochaine} ou de contacter notre comptabilité. SANIX AFRICA.`,
  45:v=>`Bonjour ${v.nom}, votre facture ${v.numero} reste impayée. Dans 15 jours, votre licence SANIX CRM sera suspendue, avec accès limité à l'export de vos données. Régularisez avant le ${v.prochaine}. SANIX AFRICA.`,
  60:v=>`Bonjour ${v.nom}, votre facture ${v.numero} demeure impayée. Dans 30 jours, votre dossier pourra être transmis au service contentieux pour recouvrement. Merci de régulariser ou de convenir d'un échéancier avant le ${v.prochaine}. SANIX AFRICA.`,
  90:v=>`Bonjour ${v.nom}, dernier avis concernant la facture ${v.numero}, toujours impayée. Votre dossier est désormais susceptible d'être transmis au service contentieux pour examen d'une procédure de recouvrement. Contactez immédiatement notre Direction pour une dernière tentative amiable. SANIX AFRICA.`
};
const fail=(req:Request,e:unknown)=>e instanceof HttpError||e instanceof WaError?json(req,{error:e.message},e.status):(console.error("crm-recouvrement",errMsg(e)),json(req,{error:"Erreur interne"},500));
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
 const {data:f,error:fe}=await db().from("crm_recouvrement_factures").select("*").eq("id",id).maybeSingle();
 if(fe||!f) throw new HttpError(404,"Facture introuvable.");
 if(["reglee","annulee"].includes(f.statut)||montant>Number(f.montant_ttc)-Number(f.montant_regle)) throw new HttpError(409,"Le montant dépasse le solde restant ou la facture est clôturée.");
 const {error}=await db().from("crm_recouvrement_paiements").insert({facture_id:id,montant,date_paiement:b.date_paiement||day(0),mode,reference:clean(b.reference,100)||null,note:clean(b.note,500)||null,enregistre_par:op.user_id});
 if(error) throw new HttpError(400,error.message);
 const total=Number(f.montant_regle)+montant, statut=total>=Number(f.montant_ttc)?"reglee":"partielle";
 const {data:updated,error:ue}=await db().from("crm_recouvrement_factures").update({montant_regle:total,statut,updated_at:new Date().toISOString(),prochaine_relance_at:null}).eq("id",id).select("*").single();
 if(ue) throw new Error(ue.message);
 await db().from("crm_recouvrement_relances").update({statut:"annule"}).eq("facture_id",id).in("statut",["prepare"]);
 return updated;
}
async function sendStage(f:any,palier:number,op:any){
 if(!PALIERS.includes(palier as any)) throw new HttpError(400,"Palier inconnu.");
 const {data:existing}=await db().from("crm_recouvrement_relances").select("id,statut").eq("facture_id",f.id).eq("palier",palier).maybeSingle();
 if(existing && ["envoye","remis","lu","prepare"].includes(existing.statut)) throw new HttpError(409,"Ce préavis a déjà été préparé ou envoyé pour cette facture.");
 const {data:reservation,error:reserveError}=await db().from("crm_recouvrement_relances").upsert({facture_id:f.id,palier,canal:"whatsapp",modele:MODELES[palier],contenu:"Préparation de l'envoi",statut:"prepare",envoye_par:op?.user_id||null},{onConflict:"facture_id,palier"}).select("id").single();
 if(reserveError) throw new Error(reserveError.message);
 if(!f.whatsapp_consent||!f.whatsapp_phone) throw new HttpError(409,"Consentement WhatsApp ou numéro manquant.");
 const {data:client}=await db().from("crm_records").select("rid,data").eq("entity","clients").eq("rid",f.client_rid).is("deleted_at",null).maybeSingle();
 if(!client) throw new HttpError(404,"Fiche client introuvable.");
 const nom=clean(client.data?.nom||"Client",100), reste=Number(f.montant_ttc)-Number(f.montant_regle);
 const next=palier===90?null:day((palier===60?30:15));
 const vars=[nom,f.numero,String(reste),next||""].filter(Boolean);
 const preview=FR[palier]({nom,numero:f.numero,reste:reste.toLocaleString("fr-FR"),prochaine:next||"immédiatement"});
 let result:any;
 try {
  result=await sendTemplate(deps,{user_id:op?.user_id??null,nom:op?.nom||"SANIX Recouvrement"},{client_rid:f.client_rid,to:f.whatsapp_phone,template:MODELES[palier],lang:"fr",params:vars,preview,consent:true});
 } catch(e) {
  await db().from("crm_recouvrement_relances").update({statut:"echec",erreur:errMsg(e),contenu:preview}).eq("id",reservation.id);
  throw e;
 }
 const {error}=await db().from("crm_recouvrement_relances").update({contenu:preview,statut:"envoye",wa_message_id:result.wa_message_id,date_prochaine_etape:next,envoye_par:op?.user_id||null,sent_at:new Date().toISOString()}).eq("id",reservation.id);
 if(error) throw new Error(error.message);
 await db().from("crm_recouvrement_factures").update({dernier_palier:palier,prochaine_relance_at:next?new Date(next+"T09:00:00Z").toISOString():null,updated_at:new Date().toISOString()}).eq("id",f.id);
 return {ok:true,wa_message_id:result.wa_message_id,preview,next};
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS") return new Response(null,{headers:cors(req)});
 if(req.method!=="POST") return json(req,{error:"Méthode non autorisée"},405);
 try{
  const b=await req.json().catch(()=>({})) as Record<string,any>, action=String(b.action||"");
  if(action==="run_due"){
   const expected=await cronSecret(); if(!expected||!safeEqual(req.headers.get("x-cron-secret")||"",expected)) throw new HttpError(401,"Secret planificateur invalide.");
   const {data:cfg}=await db().from("crm_recouvrement_config").select("actif,mode_envoi,heure_envoi").eq("id",1).single();
   if(!cfg?.actif||cfg.mode_envoi!=="automatique") return json(req,{ok:true,statut:"pause",sent:0,skipped:0,errors:0});
   if(new Date().getUTCHours()<Number(cfg.heure_envoi||9)||new Date().getUTCHours()>=Number(cfg.heure_envoi||9)+8) return json(req,{ok:true,statut:"hors_horaire",sent:0,skipped:0,errors:0});
   const rows=await listFactures(); let sent=0,skipped=0,errors=0;
   for(const f of rows){
    if(!["impayee","partielle"].includes(f.statut)||f.montant_regle>=f.montant_ttc) continue;
    const days=Math.floor((Date.now()-Date.parse(f.date_echeance+"T00:00:00Z"))/864e5);
    const palier=[...PALIERS].reverse().find(p=>days>=p&&p>Number(f.dernier_palier||0));
    if(!palier) continue;
    try{await sendStage(f,palier,null);sent++;}catch(e){errors++;console.error("relance facture",f.id,errMsg(e));}
   }
   return json(req,{ok:true,sent,skipped,errors});
  }
  const op=await requireOperator(req);
  if(action==="config"){
   if(!["direction","admin"].includes(op.role)) throw new HttpError(403,"Activation réservée à la Direction ou à l administration.");
   const patch:any={};
   if(typeof b.actif==="boolean") patch.actif=b.actif;
   if(["validation","automatique"].includes(String(b.mode_envoi))) patch.mode_envoi=b.mode_envoi;
   if(b.update===true){
    const {data,error}=await db().from("crm_recouvrement_config").update({...patch,updated_at:new Date().toISOString()}).eq("id",1).select("*").single();
    if(error) throw new Error(error.message); return json(req,{config:data});
   }
   const {data,error}=await db().from("crm_recouvrement_config").select("*").eq("id",1).single();
   if(error) throw new Error(error.message); return json(req,{config:data});
  }
  if(action==="list"){
   const factures=await listFactures();
   const {data:rows,error}=await db().from("crm_records").select("rid,data").eq("entity","clients").is("deleted_at",null).order("updated_at",{ascending:false}).limit(1500);
   if(error) throw new Error(error.message);
   const clients=(rows??[]).map((x:any)=>({rid:x.rid,nom:String(x.data?.nom||""),phone:String(x.data?.phone||""),email:String(x.data?.email||"")})).filter((x:any)=>x.nom);
   return json(req,{factures,clients});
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
