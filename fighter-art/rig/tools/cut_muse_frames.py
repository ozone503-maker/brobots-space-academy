#!/usr/bin/env python3
"""Cut Muse's pose frames (solid #00FF00) into a frames-mode skin.

usage: cut_muse_frames.py NAME SRC_DIR OUT_DIR [--debug DEBUG.png]

Key: green dominance (g - max(r, b)) -> alpha, flood from the border, solid interior
(harden_part_alpha), real arm-to-body gaps reopened, green spill pulled out of the edge.
Scale: the stance frame sets the fighter to 6 ft at the skull (HAT_PX of hat/bun above the
skull is not counted; stance knees are bent so the stance skull sits at 96% of 6 ft).
Every other frame is scaled by matching the stance head (multi-scale, multi-angle template
match), which also removes Muse's per-frame size drift (Muse fit each frame's bounding box).
Anchor: ground = lowest opaque pixel; x = head center (standing) or body center (floor).
Frames are stored at K=0.62 of art px, like jeff_frames.
"""
import sys, os, json, argparse
import numpy as np, cv2
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
from harden_part_alpha import harden

ART_H, K, STANCE_FRAC = 1209.0, 0.62, 0.96
MIN_SCORE = 0.7
LEFT_ROOM, RIGHT_ROOM = 585.0, 585.0   # art px each side of the anchor inside the rig canvas (597 minus margin)
NAMES = ['stance', 'walk', 'walk2', 'jab', 'hook', 'upper', 'chamber', 'kick', 'rchamber', 'rkick', 'block',
         'dodge', 'hit', 'midfall', 'down', 'getup', 'jab_r', 'hook_r', 'upper_r', 'kick_r']
FLOOR = {'midfall', 'down'}             # anchor x on the body center
# per fighter: hat/bun/hair px above the skull in stance.png; spill = 'all' or 'edge' (olive clothes keep their green)
CFG = {
    'ryan': {'hat': 10}, 'ozone': {'hat': 52},
    'rich': {'hat': 12, 'prerot': {'down': 90}, 'noface': ('down',)},   # down is shot from above: turn it so he lies head-left
    'erv': {'hat': 0, 'noface': ('down',), 'kfix': {'hit': 1.17}},  # shirt faces the camera in hit, reads ~17% big
    'buffbro': {'hat': 0}, 'gavin': {'hat': 30, 'spill': 'edge', 'noface': ('down',), 'down_len': True},
    'jeff': {'hat': 0},
    # round 2 (hat = px of hat/hair above the skull in stance.png, estimated by eye)
    'ipo': {'hat': 30, 'noface': ('down',), 'down_len': True,   # Dec 12: walk/jab/uppercuts/getup recut with --sil, head-matched
            'silfix': {'walk': 1.14, 'walk2': 1.12, 'jab': 1.16, 'upper': 1.14, 'upper_r': 1.14}},
    'tank': {'hat': 45, 'noface': ('down',), 'down_len': True},
    'jay': {'hat': 5, 'noface': ('down',), 'down_len': True},
    'monkey': {'hat': 0, 'noface': ('down', 'hook_r', 'hit')},
    'nonna': {'hat': 35, 'noface': ('down',), 'down_len': True},
    # round 3 (Dec 12, cut with --sil: no face model in that environment)
    # their down is shot from the feet end, looking down the body: turn it so they lie head-left like Maxwell.
    # kfix: per-frame head size against the stance head (tools/check_head_scale.py), applied where
    # the match is confident (score >= 0.75) and the frame was off by 6% or more
    '4waze': {'hat': 0, 'prerot': {'down': 90}, 'taper': {'down': .6}, 'down_len': True, 'kfix': {'getup': .92}},
    'dia': {'hat': 0, 'prerot': {'down': 90}, 'taper': {'down': .6}, 'down_len': True, 'kfix': {'getup': 1.08, 'upper_r': 1.10}},
    'dirtyblakk': {'hat': 0, 'prerot': {'down': 90}, 'taper': {'down': .6}, 'down_len': True, 'kfix': {'jab': 1.14, 'upper': .94}},
    'mantis': {'hat': 0, 'prerot': {'down': 90}, 'taper': {'down': .6}, 'down_len': True},
    'maxwell': {'hat': 30, 'down_len': True, 'kfix': {'jab': 1.16, 'hook': 1.08, 'upper': 1.14, 'jab_r': 1.18, 'upper_r': 1.14}},
    'pilot': {'hat': 0, 'prerot': {'down': 90}, 'taper': {'down': .6}, 'down_len': True, 'kfix': {'hook': .94, 'upper': .84, 'getup': .92}},
    'vidu': {'hat': 0, 'prerot': {'down': 90}, 'taper': {'down': .6}, 'down_len': True, 'kfix': {'chamber': .92, 'getup': .92, 'upper_r': 1.12}},
    'shockbot': {'hat': 40, 'noface': ('down',), 'down_len': True, 'kfix': {'midfall': 1.4}},  # midfall has no face: sized by silhouette height (0.84 of stance)
}

