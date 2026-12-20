/* ===== Logique : état, choix d'exercice, charge conseillée, volume, rapport ===== */
function defaultState(){
  return {v:1, updatedAt:0,
    profile:{days:4, dur:60, bw:null},
    settings:{voice:true, talk:'normal', vox:'f', vol:1, restC:150, restI:90, aim:'normal'},
    unavail:{}, pain:{}, prefs:{}, incs:{}, rot:0, cur:null, sessions:[], deleted:{}};
}
function r2(x){ return Math.round(x*100)/100; }
function floorTo(x, inc){ return r2(Math.floor(x/inc + 1e-9)*inc); }
/* Haltères : pas de 2,5 kg, le plus lourd de la salle réglable (37,5 kg par défaut). */
var DB_STEP=2.5, DB_MAX=37.5;
function isDb(ex){ return ex.eq==='dumbbell'; }
function dbMax(S){ var m=S.settings && +S.settings.dbMax; return m>0 ? m : DB_MAX; }
function incOf(S, ex){ return (S.incs && S.incs[ex.id]) || (isDb(ex) ? DB_STEP : ex.inc); }
/* Charge qui existe vraiment : haltères arrondis au pas, jamais au-dessus du plus lourd de la salle */
function fitW(S, ex, w){
  if(ex.bw || !isDb(ex)) return w;
  var inc=incOf(S,ex);
  return Math.min(dbMax(S), Math.max(inc, r2(Math.round(w/inc + 1e-9)*inc)));
}
function effW(S, ex, w){ return ex.bw ? ((S.profile.bw||75) + (w||0)) : (w||0); }
function e1rm(w, r){ return w*(1 + r/30); }
function fmtKg(w){ return String(r2(w)).replace('.', ','); }
function clone(o){ return JSON.parse(JSON.stringify(o)); }
function cycle(S){ return CYCLES[S.profile.days] || CYCLES[4]; }
function todayTpl(S){ var c=cycle(S); return c[((S.rot%c.length)+c.length)%c.length]; }
function weekStart(ts){ var d=new Date(ts); d.setHours(0,0,0,0); var wd=(d.getDay()+6)%7; d.setDate(d.getDate()-wd); return d.getTime(); }
function hasPain(pain){ for(var k in pain) if(pain[k]>0) return true; return false; }

/* ---------- Historique d'un exercice ---------- */
function exHistory(S, exId){
  var out=[];
  S.sessions.forEach(function(se){
    se.items.forEach(function(it){
      if(it.exId!==exId) return;
      var sets=it.sets.filter(function(s){return s.r>0;});
      if(sets.length) out.push({t:se.start, sets:sets, light:!!it.light, sid:se.id});
    });
  });
  out.sort(function(a,b){return a.t-b.t;});
  return out;
}
function bestSet(S, ex, sets){
  var b=null, be=-1;
  sets.forEach(function(s){ var e=e1rm(effW(S,ex,s.w), s.r); if(e>be){ be=e; b=s; } });
  return b ? {set:b, e1:be} : null;
}

/* Score d'une séance sur un exercice : 1RM estimé moyen sur les n premières séries.
   Il monte aussi quand les dernières séries gagnent des répétitions. */
function sessScore(S, ex, sets, n){
  var t=0, k=Math.min(n, sets.length), i;
  for(i=0;i<k;i++) t+=e1rm(effW(S,ex,sets[i].w), sets[i].r);
  return k ? t/k : 0;
}

/* ---------- Plan de séance ---------- */
function planFor(S, tplId){
  var tpl=TPL[tplId], dur=S.profile.dur||60;
  return tpl.items.map(function(it,i){
    var sets=it.sets;
    if(dur<=45) sets=Math.max(2, sets-1);
    else if(dur>=75 && i<3) sets=sets+1;
    if(S.profile.days<=2 && i<5) sets=sets+1;
    return {key:tplId+'|'+i, slot:it.slot, sets:sets, lo:it.reps[0], hi:it.reps[1], pref:it.pref||null};
  });
}
function restFor(S, ex){ return ex.t==='c' ? (S.settings.restC||150) : (S.settings.restI||90); }
function estMinutes(S, items){
  var t=0;
  items.forEach(function(it){ var ex=EXI[it.exId]; if(!ex || it.state==='skip') return; t += it.tg.sets*(45+restFor(S,ex)) + 60; });
  return Math.max(5, Math.round(t/300)*5);
}

/* ---------- Disponibilité et douleur ---------- */
function unavailKey(ex){ return GENERIC_ST[ex.st] ? 'ex:'+ex.id : 'st:'+ex.st; }
function isAvail(S, ex){ return !S.unavail['ex:'+ex.id] && !(!GENERIC_ST[ex.st] && S.unavail['st:'+ex.st]); }
function stressOf(ex, pain){ var m=0; for(var k in pain){ if(pain[k]>0) m=Math.max(m, ex.j[k]||0); } return m; }
function painLevelFor(ex, pain){ var m=0; for(var k in pain){ if(pain[k]>0 && (ex.j[k]||0)>=2) m=Math.max(m, pain[k]); } return m; }
function painZonesFor(ex, pain){ var a=[]; for(var k in pain){ if(pain[k]>0 && (ex.j[k]||0)>=2) a.push(k); } return a; }

function candList(S, p){
  var saved=S.prefs && S.prefs[p.key], list=SLOTS[p.slot].slice();
  if(saved && !(EXI[saved] && (EXI[saved].slot===p.slot || (FALLBACK[p.slot]||[]).indexOf(EXI[saved].slot)>=0))) saved=null;
  var pref=saved || p.pref;
  if(pref && EXI[pref]) list=[pref].concat(list.filter(function(x){return x!==pref;}));
  var out=list.map(function(id){return EXI[id];}), alt;
  // Haltères au maximum de la salle (sauf choix explicite) : la version à la barre passe devant
  if(out[0] && saved!==out[0].id && p.hi && maxedOut(S, out[0], p.hi) && (alt=barAlt(S, out[0]))){
    out=[alt].concat(out.filter(function(e){ return e!==alt; }));
    out.dbFrom=list[0];
  }
  return out;
}
/* Version à la barre (ou barre guidée) disponible dans le même créneau qu'un exercice aux haltères */
function barAlt(S, ex){
  var a=SLOTS[ex.slot].map(function(id){ return EXI[id]; }).filter(function(e){ return isAvail(S,e) && (e.eq==='barbell' || e.eq==='smith'); });
  return a.filter(function(e){ return e.eq==='barbell'; })[0] || a[0] || null;
}
/* Choisit l'exercice d'un créneau.
   ctx.pain    : zones douloureuses {zone: 1 gêne | 2 douleur}
   ctx.used    : exercices déjà pris dans la séance
   ctx.exclude : exercices à écarter
   ctx.avoidSt : postes occupés, proposés en dernier */
