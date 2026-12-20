// Tests de la logique. Usage : node logic.test.js <dossier photos>
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const src = ['data.js', 'logic.js'].map(f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')).join('\n');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(src + '\nthis.API={MUSCLES,ZONES,EX,EXI,SLOTS,FALLBACK,TPL,CYCLES,SCIENCE,defaultState,planFor,pickExercise,buildSession,curItem,advance,logSet,actBusy,actAbsent,actPain,actChoose,actSkip,finishSession,recommend,setAdvice,calibOf,warmups,volumeWeek,plannedWeek,buildReport,reportText,todayTpl,exHistory,estMinutes,alternatives,e1rm};', ctx);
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
  assert.strictEqual(r.kind, 'first'); assert.strictEqual(r.w, 15);   // haltères par 2,5 kg
});
ok('charge : une répétition de plus seulement si la chance atteint le seuil, sinon on confirme', () => {
  const S = A.defaultState(); mk(S, T0, 'dc_halt', [{ w: 30, r: 9, rir: 1 }, { w: 30, r: 8, rir: 0 }, { w: 30, r: 7 }]);
  const r = A.recommend(S, A.EXI.dc_halt, tg, false, T0 + 3 * DAY);
  assert.strictEqual(r.kind, 'plan'); assert.strictEqual(r.w, 30);
  assert.deepStrictEqual(Array.from(r.sets, x => x.goal), [10, 8, 7]); assert.deepStrictEqual(Array.from(r.sets, x => x.kind), ['rep', 'rep', 'rep']);
  const p1 = Array.from(r.sets, x => x.p1); console.log('    chance d\'une de plus : réserve 1 = ' + Math.round(p1[0] * 100) + ' %, à fond = ' + Math.round(p1[1] * 100) + ' %, non déclarée = ' + Math.round(p1[2] * 100) + ' %');
  assert(p1[0] > 0.6 && p1[0] < 0.75, 'réserve 1 : ' + p1[0]); assert(p1[1] > 0.28 && p1[1] < 0.4, 'à fond : ' + p1[1]); assert(p1[2] > 0.4 && p1[2] < 0.5, 'non déclarée : ' + p1[2]);
  const a = A.setAdvice(S, A.EXI.dc_halt, r, []);
  assert.strictEqual(a.r, 10); assert(/Vise 10, une de plus/.test(a.msg), a.msg);
  const b = A.setAdvice(S, A.EXI.dc_halt, r, [{ w: 30, r: 10, rir: 0 }]);                         // 2e série, faite à fond la dernière fois : on confirme
  assert.strictEqual(b.goal, 8); assert(/Confirme d'abord 8/.test(b.msg), b.msg); assert(b.p > 0.6, 'refaire autant reste probable : ' + b.p);
});
ok('charge : après confirmation le seuil baisse, puis on tente ; le réglage change le seuil', () => {
  const ex = A.EXI.dc_halt, same = [{ w: 30, r: 9, rir: 0 }, { w: 30, r: 8 }], plan = (n, aim) => { const S = A.defaultState(); if (aim) S.settings.aim = aim; for (let i = 0; i < n; i++) mk(S, T0 + i * 4 * DAY, 'dc_halt', same); return A.recommend(S, ex, tg, false, T0 + n * 4 * DAY).sets.slice(0, 2); };
  const goals = (n, aim) => Array.from(plan(n, aim), x => x.goal), thr = (n, aim) => Math.round(plan(n, aim)[0].thr * 100);
  assert.deepStrictEqual([1, 2, 3, 4, 5, 6, 7].map(n => thr(n)), [60, 50, 40, 0, 35, 35, 0]);    // normal : 60 %, 50 %, 40 %, tentative, puis une fois sur trois
  assert.deepStrictEqual([1, 2, 3, 4, 5].map(n => thr(n, 'prudent')), [70, 60, 50, 40, 0]); assert.deepStrictEqual([1, 2, 3].map(n => thr(n, 'ambitieux')), [45, 35, 0]);
  assert.deepStrictEqual(goals(1), [9, 8]); assert.deepStrictEqual(goals(2), [9, 8]); assert.deepStrictEqual(goals(3), [9, 8]);   // à fond : on confirme
  assert.deepStrictEqual(goals(4), [10, 9]);                                                      // confirmé trois fois : on tente
  assert.deepStrictEqual(goals(1, 'ambitieux'), [9, 9]); assert.strictEqual(goals(4, 'prudent')[0], 9); assert.strictEqual(goals(5, 'prudent')[0], 10);
  for (const n of [1, 2, 3, 4, 5, 6]) for (const x of plan(n)) assert(x.goal <= x.ref.r + 1, 'jamais plus d\'une répétition de plus');
  const S = A.defaultState(); for (let i = 0; i < 4; i++) mk(S, T0 + i * 4 * DAY, 'dc_halt', same);
  const a = A.setAdvice(S, ex, A.recommend(S, ex, tg, false, T0 + 16 * DAY), []); assert(/confirmé 3 fois\. Tente 10/.test(a.msg), a.msg); assert(a.p < 0.4, 'chance annoncée basse : ' + a.p);
});
ok('charge : les chances se recalent sur les résultats réels, sans faire baisser l\'objectif', () => {
  const ex = A.EXI.dc_halt, S = A.defaultState();
  assert.strictEqual(A.calibOf(S).n, 0);
  for (let i = 0; i < 8; i++) mk(S, T0 + i * 4 * DAY, 'dc_halt', [{ w: 30, r: 9, rir: 1 }, { w: 30, r: 8, rir: 1 }, { w: 30, r: 8, rir: 0 }].map(x => (i % 2 ? Object.assign({}, x, { rir: 0 }) : x)));
  const cal = A.calibOf(S); console.log('    calibrage : ' + cal.hits + ' réussites sur ' + cal.n + ', décalage ' + cal.d.b.toFixed(2) + ' répétition');
  assert(cal.n >= 20 && cal.hits < cal.n / 2 && cal.d.b < -0.2 && cal.d.b >= -1.5, JSON.stringify(cal));
  const r = A.recommend(S, ex, tg, false, T0 + 32 * DAY), fresh = A.defaultState(); mk(fresh, T0, 'dc_halt', [{ w: 30, r: 9, rir: 0 }]);
  assert(r.sets[0].p1 < A.recommend(fresh, ex, tg, false, T0 + 3 * DAY).sets[0].p1, 'chance plus basse qu\'au départ');
  assert(r.sets.every(x => x.goal >= x.ref.r), 'jamais sous la dernière séance : ' + r.sets.map(x => x.goal));
  const S2 = A.defaultState(); for (let i = 0; i < 6; i++) mk(S2, T0 + i * 4 * DAY, 'dc_halt', [{ w: 30, r: 9, g: 9 }, { w: 30, r: 8, g: 8 }]);   // objectif = confirmer, même nombre, réserve inconnue : pas compté
  assert.strictEqual(A.calibOf(S2).n, 0);
  const S4 = A.defaultState(); for (let i = 0; i < 6; i++) mk(S4, T0 + i * 4 * DAY, 'dc_halt', [{ w: 30, r: 9, g: 10 }, { w: 30, r: 8 }]);        // une de plus était demandée et n'est pas venue : échec
  assert.strictEqual(A.calibOf(S4).n, 10); assert.strictEqual(A.calibOf(S4).hits, 0); assert(A.calibOf(S4).u.b < -0.5, 'décalage ' + A.calibOf(S4).u.b);
  const S3 = A.defaultState(); for (let i = 0; i < 6; i++) mk(S3, T0 + i * 4 * DAY, 'dc_halt', [{ w: 30, r: 8 + i, rir: 0 }]);          // progrès à chaque séance : chances relevées, bornées
  assert(A.calibOf(S3).d.b > 0 && A.calibOf(S3).d.b <= 0.75, 'décalage ' + A.calibOf(S3).d.b);
});
ok('charge : chaque série suit la même série de la dernière séance (première série plus légère)', () => {
  const S = A.defaultState(), ex = A.EXI.chest_press, t8 = { sets: 3, lo: 8, hi: 12 };
  mk(S, T0, 'chest_press', [{ w: 40, r: 10, rir: 2 }, { w: 45, r: 9, rir: 1 }, { w: 45, r: 8, rir: 0 }]);
  const r = A.recommend(S, ex, t8, false, T0 + 3 * DAY);
  assert.deepStrictEqual(Array.from(r.sets, x => x.w), [40, 45, 45]); assert.deepStrictEqual(Array.from(r.sets, x => x.goal), [10, 10, 8]);
  assert.strictEqual(r.sets[0].kind, 'warm');                                                       // première série plus légère : approche, sans progression
  const p = Array.from(r.sets.slice(1), x => x.p1); assert(p[0] > p[1], 'plus de réserve = plus de chance');
  const a1 = A.setAdvice(S, ex, r, []); assert.strictEqual(a1.w, 40);
  const a2 = A.setAdvice(S, ex, r, [{ w: 40, r: 11, rir: 1 }]); assert.strictEqual(a2.w, 45); assert.strictEqual(a2.goal, 10);
  assert(/45 kg × 9/.test(a2.msg), a2.msg);
  assert.strictEqual(A.setAdvice(S, ex, r, [{ w: 45, r: 9, rir: 1 }]).w, 45);                  // première série faite plus lourde que prévu : la suite ne change pas
  const S2 = A.defaultState(); mk(S2, T0, 'chest_press', [{ w: 45, r: 10, rir: 1 }, { w: 45, r: 9, rir: 1 }, { w: 45, r: 8, rir: 0 }]);
  const r2 = A.recommend(S2, ex, t8, false, T0 + 3 * DAY), b = A.setAdvice(S2, ex, r2, [{ w: 47.5, r: 10, rir: 1 }]);
  assert.strictEqual(b.w, 47.5); assert.strictEqual(b.kind, 'custom');                             // charge changée sur un plan plat : on suit
});
ok('charge : haut de fourchette = un seul cran, et seulement après confirmation', () => {
  const ex = A.EXI.dc_halt, top = [{ w: 30, r: 10, rir: 1 }, { w: 30, r: 9, rir: 1 }, { w: 30, r: 8, rir: 0 }];
  const S = A.defaultState(); mk(S, T0, 'dc_halt', top);
  const r = A.recommend(S, ex, tg, false, T0 + 3 * DAY);
  assert.deepStrictEqual(Array.from(r.sets, x => x.kind), ['hold', 'rep', 'rep']); assert.strictEqual(r.sets[0].goal, 10);   // haut atteint une fois : on confirme
  assert(/Confirme 10 à cette charge avant de monter/.test(A.setAdvice(S, ex, r, []).msg));
  mk(S, T0 + 3 * DAY, 'dc_halt', top);
  const r1 = A.recommend(S, ex, tg, false, T0 + 6 * DAY);
  assert.strictEqual(r1.sets[0].kind, 'up'); assert.strictEqual(r1.sets[0].w, 32.5);                // deux fois : un cran de 2,5 kg
  assert(r1.sets[0].goal >= 6 && r1.sets[0].goal <= 9, 'reps ' + r1.sets[0].goal);
  assert(32.5 * (1 + r1.sets[0].goal / 30) <= 30 * (1 + 10 / 30) * 1.03 + 1e-9, '1RM visé : +3 % au plus');
  const S2 = A.defaultState(); mk(S2, T0, 'dc_halt', [{ w: 30, r: 10, rir: 3 }, { w: 30, r: 10, rir: 3 }, { w: 30, r: 10, rir: 3 }]);
  assert.strictEqual(A.recommend(S2, ex, tg, false, T0 + 3 * DAY).w, 32.5);                         // beaucoup de marge : un cran, jamais deux
  const S3 = A.defaultState(), t8 = { sets: 3, lo: 8, hi: 12 }; for (const t of [T0, T0 + 3 * DAY]) mk(S3, t, 'lat_halt', [{ w: 7.5, r: 12, rir: 0 }, { w: 7.5, r: 11, rir: 0 }]);
  const r3 = A.recommend(S3, A.EXI.lat_halt, t8, false, T0 + 6 * DAY);
  assert.strictEqual(r3.sets[0].kind, 'wait'); assert.strictEqual(r3.sets[0].w, 7.5); assert(r3.sets[0].goal <= 13, 'objectif ' + r3.sets[0].goal); // 10 kg = +33 % : trop haut, on reste
  const S4 = A.defaultState(); mk(S4, T0, 'pompes', [{ w: 0, r: 10, rir: 1 }, { w: 0, r: 8, rir: 0 }]);
  const r4 = A.recommend(S4, A.EXI.pompes, tg, false, T0 + 3 * DAY); assert.strictEqual(r4.sets[0].kind, 'rep'); assert.strictEqual(r4.sets[0].goal, 11);
});
ok('haltères : pas de 2,5 kg, jamais au-dessus du plus lourd ; au maximum, on passe à la barre', () => {
  const ex = A.EXI.dc_halt, S = A.defaultState(); mk(S, T0, 'dc_halt', [{ w: 37, r: 9 }, { w: 33, r: 8 }]);
  const r = A.recommend(S, ex, tg, false, T0 + 3 * DAY);
  assert.deepStrictEqual(Array.from(r.sets.slice(0, 2), x => x.w), [37.5, 32.5]); assert.strictEqual(r.sets[0].kind, 'snap');
  const top = [{ w: 30, r: 14 }, { w: 37.5, r: 12 }, { w: 37.5, r: 10 }, { w: 37.5, r: 10 }], t4 = { sets: 4, lo: 6, hi: 10 };
  const S2 = A.defaultState(); mk(S2, T0, 'dc_halt', top); mk(S2, T0 + 3 * DAY, 'dc_halt', top);
  const r2 = A.recommend(S2, ex, t4, false, T0 + 6 * DAY);
  for (const x of r2.sets) assert(x.w <= 37.5 && x.w % 2.5 === 0, 'charge ' + x.w);
  assert.deepStrictEqual(Array.from(r2.sets, x => x.kind), ['warm', 'max', 'max', 'max']);
  for (const x of r2.sets) assert(x.goal <= 11, 'objectif ' + x.goal);
  assert(/haltère le plus lourd de ta salle.*Développé couché barre/.test(A.setAdvice(S2, ex, r2, [top[0]]).msg));
  const S3 = A.defaultState(); S3.settings.dbMax = 45; mk(S3, T0, 'dc_halt', top); mk(S3, T0 + 3 * DAY, 'dc_halt', top);
  assert.strictEqual(A.recommend(S3, ex, t4, false, T0 + 6 * DAY).sets[1].w, 40);                     // salle mieux équipée : on monte
  const cur = A.buildSession(S2, 'UA', T0 + 6 * DAY), it = cur.items.find(x => x.slot === 'press_h');
  assert.strictEqual(it.exId, 'dc_barre'); assert.strictEqual(it.swap, 'dbmax');
  const rb = A.recommend(S2, A.EXI.dc_barre, it.tg, false, T0 + 6 * DAY);
  assert.strictEqual(rb.kind, 'first'); assert(rb.w >= 60 && rb.w <= 80 && rb.w % 2.5 === 0, 'charge barre ' + rb.w);
});
ok('objectifs jamais absurdes', () => {
  const ex = A.EXI.dc_barre, S = A.defaultState(); mk(S, T0, 'dc_barre', [{ w: 60, r: 10 }, { w: 60, r: 9 }]);
  const r = A.recommend(S, ex, tg, false, T0 + 3 * DAY);
  const a = A.setAdvice(S, ex, r, [{ w: 100, r: 2 }]);                                                // série beaucoup trop lourde : on baisse au lieu de viser 1
  assert(a.goal >= 5, 'objectif ' + a.goal); assert(a.w < 100, 'charge ' + a.w);
  const S2 = A.defaultState(); mk(S2, T0, 'lat_halt', [{ w: 10, r: 25 }, { w: 10, r: 22 }]);
  const r2 = A.recommend(S2, A.EXI.lat_halt, { sets: 2, lo: 12, hi: 20 }, false, T0 + 3 * DAY);
  for (const x of r2.sets) assert(x.goal <= 20, 'objectif ' + x.goal);
});
ok('charge : on descend si trop lourd', () => {
  const S = A.defaultState(); mk(S, T0, 'dc_barre', [{ w: 80, r: 4 }, { w: 80, r: 3 }]);
  const r = A.recommend(S, A.EXI.dc_barre, tg, false, T0 + 3 * DAY);
  assert.strictEqual(r.sets[0].kind, 'down'); assert(r.w < 80 && r.w >= 70, 'w ' + r.w); assert(r.sets[0].goal >= 6, 'objectif ' + r.sets[0].goal);
  const S2 = A.defaultState(); mk(S2, T0, 'dc_barre', [{ w: 80, r: 5, rir: 1 }, { w: 80, r: 5 }]);  // une répétition sous la fourchette : même charge
  const r2 = A.recommend(S2, A.EXI.dc_barre, tg, false, T0 + 3 * DAY); assert.strictEqual(r2.w, 80); assert.strictEqual(r2.sets[0].goal, 6); assert.strictEqual(r2.sets[1].goal, 5);
});
ok('charge : la chance suit la réserve, la tendance et les séries du jour', () => {
  const ex = A.EXI.dc_halt, ch = (sets, done) => { const S = A.defaultState(); sets.forEach((x, i) => mk(S, T0 + i * 4 * DAY, 'dc_halt', x)); return A.setAdvice(S, ex, A.recommend(S, ex, tg, false, T0 + sets.length * 4 * DAY), done || []); };
  const p0 = ch([[{ w: 30, r: 8, rir: 0 }]]).p1, p1 = ch([[{ w: 30, r: 8, rir: 1 }]]).p1, p2 = ch([[{ w: 30, r: 8, rir: 2 }]]).p1;
  assert(p0 < p1 && p1 < p2, [p0, p1, p2].join()); assert(p0 > 0.28 && p0 < 0.4, 'à fond ' + p0); assert(p2 > 0.8 && p2 < 0.93, 'réserve ' + p2);
  assert.strictEqual(ch([[{ w: 30, r: 7, rir: 3 }]]).goal, 8);                                   // beaucoup de réserve : une de plus, pas deux d'un coup
  const flat = [{ w: 30, r: 8, rir: 0 }, { w: 30, r: 7, rir: 0 }];
  assert(ch([flat, flat, flat, flat]).p1 < p0, 'stagnation : chance plus basse');
  const bad = ch([[{ w: 30, r: 9, rir: 1 }, { w: 30, r: 8, rir: 1 }]], [{ w: 30, r: 6, rir: 0 }]);  // première série ratée : objectif revu à la baisse
  assert(bad.goal <= 8, 'objectif ' + bad.goal); assert(/en dessous de ta dernière séance/.test(bad.msg), bad.msg);
  const good = ch([[{ w: 30, r: 8, rir: 0 }, { w: 30, r: 7, rir: 0 }]], [{ w: 30, r: 10, rir: 1 }]);
  assert(good.p > 0.6 && good.goal >= 8, 'bonne forme ' + good.p + ' ' + good.goal);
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
