#!/usr/bin/env python3
"""Story mode art from approved character sheets and room paintings, driven by one art.json per story.

    story_art.py <art.json> mask      cut-out masks from Apple's on-device segmentation (macOS)
    story_art.py <art.json> cut       the figures on a transparent background  -> <work>/cut-<sheet>.png
    story_art.py <art.json> heads     a ruled sheet of head crops, to read each face box from
    story_art.py <art.json> faces     expression edits with FLUX.2 klein (needs torch and diffusers; names filter)
    story_art.py <art.json> align K   lay a reframed edit back over the sheet (K = <sheet>.<emotion>)
    story_art.py <art.json> paste     paste each edit's face onto its figure
    story_art.py <art.json> compose   the story's sprites and the protagonist's portrait
    story_art.py <art.json> places    backgrounds and ending pictures, cropped to their frame
    story_art.py <art.json> check     contact sheets to look at: figures on red, hands, expressions

--work <dir>  where intermediate files go (default: a "work" folder in the system's temporary folder)
--out <dir>   write the story's files here instead of the story folder named in art.json
Paths inside art.json are relative to the art.json. Needs Pillow and numpy.
"""
import argparse, glob, json, os, subprocess, sys, tempfile
from collections import deque

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

EXPRESSIONS = {
    'happy': 'happy: a gentle, warm closed-mouth smile, relaxed eyebrows, bright friendly eyes',
    'surprised': 'clearly surprised: eyes wide open, eyebrows raised high, small round open mouth',
    'shy': 'shy and embarrassed: a light soft blush on the cheeks, eyes looking down and to the side, small wavering mouth',
    'angry': 'angry: eyebrows pulled down hard toward the nose, sharp glare, mouth pressed into a frown',
    'sad': 'sad: inner ends of the eyebrows raised, eyes downcast and glossy, corners of the mouth turned down',
    'thinking': 'pondering, not worried: eyes looking up and to the left, one eyebrow raised higher than the other, mouth pressed small and pushed to one side',
}


