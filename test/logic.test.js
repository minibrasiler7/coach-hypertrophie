// Tests de la logique. Usage : node logic.test.js <dossier photos>
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const src = ['data.js', 'logic.js'].map(f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')).join('\n');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(src + '\nthis.API={MUSCLES,ZONES,EX,EXI,SLOTS,FALLBACK,TPL,CYCLES,SCIENCE,defaultState,planFor,pickExercise,buildSession,curItem,advance,logSet,actBusy,actAbsent,actPain,actChoose,actSkip,finishSession,recommend,setAdvice,warmups,volumeWeek,plannedWeek,buildReport,reportText,todayTpl,exHistory,estMinutes,alternatives,e1rm};', ctx);
const A = ctx.API, imgDir = process.argv[2];
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const DAY = 864e5, T0 = new Date(2026, 10, 2, 18, 0).getTime(); // lundi 2 novembre 2026

ok('données cohérentes', () => {
  const seen = {};
  for (const [slot, ids] of Object.entries(A.SLOTS)) for (const id of ids) {
    assert(A.EXI[id], 'exercice inconnu ' + id); assert.strictEqual(A.EXI[id].slot, slot, id + ' mal rangé');
    assert(!seen[id], 'doublon ' + id); seen[id] = 1;
  }
  for (const e of A.EX) {
    assert(seen[e.id], e.id + ' absent des créneaux'); assert(A.MUSCLES[e.m], e.id + ' muscle');
    for (const m of [...e.s, ...(e.full || [])]) assert(A.MUSCLES[m], e.id + ' muscle ' + m);
    for (const z of Object.keys(e.j)) assert(A.ZONES[z], e.id + ' zone ' + z);
    assert.strictEqual(e.cues.length, 3, e.id + ' consignes');
    if (imgDir) for (const k of [0, 1]) assert(fs.existsSync(path.join(imgDir, e.img, k + '.jpg')), 'photo manquante ' + e.img);
  }
  for (const [id, t] of Object.entries(A.TPL)) for (const it of t.items) {
    assert(A.SLOTS[it.slot], id + ' créneau ' + it.slot); if (it.pref) assert(A.EXI[it.pref], id + ' pref ' + it.pref);
  }
  for (const c of Object.values(A.CYCLES)) for (const id of c) assert(A.TPL[id], 'séance ' + id);
  for (const sl of Object.keys(A.SLOTS)) for (const f of A.FALLBACK[sl]) assert(A.SLOTS[f], 'fallback ' + f);
  console.log('    ' + A.EX.length + ' exercices, ' + Object.keys(A.TPL).length + ' séances types');
});

ok('volume prévu par semaine', () => {
  for (const d of [2, 3, 4, 5, 6]) {
    const S = A.defaultState(); S.profile.days = d;
    const v = A.plannedWeek(S);
    console.log('    ' + d + ' j/sem : ' + Object.entries(v).map(([m, x]) => m + ' ' + x).join(', '));
    if (d >= 4) for (const m of ['pecs', 'dos', 'epaules', 'quads', 'ischios', 'biceps', 'triceps']) assert(v[m] >= 10, d + 'j ' + m + ' < 10 : ' + v[m]);
  }
});

const mk = (S, t, exId, sets, light) => S.sessions.push({ id: String(t), tplId: 'UA', name: 'x', start: t, end: t + 36e5, pain: {}, items: [{ exId, key: 'UA|0', slot: A.EXI[exId].slot, tg: { sets: 3, lo: 6, hi: 10 }, sets, light: !!light, swap: null }] });
const tg = { sets: 3, lo: 6, hi: 10 };

ok('charge : première fois', () => {
  const S = A.defaultState(), r = A.recommend(S, A.EXI.dc_halt, tg, false, T0);
  assert.strictEqual(r.kind, 'first'); assert.strictEqual(r.w, 14);
});
ok('charge : même charge, +1 rép sur chaque série', () => {
  const S = A.defaultState(); mk(S, T0, 'dc_halt', [{ w: 30, r: 9 }, { w: 30, r: 8 }, { w: 30, r: 7 }]);
  const r = A.recommend(S, A.EXI.dc_halt, tg, false, T0 + 3 * DAY);
  assert.strictEqual(r.kind, 'plan'); assert.strictEqual(r.w, 30);
  assert.deepStrictEqual(Array.from(r.sets, x => x.goal), [10, 9, 8]); assert.deepStrictEqual(Array.from(r.sets, x => x.kind), ['rep', 'rep', 'rep']);
  const a = A.setAdvice(S, A.EXI.dc_halt, r, []);
  assert.strictEqual(a.r, 10); assert(a.p > 0.5 && a.p < 0.95, 'chance ' + a.p); assert(/Vise 10, une de plus/.test(a.msg), a.msg);
});
ok('charge : chaque série suit la même série de la dernière séance (première série plus légère)', () => {
  const S = A.defaultState(), ex = A.EXI.chest_press, t8 = { sets: 3, lo: 8, hi: 12 };
  mk(S, T0, 'chest_press', [{ w: 40, r: 10, rir: 2 }, { w: 45, r: 9, rir: 1 }, { w: 45, r: 8, rir: 0 }]);
  const r = A.recommend(S, ex, t8, false, T0 + 3 * DAY);
  assert.deepStrictEqual(Array.from(r.sets, x => x.w), [40, 45, 45]); assert.deepStrictEqual(Array.from(r.sets, x => x.goal), [11, 10, 9]);
  const p = Array.from(r.sets, x => x.p); console.log('    chances : ' + p.map(x => Math.round(x * 100) + ' %').join(', '));
  assert(p[0] > p[1] && p[1] > p[2], 'plus de réserve = plus de chance'); assert(p[2] > 0.3 && p[2] < 0.55, 'à l\'échec : ' + p[2]);
  const a1 = A.setAdvice(S, ex, r, []); assert.strictEqual(a1.w, 40);
  const a2 = A.setAdvice(S, ex, r, [{ w: 40, r: 11, rir: 1 }]); assert.strictEqual(a2.w, 45); assert.strictEqual(a2.goal, 10);
  assert(/45 kg × 9/.test(a2.msg), a2.msg);
  assert.strictEqual(A.setAdvice(S, ex, r, [{ w: 45, r: 9, rir: 1 }]).w, 45);                  // première série faite plus lourde que prévu : la suite ne change pas
  const S2 = A.defaultState(); mk(S2, T0, 'chest_press', [{ w: 45, r: 10, rir: 1 }, { w: 45, r: 9, rir: 1 }, { w: 45, r: 8, rir: 0 }]);
  const r2 = A.recommend(S2, ex, t8, false, T0 + 3 * DAY), b = A.setAdvice(S2, ex, r2, [{ w: 47.5, r: 10, rir: 1 }]);
  assert.strictEqual(b.w, 47.5); assert.strictEqual(b.kind, 'custom');                             // charge changée sur un plan plat : on suit
});
ok('charge : haut de fourchette sur une série = plus lourd et moins de répétitions, sur cette série seulement', () => {
  const S = A.defaultState(); mk(S, T0, 'dc_halt', [{ w: 30, r: 10, rir: 1 }, { w: 30, r: 9, rir: 1 }, { w: 30, r: 8, rir: 0 }]);
  const r = A.recommend(S, A.EXI.dc_halt, tg, false, T0 + 3 * DAY);
  assert.deepStrictEqual(Array.from(r.sets, x => x.kind), ['up', 'rep', 'rep']); assert.deepStrictEqual(Array.from(r.sets, x => x.w), [32, 30, 30]);
  const a = A.setAdvice(S, A.EXI.dc_halt, r, []); assert(a.goal >= 6 && a.goal < 10, 'reps ' + a.goal); assert(/On monte à 32 kg et on repart à/.test(a.msg), a.msg);
  const S2 = A.defaultState(); mk(S2, T0, 'dc_halt', [{ w: 30, r: 10, rir: 3 }, { w: 30, r: 10, rir: 3 }, { w: 30, r: 10, rir: 3 }]);
  assert.strictEqual(A.recommend(S2, A.EXI.dc_halt, tg, false, T0 + 3 * DAY).w, 34); // beaucoup de marge : deux crans
  const S3 = A.defaultState(), t8 = { sets: 3, lo: 8, hi: 12 }; mk(S3, T0, 'lat_halt', [{ w: 8, r: 12, rir: 0 }, { w: 8, r: 11, rir: 0 }]);
  const r3 = A.recommend(S3, A.EXI.lat_halt, t8, false, T0 + 3 * DAY);
  assert.strictEqual(r3.sets[0].kind, 'wait'); assert.strictEqual(r3.sets[0].w, 8); assert.strictEqual(r3.sets[0].goal, 13); // cran trop haut : on ajoute des répétitions
  const S4 = A.defaultState(); mk(S4, T0, 'pompes', [{ w: 0, r: 10, rir: 1 }, { w: 0, r: 8, rir: 0 }]);
  const r4 = A.recommend(S4, A.EXI.pompes, tg, false, T0 + 3 * DAY); assert.strictEqual(r4.sets[0].kind, 'rep'); assert.strictEqual(r4.sets[0].goal, 11);
});
ok('charge : on descend si trop lourd', () => {
  const S = A.defaultState(); mk(S, T0, 'dc_barre', [{ w: 80, r: 4 }, { w: 80, r: 3 }]);
  const r = A.recommend(S, A.EXI.dc_barre, tg, false, T0 + 3 * DAY);
  assert.strictEqual(r.sets[0].kind, 'down'); assert(r.w < 80 && r.w >= 70, 'w ' + r.w); assert(r.sets[0].goal >= 6, 'objectif ' + r.sets[0].goal);
  const S2 = A.defaultState(); mk(S2, T0, 'dc_barre', [{ w: 80, r: 5 }, { w: 80, r: 5 }]);          // une répétition sous la fourchette : même charge, +1
  const r2 = A.recommend(S2, A.EXI.dc_barre, tg, false, T0 + 3 * DAY); assert.strictEqual(r2.w, 80); assert.strictEqual(r2.sets[0].goal, 6);
});
ok('charge : la chance suit la réserve, la tendance et les séries du jour', () => {
  const ex = A.EXI.dc_halt, ch = (sets, done) => { const S = A.defaultState(); sets.forEach((x, i) => mk(S, T0 + i * 4 * DAY, 'dc_halt', x)); return A.setAdvice(S, ex, A.recommend(S, ex, tg, false, T0 + sets.length * 4 * DAY), done || []); };
  const p0 = ch([[{ w: 30, r: 8, rir: 0 }]]).p, p1 = ch([[{ w: 30, r: 8, rir: 1 }]]).p, p2 = ch([[{ w: 30, r: 8, rir: 2 }]]).p;
  assert(p0 < p1 && p1 < p2, [p0, p1, p2].join()); assert(p0 > 0.3 && p0 < 0.5, 'échec ' + p0); assert(p2 > 0.9, 'réserve ' + p2);
  assert.strictEqual(ch([[{ w: 30, r: 7, rir: 3 }]]).goal, 9);                                   // beaucoup de réserve : deux de plus
  const flat = [{ w: 30, r: 8, rir: 0 }, { w: 30, r: 7, rir: 0 }];
  assert(ch([flat, flat, flat, flat]).p < p0, 'stagnation : chance plus basse');
  const bad = ch([[{ w: 30, r: 9, rir: 1 }, { w: 30, r: 8, rir: 1 }]], [{ w: 30, r: 6, rir: 0 }]);  // première série ratée : objectif revu à la baisse
  assert(bad.goal <= 8, 'objectif ' + bad.goal); assert(/en dessous de ta dernière séance/.test(bad.msg), bad.msg);
  const good = ch([[{ w: 30, r: 8, rir: 0 }, { w: 30, r: 7, rir: 0 }]], [{ w: 30, r: 10, rir: 1 }]);
  assert(good.p > 0.8 && good.goal >= 8, 'bonne forme ' + good.p + ' ' + good.goal);
  const extra = ch([[{ w: 30, r: 9, rir: 1 }]], [{ w: 30, r: 10, rir: 1 }]); assert.strictEqual(extra.kind, 'extra'); assert(extra.goal >= 7 && extra.goal <= 10, 'série en plus ' + extra.goal);
});
ok('charge : reprise après une longue pause', () => {
  const S = A.defaultState(); mk(S, T0, 'presse', [{ w: 200, r: 8 }, { w: 200, r: 8 }]);
  const r = A.recommend(S, A.EXI.presse, tg, false, T0 + 30 * DAY);
  assert.strictEqual(r.kind, 'return'); assert.strictEqual(r.w, 180);
});
ok('charge : plateau détecté après 3 séances sans progrès', () => {
  const S = A.defaultState();
  for (let i = 0; i < 3; i++) mk(S, T0 + i * 4 * DAY, 'dc_halt', [{ w: 30, r: 8 }, { w: 30, r: 8 }, { w: 30, r: 7 }]);
  assert.strictEqual(A.recommend(S, A.EXI.dc_halt, tg, false, T0 + 14 * DAY).plateau, true);
  mk(S, T0 + 13 * DAY, 'dc_halt', [{ w: 30, r: 10 }, { w: 30, r: 9 }, { w: 30, r: 8 }]);
  assert.strictEqual(A.recommend(S, A.EXI.dc_halt, tg, false, T0 + 16 * DAY).plateau, false);
});
ok('charge : version douce = -30 % et 15-20 reps, sans polluer la suite', () => {
  const S = A.defaultState(); mk(S, T0, 'dc_halt', [{ w: 30, r: 9 }, { w: 30, r: 8 }]);
  const r = A.recommend(S, A.EXI.dc_halt, tg, true, T0 + 3 * DAY);
  assert.strictEqual(r.kind, 'light'); assert.strictEqual(r.w, 20); assert.strictEqual(r.lo, 15); assert.strictEqual(r.hi, 20);
  mk(S, T0 + 3 * DAY, 'dc_halt', [{ w: 20, r: 20 }, { w: 20, r: 20 }], true);
  const back = A.recommend(S, A.EXI.dc_halt, tg, false, T0 + 6 * DAY);
  assert.strictEqual(back.w, 30); assert.strictEqual(back.kind, 'plan');
});
ok('série suivante : baisse si sous la fourchette, monte si trop facile', () => {
  const S = A.defaultState(), ex = A.EXI.chest_press, rec = A.recommend(S, ex, tg, false, T0);
  assert.strictEqual(A.setAdvice(S, ex, rec, [{ w: 60, r: 4 }]).w, 55);
  assert.strictEqual(A.setAdvice(S, ex, rec, [{ w: 60, r: 2 }]).w, 50);
  assert.strictEqual(A.setAdvice(S, ex, rec, [{ w: 60, r: 13, rir: 3 }]).w, 65);
  assert.strictEqual(A.setAdvice(S, ex, rec, [{ w: 60, r: 9, rir: 1 }]).w, 60);
});
ok('échauffement', () => {
  const S = A.defaultState(), w = A.warmups(S, A.EXI.dc_barre, 80);
  assert.deepStrictEqual(Array.from(w, x => x.w), [40, 60]); assert.strictEqual(A.warmups(S, A.EXI.curl_ez, 30).length, 0);
});

ok('douleur : remplace par un exercice doux', () => {
  const S = A.defaultState(); S.pain = { ep: 2 };
  const cur = A.buildSession(S, 'UA', T0), ids = cur.items.map(i => i.exId);
  console.log('    épaule : ' + ids.join(', '));
  assert.strictEqual(ids[0], 'chest_press'); assert.strictEqual(ids[2], 'di_machine'); assert.strictEqual(ids[3], 'tirage_neutre');
  assert.strictEqual(ids[4], 'lat_scaption');
  for (const it of cur.items) if (it.state !== 'skip') assert((A.EXI[it.exId].j.ep || 0) <= 1, it.exId);
  const S2 = A.defaultState(); S2.pain = { ge: 2 };
  const c2 = A.buildSession(S2, 'LA', T0); console.log('    genou : ' + c2.items.map(i => i.exId + (i.state === 'skip' ? '(passé)' : '')).join(', '));
  assert.strictEqual(c2.items[0].exId, 'squat_banc'); assert.strictEqual(c2.items[1].exId, 'fente_arriere');
  const S3 = A.defaultState(); S3.pain = { ch: 1 };
  const c3 = A.buildSession(S3, 'LA', T0); const calf = c3.items[4];
  assert.strictEqual(calf.light, true); assert.strictEqual(calf.state, 'todo');
  S3.pain = { ch: 2 }; assert.strictEqual(A.buildSession(S3, 'LA', T0).items[4].state, 'skip');
  const S4 = A.defaultState(); S4.pain = { do: 2 };
  const c4 = A.buildSession(S4, 'LA', T0); console.log('    bas du dos : ' + c4.items.map(i => i.exId).join(', '));
  assert.strictEqual(c4.items[2].exId, 'pull_through'); assert.strictEqual(c4.items[5].exId, 'releve_genoux');
});

ok('machine absente : retenue pour les prochaines fois', () => {
  const S = A.defaultState(); S.cur = A.buildSession(S, 'LA', T0);
  assert.strictEqual(A.curItem(S.cur).exId, 'presse');
  const r = A.actAbsent(S);
  assert.strictEqual(A.curItem(S.cur).exId, 'hack'); assert.strictEqual(r.changes.length, 1);
  assert(S.unavail['st:legpress']);
  S.cur = null; const c = A.buildSession(S, 'LA', T0 + DAY);
  assert.strictEqual(c.items[0].exId, 'hack');
  assert(!c.items.some(i => i.exId === 'mollets_presse'));
  const S2 = A.defaultState(); S2.cur = A.buildSession(S2, 'UA', T0); A.actAbsent(S2);
  assert(S2.unavail['ex:dc_halt'] && !S2.unavail['st:dumbbell']); assert.strictEqual(A.curItem(S2.cur).exId, 'chest_press');
});

ok('machine occupée : on fait le suivant puis on revient ; 2e fois = remplacement du jour', () => {
  const S = A.defaultState(); S.cur = A.buildSession(S, 'LA', T0); const cur = S.cur;
  const r = A.actBusy(S);
  assert.strictEqual(r.type, 'defer'); assert.strictEqual(A.curItem(cur).exId, 'fente_bulgare');
  assert.strictEqual(cur.items[cur.order[cur.pos + 1]].exId, 'presse');
  for (let i = 0; i < 3; i++) A.logSet(S, { w: 60, r: 10 }, T0);
  assert(A.advance(cur)); assert.strictEqual(A.curItem(cur).exId, 'presse'); assert.strictEqual(A.curItem(cur).deferred, 1);
  const r2 = A.actBusy(S);
  assert.strictEqual(r2.type, 'replace'); assert.strictEqual(A.curItem(cur).exId, 'hack'); assert(!S.unavail['st:legpress']);
  assert.strictEqual(A.curItem(cur).planId, 'presse');
  S.cur = null; assert.strictEqual(A.buildSession(S, 'LA', T0 + DAY).items[0].exId, 'presse'); // la presse reste au programme
});

ok('douleur signalée en cours de séance', () => {
  const S = A.defaultState(); S.cur = A.buildSession(S, 'UA', T0);
  A.logSet(S, { w: 30, r: 8 }, T0);
  const ch = A.actPain(S, { ep: 2 });
  assert(ch.some(c => c.type === 'stop' && c.current)); assert.strictEqual(S.cur.items[0].state, 'done');
  assert.strictEqual(S.cur.items[2].exId, 'di_machine'); assert.strictEqual(S.cur.items[4].exId, 'lat_scaption');
  A.actPain(S, {}); assert.strictEqual(S.cur.items[2].exId, 'di_halt'); // douleur retirée : retour au plan
});

ok('séance complète, rotation et rapport', () => {
  const S = A.defaultState(); S.profile.bw = 80; let now = T0;
  const order = [];
  for (let k = 0; k < 6; k++) {
    const tpl = A.todayTpl(S); order.push(tpl);
    S.cur = A.buildSession(S, tpl, now);
    do {
      const it = A.curItem(S.cur), ex = A.EXI[it.exId], rec = A.recommend(S, ex, it.tg, it.light, now);
      for (let s = it.sets.length; s < it.tg.sets; s++) {
        const a = A.setAdvice(S, ex, rec, it.sets);
        A.logSet(S, { w: a.w, r: Math.min(rec.hi, a.r + (k >= 4 ? 1 : 0)), rir: 1 }, now);
      }
    } while (A.advance(S.cur));
    const se = A.finishSession(S, now + 65 * 6e4); assert(se);
    const rep = A.buildReport(S, se);
    if (k === 0) { assert.strictEqual(rep.verdict, 'Séance de référence'); assert.strictEqual(rep.nSets, 21); }
    if (k === 4) {
      console.log('    ' + rep.name + ' : ' + rep.verdict + ', ' + rep.nSets + ' séries, ' + rep.ton + ' kg, ' + rep.up + ' en hausse / ' + rep.cmp + ', records ' + rep.prs);
      assert(rep.cmp === 7, 'comparaisons ' + rep.cmp); assert(rep.up >= 4, 'hausse ' + rep.up);
      const txt = A.reportText(rep, 'Bas du corps A'); assert(txt.includes('Prochaine séance : Bas du corps A')); assert(txt.includes('Protéines : vise environ 128 g'));
      assert(txt.includes('Série par série : '), 'comparaison série par série'); assert(rep.sv[0] + rep.sv[1] + rep.sv[2] === rep.nSets, 'séries comparées ' + rep.sv.join());
      assert(rep.rows[0].vs.length === rep.rows[0].sets.length);
    }
    now += 2 * DAY;
  }
  assert.deepStrictEqual(order, ['UA', 'LA', 'UB', 'LB', 'UA', 'LA']);
  const v = A.volumeWeek(S, T0); console.log('    semaine 1 (4 séances) : ' + Object.entries(v).map(([m, x]) => m + ' ' + x).join(', '));
  assert.strictEqual(v.pecs, 12); assert.strictEqual(v.dos, 12);
});

ok('jambes : presse et squat bulgare dans chaque séance ; abdos : relevé de jambes sur banc', () => {
  for (const d of [2, 3, 4, 5, 6]) {
    const S = A.defaultState(); S.profile.days = d; const all = [];
    for (const tpl of A.CYCLES[d]) {
      const ids = A.buildSession(S, tpl, T0).items.map(i => i.exId); all.push(...ids);
      if (tpl === 'LA' || tpl === 'LB') { assert(ids.includes('presse') && ids.includes('fente_bulgare'), tpl + ' : ' + ids.join()); assert(ids.includes('dragon_flag'), tpl + ' abdos'); }
    }
    assert(all.includes('presse') && all.includes('fente_bulgare'), d + ' j : ' + all.join());
  }
  const S = A.defaultState(), c = A.buildSession(S, 'LA', T0), abs = c.items[5];
  assert.strictEqual(abs.exId, 'dragon_flag'); assert.deepStrictEqual([abs.tg.lo, abs.tg.hi], [6, 12]);          // fourchette propre à l'exercice
  S.cur = c; S.cur.pos = 5; A.actChoose(S, 'crunch_poulie', false);
  assert.deepStrictEqual([abs.tg.lo, abs.tg.hi], [10, 15]);                                                      // retour à la fourchette de la séance
  const S2 = A.defaultState(); S2.prefs = { 'LA|1': 'sdt_roumain' };                                              // ancienne préférence d'un autre créneau : ignorée
  assert.strictEqual(A.buildSession(S2, 'LA', T0).items[1].exId, 'fente_bulgare');
  const S3 = A.defaultState(); S3.unavail['st:legpress'] = 1;                                                     // sans presse : hack squat à la place
  assert.deepStrictEqual(Array.from(A.buildSession(S3, 'LA', T0).items.slice(0, 2), i => i.exId), ['hack', 'fente_bulgare']);
});

ok('séance sans aucune série : non enregistrée', () => {
  const S = A.defaultState(); S.cur = A.buildSession(S, 'UA', T0);
  assert.strictEqual(A.finishSession(S, T0 + 1000), null); assert.strictEqual(S.sessions.length, 0); assert.strictEqual(S.rot, 0);
});
console.log('\n' + n + ' tests réussis');