function pickExercise(S, p, ctx){
  ctx=ctx||{};
  var pain=ctx.pain||{}, used=ctx.used||{}, excl=ctx.exclude||{}, avoid=ctx.avoidSt||{};
  function ok(e){ return isAvail(S,e) && !used[e.id] && !excl[e.id]; }
  function order(a){ return a.filter(function(e){return !avoid[e.st];}).concat(a.filter(function(e){return avoid[e.st];})); }
  var cl=candList(S,p), list=order(cl.filter(ok)), fb=[];
  (FALLBACK[p.slot]||[]).forEach(function(sl){ SLOTS[sl].forEach(function(id){ var e=EXI[id]; if(ok(e)) fb.push(e); }); });
  fb=order(fb);
  var first=list[0]||null;
  if(!hasPain(pain)){
    if(first) return {ex:first, light:false, why:(cl.dbFrom && first.id!==cl.dbFrom) ? 'dbmax' : null, from:cl.dbFrom||null};
    if(fb[0]) return {ex:fb[0], light:false, why:'cross'};
    return null;
  }
  var soft=list.filter(function(e){return stressOf(e,pain)<=1;});
  if(soft.length) return {ex:soft[0], light:false, why: soft[0]===first ? null : 'pain'};
  var soft2=fb.filter(function(e){return stressOf(e,pain)<=1;});
  if(soft2.length) return {ex:soft2[0], light:false, why:'pain'};
  if(!list.length) return null;
  var best=list.slice().sort(function(a,b){return stressOf(a,pain)-stressOf(b,pain);})[0];
  if(painLevelFor(best,pain)>=2 || stressOf(best,pain)>=3) return {ex:null, skip:true, why:'pain', would:best};
  return {ex:best, light:true, why: best===first ? 'light' : 'pain'};
}
function alternatives(S, cur, it){
  var idx=cur.items.indexOf(it), used=usedMap(cur, idx), seen={}, out=[];
  function push(e, cross){
    if(seen[e.id]) return; seen[e.id]=1;
    out.push({ex:e, cross:cross, avail:isAvail(S,e), used:!!used[e.id], stress:stressOf(e,cur.pain||{}), current:e.id===it.exId});
  }
  candList(S, planItemOf(cur,it)).forEach(function(e){ push(e,false); });
  (FALLBACK[it.slot]||[]).forEach(function(sl){ SLOTS[sl].forEach(function(id){ push(EXI[id], true); }); });
  return out;
}

/* Affecte un exercice à une ligne de séance. Certains exercices ont leur propre fourchette de répétitions. */
function setEx(it, exId){
  var e=EXI[exId], b=it.base || {lo:it.tg.lo, hi:it.tg.hi};
  it.base=b; it.exId=exId;
  it.tg.lo=(e && e.reps) ? e.reps[0] : b.lo;
  it.tg.hi=(e && e.reps) ? e.reps[1] : b.hi;
}

/* ---------- Construction et déroulé de la séance ---------- */
function buildSession(S, tplId, now){
  var plan=planFor(S,tplId), used={}, items=[];
  plan.forEach(function(p){
    var base=pickExercise(S,p,{used:used});
    var pk=pickExercise(S,p,{used:used, pain:S.pain});
    var it={key:p.key, slot:p.slot, tg:{sets:p.sets, lo:p.lo, hi:p.hi}, sets:[], state:'todo', deferred:0,
            exId:null, planId:(base&&base.ex)?base.ex.id:null, light:false, swap:null};
    if(!pk || !pk.ex){
      it.state='skip'; setEx(it, (base&&base.ex)?base.ex.id:SLOTS[p.slot][0]); it.swap=(pk&&pk.skip)?'painskip':'none';
    } else {
      setEx(it, pk.ex.id); it.light=!!pk.light;
      if(pk.why==='pain'||pk.why==='light') it.swap=pk.why;
      if(pk.why==='dbmax'){ it.swap='dbmax'; it.from=pk.from; }
      used[pk.ex.id]=1;
    }
    items.push(it);
  });
  var cur={id:String(now), tplId:tplId, name:TPL[tplId].n, start:now, end:null, pain:clone(S.pain||{}),
           items:items, order:items.map(function(_,i){return i;}), pos:0, input:null, rest:null, setStart:now};
  var p0=firstTodoPos(cur,0); cur.pos=p0<0?0:p0;
  return cur;
}
function curItem(cur){ return cur.items[cur.order[cur.pos]]; }
function firstTodoPos(cur, from){
  var p;
  for(p=from;p<cur.order.length;p++) if(cur.items[cur.order[p]].state==='todo') return p;
  for(p=0;p<from;p++) if(cur.items[cur.order[p]].state==='todo') return p;
  return -1;
}
function remaining(cur){ return cur.items.filter(function(it){return it.state==='todo';}).length; }
function usedMap(cur, exceptIdx){
  var u={};
  cur.items.forEach(function(it,i){ if(i!==exceptIdx && it.exId && it.state!=='skip') u[it.exId]=1; });
  return u;
}
function planItemOf(cur, it){
  var t=TPL[cur.tplId].items[+it.key.split('|')[1]]||{};
  return {key:it.key, slot:it.slot, pref:(t.slot===it.slot && t.pref) ? t.pref : null};
}
/* Passe à l'exercice suivant à faire. Renvoie false quand la séance est finie. */
function advance(cur){
  var p=firstTodoPos(cur, cur.pos);
  if(p<0) return false;
  cur.pos=p; return true;
}
function logSet(S, set, now){
  var cur=S.cur, it=curItem(cur);
  it.sets.push({w:set.w, r:set.r, rir:(set.rir==null?null:set.rir), t:now});
  if(set.g!=null) it.sets[it.sets.length-1].g=set.g;          // objectif affiché pour cette série : sert au calibrage
  var finished=it.sets.length>=it.tg.sets;
  if(finished) it.state='done';
  return {item:it, finished:finished, more:remaining(cur)>0};
}
/* Machine occupée : on fait d'abord l'exercice suivant, puis on revient. Deuxième fois : remplacement pour aujourd'hui. */
function actBusy(S){
  var cur=S.cur, idx=cur.order[cur.pos], it=cur.items[idx], other=-1, p;
  for(p=cur.pos+1;p<cur.order.length;p++){ if(cur.items[cur.order[p]].state==='todo'){ other=p; break; } }
  if(it.deferred===0 && other>=0){
    it.deferred=1;
    var otherIdx=cur.order[other];
    cur.order.splice(other,1); cur.order.splice(cur.pos,1);
    cur.order.splice(cur.pos,0,otherIdx,idx);
    return {type:'defer', it:it, next:cur.items[otherIdx]};
  }
  var ex=EXI[it.exId], avoid={}, ex0={}; avoid[ex.st]=1; ex0[it.exId]=1;
  var pk=pickExercise(S, planItemOf(cur,it), {used:usedMap(cur,idx), pain:cur.pain, exclude:ex0, avoidSt:avoid});
  if(pk && pk.ex){ setEx(it, pk.ex.id); it.light=!!pk.light; it.swap='busy'; it.deferred=2; return {type:'replace', old:ex, ex:pk.ex}; }
  it.state='skip'; it.swap='busyskip';
  return {type:'skip', old:ex};
}
/* Machine absente de la salle : on la retient et on remplace partout dans la séance. */
function actAbsent(S){
  var cur=S.cur, idx=cur.order[cur.pos], it=cur.items[idx], ex=EXI[it.exId], changes=[];
  S.unavail[unavailKey(ex)]=1;
  cur.items.forEach(function(x,i){
    if(x.state!=='todo' || x.sets.length) return;
    var e=EXI[x.exId]; if(isAvail(S,e)) return;
    var pk=pickExercise(S, planItemOf(cur,x), {used:usedMap(cur,i), pain:cur.pain});
    if(pk && pk.ex){ setEx(x, pk.ex.id); x.planId=pk.ex.id; x.light=!!pk.light; x.swap='absent'; changes.push({old:e, ex:pk.ex, current:i===idx}); }
    else { x.state='skip'; x.swap='absentskip'; changes.push({old:e, ex:null, current:i===idx}); }
  });
  return {old:ex, changes:changes};
}
/* Douleur : on remplace les exercices qui chargent la zone, sinon version douce, sinon on passe. */
function actPain(S, pain){
  var out=[];
  S.pain=clone(pain);
  var cur=S.cur; if(!cur) return out;
  cur.pain=clone(pain);
  var curIdx=cur.order[cur.pos];
  cur.items.forEach(function(x,i){
    if(x.state!=='todo') return;
    var e=EXI[x.exId], st=stressOf(e,pain), wasPain=(x.swap==='pain'||x.swap==='light');
    if(st<2 && !wasPain){ return; }
    if(x.sets.length){
      if(st>=2){ x.state='done'; out.push({type:'stop', old:e, current:i===curIdx}); }
      return;
    }
    var pk=pickExercise(S, planItemOf(cur,x), {used:usedMap(cur,i), pain:pain});
    if(!pk || !pk.ex){ x.state='skip'; x.swap='painskip'; out.push({type:'skip', old:e, current:i===curIdx}); return; }
    var changed=pk.ex.id!==x.exId || !!pk.light!==!!x.light;
    setEx(x, pk.ex.id); x.light=!!pk.light;
    x.swap=(pk.why==='pain'||pk.why==='light') ? pk.why : null;
    if(changed) out.push({type:pk.light?'light':'swap', old:e, ex:pk.ex, current:i===curIdx});
  });
  return out;
}
function actChoose(S, exId, keep){
  var cur=S.cur, it=curItem(cur), ex=EXI[exId];
  setEx(it, exId); it.swap='choice'; it.deferred=2;
  it.light=hasPain(cur.pain) && stressOf(ex,cur.pain)>=2;
  if(keep){ S.prefs[it.key]=exId; it.planId=exId; }
  return ex;
}
function actSkip(S){
  var it=curItem(S.cur);
  it.state=it.sets.length?'done':'skip';
  if(!it.sets.length && !it.swap) it.swap='userskip';
  return it;
}
function finishSession(S, now){
  var cur=S.cur; if(!cur) return null;
  var any=cur.items.some(function(it){return it.sets.length>0;});
  var se={id:cur.id, tplId:cur.tplId, name:cur.name, start:cur.start, end:now, pain:cur.pain,
    items:cur.items.map(function(it){
      return {exId:it.exId, planId:it.planId, slot:it.slot, key:it.key, tg:it.tg, sets:it.sets, light:!!it.light, swap:it.swap||null, state:it.sets.length?'done':'skip'};
    })};
  S.cur=null;
  if(!any) return null;
  S.sessions.push(se);
  var c=cycle(S), i=c.indexOf(se.tplId);
  S.rot=((i>=0 ? i+1 : S.rot+1) % c.length);
  return se;
}

