// fight3d/cpu.js: the CPU's AI (think). It fights on a readable rhythm: it holds punching distance,
// winds up visibly before it swings (see TELL in combat.js), punishes whiffs, and blocks a move you repeat.
// Difficulty = reaction delay and how often it attacks.
import { clamp, rnd } from './util.js?v=h4';
import { G, canAct, dist } from './combat.js?v=h4';

const FIGHT_D = 1.05; // metres between fighters: real punching distance
const RHYTHM = { easy: 115, normal: 80, hard: 55 }; // frames between CPU attacks
const READ = { easy: 2, normal: 1, hard: 1 };       // repeats of the same move before it blocks it
function snapshot(f) { return { state: f.state, st: f.st, s: f.move ? f.move.s : 0, mk: f.mk, whiffed: f.whiffed, a: f.move ? f.move.a : 0 }; }
function think(me, foe, delay) {
  const ai = me.ai, inp = me.inp, diff = G.diff || 'normal';
  ai.hist.push(snapshot(foe)); if (ai.hist.length > 60) ai.hist.shift();
  const seen = ai.hist[Math.max(0, ai.hist.length - 1 - delay)];
  inp.mx = 0; inp.mz = 0; inp.block = false; inp.spd = 1;
  if (!canAct(me) && me.state !== 'atk') { ai.plan = []; return; }
  const d = dist();
  // continue combo
  if (me.state === 'atk') { if (ai.plan.length && me.st >= me.move.s + me.move.a + me.move.r - 1) inp.atk = ai.plan.shift(); return; }
  if (foe.state === 'down' || foe.state === 'ko') { inp.mz = d > 2 ? 0.4 : -0.5; return; }
  // defense: a move you just used again is read and blocked (kicks dodged on hard); anything fresh lands
  if (foe.state === 'atk' && foe.st <= foe.move.s && d < 2.2 && (ai.rep || 0) >= READ[diff]) {
    if (diff === 'hard' && foe.mk && foe.mk[0] === 'k' && foe.mk !== 'kSweep') { if (ai.dodged !== foe.seq) { ai.dodged = foe.seq; inp.dodge = foe.seq % 2 ? -1 : 1; } return; }
    inp.block = true; return;
  }
  // punish whiffs once it notices them (reaction delay)
  if (seen.state === 'atk' && seen.whiffed && seen.st > seen.s + seen.a && d < 1.7) { inp.atk = 'hook'; ai.atkT = RHYTHM[diff]; return; }
  if (foe.state === 'stagger' && d < 1.7) { inp.atk = me.meter >= 100 && !me.superUsed ? 'super' : 'hook'; ai.atkT = RHYTHM[diff]; return; }
  // hold punching distance, drift slowly around you
  if (--ai.t <= 0) { ai.t = 120 + rnd() * 80; ai.strafe = ai.strafe === 0 ? (rnd() < 0.5 ? -1 : 1) : 0; }
  inp.mx = (ai.strafe || 0) * 0.35;
  inp.mz = clamp((d - FIGHT_D) * 2.5, -1, 1);
  // attack on a steady beat when in range
  ai.atkT = (ai.atkT ?? 60) - 1;
  if (d < 1.6 && ai.atkT <= 0 && foe.state !== 'atk') {
    const combos = [['jab'], ['jab', 'jab'], ['jab', 'hook'], ['hook'], ['upper'], ['jab', 'upper'], ['kHigh'], ['kRound'], ['jab', 'kRound']];
    ai.plan = combos[(rnd() * combos.length) | 0].slice();
    if (me.meter >= 100 && !me.superUsed) ai.plan = ['super'];
    ai.atkT = RHYTHM[diff] + ((rnd() * 20) | 0);
    inp.atk = ai.plan.shift();
  }
}

export { think };
