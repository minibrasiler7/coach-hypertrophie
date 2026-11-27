// Décode chaque extrait de chaque voix dans un navigateur. Usage : node voice.js <url de base> [f,m,g]
const { chromium } = require('playwright');
const [url, list] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext()).newPage();
  await page.goto(url); await page.waitForSelector('.title');
  let fail = 0;
  for (const v of (list || 'f,m,g').split(',')) {
    const r = await page.evaluate(async v => {
      const dir = VOX + v + '/', idx = await (await fetch(dir + 'index.json')).json(), ctx = new (window.AudioContext || window.webkitAudioContext)();
      let n = 0, bad = [], sec = 0, short = [], peak = 0, rate = 0;
      for (const p of Object.keys(idx)) {
        const buf = await (await fetch(dir + p + '.mp3')).arrayBuffer();
        for (const c of Object.keys(idx[p])) {
          try { const b = await ctx.decodeAudioData(buf.slice(idx[p][c][0], idx[p][c][1])); n++; sec += b.duration; rate = b.sampleRate;
                if (b.duration < 0.35) short.push(p + ':' + c); const d = b.getChannelData(0); for (let i = 0; i < d.length; i += 7) peak = Math.max(peak, Math.abs(d[i])); }
          catch (e) { bad.push(p + ':' + c); }
        }
      }
      const want = EX.length * 5 + Object.keys(COACH).reduce((s, k) => s + COACH[k].length, 0);
      const missing = []; EX.forEach(e => ['n', 't1', 't2', 't3', 't4'].forEach(c => { if (!(idx[e.id] && idx[e.id][c])) missing.push(e.id + ':' + c); }));
      Object.keys(COACH).forEach(k => COACH[k].forEach((_, i) => { if (!idx.coach[k + i]) missing.push('coach:' + k + i); }));
      return { n, want, bad, short, missing, min: Math.round(sec / 6) / 10, peak: Math.round(peak * 100) / 100 };
    }, v);
    const ok = r.n === r.want && !r.bad.length && !r.short.length && !r.missing.length;
    if (!ok) fail++;
    console.log((ok ? 'ok  ' : 'ÉCHEC ') + 'voix ' + v + ' : ' + r.n + ' extraits décodés sur ' + r.want + ', ' + r.min + ' min, crête ' + r.peak + (ok ? '' : ' | illisibles ' + r.bad.join() + ' | trop courts ' + r.short.join() + ' | manquants ' + r.missing.join()));
  }
  await browser.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ÉCHEC', e); process.exit(1); });
