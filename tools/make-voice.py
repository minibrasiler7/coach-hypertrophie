#!/usr/bin/env python3
"""Enregistre les phrases du coach avec une voix de synthèse et les range par paquets MP3.

Usage :
  node tools/voice-texts.js > textes.json
  python3 tools/make-voice.py textes.json f snd/v3 --asr <dossier sherpa-onnx-whisper-small> [--only paquet,paquet] [--clips paquet:extrait,…]

--only refait des paquets entiers. --clips refait seulement les extraits nommés (coach:ok4,presse:t1) et garde les autres tels quels.

Voix : Supertonic 3 (Supertone), modèle local. f = style F4 (voix féminine nette et assurée), m = style M1 (voix masculine vive),
g = style M2 (voix masculine grave).
Le modèle (environ 400 Mo) est téléchargé au premier lancement dans ~/.cache/supertonic3.
Chaque phrase est synthétisée jusqu'à 3 fois (4 pour un nom d'exercice), mise au même volume, puis réécoutée par la reconnaissance vocale (Whisper).
On garde la version la mieux comprise. Un rapport liste les phrases mal comprises.
À lancer une voix après l'autre, jamais deux en même temps.

Dépendances : pip install supertonic piper-tts sherpa-onnx soundfile scipy numpy ; ffmpeg avec libmp3lame.
piper-tts ne sert qu'à convertir un texte en phonèmes pour comparer ce qui est dit et ce qui est compris.
Reconnaissance vocale : sherpa-onnx-whisper-small (github.com/k2-fsa/sherpa-onnx, asr-models), fichiers
small-{encoder,decoder}.int8.onnx et small-tokens.txt.
Licence de la voix : poids du modèle sous OpenRAIL-M. Elle demande de signaler que la voix est produite par une machine.
"""
import argparse, json, os, re, subprocess, tempfile, time
import numpy as np, soundfile as sf
from scipy import signal

VOICES = {
    'f': dict(style='F4', speed=1.05, label='Voix féminine'),
    'm': dict(style='M1', speed=1.05, label='Voix masculine'),
    'g': dict(style='M2', speed=1.05, label='Voix masculine grave'),
}
NAME_SPEED = 0.95      # les noms d'exercices sont dits un peu plus lentement : ils sont courts et doivent être compris du premier coup
STEPS = 8              # pas de synthèse. 16 pas n'ont pas amélioré la compréhension aux essais
RATE = 32000           # fréquence des fichiers livrés
# Réécriture avant synthèse : signes à dire en toutes lettres.
NUMBERS = {'2': 'deux', '3': 'trois', '30': 'trente', '45': 'quarante-cinq', '60': 'soixante', '90': 'quatre-vingt-dix'}
RESPELL = [(r'\b(\d+)\b', lambda m: NUMBERS.get(m.group(1), m.group(1))),            # nombres en toutes lettres : « 90 » était parfois dit « 40 »
           (r'°', ' degrés'), (r'–', ' à '), (r'[«»]', ''), (r'’', "'"), (r'\bEZ\b', 'E Z'), (r'\bT-bar\b', 'T barre'), (r'\s+', ' ')]
# Mots de salle d'origine anglaise, écrits comme on les prononce en français. Chaque phrase qui en contient est essayée
# sous les deux écritures ; la mieux comprise est gardée. La même réécriture sert de référence pour la comparaison.
FRENCH = [(r'\bhack squat\b', 'ak squatte'), (r'\bsquats?\b', 'squatte'), (r'\bleg curl\b', 'lègue keurle'), (r'\bleg extension\b', 'lègue extension'),
          (r'\bcurls?\b', 'keurle'), (r'\bcrunch\b', 'creuntche'), (r'\bdips\b', 'dipse'), (r'\bpull-over\b', 'poulovère'), (r'\browing\b', 'roouigne'),
          (r'\bkickback\b', 'kikbak'), (r'\bface pull\b', 'fèce poule'), (r'\bdead bug\b', 'dède beug'), (r'\bhip thrust\b', 'ip treust'),
          (r'\bchest press\b', 'tchest presse'), (r'\bpec deck\b', 'pèk dèk')]