/* ---------- Charge et objectif, série par série ----------
   Chaque série est comparée à la même série de la dernière séance sur cet exercice.
   Modèle : la capacité du jour (répétitions possibles jusqu'à l'échec) suit une loi normale.
   - Moyenne : répétitions faites + réserve déclarée, lissées sur les 4 dernières séances à la même charge
     (poids 0,5 / 0,25 / 0,15 / 0,1), + tendance récente + forme du jour.
   - Écart-type : variation d'une séance à l'autre. Mitter et al. 2022 mesurent 0,7 à 1,1 répétition d'erreur
     sur un test de répétitions à l'échec refait une semaine plus tard ; entre deux séances, cela fait 1 à 1,5 répétition.
   - Réserve : comptée telle que déclarée. Non déclarée, on suppose la série presque à fond (0,3 répétition en réserve).
   - Calibrage : les chances annoncées sont recalées sur le taux réel de « une répétition de plus » (calibOf).
   Progression lente, pour un pratiquant de plusieurs années :
   - Au plus une répétition de plus par série et par séance.
   - +1 seulement si la chance atteint le seuil p1. Sinon on confirme. Chaque confirmation baisse le seuil de 10 points, jusqu'à 35 %.
     Après « wait » confirmations (4, 3 ou 2 selon le réglage), on tente une répétition de plus, puis une fois sur trois.
   - Charge : un seul cran à la fois. Il faut avoir atteint le haut de la fourchette deux séances de suite
     (ou le dépasser de 2, ou déclarer 2 répétitions en réserve). Le cran doit laisser au moins le bas de la fourchette.
   - Le 1RM estimé visé ne dépasse jamais celui de la dernière séance de plus de 3 %.
   - Première série nettement plus légère (moins de 90 % de la charge la plus lourde) : série d'approche, sans progression.
   - Objectif jamais au-dessus du haut de la fourchette (1 de plus au plus si la charge ne peut pas monter),
     jamais plus de 2 répétitions sous la dernière séance. Une charge qui ne laisse pas le bas de la fourchette − 2 est baissée. */
var RIR_K=1, RIR_NONE=0.3, P_TRY=0.35, DRIFT0=0.05, FATIGUE=0.88, W_HIST=[0.5, 0.25, 0.15, 0.1], E1_MAX=1.03, FORM_MAX=2, WARM=0.9;
var AIMS={prudent:{p1:0.7, pn:0.75, wait:4}, normal:{p1:0.6, pn:0.7, wait:3}, ambitieux:{p1:0.45, pn:0.6, wait:2}};
function aimOf(S){ return AIMS[S.settings && S.settings.aim] || AIMS.normal; }
function clampN(x, a, b){ return Math.max(a, Math.min(b, x)); }
function phi(z){
  var t=1/(1+0.2316419*Math.abs(z)), d=0.3989423*Math.exp(-z*z/2);
  var p=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));
  return z>0 ? 1-p : p;
}
function rirOf(s){ return s.rir==null ? RIR_NONE : (s.rir>=3 ? 3.5 : s.rir); }
function capOf(s){ return s.r+0.5+RIR_K*rirOf(s); }
function capSd(s){
  var k=(s.rir==null) ? 1.5 : rirOf(s), b=Math.min(2.5, 1+0.14*Math.max(0, s.r-8));      // réserve non déclarée : plus d'incertitude
  return Math.sqrt(b*b+0.2*k*k);
}
/* Série d'approche : la première série, nettement plus légère que la plus lourde de la séance */
function isWarm(sets, i){
  if(i!==0 || sets.length<2) return false;
  var top=0; sets.forEach(function(s){ top=Math.max(top, s.w||0); });
  return top>0 && (sets[0].w||0)<WARM*top;
}
/* Capacité lissée d'une série : moyenne pondérée des dernières séances de suite à la même charge. list : séances d'un exercice, de la plus ancienne à la plus récente. */
function capSmooth(list, k, j){
  var ref=list[k].sets[j], sum=0, ws=0, lag=0, i, e;
  for(i=0; i<W_HIST.length && k-i>=0; i++){
    e=list[k-i].sets[j];
    if(i && ((list[k-i+1].t-list[k-i].t)/864e5>21 || !e || e.w!==ref.w)) break;
    sum+=W_HIST[i]*capOf(e); ws+=W_HIST[i]; lag+=W_HIST[i]*i;
  }
  return {mu:sum/ws, lag:lag/ws};
}
/* Capacité convertie à une autre charge (formule d'Epley) */
function movedW(S, ex, w){ return effW(S,ex,w)*(ex.per ? 2 : 1)+(ex.bwf||0)*(S.profile.bw||75); }
function capAt(S, ex, cap, w1, w2){
  var a=movedW(S,ex,w1), b=movedW(S,ex,w2);
  if(!(a>0) || !(b>0) || a===b) return cap;
  return 30*((1+cap/30)*a/b-1);
}
/* Plus grand nombre de répétitions à la charge w2 sans dépasser de plus de 3 % le 1RM estimé de la série de référence */
function e1Cap(S, ex, ref, w2){
  var a=movedW(S,ex,ref.w), b=movedW(S,ex,w2);
  if(!(a>0) || !(b>0)) return 99;
  return Math.floor(30*(E1_MAX*a*(1+ref.r/30)/b-1)+1e-9);
}
function chance(mu, sd, g){ return 1-phi((g-mu)/sd); }
/* Plus grand objectif atteint avec une chance d'au moins p */
function bestGoal(mu, sd, p){
  var g=Math.floor(mu+3*sd);
  while(g>1 && chance(mu,sd,g)<p) g--;
  return Math.max(1, g);
}
/* Même charge : +1 répétition si la chance atteint le seuil thr et si cap le permet, sinon on confirme le même nombre.
   bias = calibrage personnel. Négatif, il ne pèse que sur « faire plus ».
   down : les séries du jour sont nettement en dessous ; l'objectif peut alors baisser, de 2 répétitions au plus. */
