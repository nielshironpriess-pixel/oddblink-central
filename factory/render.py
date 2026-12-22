"""OddBlink videofabrik: manuskript + ægte arkivbilleder -> lodret video (1080x1920) i OddBlink-stilen.

Kører i GitHub Actions (se .github/workflows/fabrik.yml), uden priess' Mac:
  1. Finder kladder med "#fabrik" i noterne (eller et bestemt opslag-id).
  2. Fortællerstemme med Kokoro (am_michael), sætning for sætning.
  3. Henter billederne fra opslagets kilder (Wikimedia Commons m.fl.), fritlægger dem (rembg).
  4. Tegner rød/sort papirbaggrund, billedet hopper i takt med beatet, store ord i bunden.
  5. Lægger filen i Supabase og sætter media_url + status review på alle versioner af historien.

Lokal test uden database:  python factory/render.py --demo
"""
import argparse, io, json, math, os, re, subprocess, sys, tempfile, urllib.error, urllib.parse, urllib.request, uuid, datetime as dt

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
W, H, FPS, BPM = 1080, 1920, 30, 118
SR = 24000
RED, DEEP, INK, PAPER = (230, 1, 19), (90, 0, 10), (14, 8, 10), (240, 229, 208)
SB_URL = os.environ.get('SUPABASE_URL', 'https://oysfkjpjxhazyyaidxdl.supabase.co')
SB_KEY = os.environ.get('SUPABASE_SERVICE_ROLE_KEY', '')
UA = {'User-Agent': 'OddBlinkFactory/1.1 (https://github.com/nielshironpriess-pixel/oddblink-central; video tool)'}


def get(url, timeout=60, tries=4):
    """GET med høflige genforsøg: Wikimedia svarer 429, hvis man spørger for hurtigt."""
    import time
    for n in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code not in (429, 503) or n == tries - 1:
                raise
            time.sleep(min(10, int(e.headers.get('Retry-After') or 0) or 2 * (n + 1)))


# ---------- Supabase ----------
def sb(method, path, body=None, headers=None, raw=None):
    h = {'apikey': SB_KEY, 'Authorization': f'Bearer {SB_KEY}', **(headers or {})}
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    if body is not None and raw is None:
        h['Content-Type'] = 'application/json'
    req = urllib.request.Request(f'{SB_URL}{path}', data=data, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=120) as r:
        txt = r.read().decode() or 'null'
    return json.loads(txt) if txt.strip().startswith(('[', '{', 'null')) else txt


def queue(post_id=None):
    sel = 'select=id,title,platform,script,people,sources,notes,status,media_url,idea_id'
    if post_id:
        return sb('GET', f'/rest/v1/posts?id=eq.{int(post_id)}&{sel}')
    rows = sb('GET', f'/rest/v1/posts?status=eq.draft&notes=ilike.*%23fabrik*&{sel}&order=scheduled_at.asc.nullslast&limit=20')
    return [r for r in rows if (r.get('script') or '').strip() and not r.get('media_url')]


def siblings(post):
    """Alle versioner (Shorts, TikTok, Reel) af samme historie uden video."""
    t = urllib.parse.quote(post['title'])
    rows = sb('GET', f'/rest/v1/posts?title=eq.{t}&status=in.(draft,review)&select=id,platform,media_url')
    return [r['id'] for r in rows if not r.get('media_url') and r.get('platform') != 'instagram_feed'] or [post['id']]


# ---------- Stemme ----------
def sentences(script):
    parts = re.split(r'(?<=[.!?])\s+', re.sub(r'\s+', ' ', script.strip()))
    return [p for p in parts if p]