def spoken(text):
    for pat, rep in RESPELL: text = re.sub(pat, rep, text, flags=re.I)
    return text.strip()

def french(text):
    text = spoken(text)
    for pat, rep in FRENCH: text = re.sub(pat, rep, text, flags=re.I)
    return text

_ph = None
def phon(text):
    """Phonèmes d'un texte français (espeak-ng) : sert à comparer ce qui est dit et ce qui est compris."""
    global _ph
    if _ph is None:
        from piper.phonemize_espeak import EspeakPhonemizer
        _ph = EspeakPhonemizer()
    out = []
    for sent in _ph.phonemize('fr', french(text)): out += [c for c in sent if c.isalpha() or ord(c) > 0x24F]
    return [c for c in out if c not in 'ˈˌː ']

def per(ref, hyp):
    r, h = phon(ref), phon(hyp); d = list(range(len(h) + 1))
    for i in range(1, len(r) + 1):
        p, d[0] = d[0], i
        for j in range(1, len(h) + 1):
            p, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, p + (r[i - 1] != h[j - 1]))
    return d[len(h)] / max(1, len(r))

def master(x, sr):
    """Coupe les silences, filtre le grave, ajoute de la présence, amène au même volume, limite les crêtes."""
    x = x.astype(np.float64); peak = np.abs(x).max()
    if peak < 1e-4: return None
    idx = np.where(np.abs(x) > peak * 0.006)[0]
    a, b = max(0, idx[0] - int(0.05 * sr)), min(len(x), idx[-1] + int(0.12 * sr)); x = x[a:b]
    x = signal.sosfilt(signal.butter(2, 85, 'highpass', fs=sr, output='sos'), x)
    w0 = 2 * np.pi * 3000 / sr; A = 10 ** (3.0 / 40); alpha = np.sin(w0) / (2 * 1.0)          # +3 dB autour de 3 kHz
    bq = np.array([1 + alpha * A, -2 * np.cos(w0), 1 - alpha * A]); aq = np.array([1 + alpha / A, -2 * np.cos(w0), 1 - alpha / A])
    x = signal.lfilter(bq / aq[0], aq / aq[0], x)
    loud = x[np.abs(x) > np.abs(x).max() * 0.05]; x = x * (0.20 / (np.sqrt(np.mean(loud ** 2)) + 1e-9))   # environ -14 dB efficaces
    T, top = 0.5, 0.95; ax = np.abs(x); over = ax > T
    x[over] = np.sign(x[over]) * (T + (top - T) * np.tanh((ax[over] - T) / (top - T)))            # limiteur doux
    n1, n2 = int(0.005 * sr), int(0.04 * sr); x[:n1] *= np.linspace(0, 1, n1); x[-n2:] *= np.linspace(1, 0, n2)
    return x.astype(np.float32)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('texts'); ap.add_argument('voice', choices=VOICES); ap.add_argument('out')
    ap.add_argument('--asr', required=True); ap.add_argument('--only', default=''); ap.add_argument('--report', default='')
    ap.add_argument('--tries', type=int, default=3); ap.add_argument('--style', default=''); ap.add_argument('--clips', default='')
    args = ap.parse_args(); cfg = VOICES[args.voice]
    packs = json.load(open(args.texts, encoding='utf-8'))
    sel = {}
    for x in filter(None, args.clips.split(',')): sel.setdefault(x.split(':')[0], set()).add(x.split(':')[1])
    if sel: args.only = ','.join(sel)
    if args.only: packs = {k: v for k, v in packs.items() if k in args.only.split(',')}
    from supertonic import TTS
    import sherpa_onnx
    tts = TTS(auto_download=True); style = tts.get_voice_style(voice_name=args.style or cfg['style']); sr0 = tts.sample_rate
    d = args.asr
    asr = sherpa_onnx.OfflineRecognizer.from_whisper(encoder=f'{d}/small-encoder.int8.onnx', decoder=f'{d}/small-decoder.int8.onnx',
                                                     tokens=f'{d}/small-tokens.txt', language='fr', task='transcribe', num_threads=2)
    def synth(text, speed):
        wav, _ = tts.synthesize(text, voice_style=style, lang='fr', total_steps=STEPS, speed=speed, silence_duration=0.12)
        return signal.resample_poly(wav[0].astype(np.float64), RATE, sr0).astype(np.float32)
    def heard(x):
        pad = np.zeros(int(RATE * 0.4), dtype=np.float32); s = asr.create_stream()
        s.accept_waveform(RATE, np.concatenate([pad, x, pad])); asr.decode_stream(s); return s.result.text.strip()

    outdir = os.path.join(args.out, args.voice); os.makedirs(outdir, exist_ok=True)
    index_path = os.path.join(outdir, 'index.json')
    index = json.load(open(index_path)) if (args.only and os.path.exists(index_path)) else {}
    report, t0, tmp = [], time.time(), tempfile.mkdtemp()
    for pi, (pack, clips) in enumerate(packs.items()):
        blob, offs = b'', {}
        old = open(os.path.join(outdir, pack + '.mp3'), 'rb').read() if pack in sel else b''
        for cid, text in clips.items():
            if pack in sel and cid not in sel[pack]:                       # extrait gardé tel quel
                a, b = index[pack][cid]; data = old[a:b]; offs[cid] = [len(blob), len(blob) + len(data)]; blob += data; continue
            forms = [spoken(text)] + ([french(text)] if french(text) != spoken(text) else [])
            name = (cid == 'n' and pack != 'coach'); best = None; speed = cfg['speed'] * (NAME_SPEED if name else 1)
            for attempt in range(args.tries + (1 if name else 0)):
                say = forms[attempt % len(forms)]; y = master(synth(say, speed), RATE)
                if y is None: continue
                hyp = heard(y); e = per(text, hyp)
                if best is None or e < best[0]: best = (e, y, hyp, attempt + 1, say)
                if e <= 0.08: break
            e, y, hyp, tries, say = best
            wav, mp3 = os.path.join(tmp, 'a.wav'), os.path.join(tmp, 'a.mp3'); sf.write(wav, y, RATE)
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', wav, '-ac', '1', '-ar', str(RATE), '-c:a', 'libmp3lame', '-b:a', '56k',
                            '-map_metadata', '-1', '-id3v2_version', '0', '-write_xing', '0', mp3], check=True)
            data = open(mp3, 'rb').read(); offs[cid] = [len(blob), len(blob) + len(data)]; blob += data
            report.append(dict(pack=pack, clip=cid, text=text, said=say, heard=hyp, per=round(e, 3), tries=tries, sec=round(len(y) / RATE, 2)))
        open(os.path.join(outdir, pack + '.mp3'), 'wb').write(blob); index[pack] = offs
        if pi % 10 == 0: print(f'{args.voice} {pi + 1}/{len(packs)} paquets, {time.time() - t0:.0f} s', flush=True)
    json.dump(index, open(index_path, 'w'), separators=(',', ':'))
    if args.report: json.dump(report, open(args.report, 'w'), ensure_ascii=False, indent=1)
    bad = [r for r in report if r['per'] > 0.2]
    print(f"{args.voice} terminé : {len(report)} phrases, {sum(r['sec'] for r in report):.0f} s de voix, "
          f"erreur phonétique moyenne {100 * np.mean([r['per'] for r in report]):.1f} %, {len(bad)} à vérifier, {time.time() - t0:.0f} s", flush=True)

if __name__ == '__main__':
    main()