function repGoal(r, mu, bias, sd, cap, thr, down){
  var up=mu+bias, same=mu+Math.max(bias, 0), p1=chance(up,sd,r+1), g;
  if(r+1<=cap && p1>=thr) return {goal:r+1, p:p1, p1:p1};
  g=(down && chance(same,sd,r)<0.5) ? Math.max(r-2, 1, Math.min(r, bestGoal(same, sd, 0.5))) : r;
  return {goal:g, p:chance(same,sd,g), p1:p1};
}
/* Plafond de répétitions selon la situation de la série. Jamais au-dessus du haut de la fourchette,
   sauf si la charge ne peut pas monter (1 de plus) ou sans charge possible (3 de plus). */
function capFor(kind, ex, hi){
  if(ex.noload) return hi+3;
  return (kind==='wait' || kind==='max') ? hi+1 : hi;
}
/* Tendance : variation moyenne de capacité d'une séance à l'autre, même série et même charge, sur les 4 dernières comparaisons */
function driftOf(H){
  var sum=0, n=0, i, j, a, b;
  for(i=Math.max(1, H.length-4); i<H.length; i++){
    a=H[i-1]; b=H[i];
    if((b.t-a.t)/864e5>21) continue;
    for(j=0; j<Math.min(a.sets.length, b.sets.length); j++){
      if(a.sets[j].w!==b.sets[j].w || isWarm(a.sets,j) || isWarm(b.sets,j)) continue;
      sum+=clampN(capOf(b.sets[j])-capOf(a.sets[j]), -3, 3); n++;
    }
  }
  return clampN((6*DRIFT0+sum)/(6+n), -0.6, 1.2);
}
/* Calibrage personnel. Pour chaque série passée ayant une référence (même exercice, même numéro de série, même charge,
   séance précédente à 21 jours au plus) : réussite = une répétition de plus que la référence, faite ou encore possible
   d'après la réserve déclarée. Même nombre sans réserve déclarée : échec si une de plus était demandée ;
   si l'objectif était seulement de confirmer, on ne sait pas et la série n'est pas comptée. Les séries d'approche ne comptent pas.
   On cherche le décalage b (en répétitions) qui amène la chance moyenne annoncée au taux de réussite réel.
   Deux groupes : référence avec réserve déclarée (d) ou non (u). Les 60 séries les plus récentes de chaque groupe comptent.
   Le décalage est atténué tant qu'il y a peu de séries : b × n / (n + 10). */
var CAL=null;
function calibOf(S){
  var n=S.sessions.length, key=n+':'+(n ? S.sessions[n-1].id+':'+(S.sessions[n-1].end||0) : '')+':'+(S.updatedAt||0);
  if(CAL && CAL.key===key && CAL.ref===S.sessions) return CAL;
  var H={}, obs={d:[], u:[]}, out={key:key, ref:S.sessions, n:0, hits:0};
  S.sessions.slice().sort(function(a,b){ return a.start-b.start; }).forEach(function(se){
    se.items.forEach(function(it){
      var sets=it.sets.filter(function(x){ return x.r>0; });
      if(it.light || !sets.length) return;
      (H[it.exId]=H[it.exId]||[]).push({t:se.start, sets:sets});
    });
  });
  Object.keys(H).forEach(function(id){
    var h=H[id], k, j, ref, cur;
    for(k=1; k<h.length; k++){
      if((h[k].t-h[k-1].t)/864e5>21) continue;
      for(j=0; j<Math.min(h[k].sets.length, h[k-1].sets.length); j++){
        ref=h[k-1].sets[j]; cur=h[k].sets[j];
        if(ref.w!==cur.w || isWarm(h[k-1].sets,j) || isWarm(h[k].sets,j) || (cur.r===ref.r && cur.rir==null && cur.g!=null && cur.g<=ref.r)) continue;
        obs[ref.rir==null ? 'u' : 'd'].push({mu:capSmooth(h, k-1, j).mu+DRIFT0, sd:capSd(ref), g:ref.r+1, t:h[k].t,
                                             hit:(cur.r+(cur.rir!=null ? Math.min(cur.rir,3) : 0)>=ref.r+1) ? 1 : 0});
      }
    }
  });
  ['d','u'].forEach(function(g){
    var o=obs[g].sort(function(a,b){ return b.t-a.t; }).slice(0,60), m=o.length, hits=0, lo=-1.5, hi=0.75, mid, f, i, k;
    o.forEach(function(x){ hits+=x.hit; });
    if(!m) mid=0; else if(!hits) mid=lo; else if(hits===m) mid=hi;                  // tout raté ou tout réussi : on prend la borne
    else for(k=0; k<24; k++){
      mid=(lo+hi)/2; f=-hits;
      for(i=0; i<m; i++) f+=chance(o[i].mu+mid, o[i].sd, o[i].g);
      if(f>0) hi=mid; else lo=mid;
    }
    out[g]={b:mid*m/(m+10), n:m, hits:hits};
    out.n+=m; out.hits+=hits;
  });
  CAL=out;
  return out;
}
/* Nombre de séances de suite, avant la dernière, où cette série avait déjà au moins ce nombre de répétitions à cette charge */
function heldOf(src, i, ref){
  var s=0, k, e;
  for(k=src.length-2; k>=0; k--){
    e=src[k].sets[i];
    if((src[k+1].t-src[k].t)/864e5>21 || !e || e.w!==ref.w || e.r<ref.r) break;
    s++;
  }
  return s;
}
/* Haut de fourchette atteint deux séances de suite à la même charge */
function topTwice(src, i, hi){
  var n=src.length, a=src[n-1].sets[i], b=n>1 ? src[n-2].sets[i] : null;
  return !!(a && b && (src[n-1].t-src[n-2].t)/864e5<=21 && b.w===a.w && b.r>=hi && a.r>=hi);
}
/* Plan d'une série à partir de la même série de la dernière séance.
   src : séances de l'exercice, de la plus ancienne à la plus récente. L'objectif se compare à la dernière ; la chance vient de la capacité lissée. */