def voice(lines):
    from kokoro_onnx import Kokoro
    k = Kokoro(os.path.join(MODELS, 'kokoro.onnx'), os.path.join(MODELS, 'voices.bin'))
    out = []
    for line in lines:
        s, sr = k.create(line, voice='am_michael', speed=1.12, lang='en-us')
        s = np.asarray(s, dtype=np.float32)
        # klip stilhed i enderne: kort og uden dødt rum
        idx = np.where(np.abs(s) > 0.01)[0]
        if len(idx):
            s = s[max(0, idx[0] - 600): idx[-1] + 1800]
        out.append(s)
    return out


def beat(seconds):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    spb = 60 / BPM
    out = np.zeros(n, np.float32)
    rng = np.random.default_rng(7)
    for i in range(int(seconds / spb) + 1):
        a = int(i * spb * SR)
        L = min(int(0.25 * SR), n - a)
        if L <= 0:
            break
        tt = np.arange(L) / SR
        kick = np.sin(2 * np.pi * (52 + 90 * np.exp(-tt * 30)) * tt) * np.exp(-tt * 9)
        out[a:a + L] += 0.9 * kick
        h = a + int(spb / 2 * SR)
        HL = min(int(0.05 * SR), n - h)
        if HL > 0:
            out[h:h + HL] += 0.18 * rng.standard_normal(HL) * np.exp(-np.arange(HL) / SR * 80)
        if i % 4 == 2:  # lille klap på 3
            CL = min(int(0.12 * SR), n - a)
            out[a:a + CL] += 0.25 * rng.standard_normal(CL) * np.exp(-np.arange(CL) / SR * 25)
    bass = 0.12 * np.sin(2 * np.pi * 55 * t) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * t / (spb * 2))))
    return (out + bass) * 0.16


# ---------- Billeder ----------
def commons_url(u):
    m = re.search(r'commons\.wikimedia\.org/wiki/(File:[^?#]+)', u)
    if not m:
        return [u] if re.search(r'\.(jpe?g|png|webp)(\?|$)', u, re.I) else None
    api = ('https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url&iiurlwidth=1400&titles='
           + urllib.parse.quote(urllib.parse.unquote(m.group(1))))
    pages = json.loads(get(api, 30))['query']['pages']
    info = next(iter(pages.values())).get('imageinfo', [{}])[0]
    return [u for u in (info.get('thumburl'), info.get('url')) if u]


def fetch_images(post):
    out = []
    for s in post.get('sources') or []:
        u = s.get('url', '')
        try:
            urls = commons_url(u)
            if not urls:
                continue
            im = None
            for img_url in urls:  # først den mindre udgave, ellers originalen
                try:
                    im = Image.open(io.BytesIO(get(img_url))).convert('RGB')
                    break
                except Exception as e:
                    print('prøver næste udgave:', img_url, e, file=sys.stderr)
            if im is None:
                continue
            credit = re.split(r'\s+•\s+', s.get('title', ''))
            out.append((im, ' · '.join(credit[1:3]) if len(credit) > 1 else credit[0]))
        except Exception as e:  # et dødt billede må ikke stoppe videoen
            print('billede sprunget over:', u, e, file=sys.stderr)
    return out


def cutout(im):
    """Fritlæg, sort/hvid med et strejf af papir, og en hvid kant som et klistermærke."""
    sc = min(900 / im.width, 960 / im.height)
    im = im.resize((int(im.width * sc), int(im.height * sc)), Image.LANCZOS)
    try:
        from rembg import remove, new_session
        global REMBG
        REMBG = REMBG or new_session('isnet-general-use')
        rgba = remove(im, session=REMBG)
        if np.asarray(rgba)[..., 3].mean() < 12:  # intet motiv fundet
            raise ValueError('tom maske')
    except Exception:
        rgba = im.convert('RGBA')
        m = Image.new('L', im.size, 0)
        ImageDraw.Draw(m).rounded_rectangle([0, 0, im.size[0] - 1, im.size[1] - 1], 28, fill=255)
        rgba.putalpha(m)
    gray = ImageOps.autocontrast(ImageOps.grayscale(rgba.convert('RGB')), cutoff=1)
    toned = ImageOps.colorize(gray, black=INK, white=PAPER).convert('RGBA')
    a = rgba.getchannel('A')
    toned.putalpha(a)
    pad = 24
    canvas = Image.new('RGBA', (toned.width + pad * 2, toned.height + pad * 2), (0, 0, 0, 0))
    edge = a.filter(ImageFilter.MaxFilter(15))
    sticker = Image.new('RGBA', toned.size, (255, 250, 240, 255))
    sticker.putalpha(edge)
    shadow = Image.new('RGBA', toned.size, (0, 0, 0, 150))
    shadow.putalpha(edge.filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.6)))
    canvas.alpha_composite(shadow, (pad + 10, pad + 16))
    canvas.alpha_composite(sticker, (pad, pad))
    canvas.alpha_composite(toned, (pad, pad))
    return canvas


