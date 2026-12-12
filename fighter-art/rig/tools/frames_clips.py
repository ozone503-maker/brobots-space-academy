#!/usr/bin/env python3
"""Write the frames-mode clip table into <dir>/skin.json.

usage: frames_clips.py SKIN_DIR FIGHTER [--kick-is-right]
Clips map to [frame, start sec, opts]. Right-side moves use the real _r frames when the set
has them (jab_r, hook_r, upper_r, kick_r); anything without its own frame is mirrored
(flip) from the left one. Muse sets: kick = left leg, rkick = right leg. Jeff's first set
drew the front kick with his right leg, so --kick-is-right swaps the front-kick sides.
"""
import sys, json, os

def clips(have, kick_is_right=False):
    def own(base, r):  # the right-side frame, or the mirrored left one
        return [r, {}] if r in have else [base, {'flip': True}]
    def E(fr, t, o=None):
        return [fr, t, o] if o else [fr, t]
    C = {}
    C['idle'] = [E('stance', 0)]
    C['walk'] = [E('walk', 0), E('stance', 0.225), E('walk2', 0.45), E('stance', 0.675)]
    C['block'] = [E('block', 0)]
    C['hit'] = [E('hit', 0)]
    # punches: guard, strike (held through the active frames), recovery to guard
    for side in 'LR':
        for mv, base, t_hit, t_back in [('jab', 'jab', 0.07, 0.42), ('hook', 'hook', 0.14, 0.6), ('upper', 'upper', 0.16, 0.66)]:
            fr, o = (base, {}) if side == 'L' else own(base, base + '_r')
            C[f'{mv}_{side}'] = [E('stance', 0), E(fr, t_hit, o), E('stance', t_back)]
    # front kick: guard, knee chamber, kick, chamber, guard
    fk = {'L': ('kick', {}), 'R': tuple(own('kick', 'kick_r'))}
    ch = {'L': {}, 'R': {'flip': True}}
    for side in 'LR':
        kf, ko = fk[side]
        C[f'kick_front_{side}'] = [E('stance', 0), E('chamber', 0.06, ch[side]), E(kf, 0.2, ko), E('chamber', 0.5, ch[side]), E('stance', 0.68)]
    if kick_is_right:
        C['kick_front_L'], C['kick_front_R'] = C['kick_front_R'], C['kick_front_L']
    # round kick: drawn with the right leg; left side is mirrored
    for side, o in [('R', {}), ('L', {'flip': True})]:
        C[f'kick_round_{side}'] = [E('stance', 0), E('rchamber', 0.08, o), E('rkick', 0.22, o), E('rchamber', 0.55, o), E('stance', 0.75)]
    # dodge: one drawn lean, mirrored for the other way
    C['dodge_L'] = [E('dodge', 0), E('stance', 0.8)]
    C['dodge_R'] = [E('dodge', 0, {'flip': True}), E('stance', 0.8)]
    C['fall'] = [E('hit', 0), E('midfall', 0.22), E('down', 0.46)]
    C['getup'] = [E('down', 0), E('midfall', 0.22), E('getup', 0.4), E('block', 0.66), E('stance', 0.86)]
    return C

if __name__ == '__main__':
    d, fighter = sys.argv[1], sys.argv[2]
    p = os.path.join(d, 'skin.json'); j = json.load(open(p))
    have = set(j['frames'])
    scale = float(sys.argv[sys.argv.index('--scale') + 1]) if '--scale' in sys.argv else 1.0  # Tank 1.17 (7 ft)
    j.update({'fighter': fighter, 'mode': 'frames', 'artSize': [534, 1265], 'groundY': 1231, 'scale': scale, 'store': 0.62})
    j['about'] = (f'{fighter} drawn pose frames from Muse (sheets/{fighter}-frames in brobots-fighter), cut by tools/cut_muse_frames.py: '
                  'chroma keyed, scaled per frame by head size to 6 ft at the skull, feet on the ground line. '
                  'Clips map to [frame, start sec, opts]; right-side punches and the front kick use their own _r frames.') if fighter != 'jeff' else j.get('about', '')
    j['clips'] = clips(have, '--kick-is-right' in sys.argv)
    order = ['fighter', 'mode', 'about', 'artSize', 'groundY', 'scale', 'store', 'frames', 'clips']
    json.dump({k: j[k] for k in order if k in j}, open(p, 'w'), indent=1)
    print(p, len(j['frames']), 'frames', len(j['clips']), 'clips')