function planSet(S, ex, rec, src, i, held){
  var inc=rec.inc, lo=rec.lo, hi=rec.hi, minW=ex.bw ? 0 : inc, n=src.length, sets=src[n-1].sets;
  if(i>=sets.length) return {i:i, kind:'extra', w:fitW(S,ex,sets[sets.length-1].w), goal:null, p:null, ref:null};
  var ref=sets[i], old=(n>1 && (src[n-1].t-src[n-2].t)/864e5<=21 && src[n-2].sets[i] && src[n-2].sets[i].w===ref.w) ? src[n-2].sets[i] : null;
  var sm=capSmooth(src, n-1, i), mu=sm.mu+rec.drift*(1+sm.lag), bias=rec.cal[ref.rir==null ? 'u' : 'd'].b, sd=capSd(ref), g, k, w2;
  held=held||0;
  var thr=(held>=rec.aim.wait && (held-rec.aim.wait)%3===0) ? 0 : Math.max(P_TRY, rec.aim.p1-0.1*held);   // chaque confirmation baisse le seuil ; au bout de « wait », on tente une répétition de plus, puis une fois sur trois
  var p={i:i, kind:'rep', w:ref.w, goal:null, p:null, ref:ref, mu:mu, bias:bias, sd:sd, thr:thr, held:held};
  function goalAt(w){ return bestGoal(capAt(S,ex,mu+bias,ref.w,w), sd, rec.aim.pn); }
  function done(kind, w, goal){ p.kind=kind; p.w=w; p.goal=goal; p.p=chance(capAt(S,ex,mu+bias,ref.w,w), sd, goal); return p; }
  if(rec.kind==='return'){ p.kind='return'; p.w=Math.max(inc, fitW(S,ex,floorTo(ref.w*0.9, inc))); p.goal=clampN(ref.r, lo, hi); return p; }
  if(isWarm(sets, i)){                                                // série d'approche : même charge, pas de progression
    p.kind='warm'; p.w=fitW(S,ex,ref.w); p.goal=Math.min(ref.r, hi); return p;
  }
  w2=fitW(S,ex,ref.w);
  if(w2!==ref.w){                                                     // charge qui n'existe pas dans la salle : la plus proche
    g=Math.min(goalAt(w2), e1Cap(S,ex,ref,w2));
    return done('snap', w2, clampN(g, Math.max(1, lo-2), hi));
  }
  if(ref.r>=hi && !ex.noload){
    w2=fitW(S,ex,r2(ref.w+inc));
    if(w2<=ref.w) p.kind='max';                                       // déjà l'haltère le plus lourd
    else if(topTwice(src,i,hi) || ref.r>=hi+2 || (ref.rir!=null && ref.rir>=2)){
      g=Math.min(goalAt(w2), e1Cap(S,ex,ref,w2));
      if(g>=lo || (ref.r>=hi+2 && g>=lo-2)) return done('up', w2, clampN(g, lo-2, hi));   // bien au-dessus de la fourchette : on accepte de repartir un peu en dessous
      p.kind='wait';                                                   // cran suivant trop haut : on reste et on ajoute des répétitions
    } else p.kind='hold';                                              // haut de fourchette atteint une fois : on le confirme
  } else if(ref.r<lo-1 && ref.w>minW && !(old && old.r>=lo-1)){          // une seule mauvaise séance ne fait pas baisser la charge
    for(k=1; k<=4; k++){ w2=Math.max(minW, fitW(S,ex,r2(ref.w-k*inc))); g=goalAt(w2); if(g>=lo || w2<=minW) break; }
    return done('down', w2, clampN(g, 1, hi));
  }
  k=capFor(p.kind, ex, hi);
  g=repGoal(Math.min(ref.r, k), mu, bias, sd, k, thr);
  p.goal=g.goal; p.p=g.p; p.p1=g.p1;
  return p;
}
/* Haltères au plus lourd de la salle, haut de fourchette atteint : la version à la barre prend le relais */
function maxedOut(S, ex, hi){
  if(!isDb(ex)) return false;
  var H=exHistory(S, ex.id).filter(function(e){ return !e.light; });
  if(!H.length) return false;
  return H[H.length-1].sets.some(function(s){ return s.w>=dbMax(S) && s.r>=hi; });
}
/* Charge de départ à la barre, estimée d'après les haltères du même créneau. Prudent : barre = 2 × un haltère, 3 répétitions en réserve. */
function barStart(S, ex, hi){
  if(ex.eq!=='barbell' && ex.eq!=='smith') return null;
  var best=0;
  SLOTS[ex.slot].forEach(function(id){
    var d=EXI[id]; if(!isDb(d)) return;
    var H=exHistory(S, id).filter(function(e){ return !e.light; }); if(!H.length) return;
    H[H.length-1].sets.forEach(function(s){ if(s.r<=15) best=Math.max(best, e1rm(s.w, s.r)); });
  });
  if(!best) return null;
  return Math.max(ex.inc, floorTo(2*best/(1+(hi+3)/30), incOf(S,ex)));
}
function recommend(S, ex, tg, light, now){
  var inc=incOf(S,ex), H=exHistory(S,ex.id);
  var Hn=H.filter(function(e){return !e.light;}), Hl=H.filter(function(e){return e.light;});
  var lo=tg.lo, hi=tg.hi, i;
  if(light){ lo=15; hi=20; }
  var out={w:null, lo:lo, hi:hi, sets:[], kind:'first', msg:'', last:null, plateau:false, inc:inc, drift:DRIFT0, days:null, aim:aimOf(S), cal:calibOf(S)};
  var src=light ? Hl : Hn;
  if(!src.length){
    var bs=(!light && !Hn.length) ? barStart(S, ex, hi) : null;
    if(light && Hn.length){
      var b=bestSet(S,ex,Hn[Hn.length-1].sets);
      out.w=ex.bw ? 0 : Math.max(inc, fitW(S,ex,floorTo(b.set.w*0.7, inc))); out.kind='light';
      out.msg='Version douce : charge réduite de 30 %, '+lo+' à '+hi+' répétitions, descente en 3 secondes.';
    } else if(bs){
      out.w=bs;
      out.msg='Première fois sur cet exercice. Charge estimée d\'après tes haltères. Vise '+hi+' répétitions en gardant 2 à 3 en réserve. Je m\'en sers pour la suite.';
    } else {
      out.w=ex.bw ? 0 : fitW(S,ex,ex.start||20);
      if(light && !ex.bw) out.w=Math.max(inc, fitW(S,ex,floorTo(out.w*0.7, inc)));
      out.msg=ex.bw ? 'Première fois sur cet exercice. Arrête-toi 2 répétitions avant l\'échec. Je m\'en sers pour la suite.'
                    : 'Première fois sur cet exercice. Règle la charge pour faire '+hi+' répétitions en gardant 2 en réserve. Je m\'en sers pour la suite.';
    }
    return out;
  }
  var last=src[src.length-1], days=(now-last.t)/86400000;
  out.kind=(days>21 && !ex.bw) ? 'return' : 'plan';
  out.last={t:last.t, sets:last.sets}; out.days=days;
  out.drift=driftOf(src)-(days>9 ? 0.15*(Math.min(days,21)-9)/7 : 0);
  for(i=0; i<tg.sets; i++) out.sets.push(planSet(S, ex, out, src, i, last.sets[i] ? heldOf(src, i, last.sets[i]) : 0));
  out.w=out.sets[0].w;
  if(!light && Hn.length>=3){
    var l3=Hn.slice(-3), nn=Math.min(l3[0].sets.length, l3[1].sets.length, l3[2].sets.length);
    var a=l3.map(function(e){return sessScore(S,ex,e.sets,nn);});
    if(a[2]<=a[0]*1.005 && a[1]<=a[0]*1.005) out.plateau=true;
  }
  return out;
}
function warmups(S, ex, w){
  if(ex.t!=='c' || ex.bw || !w) return [];
  var inc=incOf(S,ex);
  return [{w:Math.max(inc,fitW(S,ex,floorTo(w*0.5,inc))), r:8},{w:Math.max(inc,fitW(S,ex,floorTo(w*0.75,inc))), r:4}].filter(function(x){return x.w<w;});
}
/* Forme du jour : écart entre les séries déjà faites aujourd'hui et ce que le modèle attendait.
   Les séries d'approche ne comptent pas. Une série en dessous sans réserve déclarée compte à moitié :
   tu t'es peut-être arrêté avant l'échec. L'effet est borné à 2 répétitions. */
