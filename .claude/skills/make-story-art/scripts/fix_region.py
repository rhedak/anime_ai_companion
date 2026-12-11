#!/usr/bin/env python3
"""Take something out of (or change one part of) a finished picture with the local image model, leaving the rest of its pixels alone.

    fix_region.py <fix.json> draw     draws the part again, once per seed: <fix>-seed<n>.png next to fix.json (needs FLUX.2 klein)
    fix_region.py <fix.json> apply    pastes the accepted drawing back, only inside `area` and behind `keep` (no model needed)

fix.json, paths relative to it: `source`, `out`, `crop` [left, top, right, bottom] (square, what the model sees), `area` (polygon
of source pixels that may change), `prompt`, `seeds`, `edit` (the accepted drawing), and optionally `keep`: {"box": [...], "mask":
"x.png"}, a figure in front that must stay as it was. A missing keep mask is cut by `draw` with Apple's on-device segmentation.
"""
import glob, json, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFilter

spec, step = sys.argv[1], sys.argv[2]
fix = json.load(open(spec))
here, name = os.path.dirname(os.path.abspath(spec)), os.path.splitext(os.path.basename(spec))[0]
path = lambda p: os.path.join(here, p)
source = Image.open(path(fix['source'])).convert('RGB')
crop, keep = tuple(fix['crop']), fix.get('keep')

if step == 'draw':
    import tempfile, torch
    from diffusers import Flux2KleinPipeline
    if keep and not os.path.exists(path(keep['mask'])):
        figure = os.path.join(tempfile.mkdtemp(), 'figure.png')
        source.crop(tuple(keep['box'])).save(figure)
        swift = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mask.swift')
        for sdk in [None] + sorted(glob.glob('/Library/Developer/CommandLineTools/SDKs/MacOSX*.sdk'), reverse=True):
            env = dict(os.environ, **({'SDKROOT': sdk} if sdk else {}))
            subprocess.run(['swift', swift, figure, path(keep['mask'])], env=env, capture_output=True)
            if os.path.exists(path(keep['mask'])):
                break
        else:
            sys.exit('swift could not cut the figure out with any SDK')
    pipe = Flux2KleinPipeline.from_pretrained('black-forest-labs/FLUX.2-klein-4B', torch_dtype=torch.bfloat16).to('mps')
    seen = source.crop(crop).resize((768, 768), Image.LANCZOS)
    for seed in fix['seeds']:
        out = pipe(prompt=fix['prompt'], image=[seen], width=768, height=768, num_inference_steps=4, guidance_scale=1.0,
                   generator=torch.Generator('cpu').manual_seed(seed)).images[0]
        out.save(path(f'{name}-seed{seed}.png'))
        print(f'{name}-seed{seed}.png', flush=True)
elif step == 'apply':
    drawn = source.copy()
    drawn.paste(Image.open(path(fix['edit'])).convert('RGB').resize((crop[2] - crop[0], crop[3] - crop[1]), Image.LANCZOS), crop[:2])
    area = Image.new('L', source.size, 0)
    ImageDraw.Draw(area).polygon([tuple(p) for p in fix['area']], fill=255)
    out = Image.composite(drawn, source, area.filter(ImageFilter.GaussianBlur(7)))
    if keep:
        box = keep['box']
        front = Image.new('L', source.size, 0)
        front.paste(Image.open(path(keep['mask'])).convert('L').resize((box[2] - box[0], box[3] - box[1])), tuple(box[:2]))
        out = Image.composite(source, out, front.filter(ImageFilter.GaussianBlur(0.8)))
    out.save(path(fix['out']), quality=95)
    print('wrote', fix['out'])
else:
    sys.exit(__doc__)
