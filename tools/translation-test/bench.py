"""Speed, memory and output of Opus-MT int8 models in every direction between en, es, ru, hy.
Pairs without English go through English (two steps)."""
import json, os, re, time
import ctranslate2, sentencepiece as spm

THREADS = int(os.environ.get('THREADS', '2'))
LANGS = ['en', 'es', 'ru', 'hy']
_models = {}


def mem_mb():
    for f in ('/sys/fs/cgroup/memory.current', '/sys/fs/cgroup/memory/memory.usage_in_bytes'):
        if os.path.exists(f):
            return int(open(f).read()) / 2**20
    return -1


def peak_mb():
    f = '/sys/fs/cgroup/memory.peak'
    return int(open(f).read()) / 2**20 if os.path.exists(f) else -1


def model(pair):
    if pair not in _models:
        d = f'/models/{pair}'
        t = time.perf_counter()
        _models[pair] = (ctranslate2.Translator(d, device='cpu', inter_threads=1, intra_threads=THREADS),
                         spm.SentencePieceProcessor(model_file=f'{d}/source.spm'),
                         spm.SentencePieceProcessor(model_file=f'{d}/target.spm'))
        print(f'loaded {pair} in {time.perf_counter() - t:.2f}s, memory {mem_mb():.0f} MB', flush=True)
    return _models[pair]


def sentences(text):
    # Armenian ends sentences with ։ (U+0589).
    return [s for s in re.split(r'(?<=[.!?։])\s+', text.strip()) if s]


def step(text, src, tgt):
    tr, sp_in, sp_out = model(f'{src}-{tgt}')
    batch = [sp_in.encode(s, out_type=str) + ['</s>'] for s in sentences(text)]
    res = tr.translate_batch(batch, beam_size=2, max_decoding_length=256)
    return ' '.join(sp_out.decode(r.hypotheses[0]) for r in res)


def translate(text, src, tgt):
    if src == 'en' or tgt == 'en':
        return step(text, src, tgt)
    return step(step(text, src, 'en'), 'en', tgt)


def chrf(hyp, ref, n=6, beta=2):
    """Character n-gram F-score (0-100): a rough similarity to the reference translation."""
    hyp, ref = hyp.replace(' ', ''), ref.replace(' ', '')
    p = r = 0.0; k = 0
    for i in range(1, n + 1):
        h = [hyp[j:j + i] for j in range(len(hyp) - i + 1)]
        g = [ref[j:j + i] for j in range(len(ref) - i + 1)]
        if not h or not g:
            continue
        from collections import Counter
        ch, cg = Counter(h), Counter(g)
        m = sum((ch & cg).values())
        p += m / len(h); r += m / len(g); k += 1
    if not k:
        return 0.0
    p, r = p / k, r / k
    return 0.0 if p + r == 0 else 100 * (1 + beta**2) * p * r / (beta**2 * p + r)


samples = json.load(open('samples.json', encoding='utf-8'))
print(f'threads {THREADS}, memory at start {mem_mb():.0f} MB', flush=True)
t0 = time.perf_counter()
for p in ['en-es', 'es-en', 'en-ru', 'ru-en', 'en-hy', 'hy-en']:
    model(p)
print(f'all 6 models loaded in {time.perf_counter() - t0:.1f}s, memory {mem_mb():.0f} MB', flush=True)
translate('Warm up.', 'en', 'es')

rows = []
# 1. App texts that exist in all four languages: every direction, compared with the app's own translation.
for key, texts in samples['parallel'].items():
    for s in LANGS:
        for t in LANGS:
            if s == t:
                continue
            a = time.perf_counter()
            out = translate(texts[s], s, t)
            ms = (time.perf_counter() - a) * 1000
            rows.append({'set': 'app', 'key': key, 'from': s, 'to': t, 'ms': round(ms), 'chars': len(texts[s]),
                         'out': out, 'ref': texts[t], 'chrf': round(chrf(out, texts[t]), 1)})
# 2. Announcement and chat text in English: out to each language and back.
for name, text in samples['english'].items():
    for t in ['es', 'ru', 'hy']:
        a = time.perf_counter()
        out = translate(text, 'en', t)
        ms = (time.perf_counter() - a) * 1000
        back = translate(out, t, 'en')
        rows.append({'set': 'english', 'key': name, 'from': 'en', 'to': t, 'ms': round(ms), 'chars': len(text),
                     'out': out, 'back': back, 'src': text})

json.dump({'threads': THREADS, 'peak_mb': peak_mb(), 'end_mb': mem_mb(), 'rows': rows},
          open('/out/results.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(f'done: {len(rows)} translations, peak memory {peak_mb():.0f} MB', flush=True)