function formOf(S, ex, rec, done){
  var sum=0, k=0, dr=0, dev;
  if(rec.kind!=='plan') return {v:0, dr:0};
  done.forEach(function(d, j){
    var p=rec.sets[j]; if(!p || !p.ref || p.kind==='warm') return;
    dev=capOf(d)-capAt(S,ex,p.mu,p.ref.w,d.w);
    if(dev<0 && d.rir==null) dev*=0.5;
    sum+=(j+1)*dev; k+=j+1;                                            // la série la plus récente pèse le plus
    if(d.w===p.ref.w) dr+=d.r-p.ref.r;
  });
  if(!k) return {v:0, dr:0};
  dev=sum/k;
  return {v:clampN(dev*clampN(0.5+0.1*Math.abs(dev), 0.5, 0.9), -FORM_MAX, FORM_MAX), dr:dr};
}
function wTxt(ex, w){ return ex.bw ? (w>0 ? 'poids du corps + '+fmtKg(w)+' kg' : 'poids du corps') : fmtKg(w)+' kg'; }
function pct(p){ return clampN(Math.round(p*20)*5, 5, 95); }
/* Charge et répétitions visées pour la prochaine série, selon la dernière séance et les séries déjà faites aujourd'hui */
function setAdvice(S, ex, rec, done){
  var n=done.length, inc=rec.inc, lo=rec.lo, hi=rec.hi, minW=ex.bw ? 0 : inc;
  var prev=n ? done[n-1] : null, plan=rec.sets[n]||null, pprev=n ? (rec.sets[n-1]||null) : null;
  var out={w:rec.w, r:null, goal:null, p:null, p1:null, kind:rec.kind, note:'', msg:rec.msg, ref:(plan && plan.ref)||null, form:0, dr:0};
  var w, mu, sd, g, k, w2;
  if(!prev){
    if(!plan){ out.r=(rec.kind==='first') ? hi : Math.round((lo+hi)/2); return out; }
    w=plan.w;
  } else {
    if(!plan || plan.kind==='extra' || !pprev) w=prev.w;
    else if(prev.w!==pprev.w) w=(plan.w===pprev.w) ? prev.w : (plan.w>pprev.w ? Math.max(plan.w, prev.w) : Math.min(plan.w, prev.w));
    else w=plan.w;
    w=fitW(S,ex,w);
    var warmPrev=pprev && pprev.kind==='warm';
    if(prev.r<lo-1 && prev.w<=w && w>minW && !warmPrev){
      k=(lo-prev.r>=4) ? 2 : 1; w=Math.max(minW, fitW(S,ex,r2(prev.w-k*inc)));
      out.note='Sous la fourchette sur la série précédente : baisse à '+wTxt(ex,w)+'.';
    } else if(prev.r>hi && ((prev.rir!=null && prev.rir>=2) || prev.r>=hi+3) && !ex.noload && w<=prev.w && !warmPrev
              && !(pprev && (pprev.kind==='wait' || pprev.kind==='max')) && fitW(S,ex,r2(prev.w+inc))>prev.w){
      w=fitW(S,ex,r2(prev.w+inc)); out.note='Trop facile sur la série précédente : monte à '+wTxt(ex,w)+'.';
    }
  }
  out.w=w;
  if(plan && plan.ref && rec.kind==='plan'){
    g=formOf(S, ex, rec, done); out.form=g.v; out.dr=g.dr; mu=plan.mu+out.form; sd=plan.sd; k=plan.kind;
    if(k==='warm' && w===plan.w){
      out.goal=plan.goal; out.kind='warm';
    } else {
      if(!out.note && w!==plan.ref.w && bestGoal(capAt(S,ex,mu+plan.bias,plan.ref.w,w), sd, rec.aim.pn)<lo){
        if(w>plan.w){ out.back=w; w=plan.w; }                         // charge choisie plus lourde que prévu, trop pour cette série : retour au plan
        if(k==='up' && w===plan.w && out.form<0){ w=plan.ref.w; k='hold'; }  // jour sans : la hausse de charge attendra
        out.w=w;
      }
      if(w===plan.ref.w && k!=='up' && k!=='down' && k!=='warm'){
        var c0=capFor(k, ex, hi);
        g=repGoal(Math.min(plan.ref.r, c0), mu, plan.bias, sd, c0, plan.thr, out.form<=-0.6 && out.dr<0);
        out.goal=g.goal; out.p=g.p; out.p1=g.p1; out.kind=(k==='snap') ? 'rep' : k; out.held=plan.held;
      } else {
        mu=capAt(S, ex, mu+plan.bias, plan.ref.w, w);
        g=bestGoal(mu, sd, rec.aim.pn);
        if(w>plan.ref.w) g=Math.min(g, e1Cap(S,ex,plan.ref,w));
        out.goal=clampN(g, 1, hi); out.p=chance(mu, sd, out.goal);
        out.kind=(w===plan.w) ? k : 'custom';
      }
    }
  } else if(plan && plan.ref && w===plan.w){
    out.goal=plan.goal; out.kind=plan.kind==='warm' ? 'warm' : 'return';
  } else {
    mu=capAt(S, ex, capOf(prev)*FATIGUE, prev.w, w); sd=capSd(prev);
    out.goal=clampN(bestGoal(mu, sd, rec.aim.pn), 1, hi); out.p=chance(mu, sd, out.goal);
    out.kind=(plan && plan.kind==='extra') ? 'extra' : 'follow';
  }
  // Charge trop lourde pour la fourchette : on baisse plutôt que de viser 1 ou 2 répétitions
  if(out.goal!=null && out.goal<lo-2 && out.w>minW && out.kind!=='rep' && out.kind!=='hold' && out.kind!=='wait' && out.kind!=='max' && out.kind!=='warm'){
    var r0=(prev && prev.r>0) ? prev : (plan && plan.ref) || null;
    if(r0){
      var m0=(prev && prev.r>0) ? capOf(prev)*FATIGUE : (plan.mu+plan.bias), s0=capSd(r0);
      for(k=1; k<=8; k++){
        w2=Math.max(minW, fitW(S,ex,r2(out.w-k*inc)));
        g=bestGoal(capAt(S,ex,m0,r0.w,w2), s0, rec.aim.pn);
        if(g>=lo-1 || w2<=minW) break;
      }
      if(w2<out.w){
        out.note='À '+wTxt(ex,out.w)+', tu ne ferais que '+out.goal+' répétition'+(out.goal>1?'s':'')+' : trop lourd. Baisse à '+wTxt(ex,w2)+'.';
        out.w=w2; out.goal=clampN(g, 1, hi); out.p=chance(capAt(S,ex,m0,r0.w,w2), s0, out.goal); out.kind='custom';
      }
    }
  }
  out.r=out.goal;
  out.msg=adviceMsg(S, ex, rec, out);
  return out;
}
function adviceMsg(S0, ex, rec, a){
  var ref=a.ref, g=a.goal, ch=(a.p!=null) ? ' Chance estimée : '+pct(a.p)+' %.' : '', t;
  var was=ref ? 'Même série la dernière fois : '+wTxt(ex,ref.w)+' × '+ref.r : '';
  if(a.note) t=a.note+' Vise '+g+'.'+ch;
  else if(a.back) t='À '+wTxt(ex,a.back)+', cette série passerait sous la fourchette. Reviens à '+wTxt(ex,a.w)+' et vise '+g+'.'+ch;
  else if(a.kind==='warm') t='Série d\'approche, plus légère : '+wTxt(ex,a.w)+' × '+g+', sans aller à l\'échec. Garde 2 répétitions en réserve.';
  else if(a.kind==='rep'){
    if(g===ref.r+1 && a.held && a.p<0.4) t=was+', confirmé '+a.held+' fois. Tente '+g+'.'+ch;
    else if(g===ref.r+1 && a.held) t=was+', confirmé '+a.held+' fois. Vise '+g+', une de plus.'+ch;
    else if(g===ref.r+1) t=was+'. Vise '+g+', une de plus.'+ch;
    else if(g===ref.r && ref.r>=rec.hi && !ex.noload) t=was+'. Haut de la fourchette : confirme '+g+'.';
    else if(g===ref.r) t=was+'. Une de plus aujourd\'hui : '+clampN(Math.floor(a.p1*20)*5, 5, 95)+' % de chances. Confirme d\'abord '+g+'.';   // arrondi vers le bas : jamais « 60 % » sous un seuil de 60 %
    else t=was+'. Aujourd\'hui, vise '+g+'.'+ch;
    if(ex.noload && ref.r>=rec.hi) t+=' Tu peux aussi ralentir la descente à 3 secondes.';
  }
  else if(a.kind==='hold') t=was+', haut de la fourchette. Confirme '+g+' à cette charge avant de monter.'+ch;
  else if(a.kind==='wait') t=was+'. Le cran de charge suivant est trop haut pour l\'instant : reste à '+wTxt(ex,a.w)+' et vise '+g+'.'+ch;
  else if(a.kind==='max') t=was+'. '+fmtKg(a.w)+' kg est l\'haltère le plus lourd de ta salle. Vise '+g+', descente en 3 secondes. '+(barAlt(S0, ex) ? 'À la prochaine séance, on passe à « '+barAlt(S0, ex).n+' ».' : 'Garde la charge et ralentis la descente.')+ch;
  else if(a.kind==='up') t=was+', haut de la fourchette deux fois. On monte d\'un cran : '+wTxt(ex,a.w)+', vise '+g+'.'+ch;
  else if(a.kind==='down') t=was+', sous la fourchette. On baisse à '+wTxt(ex,a.w)+'. Vise '+g+'.'+ch;
  else if(a.kind==='snap') t=was+'. Haltères disponibles par '+fmtKg(rec.inc)+' kg : prends '+wTxt(ex,a.w)+' et vise '+g+'.'+ch;
  else if(a.kind==='return') t='Reprise après '+Math.round(rec.days)+' jours sans cet exercice : charge réduite de 10 %. Vise '+g+'.';
  else if(a.kind==='extra') t='Série en plus par rapport à la dernière séance. Vise '+g+'.'+ch;
  else if(a.kind==='custom') t=(ref ? was+'. ' : '')+'À '+wTxt(ex,a.w)+', vise '+g+'.'+ch;
  else t='D\'après ta série précédente : vise '+g+'.'+ch;
  if(a.form>=0.6 && a.dr>0) t+=' Tu es au-dessus de ta dernière séance aujourd\'hui.';
  else if(a.form<=-0.6 && a.dr<0) t+=' Tu es en dessous de ta dernière séance aujourd\'hui.';
  return t;
}

