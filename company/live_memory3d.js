// SANIX AI — cerveau humain anatomique rotatif, agents fixés au cortex et hippocampes mémoriels.
// Le cerveau, les agents corticaux et les voies neuronales tournent comme un seul ensemble.
import * as THREE from "./vendor/three.bundle.js";
const TAU=Math.PI*2, clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
function brainSurfacePoint(n,side,extra=0){
 const u=Math.atan2(n.z,n.y),v=Math.asin(clamp(n.x,-1,1));
 const folds=.040*Math.sin(15*u+3*Math.sin(5*v))+.026*Math.sin(23*u-4*v)+.016*Math.sin(31*v+2*Math.sin(7*u));
 const r=1+folds+extra;
 // Bord médial proche de la ligne interhémisphérique ; volume plus large et ovale.
 return new THREE.Vector3(side*(.065+Math.abs(n.x)*1.32*r),n.y*1.30*r,n.z*1.08*r);
}
function makeHemisphere(side){
 const geo=new THREE.SphereGeometry(1,96,72),p=geo.attributes.position,n=new THREE.Vector3();
 for(let i=0;i<p.count;i++){n.set(p.getX(i),p.getY(i),p.getZ(i)).normalize();const q=brainSurfacePoint(n,side);p.setXYZ(i,q.x-side*.88,q.y,q.z);}
 geo.computeVertexNormals();
 const mat=new THREE.MeshPhysicalMaterial({color:side>0?0x72c9e7:0x62b9dc,metalness:.02,roughness:.32,clearcoat:.8,clearcoatRoughness:.2,transparent:true,opacity:.43,depthWrite:false,side:THREE.DoubleSide,emissive:0x092d48,emissiveIntensity:.22});
 const mesh=new THREE.Mesh(geo,mat);
 // Les deux surfaces se rejoignent presque sur la ligne médiane, sans large fente.
 // Chaque hémisphère reste un volume indépendant pour conserver le relief bilatéral.
 mesh.position.x=side*.88;
 return mesh;
}
function makeSulci(group,side){
 const mat=new THREE.MeshBasicMaterial({color:0x164c68,transparent:true,opacity:.38});
 // Sillons corticaux courbes, répartis sur la surface de chaque hémisphère.
 for(let j=0;j<15;j++){
  const pts=[];const lat=-1.05+j*.15;
  for(let k=0;k<=42;k++){const a=-1.25+k*2.5/42;const n=new THREE.Vector3(Math.cos(lat)*Math.sin(a),Math.sin(lat)+.045*Math.sin(a*5+j),Math.cos(lat)*Math.cos(a)).normalize();const q=brainSurfacePoint(n,side,.012);pts.push(q);}
  group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),64,.009,5,false),mat));
 }
}
function makeCerebellum(group){
 const g=new THREE.Group();g.position.set(0,-1.10,-.72);g.scale.set(1.05,.58,.72);group.add(g);
 const geo=new THREE.SphereGeometry(.72,72,48),p=geo.attributes.position;
 for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),f=.035*Math.sin(y*44+Math.sin(x*8)*2)+.018*Math.sin(y*71+x*6);p.setXYZ(i,x*(1+f),y*(1+f),z*(1+f));}
 geo.computeVertexNormals();g.add(new THREE.Mesh(geo,new THREE.MeshPhysicalMaterial({color:0x4b9fbd,roughness:.3,transparent:true,opacity:.58,depthWrite:false})));
 const folia=new THREE.MeshBasicMaterial({color:0x17445f,transparent:true,opacity:.72});
 for(let i=0;i<21;i++){const y=-.55+i*.055,pts=[];for(let k=0;k<=36;k++){const a=-1.35+k*2.7/36,r=Math.sqrt(Math.max(.04,1-(y/.76)**2));pts.push(new THREE.Vector3(Math.sin(a)*.68*r,y+Math.sin(a*3+i)*.012,Math.cos(a)*.46*r));}g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),48,.009,4,false),folia));}
 const stem=new THREE.Mesh(new THREE.CylinderGeometry(.12,.23,1.25,32),new THREE.MeshPhysicalMaterial({color:0x4eabc9,roughness:.3,transparent:true,opacity:.55,depthWrite:false}));stem.position.set(0,-1.53,-.42);group.add(stem);
}
function makeHippocampus(group,side){
 const h=new THREE.Group();h.position.set(side*.57,-.48,-.18);h.rotation.z=side*.22;group.add(h);
 const mat=new THREE.MeshPhysicalMaterial({color:0xf0b45e,emissive:0x7a3c08,emissiveIntensity:.24,roughness:.28,metalness:.02,transparent:true,opacity:.94});
 const parts=[{x:0,y:0,z:0,s:[.19,.17,.58],r:.1},{x:side*.07,y:.14,z:.34,s:[.17,.14,.30],r:-.55},{x:-side*.04,y:-.10,z:-.37,s:[.14,.12,.25],r:.48}];
 for(const a of parts){const m=new THREE.Mesh(new THREE.SphereGeometry(1,36,24),mat);m.position.set(a.x,a.y,a.z);m.scale.set(...a.s);m.rotation.y=a.r;h.add(m);}
 const glow=new THREE.Mesh(new THREE.SphereGeometry(.67,24,16),new THREE.MeshBasicMaterial({color:0xffc36d,transparent:true,opacity:.075,depthWrite:false}));glow.scale.set(.36,.31,1.0);h.add(glow);
 h.userData.mat=mat;h.userData.glow=glow;
 return h;
}
function cortexPosition(i,count,side){
 const t=(i+.5)/Math.max(1,count),a=i*2.399963229728653;
 const n=new THREE.Vector3(Math.sin(a)*Math.sqrt(1-(2*t-1)**2),2*t-1,Math.cos(a)*Math.sqrt(1-(2*t-1)**2));
 return brainSurfacePoint(n,side,.035);
}
function makeLabel(text){
 const c=document.createElement("canvas");c.width=512;c.height=96;const x=c.getContext("2d");x.font="bold 34px system-ui";x.fillStyle="#dffaff";x.shadowColor="#25dfff";x.shadowBlur=14;x.fillText(String(text||"Agent").slice(0,26),8,58);
 const tex=new THREE.CanvasTexture(c);const s=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthTest:false}));s.scale.set(.82,.16,1);return s;
}
export function createMemoryBrain3D(host){
 const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:"high-performance"});renderer.setClearColor(0x000000,0);renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;
 const canvas=renderer.domElement;canvas.className="sanix-memory-brain-3d";canvas.setAttribute("aria-label","Cerveau humain anatomique SANIX, cortex avec agents, hippocampes et flux de mémoire");canvas.style.cssText="position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:2";host.appendChild(canvas);
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(34,1,.1,100);camera.position.set(0,.02,11.8);camera.lookAt(0,-.08,0);
 scene.add(new THREE.HemisphereLight(0xc5efff,0x07172a,1.5));const key=new THREE.DirectionalLight(0xe8f8ff,2.1);key.position.set(-4,5,7);scene.add(key);const fill=new THREE.DirectionalLight(0x36bce8,1.2);fill.position.set(5,1,4);scene.add(fill);const rim=new THREE.DirectionalLight(0x665bff,1.5);rim.position.set(0,3,-5);scene.add(rim);
 const brain=new THREE.Group();scene.add(brain);
 const cortexMats=[];
 const hemiMeshes=[];
 for(const side of [-1,1]){const hemi=makeHemisphere(side);hemi.userData.side=side;hemiMeshes.push(hemi);brain.add(hemi);cortexMats.push(hemi.material);makeSulci(brain,side);}
 // Fissure interhémisphérique, cervelet et tronc cérébral.
 const fissure=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0,1.3,.1),new THREE.Vector3(0,.7,.35),new THREE.Vector3(0,0,.48),new THREE.Vector3(0,-.7,.22)]),48,.025,8,false),new THREE.MeshBasicMaterial({color:0x092b43,transparent:true,opacity:.7}));brain.add(fissure);
 makeCerebellum(brain);
 const hippocampi=[makeHippocampus(brain,-1),makeHippocampus(brain,1)];
 // Hippocampe actif : l'intensité suit l'activité réelle de la mémoire (souvenirs récents) ; un anneau part à chaque nouveau souvenir.
 const hippoState={target:.12,level:.12,bursts:[]};
 function spawnBursts(n){for(let k=0;k<Math.min(3,n);k++)for(const h of hippocampi){const m=new THREE.Mesh(new THREE.RingGeometry(.28,.34,48),new THREE.MeshBasicMaterial({color:0xffd18a,transparent:true,opacity:.9,depthWrite:false,side:THREE.DoubleSide}));m.position.copy(h.position);brain.add(m);hippoState.bursts.push({mesh:m,t0:performance.now()+k*350});}}
 // Les voies neuronales statiques sont volontairement masquées pour dégager la lecture anatomique.
 // Mémoire active : points posés sur le cortex (jamais dans les hippocampes).
 // Hémisphère gauche = souvenirs propres aux agents ; droit = mémoire partagée et connaissances validées.
 const MEM_MAX=180;
 const memoryNodes=new THREE.InstancedMesh(new THREE.SphereGeometry(.05,14,10),new THREE.MeshBasicMaterial({color:0xffffff}),MEM_MAX);
 const memoryHalos=new THREE.InstancedMesh(new THREE.SphereGeometry(.1,12,8),new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.2,depthWrite:false,blending:THREE.AdditiveBlending}),MEM_MAX);
 for(const im of [memoryNodes,memoryHalos]){im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);im.count=0;im.frustumCulled=false;brain.add(im);}
 const dummy=new THREE.Object3D(),tmpV=new THREE.Vector3();
 const memColor=m=>m.statut==="valide"?0x34d399:m.agent_id?0xfbbf24:0xa78bfa;
 // Hémisphères par familles de compétences : gauche = exécution et opérations ; droit = stratégie et intelligence.
 const FAM_LEFT=new Set(["developpement","finance","juridique","gestion","data"]),FAM_RIGHT=new Set(["intelligence","prospection","commercial","marketing","communication","strategie"]);
 let sideByAgent=new Map();
 const hashSide=a=>{let h=0;const k=String(a.id||a.code||"");for(let i=0;i<k.length;i++)h=(h*31+k.charCodeAt(i))>>>0;return h%2?1:-1;};
 const agentSideOf=a=>sideByAgent.get(String(a.id))??hashSide(a);
 const memSideOf=m=>{if(!m)return -1;const s=m.agent_id!=null?sideByAgent.get(String(m.agent_id)):undefined;return s!==undefined?s:((Number(m.id)||0)%2?1:-1);};
 function memoryCortexPosition(k,total,side){
  const t=(k+.5)/Math.max(1,total),a=k*2.399963229728653+(side>0?.9:2.1),rr=Math.sqrt(Math.max(0,1-(2*t-1)**2));
  const n=new THREE.Vector3(Math.sin(a)*rr,2*t-1,Math.cos(a)*rr);
  n.x=Math.sign(n.x||1)*(.28+.72*Math.abs(n.x));n.normalize(); // évite la paroi médiale cachée
  return brainSurfacePoint(n,side,.03);
 }
 // Agents positionnés sur la surface corticale, avec une voie dédiée vers l'hippocampe.
 const agentGroup=new THREE.Group();brain.add(agentGroup);let agentMeshes=[],flowParticles=[],flows=[],flowTex=null,flowPoints=null,flowPts=null,flowCols=null,flowCount=0,lastTw=0,memBase=[],memRows=[],memSide=[],memPos=[],agentSig="",lost=false,lifecycle={};