class Art:
    def __init__(self, path, work, out):
        self.config = json.load(open(path, encoding='utf8'))
        self.base = os.path.dirname(os.path.abspath(path))
        self.work = work
        self.out = out or self.path(self.config['story'])
        os.makedirs(work, exist_ok=True)

    def path(self, p):
        return os.path.normpath(os.path.join(self.base, os.path.expanduser(p)))

    def sheet(self, name):
        return os.path.join(self.path(self.config['sheets']), name + self.config.get('sheetSuffix', '-front.png'))

    def sheets(self):
        """Every sheet once, with its cut-out settings: the characters and the protagonist."""
        seen = {}
        for c in self.config['characters'] + [self.config['protagonist']]:
            seen.setdefault(c['sheet'], c)
        return seen

    def mask(self, name):
        return os.path.join(self.path(self.config.get('masks', 'masks')), name + '.png')

    def edit(self, key):
        return os.path.join(self.path(self.config.get('faceEdits', 'face-edits')), key + '.png')

    def cut_file(self, name):
        return os.path.join(self.work, f'cut-{name}.png')

    def head_box(self, name):
        c = self.sheets()[name]
        a = np.asarray(Image.open(self.cut_file(name)))[..., 3]
        ys, xs = np.nonzero(a > 128)
        top = ys.min()
        side = int(c['head'] * a.shape[1])
        row = xs[ys < top + side * 0.5]
        cx = int((row.min() + row.max()) / 2)
        y0 = max(0, top - int(side * 0.05))
        return (cx - side // 2, y0, cx - side // 2 + side, y0 + side)


# --- mask -----------------------------------------------------------------------------------------------------------

def mask(art, names):
    swift = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mask.swift')
    sdks = sorted(glob.glob('/Library/Developer/CommandLineTools/SDKs/MacOSX*.sdk'), reverse=True)
    for name in art.sheets():
        if names and name not in names:
            continue
        target = art.mask(name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        fresh = target + '.new'
        # A Command Line Tools update can leave the newest SDK ahead of the compiler, so older ones are tried too.
        for sdk in [None] + sdks:
            env = dict(os.environ, **({'SDKROOT': sdk} if sdk else {}))
            subprocess.run(['swift', swift, art.sheet(name), fresh], env=env, capture_output=True)
            if os.path.exists(fresh):
                break
        if not os.path.exists(fresh):
            sys.exit(f'no mask for {name}: swift could not run mask.swift with any SDK. The old mask, if any, is unchanged.')
        os.replace(fresh, target)
        print('mask', name)


# --- cut ------------------------------------------------------------------------------------------------------------

def components(candidates):
    """The connected patches of a boolean picture, as lists of (y, x)."""
    h, w = candidates.shape
    done = np.zeros((h, w), bool)
    for y, x in zip(*np.nonzero(candidates)):
        if done[y, x]:
            continue
        comp = [(y, x)]
        done[y, x] = True
        q = deque(comp)
        while q:
            cy, cx = q.popleft()
            for yy, xx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= yy < h and 0 <= xx < w and not done[yy, xx] and candidates[yy, xx]:
                    done[yy, xx] = True
                    comp.append((yy, xx))
                    q.append((yy, xx))
        yield comp


def neighbours(m):
    """The pixels with a set pixel above, below, left or right of them."""
    out = np.zeros_like(m)
    out[1:] |= m[:-1]
    out[:-1] |= m[1:]
    out[:, 1:] |= m[:, :-1]
    out[:, :-1] |= m[:, 1:]
    return out


def grow(m):
    return m | neighbours(m)


def cut_sheet(art, name, c):
    """One sheet to a transparent figure. The settings, per character in art.json:
    tolerance   how close to the paper colour counts as paper (30; lower for very pale hair or skin)
    slivers     flood paper that the mask kept inside curls and spikes (true; off for very pale hair)
    curls       for curly or spiky hair: half-width of the middle of the head to leave alone (0.16; null = off)
    handPockets drop paper trapped between thumb and fingers or arm and coat (true)
    restoreHands put back very pale hands that the mask punched holes in (false)"""
    tol = c.get('tolerance', 30)
    curls = c.get('curls')
    rgb = np.asarray(Image.open(art.sheet(name)).convert('RGB')).astype(float)
    m = np.asarray(Image.open(art.mask(name)).convert('L')).astype(float) / 255
    bg = np.median(np.concatenate([rgb[:8].reshape(-1, 3), rgb[:, :8].reshape(-1, 3)]), axis=0)
    h, w = m.shape
    near = np.abs(rgb - bg).sum(axis=2) < tol
    yy_, xx_ = np.mgrid[0:h, 0:w]

    if c.get('slivers', True):
        seen = m < 0.5
        q = deque(zip(*np.nonzero(seen)))
        while q:
            y, x = q.popleft()
            for yy, xx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= yy < h and 0 <= xx < w and not seen[yy, xx] and near[yy, xx]:
                    seen[yy, xx] = True
                    q.append((yy, xx))
        m = np.where(seen & (m >= 0.5), 0.0, m)

    if curls:
        head = (yy_ < h * 0.17) | ((np.abs(xx_ - w / 2) > w * curls) & (yy_ < h * 0.34))
        out_mask = m < 0.5
        dist = np.full((h, w), 99, int)
        dist[out_mask] = 0
        front = out_mask.copy()
        for d in range(1, 15):
            grown = grow(front)
            dist[grown & ~front] = d
            front = grown
        for comp in components(near & ~out_mask & head):
            if max(dist[p] for p in comp) <= 14:
                for p in comp:
                    m[p] = 0.0

    if c.get('handPockets', True):
        band = np.zeros((h, w), bool)
        band[int(h * 0.45):int(h * 0.68)] = True
        paper = (np.abs(rgb - bg).sum(axis=2) < 45) & band & (m > 0.5)
        pocket = np.zeros((h, w), bool)
        for comp in components(paper):
            if len(comp) >= 6:
                for p in comp:
                    pocket[p] = True
        m = np.where(pocket | (grow(pocket) & (rgb.min(axis=2) > 170)), 0.0, m)

    if c.get('restoreHands', False):
        solid = (m > 0.5) | (rgb.sum(axis=2) < 450)

        def within(axis, step, reach=22):
            out = np.zeros((h, w), bool)
            cur = solid
            for _ in range(reach):
                cur = np.roll(cur, step, axis=axis)
                out |= cur
            return out

        inside = within(0, 1) & within(0, -1) & within(1, 1) & within(1, -1)
        band = np.zeros((h, w), bool)
        band[int(h * 0.45):int(h * 0.66)] = True
        m = np.where(band & inside & (m < 1) & (np.abs(rgb - bg).sum(axis=2) > 5), 1.0, m)

    # tighten the soft edge a little, then take the paper colour back out of the half-transparent pixels
    a = np.clip((m - 0.15) / 0.7, 0, 1)
    safe = np.maximum(a, 0.25)[..., None]
    fg = np.clip((rgb - (1 - a[..., None]) * bg) / safe, 0, 255)
    if curls:  # pale specks left on the outline's outer edge: peel them off, twice
        head = (yy_ < h * 0.17) | ((np.abs(xx_ - w / 2) > w * curls) & (yy_ < h * 0.34))
        for _ in range(2):
            edge = neighbours(a < 0.05)
            a = np.where(edge & (rgb.min(axis=2) > 185) & head, 0.0, a)
    out = np.dstack([np.where(a[..., None] > 0, fg, 0), a * 255]).astype(np.uint8)
    Image.fromarray(out, 'RGBA').save(art.cut_file(name))


def cut(art, names):
    for name, c in art.sheets().items():
        if not names or name in names:
            cut_sheet(art, name, c)
            print('cut', name)


# --- expressions ----------------------------------------------------------------------------------------------------

def edited(art):
    return [c for c in art.config['characters'] if c.get('expressions')]


def heads(art, _):
    chars = edited(art)
    sheet = Image.new('RGB', (2500, 500 * ((len(chars) + 4) // 5)), 'white')
    for i, ch in enumerate(chars):
        crop = Image.open(art.sheet(ch['sheet'])).convert('RGB').crop(art.head_box(ch['sheet'])).resize((500, 500), Image.LANCZOS)
        d = ImageDraw.Draw(crop)
        for k in range(0, 500, 50):
            d.line([(k, 0), (k, 8)], fill=(255, 0, 0))
            d.line([(0, k), (8, k)], fill=(255, 0, 0))
            d.text((k + 1, 10), str(k // 5), fill=(255, 0, 0))
            d.text((10, k + 1), str(k // 5), fill=(255, 0, 0))
        sheet.paste(crop, ((i % 5) * 500, (i // 5) * 500))
    sheet.save(os.path.join(art.work, 'heads.png'))
    print(os.path.join(art.work, 'heads.png'), '(numbers are percent of the crop: x0, y0, x1, y1 of "face")')


def faces(art, names):
    import torch
    from diffusers import Flux2KleinPipeline
    pipe = Flux2KleinPipeline.from_pretrained('black-forest-labs/FLUX.2-klein-4B', torch_dtype=torch.bfloat16).to('mps')
    seed = int(os.environ.get('SEED', '7'))
    for c in edited(art):
        crop = Image.open(art.sheet(c['sheet'])).convert('RGB').crop(art.head_box(c['sheet'])).resize((768, 768), Image.LANCZOS)
        for emotion in c['expressions']:
            key = f"{c['sheet']}.{emotion}"
            if names and not any(o in key for o in names):
                continue
            # an edit already there is kept: name it (or delete it) to draw it again
            if not names and os.path.exists(art.edit(key)):
                continue
            prompt = (f"Change only the facial expression of this {c['who']} to {EXPRESSIONS[emotion]}. "
                      "Keep exactly the same face shape, head position, hairstyle, eye colour, clothes, "
                      "line art, flat cel colouring, framing and white background. Nothing else changes. "
                      + ("Keep their spectacles exactly as they are." if c.get('glasses') else "Their face is bare, with nothing on it.")
                      + (' ' + c['keep'] if c.get('keep') else ''))
            out = pipe(prompt=prompt, image=[crop], width=768, height=768, num_inference_steps=4, guidance_scale=1.0,
                       generator=torch.Generator('cpu').manual_seed(seed)).images[0]
            os.makedirs(os.path.dirname(art.edit(key)), exist_ok=True)
            out.save(art.edit(key))
            print(key, flush=True)


def align(art, keys):
    """The image model reframed the head a little: find the scale and shift that lay the edit back over the sheet's crop.
    Overwrites the edit, so keep a copy. The comparison leaves out the lower middle, where the face changed."""
    key = keys[0]
    name = key.rsplit('.', 1)[0]
    orig = Image.open(art.sheet(name)).convert('RGB').crop(art.head_box(name)).resize((384, 384), Image.LANCZOS)
    big = Image.open(art.edit(key)).convert('RGB')
    edit = big.resize((384, 384), Image.LANCZOS)
    o = np.asarray(orig).astype(float)
    keep = np.ones((384, 384), bool)
    keep[220:370, 110:270] = False

    def difference(s, dx, dy):
        n = int(round(384 * s))
        c = Image.new('RGB', (384, 384), 'white')
        c.paste(edit.resize((n, n), Image.LANCZOS), (dx, dy))
        return np.abs(np.asarray(c).astype(float) - o).sum(axis=2)[keep].mean()

    d, s, dx, dy = min((difference(s, dx, dy), s, dx, dy) for s in np.arange(0.80, 1.21, 0.01)
                       for dx in range(-80, 81, 4) for dy in range(-60, 61, 4))
    d, s, dx, dy = min([(d, s, dx, dy)] + [(difference(s + ds, ex, ey), s + ds, ex, ey) for ds in np.arange(-0.008, 0.009, 0.004)
                                           for ex in range(dx - 4, dx + 5) for ey in range(dy - 4, dy + 5)])
    print('diff', round(float(d), 1), 'scale', round(float(s), 3), 'shift', dx, dy)
    W = big.width
    n = int(round(W * s))
    c = Image.new('RGB', (W, W), 'white')
    c.paste(big.resize((n, n), Image.LANCZOS), (int(round(dx * W / 384)), int(round(dy * W / 384))))
    c.save(art.edit(key))


def paste(art, _):
    for c in edited(art):
        name = c['sheet']
        for emotion in c['expressions']:
            if not os.path.exists(art.edit(f'{name}.{emotion}')):
                print('no edit yet:', f'{name}.{emotion}')
                continue
            box = art.head_box(name)
            side = box[2] - box[0]
            base = Image.open(art.cut_file(name)).convert('RGBA')
            edit = Image.open(art.edit(f'{name}.{emotion}')).convert('RGB').resize((side, side), Image.LANCZOS)
            blend = Image.new('L', (side, side), 0)
            x0, y0, x1, y1 = [v * side / 100 for v in c['face']]
            ImageDraw.Draw(blend).ellipse((x0, y0, x1, y1), fill=255)
            blend = blend.filter(ImageFilter.GaussianBlur(side * 0.025))
            head = base.crop(box)
            merged = Image.composite(edit, head.convert('RGB'), blend)
            merged.putalpha(head.getchannel('A'))
            base.paste(merged, box[:2])
            base.save(os.path.join(art.work, f'cut-{name}.{emotion}.png'))
    print('pasted')


# --- the story's files ----------------------------------------------------------------------------------------------

def figure(art, stem):
    im = Image.open(os.path.join(art.work, f'cut-{stem}.png'))
    ys, xs = np.nonzero(np.asarray(im)[..., 3] > 20)
    return im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))


def compose(art, _):
    W, H = art.config.get('canvas', [560, 960])
    total = 0
    for c in art.config['characters']:
        folder = os.path.join(art.out, 'sprites', c['id'])
        os.makedirs(folder, exist_ok=True)
        variants = ['neutral'] + [e for e in c.get('expressions', []) if e not in c.get('skip', [])]
        for variant in variants:
            stem = c['sheet'] if variant == 'neutral' else f"{c['sheet']}.{variant}"
            if not os.path.exists(os.path.join(art.work, f'cut-{stem}.png')):
                print('missing:', stem)
                continue
            f = figure(art, stem)
            s = c['height'] / f.height
            f = f.resize((max(1, round(f.width * s)), c['height']), Image.LANCZOS)
            canvas = Image.new('RGBA', (W, H), (0, 0, 0, 0))
            canvas.alpha_composite(f, ((W - f.width) // 2, H - c['height'] - 4))
            canvas.save(os.path.join(folder, f'{variant}.webp'), quality=92, alpha_quality=100, method=6)
            total += 1
    p = art.config['protagonist']
    h = figure(art, p['sheet'])
    side = int(h.height * p.get('bust', 0.34))
    cx = h.width // 2
    bust = h.crop((cx - side // 2, 0, cx + side // 2, side)).resize((384, 384), Image.LANCZOS)
    bust.save(os.path.join(art.out, 'protagonist.webp'), quality=92, alpha_quality=100, method=6)
    print('sprites', total, '+ protagonist ->', art.out)


def places(art, names):
    """Backgrounds (16:9) and ending pictures (3:4), each cover-cropped from its source picture. A smaller source is
    never enlarged: it is kept as it is, because the page fits any picture to its frame."""
    for kind, size, quality in (('backgrounds', (1600, 900), 84), ('endings', (1050, 1400), 86)):
        for ident, source in art.config.get(kind, {}).items():
            if names and ident not in names:
                continue
            folder = os.path.join(art.out, kind)
            os.makedirs(folder, exist_ok=True)
            im = Image.open(art.path(source)).convert('RGB')
            if im.width >= size[0] and im.height >= size[1]:
                im = ImageOps.fit(im, size, Image.LANCZOS)
            im.save(os.path.join(folder, f'{ident}.webp'), quality=quality, method=6)
            print(kind[:-1], ident)
    # A scene's picture keeps its own shape (a comic panel cropped to another one loses its composition); only a big one is made smaller.
    for ident, source in art.config.get('scenes', {}).items():
        if names and ident not in names:
            continue
        folder = os.path.join(art.out, 'scenes')
        os.makedirs(folder, exist_ok=True)
        im = Image.open(art.path(source)).convert('RGB')
        im.thumbnail((1600, 1600), Image.LANCZOS)
        im.save(os.path.join(folder, f'{ident}.webp'), quality=86, method=6)
        print('scene', ident)


def check(art, _):
    names = list(art.sheets())
    W, H = 448, 768
    figures = Image.new('RGBA', (W * 6, H * ((len(names) + 5) // 6)), (150, 30, 30, 255))
    hands = Image.new('RGB', (600 * 4, 500 * ((len(names) + 3) // 4)), 'black')
    for i, name in enumerate(names):
        im = Image.open(art.cut_file(name)).convert('RGBA')
        s = min(W / im.width, H / im.height)
        figures.alpha_composite(im.resize((int(im.width * s), int(im.height * s)), Image.LANCZOS), ((i % 6) * W, (i // 6) * H))
        c = Image.new('RGBA', im.size, (150, 30, 30, 255))
        c.alpha_composite(im)
        crop = c.crop((0, int(im.height * 0.42), im.width, int(im.height * 0.66))).convert('RGB')
        hands.paste(crop.resize((600, int(crop.height * 600 / crop.width)), Image.LANCZOS), ((i % 4) * 600, (i // 4) * 500))
        ImageDraw.Draw(hands).text(((i % 4) * 600 + 5, (i // 4) * 500 + 5), name, fill='white')
    figures.convert('RGB').resize((figures.width // 2, figures.height // 2)).save(os.path.join(art.work, 'figures.png'))
    hands.save(os.path.join(art.work, 'hands.png'))
    chars, cell = edited(art), 260
    if chars:
        columns = 1 + max(len(c['expressions']) for c in chars)
        grid = Image.new('RGB', (cell * columns, cell * len(chars)), (70, 50, 90))
        d = ImageDraw.Draw(grid)
        for r, c in enumerate(chars):
            for col, emotion in enumerate([''] + c['expressions']):
                file = os.path.join(art.work, f"cut-{c['sheet']}{'.' + emotion if emotion else ''}.png")
                if not os.path.exists(file):
                    continue
                im = Image.open(file).crop(art.head_box(c['sheet']))
                bg = Image.new('RGBA', im.size, (70, 50, 90, 255))
                bg.alpha_composite(im)
                grid.paste(bg.convert('RGB').resize((cell, cell), Image.LANCZOS), (col * cell, r * cell))
                d.text((col * cell + 4, r * cell + 4), emotion or 'neutral ' + c['id'], fill=(255, 255, 255))
        grid.save(os.path.join(art.work, 'expressions.png'))
    print('look at figures.png, hands.png and expressions.png in', art.work)


STEPS = {'mask': mask, 'cut': cut, 'heads': heads, 'faces': faces, 'align': align, 'paste': paste, 'compose': compose, 'places': places, 'check': check}

if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('art')
    p.add_argument('step', choices=STEPS)
    p.add_argument('names', nargs='*')
    p.add_argument('--work', default=os.path.join(tempfile.gettempdir(), 'story-art-work'))
    p.add_argument('--out')
    args = p.parse_args()
    STEPS[args.step](Art(args.art, args.work, args.out), args.names)
