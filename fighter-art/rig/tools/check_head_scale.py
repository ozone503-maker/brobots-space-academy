#!/usr/bin/env python3
"""Check a frames skin's pose sizes against its own stance head.

usage: check_head_scale.py FIGHTER_FRAMES_DIR [pose,pose,...]

Cuts the head (top 14% of the stance silhouette) out of stance.webp and finds it in each pose frame at
scales 0.78-1.30 and angles -90..90. A score of 0.75 or more is a confident lock: the printed scale is how big
that pose's head is next to the stance head, so 1.10 means the frame is drawn 10% too big (fix it with
kfix 1.10 in cut_muse_frames.py CFG). Low scores mean the face is covered or turned; ignore those.
"""
import json, sys, cv2, numpy as np
from PIL import Image

NAMES = ['walk', 'walk2', 'jab', 'hook', 'upper', 'chamber', 'kick', 'rchamber', 'rkick', 'block', 'dodge', 'hit',
         'midfall', 'getup', 'jab_r', 'hook_r', 'upper_r', 'kick_r']

def load(d, fr, p):
    im = np.asarray(Image.open(f'{d}/{fr[p]["src"]}').convert('RGBA')).astype(np.float32)
    al = im[..., 3] / 255
    g = cv2.cvtColor(im[..., :3].astype(np.uint8), cv2.COLOR_RGB2GRAY) * al + 128 * (1 - al)
    return g.astype(np.float32), al > 0.5

def main():
    d = sys.argv[1]; poses = sys.argv[2].split(',') if len(sys.argv) > 2 else NAMES
    fr = json.load(open(f'{d}/skin.json'))['frames']
    g0, al0 = load(d, fr, 'stance'); ys, _ = np.nonzero(al0); H = ys.max() - ys.min()
    y0, y1 = ys.min(), int(ys.min() + 0.14 * H)
    cols = np.nonzero(al0[y0:y1].any(0))[0]; cx = (cols.min() + cols.max()) / 2; hw = (y1 - y0) * 0.55
    T = g0[y0:y1, int(cx - hw):int(cx + hw)]
    for p in poses:
        if p not in fr: continue
        g, _ = load(d, fr, p); best = None
        for ang in range(-90, 91, 10):
            for sc in np.arange(0.78, 1.30, 0.02):
                t = cv2.resize(T, None, fx=sc, fy=sc); hh, ww = t.shape
                R = cv2.getRotationMatrix2D((ww / 2, hh / 2), ang, 1); c_, s_ = abs(R[0, 0]), abs(R[0, 1])
                nw, nh = int(hh * s_ + ww * c_) + 1, int(hh * c_ + ww * s_) + 1
                R[0, 2] += nw / 2 - ww / 2; R[1, 2] += nh / 2 - hh / 2
                t = cv2.warpAffine(t, R, (nw, nh), borderValue=128)
                if t.shape[0] >= g.shape[0] or t.shape[1] >= g.shape[1]: continue
                _, v, _, _ = cv2.minMaxLoc(cv2.matchTemplate(g, t, cv2.TM_CCOEFF_NORMED))
                if best is None or v > best[0]: best = (v, sc, ang)
        v, sc, ang = best
        print(f'{p:9s} score {v:.2f} head scale {sc:.2f}{"" if v >= 0.75 else "  (no confident lock)"}')

if __name__ == '__main__':
    main()