def background():
    rng = np.random.default_rng(3)
    y = np.linspace(0, 1, H)[:, None]
    x = np.linspace(0, 1, W)[None, :]
    r = np.hypot(x - 0.5, (y - 0.38) * 1.3)
    base = np.clip(1 - r * 1.25, 0, 1)[..., None]
    col = np.array(DEEP) * (1 - base) + np.array(RED) * base * 0.92
    col = col * (1 - 0.55 * np.clip(r - 0.35, 0, 1)[..., None])  # mørk vignet
    noise = rng.normal(0, 1, (H // 4, W // 4))
    noise = np.array(Image.fromarray(((noise - noise.min()) / np.ptp(noise) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)) / 255.0
    grain = rng.normal(0, 9, (H, W))[..., None]
    col = col * (0.86 + 0.24 * noise[..., None]) + grain
    img = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(img)
    return img.convert('RGBA')


# ---------- Tekst ----------
def font(size, bold=True):
    return ImageFont.truetype(os.path.join(MODELS, 'Anton.ttf' if bold else 'Inter.ttf'), size)


def chunks(line, dur):
    """Ordene i små bidder (2-4 ord) med tid fordelt efter længde."""
    words = line.split()
    groups, cur = [], []
    for w in words:
        cur.append(w)
        nxt_mult = False
        if len(cur) >= 3 or re.search(r'[,.!?]$', w) or (len(cur) >= 2 and len(' '.join(cur)) > 16):
            if re.match(r'^\$?[\d,.]+$', w) and not re.search(r'[,.!?]$', w):
                continue  # "$444" og "billion" bliver sammen
            groups.append(' '.join(cur)); cur = []
    if cur:
        groups.append(' '.join(cur))
    total = sum(len(g) + 3 for g in groups)
    t, out = 0.0, []
    for g in groups:
        d = dur * (len(g) + 3) / total
        out.append((t, t + d, g)); t += d
    return out


ONES = {w: i for i, w in enumerate('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split())}
TENS = {w: 10 * i for i, w in enumerate('_ _ twenty thirty forty fifty sixty seventy eighty ninety'.split()) if w != '_'}
MULT = {'thousand': 1e3, 'million': 1e6, 'billion': 1e9, 'trillion': 1e12}


def _small(tok):
    parts = tok.split('-')
    if len(parts) == 2 and parts[0] in TENS and parts[1] in ONES:
        return TENS[parts[0]] + ONES[parts[1]]
    return TENS.get(tok, ONES.get(tok))


def numerals(line):
    """Talord fra manuskriptet bliver til tal på skærmen: "four hundred and forty-four billion dollars" -> "$444 BILLION"."""
    toks = line.split(' ')
    out, i = [], 0
    while i < len(toks):
        raw = toks[i]; core = re.sub(r'[^a-z-]', '', raw.lower()); tail = re.sub(r'^[\w-]+', '', raw)
        if _small(core) is None:
            out.append(raw); i += 1; continue
        seq, j = [], i
        while j < len(toks):
            c = re.sub(r'[^a-z-]', '', toks[j].lower())
            if _small(c) is not None or c in ('hundred', 'point') or c in MULT or (c == 'and' and seq and j + 1 < len(toks) and _small(re.sub(r'[^a-z-]', '', toks[j + 1].lower())) is not None):
                seq.append(c); tail = re.sub(r'^[\w-]+', '', toks[j]); j += 1
                if tail: break
            else:
                break
        nums = [x for x in seq if x != 'and']
        if len(nums) == 1 and _small(nums[0]) is not None and _small(nums[0]) < 10:
            out.append(raw); i += 1; continue  # "one", "two" står som ord
        if len(nums) == 2 and all(_small(x) is not None for x in nums) and 10 <= _small(nums[0]) < 100:
            txt = f"{_small(nums[0])}{_small(nums[1]):02d}"  # årstal: nineteen seventy-six
        else:
            total, cur, dec, mult_word = 0, 0, '', ''
            k = 0
            while k < len(nums):
                x = nums[k]
                if x == 'point':
                    dec = ''.join(str(_small(y)) for y in nums[k + 1:] if _small(y) is not None)
                    rest = [y for y in nums[k + 1:] if y in MULT]
                    mult_word = rest[0] if rest else ''
                    break
                if x == 'hundred': cur *= 100
                elif x in MULT:
                    if k == len(nums) - 1: mult_word = x
                    else: total += cur * MULT[x]; cur = 0
                else: cur += _small(x)
                k += 1
            total += cur
            txt = f"{int(total):,}" + (f".{dec}" if dec else '') + (f' {mult_word}' if mult_word else '')
        nxt = re.sub(r'[^a-z]', '', toks[j].lower()) if j < len(toks) else ''
        if nxt in ('dollars', 'dollar'):
            txt = '$' + txt; tail = re.sub(r'^[\w-]+', '', toks[j]); j += 1
        elif nxt == 'percent':
            txt += '%'; tail = re.sub(r'^[\w-]+', '', toks[j]); j += 1
        out.append(txt + tail); i = j
    return ' '.join(out)


NUM = re.compile(r'^(\$?\d[\d,.]*%?|thousand|million|billion|trillion)[,.!?]?$', re.I)


def draw_caption(frame, text, pop):
    d = ImageDraw.Draw(frame)
    f = font(int(118 * (1 + 0.06 * pop)))
    words = text.upper().split()
    lines, cur = [], ''
    for w in words:  # ombryd til to linjer ved behov
        test = (cur + ' ' + w).strip()
        if d.textlength(test, font=f) > W - 140 and cur:
            lines.append(cur); cur = w
        else:
            cur = test
    lines.append(cur)
    y = 1330
    for ln in lines[:3]:
        x = (W - d.textlength(ln, font=f)) / 2
        for w in ln.split(' '):
            ww = d.textlength(w + ' ', font=f)
            hot = bool(NUM.search(w))
            if hot:  # tal og beløb på en rød papirlap
                bw = d.textlength(w, font=f)
                d.rectangle([x - 12, y + 8, x + bw + 12, y + f.size + 16], fill=PAPER)
                d.text((x, y), w, font=f, fill=RED)
            else:
                d.text((x, y), w, font=f, fill=(255, 255, 255), stroke_width=9, stroke_fill=INK)
            x += ww
        y += int(f.size * 1.08)


def render(post, out_path):
    lines = sentences(post['script'])
    audio = voice(lines)
    gap = int(0.07 * SR)
    voice_track = np.concatenate([np.concatenate([a, np.zeros(gap, np.float32)]) for a in audio])
    total = len(voice_track) / SR + 0.6
    mix = beat(total)
    mix[:len(voice_track)] += voice_track * 1.0
    mix = np.clip(mix / max(1.0, np.abs(mix).max() * 1.05), -1, 1)

    imgs = fetch_images(post)
    cuts = [(cutout(im), cr) for im, cr in imgs] or [(None, '')]
    bg = background()
    logo = Image.open(os.path.join(HERE, '..', 'assets', 'logo-192.png')).convert('RGBA').resize((92, 92))

    # tidslinje: hver sætning får et billede, ordene vises i bidder
    timeline, t = [], 0.0
    for i, (line, a) in enumerate(zip(lines, audio)):
        dur = len(a) / SR + gap / SR
        timeline.append((t, t + dur, cuts[i % len(cuts)], chunks(numerals(line), dur)))
        t += dur

    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, 'a.wav')
        import soundfile as sf
        sf.write(wav, mix, SR)
        ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                               '-i', wav, '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k',
                               '-shortest', '-movflags', '+faststart', out_path], stdin=subprocess.PIPE)
        spb = 60 / BPM
        small = font(30, bold=False)
        for n in range(int(total * FPS)):
            now = n / FPS
            seg = next((s for s in timeline if s[0] <= now < s[1]), timeline[-1])
            phase = (now % spb) / spb
            pop = math.exp(-phase * 7)  # hop på hvert slag
            frame = bg.copy()
            cut, credit = seg[2]
            if cut is not None:
                since = now - seg[0]
                enter = min(1, since / 0.18)
                s = (0.92 + 0.08 * enter) * (1 + 0.035 * pop)
                c = cut.resize((int(cut.width * s), int(cut.height * s)), Image.BILINEAR)
                cx = (W - c.width) // 2
                cy = int(max(170, 1240 - c.height) // 1.6 + (1 - enter) * 60 - 18 * pop)
                c = c.rotate((-2.5 if (timeline.index(seg) % 2) else 2.5) * enter, resample=Image.BILINEAR, expand=False)
                frame.alpha_composite(c, (cx, cy))
                if credit:
                    ImageDraw.Draw(frame).text((40, 1260), credit[:70], font=small, fill=(255, 235, 225, 170))
            ch = next((c for c in seg[3] if c[0] <= now - seg[0] < c[1]), seg[3][-1])
            draw_caption(frame, ch[2], pop if now - seg[0] - ch[0] < 0.25 else 0)
            frame.alpha_composite(logo, (W - 92 - 40, 60))
            ImageDraw.Draw(frame).text((44, 78), 'ODDBLINK', font=font(52), fill=(255, 255, 255))
            ff.stdin.write(frame.convert('RGB').tobytes())
        ff.stdin.close()
        ff.wait()
    return total


# ---------- Karrusel til Instagram-feedet (4:5) ----------
CW, CH = 1080, 1350


def slides(script):
    """'01 · Øverst / STORT TAL / Linje under' -> [(øverst, stort, under)]. Sidste linje 'Follow me' bliver slutbilledet."""
    out = []
    for ln in (script or '').splitlines():
        ln = re.sub(r'^\s*\d{1,2}\s*[·.)-]\s*', '', ln).strip()
        if not ln:
            continue
        parts = [x.strip() for x in ln.split(' / ')]
        out.append((parts + ['', '', ''])[:3])
    return out


def wrap(d, text, f, width):
    lines, cur = [], ''
    for w in text.split():
        t = (cur + ' ' + w).strip()
        if d.textlength(t, font=f) > width and cur:
            lines.append(cur); cur = w
        else:
            cur = t
    return lines + [cur] if cur else lines


def fit_font(d, text, width, start, bold=True, max_lines=2):
    size = start
    while size > 40:
        f = font(size, bold)
        if len(wrap(d, text, f, width)) <= max_lines:
            return f
        size -= 6
    return font(40, bold)


def carousel(post, out_dir):
    sl = slides(post['script'])
    imgs = fetch_images(post)
    cuts = [(cutout(im), cr) for im, cr in imgs]
    bg = background().resize((CW, int(H * CW / W))).crop((0, 120, CW, 120 + CH))
    logo = Image.open(os.path.join(HERE, '..', 'assets', 'logo-192.png')).convert('RGBA')
    paths, n = [], len(sl)
    for i, (top, big, sub) in enumerate(sl):
        last = i == n - 1 and re.search(r'follow', ' '.join((top, big, sub)), re.I)
        fr = bg.copy()
        d = ImageDraw.Draw(fr)
        d.text((64, 64), 'ODDBLINK', font=font(44), fill=(255, 255, 255))
        d.text((CW - 64 - d.textlength(f'{i + 1}/{n}', font=font(30, False)), 74), f'{i + 1}/{n}', font=font(30, False), fill=(255, 235, 225))
        if last:
            fr.alpha_composite(logo.resize((300, 300)), ((CW - 300) // 2, 380))
            f = font(96)
            for j, t in enumerate(['FOLLOW FOR MORE', '@ODDBLINKFACTS']):
                ff = f if j == 0 else font(54, False)
                d.text(((CW - d.textlength(t, font=ff)) / 2, 760 + j * 130), t, font=ff, fill=(255, 255, 255), stroke_width=6 if j == 0 else 0, stroke_fill=INK)
        else:
            if cuts:
                cut, credit = cuts[i % len(cuts)]
                sc = min(1.15, 660 / cut.height, 920 / cut.width)
                c = cut.resize((int(cut.width * sc), int(cut.height * sc)), Image.LANCZOS).rotate(2 if i % 2 else -2, resample=Image.BICUBIC, expand=True)
                fr.alpha_composite(c, ((CW - c.width) // 2, 150))
                if credit:
                    d.text((64, 812), credit[:80], font=font(24, False), fill=(255, 235, 225))
            y = 860
            if top:
                f = font(34, False)
                d.text((64, y), top.upper(), font=f, fill=(255, 235, 225)); y += 56
            if big:
                f = fit_font(d, numerals(big).upper(), CW - 128, 120)
                for ln in wrap(d, numerals(big).upper(), f, CW - 128)[:2]:
                    x = 64
                    runs = []  # sammenhængende tal/beløb deler én papirlap ("$9.7 BILLION")
                    for w in ln.split(' '):
                        hot = bool(NUM.search(w))
                        if runs and runs[-1][0] == hot:
                            runs[-1][1].append(w)
                        else:
                            runs.append((hot, [w]))
                    for hot, ws in runs:
                        t = ' '.join(ws)
                        bw = d.textlength(t, font=f)
                        if hot:
                            d.rectangle([x - 12, y + 10, x + bw + 12, y + f.size + 22], fill=PAPER)
                            d.text((x, y), t, font=f, fill=RED)
                        else:
                            d.text((x, y), t, font=f, fill=(255, 255, 255), stroke_width=7, stroke_fill=INK)
                        x += bw + d.textlength(' ', font=f) + (12 if hot else 0)
                    y += int(f.size * 1.18)
                y += 18
            if sub:
                f = font(40, False)
                for ln in wrap(d, sub, f, CW - 128)[:3]:
                    d.text((64, y + 10), ln, font=f, fill=(255, 255, 255)); y += 54
        path = os.path.join(out_dir, f'slide-{i + 1:02d}.jpg')
        fr.convert('RGB').save(path, quality=92)
        paths.append(path)
    return paths


def upload_images(paths):
    base = f"{dt.date.today().isoformat()}/karrusel-{uuid.uuid4()}"
    urls = []
    for i, p in enumerate(paths):
        key = f'{base}-{i + 1:02d}.jpg'
        with open(p, 'rb') as f:
            sb('POST', f'/storage/v1/object/media/{key}', raw=f.read(), headers={'Content-Type': 'image/jpeg', 'x-upsert': 'true'})
        urls.append(f'{SB_URL}/storage/v1/object/public/media/{key}')
    return urls


def upload(path):
    key = f"{dt.date.today().isoformat()}/fabrik-{uuid.uuid4()}.mp4"
    with open(path, 'rb') as f:
        sb('POST', f'/storage/v1/object/media/{key}', raw=f.read(), headers={'Content-Type': 'video/mp4', 'x-upsert': 'true'})
    return f'{SB_URL}/storage/v1/object/public/media/{key}'


def main():
    global MODELS
    ap = argparse.ArgumentParser()
    ap.add_argument('--post', type=int)
    ap.add_argument('--demo', action='store_true')
    ap.add_argument('--models', default=os.environ.get('FACTORY_MODELS', os.path.join(HERE, 'models')))
    ap.add_argument('--out', default='out.mp4')
    ap.add_argument('--demo-carousel', action='store_true')
    a = ap.parse_args()
    MODELS = a.models
    if a.demo_carousel:
        post = json.load(open(os.path.join(HERE, 'demo-carousel.json')))
        os.makedirs(a.out, exist_ok=True)
        print('\n'.join(carousel(post, a.out)))
        return
    if a.demo:
        post = json.load(open(os.path.join(HERE, 'demo.json')))
        print('varighed', round(render(post, a.out), 1), 's ->', a.out)
        return
    if not SB_KEY:
        sys.exit('SUPABASE_SERVICE_ROLE_KEY mangler (GitHub → Settings → Secrets → Actions)')
    for post in queue(a.post):
        if post.get('platform') == 'instagram_feed':
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    urls = upload_images(carousel(post, tmp))
            except Exception as e:
                print('fejl', post['id'], e, file=sys.stderr)
                sb('POST', '/rest/v1/activity', {'actor': 'claude', 'action': 'fejl', 'summary': f'Fabrikken kunne ikke lave karrusellen "{post["title"]}": {str(e)[:200]}', 'ref_type': 'post', 'ref_id': post['id']})
                continue
            sb('PATCH', f'/rest/v1/posts?id=eq.{post["id"]}', {'media_url': '\n'.join(urls), 'status': 'review', 'review': f'Karrusel lavet af fabrikken ({len(urls)} billeder). Tjek billeder og tal før godkendelse.', 'updated_by': 'claude', 'updated_at': dt.datetime.now(dt.timezone.utc).isoformat()})
            sb('POST', '/rest/v1/activity', {'actor': 'claude', 'action': 'fabrik', 'summary': f'Fabrikken lavede karrusellen "{post["title"]}" ({len(urls)} billeder). Klar til gennemsyn.', 'ref_type': 'post', 'ref_id': post['id']})
            continue
        ids = siblings(post)
        print('laver', post['id'], post['title'], '->', ids)
        try:
            secs = render(post, a.out)
            url = upload(a.out)
        except Exception as e:
            print('fejl', post['id'], e, file=sys.stderr)
            sb('POST', '/rest/v1/activity', {'actor': 'claude', 'action': 'fejl', 'summary': f'Videofabrikken kunne ikke lave "{post["title"]}": {str(e)[:200]}', 'ref_type': 'post', 'ref_id': post['id']})
            continue
        note = f'Lavet af videofabrikken ({secs:.0f} sek.). Tjek billeder og stemme før godkendelse.'
        for pid in ids:
            sb('PATCH', f'/rest/v1/posts?id=eq.{pid}', {'media_url': url, 'status': 'review', 'review': note, 'updated_by': 'claude', 'updated_at': dt.datetime.now(dt.timezone.utc).isoformat()})
        sb('POST', '/rest/v1/activity', {'actor': 'claude', 'action': 'fabrik', 'summary': f'Videofabrikken lavede "{post["title"]}" ({secs:.0f} sek.) til {len(ids)} platforme. Klar til gennemsyn.', 'ref_type': 'post', 'ref_id': post['id']})


MODELS = os.path.join(HERE, 'models')
REMBG = None
if __name__ == '__main__':
    main()