// Faisceaux neuronaux : agent→hippocampe, agent→souvenirs, agent↔agent (communications réelles).
 const bundleGroup=new THREE.Group();brain.add(bundleGroup);
 const bundleVisible={hippocampe:true,souvenirs:true,communications:true};
 let agentPos=new Map();
 const arcPoints=(p,q,lift,n=14)=>{const mid=p.clone().add(q).multiplyScalar(.5),c=mid.clone().add(mid.clone().normalize().multiplyScalar(lift)),pts=[];for(let i=0;i<=n;i++){const t=i/n,u=1-t;pts.push(new THREE.Vector3(u*u*p.x+2*u*t*c.x+t*t*q.x,u*u*p.y+2*u*t*c.y+t*t*q.y,u*u*p.z+2*u*t*c.z+t*t*q.z));}return pts;};
 const addSegs=(arr,pts,color)=>{for(let i=0;i<pts.length-1;i++){arr.pos.push(pts[i].x,pts[i].y,pts[i].z,pts[i+1].x,pts[i+1].y,pts[i+1].z);if(color)arr.col.push(color.r,color.g,color.b,color.r,color.g,color.b);}};
 // Flux vivant : impulsions lumineuses (avec traîne) qui parcourent les faisceaux ; la cadence suit l'activité réelle (agents actifs, hippocampe).
 const sampleAt=(pts,u)=>{const f=clamp(u,0,1)*(pts.length-1),i=Math.min(pts.length-2,Math.floor(f)),a=pts[i],b=pts[i+1],k=f-i;return [a.x+(b.x-a.x)*k,a.y+(b.y-a.y)*k,a.z+(b.z-a.z)*k];};
 function addFlow(kind,pts,color,count,speed){for(let k=0;k<count&&flows.length<320;k++)flows.push({kind,pts,color:new THREE.Color(color),speed,phase:(k/count+Math.random()*.15)%1});}
 function buildFlowPoints(){
  if(flowPoints){brain.remove(flowPoints);flowPoints.geometry.dispose();flowPoints.material.dispose();flowPoints=null;}
  flowCount=flows.length*3;if(!flowCount)return;
  const g=new THREE.BufferGeometry();flowPts=new Float32Array(flowCount*3);flowCols=new Float32Array(flowCount*3);
  g.setAttribute("position",new THREE.BufferAttribute(flowPts,3).setUsage(THREE.DynamicDrawUsage));g.setAttribute("color",new THREE.BufferAttribute(flowCols,3).setUsage(THREE.DynamicDrawUsage));
  if(!flowTex){const c=document.createElement("canvas");c.width=c.height=48;const x=c.getContext("2d"),gr=x.createRadialGradient(24,24,0,24,24,24);gr.addColorStop(0,"rgba(255,255,255,1)");gr.addColorStop(.35,"rgba(255,255,255,.55)");gr.addColorStop(1,"rgba(255,255,255,0)");x.fillStyle=gr;x.fillRect(0,0,48,48);flowTex=new THREE.CanvasTexture(c);}
  flowPoints=new THREE.Points(g,new THREE.PointsMaterial({size:.3,map:flowTex,vertexColors:true,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,sizeAttenuation:true}));flowPoints.frustumCulled=false;brain.add(flowPoints);
 }
 function animateFlows(now){
  if(!flowPoints)return;const boost=1+hippoState.level*1.4;let o=0;
  for(const f of flows){const vis=bundleVisible[f.kind]!==false,u=(f.phase+now*.001*f.speed*boost)%1,fade=vis?Math.sin(Math.PI*u):0;
   for(let k=0;k<3;k++){const p=sampleAt(f.pts,(u-k*.045+1)%1),w=fade*(1-k*.33)*(k===0?1.2:1);flowPts[o]=p[0];flowPts[o+1]=p[1];flowPts[o+2]=p[2];flowCols[o]=f.color.r*w;flowCols[o+1]=f.color.g*w;flowCols[o+2]=f.color.b*w;o+=3;}}
  flowPoints.geometry.attributes.position.needsUpdate=true;flowPoints.geometry.attributes.color.needsUpdate=true;
 }
 // Neurones qui s'allument par éclats (phases décalées) et respiration des agents ; faisceaux qui scintillent.
 function twinkle(now){
  const n=memoryNodes.count;if(n&&now-lastTw>=40){lastTw=now;
   for(let i=0;i<n;i++){const ph=(i*.6180339)%1,s=Math.max(0,Math.sin(now*.0016*(.7+ph*.8)+ph*TAU)),e=Math.pow(s,10);
    dummy.position.copy(memPos[i]);dummy.scale.setScalar((memBase[i]||1)*(1+.55*e));dummy.updateMatrix();memoryNodes.setMatrixAt(i,dummy.matrix);
    dummy.scale.setScalar((memBase[i]||1)*(1+1.1*e));dummy.updateMatrix();memoryHalos.setMatrixAt(i,dummy.matrix);}
   memoryNodes.instanceMatrix.needsUpdate=true;memoryHalos.instanceMatrix.needsUpdate=true;}
  for(const m of agentMeshes){const act=m.agent?.etat==="actif"||m.agent?.etat==="en_cours",b=.5+.5*Math.sin(now*(act?.0065:.0028)+m.idx*1.7);m.halo.scale.setScalar(1+(act?.5:.22)*b);m.halo.material.opacity=.16+(act?.26:.1)*b;}
  for(const l of bundleGroup.children){const mat=l.material;if(mat.userData.base===undefined)mat.userData.base=mat.opacity;mat.opacity=mat.userData.base*(.8+.2*Math.sin(now*.0024+(l.userData.kind==="souvenirs"?1.3:l.userData.kind==="communications"?2.6:0)));}
 }
 function rebuildBundles(links){
  flows=[];
  for(let i=bundleGroup.children.length-1;i>=0;i--){const o=bundleGroup.children[i];bundleGroup.remove(o);o.geometry?.dispose?.();o.material?.dispose?.();}
  const mk=(kind,arr,mat)=>{if(!arr.pos.length){mat.dispose();return;}const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(arr.pos,3));if(arr.col.length)g.setAttribute("color",new THREE.Float32BufferAttribute(arr.col,3));const l=new THREE.LineSegments(g,mat);l.userData.kind=kind;l.visible=bundleVisible[kind];l.frustumCulled=false;bundleGroup.add(l);};
  const A={pos:[],col:[]};for(const m of agentMeshes){const pts=m.curve.getPoints(14);addSegs(A,pts);const act=m.agent?.etat==="actif"||m.agent?.etat==="en_cours";addFlow("hippocampe",pts,0xffc36d,act?3:1,act?.5:.22);}
  mk("hippocampe",A,new THREE.LineBasicMaterial({color:0xffc36d,transparent:true,opacity:.38,depthWrite:false}));
  const B={pos:[],col:[]},per=new Map();
  memRows.forEach((m,i)=>{if(m.agent_id==null)return;const key=String(m.agent_id),p=agentPos.get(key);if(!p||!memPos[i])return;const n=per.get(key)||0;if(n>=6)return;per.set(key,n+1);{const pts=arcPoints(p,memPos[i],.35);addSegs(B,pts,new THREE.Color(memColor(m)));addFlow("souvenirs",pts,memColor(m),1,.26);}});
  mk("souvenirs",B,new THREE.LineBasicMaterial({vertexColors:true,transparent:true,opacity:.62,depthWrite:false}));
  const C={pos:[],col:[]},C2={pos:[],col:[]};
  for(const l of (Array.isArray(links)?links:[]).slice(0,60)){const p=agentPos.get(String(l.de)),q=agentPos.get(String(l.vers));if(!p||!q||String(l.de)===String(l.vers))continue;{const pts=arcPoints(p,q,.55);addSegs(Number(l.n)>=3?C2:C,pts);addFlow("communications",pts,Number(l.n)>=3?0xffffff:0x7ee7ff,Math.min(4,1+Math.ceil(Number(l.n)||1)/2|0),.45);}}
  mk("communications",C,new THREE.LineBasicMaterial({color:0x7ee7ff,transparent:true,opacity:.5,depthWrite:false}));
  mk("communications",C2,new THREE.LineBasicMaterial({color:0xe6fbff,transparent:true,opacity:.85,depthWrite:false}));
  buildFlowPoints();
 }
 function update(data={}){
  const memories=Array.isArray(data)?data:(data.memories||[]),agents=Array.isArray(data.agents)?data.agents:[],assignments=Array.isArray(data.skillAssignments)?data.skillAssignments:[],evaluations=Array.isArray(data.skillEvaluations)?data.skillEvaluations:[],evaluationAccess=data.skillEvaluationsAvailable!==false;
  if(data.hippocampus){hippoState.target=clamp(Number(data.hippocampus.intensity)||0,0,1);if(!reduceMotion&&data.hippocampus.newCount>0)spawnBursts(Number(data.hippocampus.newCount));}
  const catMap=new Map((Array.isArray(data.skillCatalog)?data.skillCatalog:[]).map(k=>[k.code,k.categorie]));
  sideByAgent=new Map();
  for(const a of agents){let l=0,r=0;for(const x of assignments){if(String(x.agent_id)!==String(a.id))continue;const c=catMap.get(x.skill_code);if(FAM_LEFT.has(c))l++;else if(FAM_RIGHT.has(c))r++;}sideByAgent.set(String(a.id),l>r?-1:r>l?1:hashSide(a));}
  const sig=agents.filter(a=>a.etat!=="archive").slice(0,36).map(a=>a.id+":"+a.etat+":"+(a.nom||a.code)).join("|")+"#"+assignments.length+"#"+evaluations.length+"#"+evaluations.reduce((t,x)=>t+(Number(x.score)||0),0)+"#"+evaluationAccess+"#"+catMap.size+"#"+[...sideByAgent.values()].join("");
  if(sig!==agentSig){agentSig=sig;
  for(let i=agentGroup.children.length-1;i>=0;i--){const o=agentGroup.children[i];agentGroup.remove(o);o.geometry?.dispose?.();if(o.material?.map)o.material.map.dispose();o.material?.dispose?.();}
  agentMeshes=[];flowParticles=[];agentPos=new Map();
  const activeAgents=agents.filter(a=>a.etat!=="archive").slice(0,36);
  const sideList={"-1":[],"1":[]};activeAgents.forEach(a=>sideList[agentSideOf(a)].push(a));
  activeAgents.forEach((a,i)=>{
   const side=agentSideOf(a),list=sideList[side],p=cortexPosition(list.indexOf(a),list.length,side);
   const color=a.etat==="actif"||a.etat==="en_cours"?0x35e5c0:0x62d9ff;
   const marker=new THREE.Mesh(new THREE.SphereGeometry(.065,18,14),new THREE.MeshBasicMaterial({color,transparent:true,opacity:.98}));marker.position.copy(p);agentGroup.add(marker);
   const halo=new THREE.Mesh(new THREE.SphereGeometry(.105,16,12),new THREE.MeshBasicMaterial({color,transparent:true,opacity:.22,depthWrite:false}));halo.position.copy(p);agentGroup.add(halo);
   const ownSkills=assignments.filter(x=>String(x.agent_id)===String(a.id));
   const ownSkillCodes=new Set(ownSkills.map(x=>x.skill_code));
   const ownScores=evaluations.filter(x=>String(x.agent_id)===String(a.id)&&ownSkillCodes.has(x.skill_code)&&Number.isFinite(Number(x.score)));
   const meanScore=ownScores.length?ownScores.reduce((sum,x)=>sum+Number(x.score),0)/ownScores.length:null;
   const ringColor=meanScore===null?0x7893ad:meanScore>=80?0x35d89a:meanScore>=60?0x50b9ff:0xffbd62;
   const ringRadius=.125+Math.min(ownSkills.length,12)*.004;
   const skillRing=new THREE.Mesh(new THREE.TorusGeometry(ringRadius,.012,8,36),new THREE.MeshBasicMaterial({color:ringColor,transparent:true,opacity:.92}));
   skillRing.position.copy(p);skillRing.rotation.x=Math.PI/2;agentGroup.add(skillRing);
   const skillState=ownScores.length?Math.round(meanScore)+"/100":(evaluationAccess?"à évaluer":"mesure protégée");
   const label=makeLabel((a.nom||a.code||"Agent")+" · "+ownSkills.length+" comp. · "+skillState);label.position.copy(p);label.position.y+=.19;agentGroup.add(label);
   // Aucun faisceau statique : une impulsion lumineuse discrète matérialise ponctuellement l'échange.
   const target=new THREE.Vector3(side*.57,-.48,-.18),mid=p.clone().lerp(target,.5);mid.z+=.24;
   const curve=new THREE.CatmullRomCurve3([p.clone(),mid,target]);
   agentPos.set(String(a.id),p.clone());agentMeshes.push({mesh:marker,halo,idx:i,curve,label,agent:a,side,skills:ownSkills.length,evaluations:ownScores.length,score:meanScore});
  });
  }
  const rows=memories.slice(0,MEM_MAX);memRows=rows;memSide=rows.map(memSideOf);
  const counters={"-1":0,"1":0},totals={"-1":memSide.filter(v=>v<0).length,"1":memSide.filter(v=>v>0).length};
  memPos=rows.map((m,i)=>memoryCortexPosition(counters[memSide[i]]++,totals[memSide[i]],memSide[i]));
  memoryNodes.count=memoryHalos.count=rows.length;
  rows.forEach((m,i)=>{const sc=.8+(Number(m.importance)||3)*.1,c=new THREE.Color(memColor(m));memBase[i]=sc;dummy.position.copy(memPos[i]);dummy.scale.setScalar(sc);dummy.updateMatrix();memoryNodes.setMatrixAt(i,dummy.matrix);memoryHalos.setMatrixAt(i,dummy.matrix);memoryNodes.setColorAt(i,c);memoryHalos.setColorAt(i,c);});
  for(const im of [memoryNodes,memoryHalos]){im.instanceMatrix.needsUpdate=true;if(im.instanceColor)im.instanceColor.needsUpdate=true;}
  rebuildBundles(data.links);
 }
 // Sélection dans le volume 3D : agents du cortex, neurones des hippocampes, puis hémisphère entier (résumé).
 function pick(clientX,clientY){
  if(!active||disposed||lost)return null;
  const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return null;
  const px=clientX-rect.left,py=clientY-rect.top;
  brain.updateMatrixWorld(true);camera.updateMatrixWorld(true);
  const toScreen=v=>{const p=v.clone().project(camera);return{x:(p.x+1)/2*rect.width,y:(1-p.y)/2*rect.height,z:p.z};};
  const cand=[];
  for(const m of agentMeshes){const q=toScreen(m.mesh.getWorldPosition(new THREE.Vector3()));if(Math.hypot(q.x-px,q.y-py)<20)cand.push({z:q.z,r:{type:"agent",agent:m.agent,side:m.side}});}
  for(let i=0;i<memRows.length;i++){const q=toScreen(memPos[i].clone().applyMatrix4(brain.matrixWorld));if(Math.hypot(q.x-px,q.y-py)<14)cand.push({z:q.z,r:{type:"memory",memory:memRows[i],side:memSide[i]}});}
  if(cand.length){cand.sort((a,b)=>a.z-b.z);pauseUntil=performance.now()+6000;return cand[0].r;} // le plus proche de la caméra d'abord
  const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2(px/rect.width*2-1,-(py/rect.height)*2+1),camera);
  const hh=ray.intersectObjects(hippocampi,true)[0];
  if(hh){pauseUntil=performance.now()+6000;return{type:"hippocampus",side:brain.worldToLocal(hh.point.clone()).x<0?-1:1};}
  const hit=ray.intersectObjects(hemiMeshes,false)[0];
  if(!hit)return null;
  pauseUntil=performance.now()+6000;
  const side=brain.worldToLocal(hit.point.clone()).x<0?-1:1;
  return{type:"hemisphere",side,agents:agentMeshes.filter(m=>m.side===side).map(m=>m.agent),memories:memRows.filter((_,i)=>memSide[i]===side)};
 }
 let active=false,raf=0,last=0,disposed=false,observer=null,cameraSource=null,hostH=1,zoomLevel=1;
 const reduceMotion=!!(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches);
 let yaw=0,pitch=.035,autoRotate=!reduceMotion,pauseUntil=0;
 const ROTATION_PERIOD_MS=45000;
 function resize(){const r=host.getBoundingClientRect(),w=Math.max(1,r.width),h=Math.max(1,r.height);hostH=h;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
 function applyCamera(){const c=cameraSource?.()||{x:0,y:0,scale:1};zoomLevel=clamp(Number(c.scale)||1,.55,8);const upp=2*11.8*Math.tan(17*Math.PI/180)/hostH;brain.position.set((Number(c.x)||0)*upp,-(Number(c.y)||0)*upp,0);camera.position.z=11.8/Math.sqrt(zoomLevel);camera.lookAt(0,-.08,0);const inside=smooth(1.25,2.25,zoomLevel);cortexMats.forEach(m=>{m.opacity=.43*(1-inside*.72);m.depthWrite=inside<.55;});}
 function frame(now){if(!active||disposed||lost)return;const dt=Math.min(64,now-(last||now));last=now;if(autoRotate&&now>=pauseUntil)yaw=(yaw+dt*TAU/ROTATION_PERIOD_MS)%TAU;brain.rotation.set(pitch,yaw,0,"YXZ");applyCamera();const t=now*.00022;if(!reduceMotion){animateFlows(now);twinkle(now);}
  hippoState.level+=(hippoState.target-hippoState.level)*Math.min(1,dt/600);
  {const L=hippoState.level,beat=reduceMotion?.5:.5+.5*Math.sin(now*.003*(.6+L*1.8));
   for(const h of hippocampi){h.userData.mat.emissiveIntensity=.24+L*(.35+.55*beat);h.userData.glow.material.opacity=.075+L*.14*beat;h.scale.setScalar(1+.035*L*beat);}
   for(let i=hippoState.bursts.length-1;i>=0;i--){const b=hippoState.bursts[i],a=(performance.now()-b.t0)/1600;if(a<0){b.mesh.visible=false;continue;}b.mesh.visible=true;if(a>=1){brain.remove(b.mesh);b.mesh.geometry.dispose();b.mesh.material.dispose();hippoState.bursts.splice(i,1);continue;}b.mesh.scale.setScalar(1+a*3.2);b.mesh.material.opacity=.9*(1-a);}}
  for(const m of agentMeshes){const z=m.mesh.getWorldPosition(tmpV).z,o=clamp((z-.1)/.9,0,1);m.label.material.opacity=o;m.label.visible=o>.05;}
  renderer.render(scene,camera);raf=requestAnimationFrame(frame);}
 function setActive(v){active=!!v;canvas.style.display=active?"block":"none";if(active){resize();if(!raf){last=performance.now();raf=requestAnimationFrame(frame);}}else if(raf){cancelAnimationFrame(raf);raf=0;}}
 function destroy(){disposed=true;setActive(false);memoryNodes.dispose?.();memoryHalos.dispose?.();observer?.disconnect();renderer.dispose();canvas.remove();scene.traverse(o=>{o.geometry?.dispose?.();if(Array.isArray(o.material))o.material.forEach(m=>m.dispose?.());else{o.material?.map?.dispose?.();o.material?.dispose?.();}});}
 canvas.addEventListener("webglcontextlost",e=>{e.preventDefault();lost=true;if(raf){cancelAnimationFrame(raf);raf=0;}lifecycle.onLost?.();});
 canvas.addEventListener("webglcontextrestored",()=>{lost=false;if(active&&!raf){last=performance.now();raf=requestAnimationFrame(frame);}lifecycle.onRestored?.();});
 observer=new ResizeObserver(resize);observer.observe(host);resize();
 return{setActive,update,resize,destroy,pick,setBundleVisible(k,v){if(!(k in bundleVisible))return;bundleVisible[k]=!!v;bundleGroup.children.forEach(o=>{if(o.userData.kind===k)o.visible=!!v;});},getBundleVisible(){return{...bundleVisible};},setLifecycle(l){lifecycle=l||{};},setCameraSource(fn){cameraSource=typeof fn==="function"?fn:null;},
  rotate(dx=0,dy=0){yaw=(yaw+Number(dx||0)*.008)%TAU;pitch=clamp(pitch+Number(dy||0)*.006,-.72,.72);pauseUntil=performance.now()+3500;},
  resetView(){yaw=0;pitch=.035;autoRotate=!reduceMotion;pauseUntil=0;},
  setAutoRotate(v){autoRotate=!!v;pauseUntil=0;return autoRotate;},isAutoRotate(){return autoRotate;},
  state(){return{yaw,pitch,autoRotate,zoom:zoomLevel,anatomical:true,agents:agentMeshes.length,hippocampi:2};}};
}
