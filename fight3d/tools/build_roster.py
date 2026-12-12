#!/usr/bin/env python3
"""Rebuild fighter-art/rig/roster.json from the fighter folders.

Every folder in fighter-art/rig/ that holds a skin.json is a fighter skin. The select screen reads
roster.json (a static site can't list folders), so run this after adding or removing a fighter folder:

    python3 fight3d/tools/build_roster.py

For each folder it records the folder name, the skin's "fighter" id, its mode (frames or cut-out rig)
and a portrait for the select tile: the stance frame for drawn-frame skins, or thumb.webp for cut-out
skins. A cut-out skin with no thumb.webp gets one made here from its parts in the rest pose.
Needs Pillow only for that last step.
"""
import json, os, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
RIG = os.path.join(ROOT, 'fighter-art', 'rig')
THUMB_H = 300  # px tall, the tile shows the upper body at about 2x


def rest_thumb(d, skin):
    """Cut-out rig at rest: every part drawn at its bone pivot, in skeleton draw order, cropped to the figure."""
    from PIL import Image
    sk = json.load(open(os.path.join(RIG, 'skeleton.json')))
    W, H = skin['artSize']; canvas = Image.new('RGBA', (W, H + 200), (0, 0, 0, 0))
    P = skin['pivots']
    order = {b: i for i, b in enumerate(sk['drawOrder'])}
    parts = [(n, p) for n, p in skin['parts'].items() if not p.get('bone')]  # overlays (sole etc.) are hidden at rest
    parts.sort(key=lambda np: order.get(np[0], -1))
    for n, p in parts:
        piv = P.get(n)
        if not piv: continue
        im = Image.open(os.path.join(RIG, d, p['image'])).convert('RGBA')
        ps = p.get('scale') or 1
        if ps != 1: im = im.resize((max(1, round(im.width * ps)), max(1, round(im.height * ps))), Image.LANCZOS)
        canvas.alpha_composite(im, (round(piv[0] + p['x']), round(piv[1] + p['y'])))
    box = canvas.getbbox()
    if not box: return None
    fig = canvas.crop(box); s = THUMB_H / fig.height
    fig = fig.resize((max(1, round(fig.width * s)), THUMB_H), Image.LANCZOS)
    out = os.path.join(RIG, d, 'thumb.webp'); fig.save(out, 'WEBP', quality=82, method=6)
    print('  made', os.path.relpath(out, ROOT), fig.size, os.path.getsize(out), 'bytes')
    return 'thumb.webp'


def main():
    out = []
    for d in sorted(os.listdir(RIG)):
        sj = os.path.join(RIG, d, 'skin.json')
        if not os.path.isfile(sj): continue
        try: skin = json.load(open(sj))
        except Exception as e: print('skip', d, e, file=sys.stderr); continue
        mode = 'frames' if skin.get('mode') == 'frames' else 'rig'
        e = {'dir': d, 'fighter': (skin.get('fighter') or d.replace('_frames', '')).lower(), 'mode': mode}
        if skin.get('name'): e['name'] = skin['name']
        if os.path.isfile(os.path.join(RIG, d, 'thumb.webp')): e['thumb'] = 'thumb.webp'
        elif mode == 'frames':
            fr = skin.get('frames', {}); st = fr.get('stance') or next(iter(fr.values()), None)
            if st: e['thumb'] = st['src']
        else:
            try: t = rest_thumb(d, skin)
            except Exception as ex: t = None; print('  no thumb for', d, ex, file=sys.stderr)
            if t: e['thumb'] = t
        out.append(e)
    doc = {'about': 'Built by fight3d/tools/build_roster.py from the folders in fighter-art/rig/. Rerun it after adding a fighter folder.', 'skins': out}
    path = os.path.join(RIG, 'roster.json')
    with open(path, 'w') as f: json.dump(doc, f, indent=1); f.write('\n')
    print('wrote', os.path.relpath(path, ROOT), len(out), 'skins:', ', '.join(e['dir'] for e in out))


if __name__ == '__main__':
    main()