/* ---------- Volume hebdomadaire (méthode fractionnelle : muscle aidant = 0,5 série) ---------- */
function setCredit(ex){
  var c={}; c[ex.m]=1;
  (ex.full||[]).forEach(function(m){ c[m]=1; });
  (ex.s||[]).forEach(function(m){ if(!c[m]) c[m]=0.5; });
  return c;
}
function volumeOf(items){
  var v={};
  items.forEach(function(it){
    var ex=EXI[it.exId]; if(!ex) return;
    var n=it.sets.filter(function(s){return s.r>0;}).length; if(!n) return;
    var c=setCredit(ex); for(var m in c) v[m]=(v[m]||0)+n*c[m];
  });
  return v;
}
function volumeWeek(S, now, extraItems){
  var ws=weekStart(now), v={};
  function add(o){ for(var m in o) v[m]=(v[m]||0)+o[m]; }
  S.sessions.forEach(function(se){ if(se.start>=ws && se.start<ws+7*864e5) add(volumeOf(se.items)); });
  if(extraItems) add(volumeOf(extraItems));
  return v;
}
function plannedWeek(S){
  var v={};
  cycle(S).forEach(function(tplId){
    var used={};
    planFor(S,tplId).forEach(function(p){
      var pk=pickExercise(S,p,{used:used}); if(!pk || !pk.ex) return;
      used[pk.ex.id]=1;
      var c=setCredit(pk.ex); for(var m in c) v[m]=(v[m]||0)+p.sets*c[m];
    });
  });
  return v;
}