def key(a, spill='all'):
    af = a.astype(np.float32)
    r, g, b = af[..., 0], af[..., 1], af[..., 2]
    gd = g - np.maximum(r, b)
    alpha = 1 - np.clip((gd - 40) / 90.0, 0, 1)
    # largest blobs only
    m = (alpha > 0.5).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
    if n > 1:
        big = st[1:, 4].max(); keep = np.zeros(m.shape, bool)
        for i in range(1, n):
            if st[i, 4] > big * 0.01: keep |= lab == i
        alpha *= cv2.dilate(keep.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    # despill: pull green down to max(r, b) where it sticks out
    out = af.copy()
    lim = np.maximum(r, b)
    sp = g > lim
    if spill == 'edge':
        solid = cv2.erode((alpha > 0.98).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
        sp &= ~solid
    out[..., 1] = np.where(sp, lim + (g - lim) * 0.15, g)
    # un-blend pure green from soft edge pixels
    a3 = alpha[..., None]
    bg = np.array([0, 255, 0], np.float32)
    edge = (alpha > 0.02) & (alpha < 0.98)
    unb = (af - (1 - a3) * bg) / np.maximum(a3, 0.02)
    out[edge] = np.clip(unb[edge], 0, 255)
    out[edge, 1] = np.minimum(out[edge, 1], np.maximum(out[edge, 0], out[edge, 2]))
    rgba = np.dstack([np.clip(out, 0, 255), alpha * 255]).astype(np.uint8)
    hard = harden(rgba, edge_px=1.5)
    empty = (alpha < 0.04).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(empty, 4)
    for i in range(1, n):
        if st[i, 4] > 600: hard[lab == i, 3] = 0
    return hard

YUNET = os.environ.get('YUNET', '/workspace/muse_wired/models/yunet.onnx')  # opencv_zoo face_detection_yunet_2023mar.onnx
_det = None
def face_size(a):
    """YuNet face box height (yaw-tolerant) + center, trying a few rotations. a = RGB uint8."""
    global _det
    if _det is None: _det = cv2.FaceDetectorYN.create(YUNET, '', (320, 320), 0.5, 0.3, 5000)
    bgr = np.ascontiguousarray(a[..., ::-1]); H, W = bgr.shape[:2]; best = None
    for ang in [0, -90, 90, -30, 30]:
        if ang in (90, -90):
            im = np.ascontiguousarray(np.rot90(bgr, 1 if ang == 90 else 3))
        elif ang:
            M = cv2.getRotationMatrix2D((W / 2, H / 2), ang, 1); im = cv2.warpAffine(bgr, M, (W, H), borderValue=(0, 255, 0))
        else: im = bgr
        h, w = im.shape[:2]; _det.setInputSize((w, h)); _, f = _det.detect(im)
        if f is None: continue
        for r in f:
            if best is None or r[14] > best[0]:
                cx, cy = r[0] + r[2] / 2, r[1] + r[3] / 2
                if ang == 90: cx, cy = W - 1 - cy, cx       # undo rot90 (counterclockwise)
                elif ang == -90: cx, cy = cy, H - 1 - cx
                elif ang:
                    Mi = cv2.invertAffineTransform(cv2.getRotationMatrix2D((W / 2, H / 2), ang, 1)); cx, cy = Mi @ np.array([cx, cy, 1.0])
                best = (float(r[14]), float(r[3]), float(cx), float(cy), ang)
        if best and best[0] > 0.85: break
    return best  # (score, size, cx, cy, ang)

def glasses_size(a, al):
    """Erv: the black sunglasses blob in the top half of the silhouette. sqrt(area), center."""
    hsv = cv2.cvtColor(a, cv2.COLOR_RGB2HSV)
    m = ((hsv[..., 2] < 45) & al).astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    ys = np.nonzero(al.any(1))[0]; top, bot = ys.min(), ys.max()
    n, lab, st, cen = cv2.connectedComponentsWithStats(m, 8)
    best = None
    for i in range(1, n):
        x, y, w, h, ar = st[i]
        # sunglasses: wide dark blob in the upper part of the body
        if ar < 400 or w < 1.6 * h or cen[i][1] > top + 0.45 * (bot - top): continue
        if best is None or ar > st[best, 4]: best = i
    if best is None: return None
    return (1.0, float(st[best, 2]), float(cen[best][0]), float(cen[best][1]), 0)  # glasses width

def shirt_size(a, al):
    """Erv: no human face and the sunglasses merge with shadows, so measure the white tank top:
    sqrt(area) for size, its top center as the body reference point."""
    hsv = cv2.cvtColor(a, cv2.COLOR_RGB2HSV)
    m = ((hsv[..., 2] > 170) & (hsv[..., 1] < 45) & al).astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    n, lab, st, cen = cv2.connectedComponentsWithStats(m, 8)
    if n < 2: return None
    i = 1 + int(np.argmax(st[1:, 4]))
    return (1.0, float(np.sqrt(st[i, 4])), float(cen[i][0]), float(st[i, 1]), 0)

def eyes_size(a, al):
    """Tank: the two glowing yellow eyes. size = distance between them, center = midpoint."""
    hsv = cv2.cvtColor(a, cv2.COLOR_RGB2HSV)
    m = ((hsv[..., 0] > 18) & (hsv[..., 0] < 36) & (hsv[..., 1] > 140) & (hsv[..., 2] > 190) & al).astype(np.uint8)
    n, lab, st, cen = cv2.connectedComponentsWithStats(m, 8)
    blobs = sorted([i for i in range(1, n) if st[i, 4] >= 40], key=lambda i: -st[i, 4])[:4]
    best = None
    for x in blobs:
        for y in blobs:
            if x >= y: continue
            d = np.hypot(*(cen[x] - cen[y])); dy = abs(cen[x][1] - cen[y][1])
            r = st[x, 4] / st[y, 4]
            if 25 < d < 140 and dy < 0.35 * d and 0.4 < r < 2.5:
                sc = st[x, 4] + st[y, 4]
                if best is None or sc > best[0]: best = (sc, d, (cen[x] + cen[y]) / 2)
    if best is None: return None
    return (1.0, float(best[1]), float(best[2][0]), float(best[2][1]), 0)

def core_size(a, al):
    """Nonna: the glowing red chest core, sqrt(area); center = blob center (y = blob top)."""
    hsv = cv2.cvtColor(a, cv2.COLOR_RGB2HSV)
    m = (((hsv[..., 0] < 8) | (hsv[..., 0] > 170)) & (hsv[..., 1] > 150) & (hsv[..., 2] > 130) & al).astype(np.uint8)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    n, lab, st, cen = cv2.connectedComponentsWithStats(m, 8)
    if n < 2: return None
    i = 1 + int(np.argmax(st[1:, 4]))
    if st[i, 4] < 1500: return None
    return (1.0, float(np.sqrt(st[i, 4])), float(cen[i][0]), float(st[i, 1]), 0)

MEASURE = {'erv': shirt_size, 'tank': eyes_size, 'nonna': core_size}
def measure(name_f, a, al):
    return MEASURE.get(name_f, lambda a, al: face_size(a))(a, al)

# head-to-ground height vs stance, allowed range per pose (face size is noisy when a fist covers
# the face or the head turns; the face center is reliable, so the height is clamped to what the pose allows)
RANGE = {'walk': (.95, 1.04), 'walk2': (.95, 1.04), 'jab': (.93, 1.04), 'jab_r': (.93, 1.04), 'hook': (.92, 1.04),
         'hook_r': (.92, 1.04), 'upper': (.85, 1.03), 'upper_r': (.85, 1.03), 'chamber': (.97, 1.08), 'kick': (.97, 1.08),
         'kick_r': (.97, 1.08), 'rchamber': (.97, 1.08), 'rkick': (.85, 1.05), 'block': (.93, 1.03), 'dodge': (.80, 1.0),
         'hit': (.85, 1.03), 'midfall': (.50, .95), 'getup': (.45, .85)}

# --sil (no face model at hand): scale each pose from its silhouette against stance, the geometric mean of
# two guesses: height share (SIL) and area share (AREA, area grows with k^2). Both are medians over the 12
# frames fighters cut with faces whose source frames are in brobots-fighter (Dec 12). Typical error vs the
# face cut: ~2% standing poses, ~5% dodge/hit, ~7% midfall/getup. Down is sized by body length (down_len).
SIL = {'walk': .99, 'walk2': 1.006, 'jab': .983, 'hook': .962, 'upper': .911, 'chamber': 1.012, 'kick': 1.027,
       'rchamber': 1.051, 'rkick': 1.046, 'block': 1.033, 'dodge': .885, 'hit': .922, 'midfall': .813, 'getup': .677,
       'jab_r': .953, 'hook_r': .964, 'upper_r': .933, 'kick_r': 1.015, 'down': .312}
AREA = {'walk': .955, 'walk2': .967, 'jab': .999, 'hook': 1.062, 'upper': 1.043, 'chamber': .905, 'kick': 1.009,
        'rchamber': 1.018, 'rkick': 1.073, 'block': 1.064, 'dodge': 1.048, 'hit': .979, 'midfall': .867, 'getup': .787,
        'jab_r': .976, 'hook_r': 1.007, 'upper_r': 1.058, 'kick_r': .975}

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('name'); ap.add_argument('src'); ap.add_argument('out')
    ap.add_argument('--only', default=''); ap.add_argument('--debug', default=''); ap.add_argument('--sil', action='store_true')
    ap.add_argument('--min', type=float, default=MIN_SCORE)
    A = ap.parse_args()
    cfg = CFG.get(A.name, {'hat': 0})
    os.makedirs(A.out, exist_ok=True)
    names = [n for n in (A.only.split(',') if A.only else NAMES)]
    if 'stance' not in names: names = ['stance'] + names
    F = {}
    for name in names:
        p = os.path.join(A.src, name + '.png')
        if not os.path.exists(p): print('missing', name); continue
        a = np.array(Image.open(p).convert('RGB'))
        rot = cfg.get('prerot', {}).get(name, 0)
        if rot: a = np.ascontiguousarray(np.rot90(a, rot // 90))
        tap = cfg.get('taper', {}).get(name)
        if tap:  # shot looking down the body from the feet: shrink the near (right, feet) end so the boots aren't giant
            g = a.astype(int); m = (g[..., 1] - np.maximum(g[..., 0], g[..., 2])) < 60
            ys_, xs_ = np.nonzero(m); x0, x1, y0, y1 = xs_.min(), xs_.max(), ys_.min(), ys_.max(); cy = (y0 + y1) / 2
            src = np.float32([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])
            dst = np.float32([[x0, y0], [x1, cy - (cy - y0) * tap], [x1, cy + (y1 - cy) * tap], [x0, y1]])
            a = cv2.warpPerspective(a, cv2.getPerspectiveTransform(src, dst), (a.shape[1], a.shape[0]), flags=cv2.INTER_AREA, borderValue=(0, 255, 0))
        rgba = key(a, cfg.get('spill', 'all'))
        al = rgba[..., 3] > 128
        ys, xs = np.nonzero(al)
        res = None if A.sil else measure(A.name, a, al)
        if res and (res[0] < A.min or name in cfg.get('noface', ())): res = None
        F[name] = dict(rgba=rgba, ys=ys, xs=xs, res=res, gy=ys.max())
    st = F['stance']; ref = st['res']
    s_stance = STANCE_FRAC * ART_H / (st['gy'] - st['ys'].min() - cfg['hat'])
    K_ = {}
    if A.sil:
        sh, sa = st['gy'] - st['ys'].min(), len(st['ys'])
        for name, f in F.items():
            kh = (f['gy'] - f['ys'].min()) / (SIL.get(name, 1.0) * sh)
            if name in AREA:
                ka = np.sqrt(len(f['ys']) / (AREA[name] * sa)); K_[name] = (np.sqrt(kh * ka), f'height {kh:.3f} area {ka:.3f}')
            else: K_[name] = (kh, 'silhouette height')
        F_iter = []
    else:
        h0 = (st['gy'] - ref[3]) * s_stance
        F_iter = F.items()
    for name, f in F_iter:
        r = f['res']
        if name == 'stance': K_[name] = (1.0, 'stance'); continue
        if r is None or not (0.55 < r[1] / ref[1] < 1.8): K_[name] = (None, 'no head'); continue
        k = r[1] / ref[1]; note = f'face {r[0]:.2f}'
        if name in RANGE:
            lo, hi = RANGE[name]; h = (f['gy'] - r[3]) * s_stance / k; q = h / h0
            if q < lo or q > hi:
                qc = min(max(q, lo), hi); k = (f['gy'] - r[3]) * s_stance / (qc * h0); note += f' clamped {q:.2f}->{qc:.2f}'
        K_[name] = (k, note)
    stand = [v[0] for n, v in K_.items() if v[0] and n not in ('midfall', 'down', 'getup')]
    kmed = float(np.median(stand)) if stand else 1.0
    if A.sil: h0 = (st['gy'] - st['ys'].min()) * s_stance
    meta, dbg = {}, []
    for name, f in F.items():
        k, note = K_[name]
        if k is None: k, note = kmed, f'no head: median standing scale {kmed:.3f}'
        if name == 'down' and cfg.get('down_len'):  # lying body length = standing height (6 ft = ART_H art px)
            k = (f['xs'].max() - f['xs'].min()) * s_stance / ART_H; note = f'lying length -> {ART_H:.0f} art px'
        k *= cfg.get('kfix', {}).get(name, 1.0)
        if A.sil: k *= cfg.get('silfix', {}).get(name, 1.0)  # head-matched fixes for frames recut with --sil
        rgba, ys, xs, r = f['rgba'], f['ys'], f['xs'], f['res']
        s_art = s_stance / k
        anc_y = f['gy']
        anc_x = (xs.max() + xs.min()) / 2 if (name in FLOOR or r is None) else r[2]
        left = (anc_x - xs.min()) * s_art; right = (xs.max() - anc_x) * s_art
        if left > LEFT_ROOM: anc_x -= (left - LEFT_ROOM) / s_art
        if right > RIGHT_ROOM: anc_x += (right - RIGHT_ROOM) / s_art
        s = s_art * K
        y0, y1, x0c, x1c = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        pd = 4; oy, ox = max(0, y0 - pd), max(0, x0c - pd)
        crop = rgba[oy:y1 + pd, ox:x1c + pd]
        W, H = max(1, round(crop.shape[1] * s)), max(1, round(crop.shape[0] * s))
        c = crop.astype(np.float32); c[..., :3] *= c[..., 3:4] / 255
        rr = cv2.resize(c, (W, H), interpolation=cv2.INTER_AREA)
        rr[..., :3] /= np.maximum(rr[..., 3:4], 1) / 255
        rr = np.clip(rr, 0, 255).astype(np.uint8)
        Image.fromarray(rr, 'RGBA').save(os.path.join(A.out, name + '.webp'), 'WEBP', quality=84, method=6, alpha_quality=90)
        meta[name] = {'src': name + '.webp', 'w': W, 'h': H, 'ax': round((anc_x - ox) * s, 1), 'ay': round((anc_y - oy) * s, 1)}
        hg = (anc_y - r[3]) * s_art if r else float('nan')
        print(f'{name:8s} k={k:.3f} head->ground {hg:5.0f} art ({hg / h0:.2f} of stance)  {note}')
        if A.debug:
            vis = rgba.copy(); vis[rgba[..., 3] < 128] = (60, 64, 72, 255)
            if r: cv2.circle(vis, (int(r[2]), int(r[3])), int(ref[1] * k / 2), (255, 0, 255, 255), 6)
            dbg.append((name, vis[..., :3], f'{k:.2f}'))
    skin_path = os.path.join(A.out, 'skin.json')
    old = json.load(open(skin_path)) if os.path.exists(skin_path) else {}
    old['frames'] = {**old.get('frames', {}), **meta}
    json.dump(old, open(skin_path, 'w'), indent=1)
    if A.debug and dbg:
        th = 300; tiles = []
        for name, v, sc in dbg:
            h, w = v.shape[:2]; t = cv2.resize(v, (int(w * th / h), th))
            cv2.putText(t, f'{name} {sc}', (4, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 0), 2)
            tiles.append(t)
        rows, row, wsum = [], [], 0
        for t in tiles:
            if wsum + t.shape[1] > 1800: rows.append(row); row, wsum = [], 0
            row.append(t); wsum += t.shape[1]
        rows.append(row)
        Wd = max(sum(t.shape[1] for t in r) for r in rows)
        sheet = np.zeros((th * len(rows), Wd, 3), np.uint8)
        for i, r in enumerate(rows):
            x = 0
            for t in r: sheet[i * th:(i + 1) * th, x:x + t.shape[1]] = t; x += t.shape[1]
        Image.fromarray(sheet).save(A.debug)

if __name__ == '__main__':
    main()