/* ---------- Rapport de fin de séance ---------- */
function buildReport(S, se){
  var prevS={profile:S.profile, sessions:S.sessions.filter(function(x){return x.id!==se.id && x.start<se.start;})};
  var rows=[], nSets=0, nReps=0, ton=0, rirSum=0, rirN=0, prs=0, up=0, down=0, same=0, cmp=0, heavy=[], nEx=0, sv=[0,0,0];
  se.items.forEach(function(it){
    var ex=EXI[it.exId]; if(!ex) return;
    var sets=it.sets.filter(function(s){return s.r>0;});
    var row={exId:ex.id, name:ex.n, m:ex.m, per:!!ex.per, bw:!!ex.bw, sets:sets, light:!!it.light, swap:it.swap||null,
             planId:it.planId||null, tg:it.tg, status:'none', delta:null, pr:false, best:null, prev:null, vs:null};
    if(sets.length){
      nEx++; nSets+=sets.length;
      sets.forEach(function(s){ nReps+=s.r; ton+=(s.w||0)*s.r*(ex.per?2:1); if(s.rir!=null){ rirSum+=s.rir; rirN++; } });
      var b=bestSet(S,ex,sets); row.best={w:b.set.w, r:b.set.r, e1:b.e1};
      var H=exHistory(prevS, ex.id).filter(function(e){return !!e.light===!!it.light;});
      if(H.length){
        var pb=bestSet(S,ex,H[H.length-1].sets);
        row.prev={w:pb.set.w, r:pb.set.r, e1:pb.e1, t:H[H.length-1].t};
        var pv=H[H.length-1].sets, nn=Math.min(sets.length, pv.length);
        row.vs=sets.map(function(s2, i){
          if(!pv[i]) return null;
          if(s2.w===pv[i].w){ var d=s2.r-pv[i].r; sv[d>0?0:d<0?2:1]++; return d; }
          var q=e1rm(effW(S,ex,s2.w), s2.r)/e1rm(effW(S,ex,pv[i].w), pv[i].r);
          sv[q>1.01?0:q<0.99?2:1]++; return q>1.01 ? 'up' : q<0.99 ? 'down' : 'eq';
        });
        row.delta=(sessScore(S,ex,sets,nn)/sessScore(S,ex,pv,nn)-1)*100; cmp++;
        if(row.delta>=1){ row.status='up'; up++; } else if(row.delta<=-2){ row.status='down'; down++; } else { row.status='same'; same++; }
        var allBest=Math.max.apply(null, H.map(function(e){return bestSet(S,ex,e.sets).e1;}));
        if(!it.light && b.e1>allBest*1.001){ row.pr=true; prs++; }
      } else row.status='new';
      var lo=it.light ? 15 : it.tg.lo;
      var loaded=sets.some(function(s){return s.w>0;});
      if((!ex.bw || loaded) && sets.filter(function(s){return s.r<lo;}).length>=2) heavy.push(ex.n);
    }
    rows.push(row);
  });
  var avgRir=rirN ? rirSum/rirN : null, com=[], verdict;
  if(!cmp){ verdict='Séance de référence'; com.push('Première séance enregistrée pour ces exercices. Les prochaines charges seront calculées à partir d\'aujourd\'hui.'); }
  else if(up/cmp>=0.6){ verdict='Séance en progrès'; com.push(up+' exercice'+(up>1?'s':'')+' sur '+cmp+' en hausse par rapport à la dernière fois.'); }
  else if(down/cmp>=0.5){ verdict='Séance en retrait'; com.push(down+' exercice'+(down>1?'s':'')+' sur '+cmp+' en baisse. Regarde ton sommeil et ton alimentation. Si cela se répète à la prochaine séance, allège de 10 % pendant une semaine.'); }
  else { verdict='Séance stable'; com.push(up+' en hausse, '+same+' stable'+(same>1?'s':'')+', '+down+' en baisse. Vise une répétition de plus par série la prochaine fois.'); }
  if(sv[0]+sv[1]+sv[2]) com.push('Série par série, face à la dernière séance : '+sv[0]+' au-dessus, '+sv[1]+' égale'+(sv[1]>1?'s':'')+', '+sv[2]+' en dessous.');
  if(prs) com.push(prs+' record'+(prs>1?'s':'')+' battu'+(prs>1?'s':'')+' aujourd\'hui.');
  if(avgRir!=null && avgRir>=2.6) com.push('Tu gardes en moyenne '+fmtKg(Math.round(avgRir*10)/10)+' répétitions en réserve. Pour grossir, termine tes séries à 1 ou 2 répétitions de l\'échec.');
  if(avgRir!=null && rirN>=6 && avgRir<=0.4) com.push('Tu vas à l\'échec sur presque toutes les séries. Garde 1 à 2 répétitions en réserve sur les gros exercices : même gain, moins de fatigue.');
  if(heavy.length) com.push('Charge trop lourde pour la fourchette sur : '+heavy.join(', ')+'. Je la baisse la prochaine fois.');
  var zones=[]; for(var z in (se.pain||{})) if(se.pain[z]>0) zones.push(ZONES[z]);
  if(zones.length) com.push('Zone sensible aujourd\'hui : '+zones.join(', ')+'. Si la douleur dépasse 5 sur 10 ou dure encore demain matin, allège la prochaine séance. Si elle dure plusieurs jours, consulte un médecin ou un physiothérapeute.');
  if(S.profile.bw) com.push('Protéines : vise environ '+Math.round(S.profile.bw*1.6)+' g par jour (1,6 g par kilo).');
  var skipped=se.items.filter(function(it){return !it.sets.length;}).map(function(it){return EXI[it.exId]?EXI[it.exId].n:'';});
  return {id:se.id, name:se.name, start:se.start, end:se.end, durMin:Math.max(1,Math.round((se.end-se.start)/60000)),
    nEx:nEx, nSets:nSets, nReps:nReps, ton:Math.round(ton), avgRir:avgRir, prs:prs, up:up, down:down, same:same, cmp:cmp,
    verdict:verdict, comments:com, rows:rows, skipped:skipped, sv:sv,
    muscles:volumeOf(se.items), week:volumeWeek(S, se.start)};
}
function vsLabel(v){ return v==null ? '·' : v==='up' ? '↑' : v==='down' ? '↓' : v==='eq' ? '=' : v>0 ? '+'+v : v<0 ? '−'+(-v) : '='; }
function setLabel(row, s){
  if(row.bw) return (s.w>0 ? 'PC + '+fmtKg(s.w)+' kg' : 'PC')+' × '+s.r;
  return fmtKg(s.w)+' kg × '+s.r;
}
function reportText(rep, nextName){
  var d=new Date(rep.start), L=[];
  L.push('RAPPORT DE SÉANCE — '+rep.name);
  L.push(d.toLocaleDateString('fr-CH',{weekday:'long', day:'numeric', month:'long', year:'numeric'})+' · '+rep.durMin+' min');
  L.push(rep.verdict+' · '+rep.nSets+' séries · '+rep.nReps+' répétitions · '+rep.ton+' kg soulevés'+(rep.prs?' · '+rep.prs+' record(s)':''));
  L.push('');
  rep.rows.forEach(function(r){
    if(!r.sets.length) return;
    var s=r.sets.map(function(x){return setLabel(r,x);}).join(' | ');
    var t=r.status==='up'?'en hausse':r.status==='down'?'en baisse':r.status==='same'?'stable':'référence';
    if(r.delta!=null) t+=' ('+(r.delta>=0?'+':'')+fmtKg(Math.round(r.delta*10)/10)+' %)';
    L.push('• '+r.name+(r.light?' (version douce)':'')+' : '+s+' — '+t+(r.pr?' — RECORD':''));
    if(r.vs) L.push('  Série par série : '+r.vs.map(vsLabel).join(' | '));
  });
  if(rep.skipped.length){ L.push(''); L.push('Non faits : '+rep.skipped.join(', ')); }
  L.push('');
  rep.comments.forEach(function(c){ L.push('- '+c); });
  if(nextName){ L.push(''); L.push('Prochaine séance : '+nextName); }
  return L.join('\n');
}
