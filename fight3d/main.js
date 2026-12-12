// fight3d/main.js: entry point. Round/match flow (start/end round, tick), window.FIGHT test hook,
// fixed 60Hz loop and adaptive quality.
import * as THREE from 'three';
import { $, AUTO, qs } from './util.js?v=h3';
import { DIFF, T } from './moves.js?v=h3';
import { ac, camera, composer, renderer, resize, scene, setPR, setUseBloom, sfx, sun, useBloom } from './stage.js?v=h3';
import { OJ, fists } from './fighters.js?v=h3';
import { showBanner, updateHUD } from './hud.js?v=h3';
import { F, G, canAct, resetPositions, separate, stepFighter, startMove, knockdown } from './combat.js?v=h3';
import { think } from './cpu.js?v=h3';
import { applyPose, curPose, updateVisuals } from './anim.js?v=h3';
import { PI, drawTrails, readPlayer } from './input.js?v=h3';
import { setFighter } from './rig2d.js?v=h3';
import { START, resolve, tiles } from './roster.js?v=h3';
const CAP = qs.has('cap'); // capture mode: no rAF loop, the page calls window.capStep(ms) per video frame
const SCRIPT = qs.has('script'); // scripted capture: window.__force drives moves; AI is muted while a script is active
let scriptHold = null; // { who, kind, framesLeft, mx, mz }
window.__force = (cmd, who = 1) => {
  const f = F[who];
  if (cmd === 'idle') { f.state = 'idle'; f.st = 0; f.move = null; window.__walkBias = 0; scriptHold = { who, kind: 'idle', framesLeft: 9999, mx: 0, mz: 0 }; f.inp.atk = null; return; }
  if (cmd === 'walk') { f.state = 'idle'; f.st = 0; f.move = null; window.__walkBias = 1; scriptHold = { who, kind: 'walk', framesLeft: 9999, mx: 0.9, mz: 0.35 }; return; }
  if (cmd === 'hook' || cmd === 'upper' || cmd === 'jab' || cmd === 'kHigh' || cmd === 'kRound') {
    f.state = 'idle'; f.st = 0; f.move = null; f.blocking = false; window.__walkBias = 0;
    scriptHold = { who, kind: 'atk', framesLeft: 100, mx: 0, mz: 0 }; f.inp.mx = 0; f.inp.mz = 0; f.inp.block = false; f.inp.atk = null;
    startMove(f, cmd); return;
  }
  if (cmd === 'down') { knockdown(f, false, false); scriptHold = { who, kind: 'down', framesLeft: 220, mx: 0, mz: 0 }; return; }
  if (cmd === 'clear') { scriptHold = null; return; }
};

window.FIGHT = { G, F, THREE, camera, get fists() { return fists; }, get PI() { return PI; }, get fps() { return G.fps; } };
window.__states = () => F.map(f => f.state + ':' + f.mk + ':' + f.st).join('|');
function startMatch() {
  F.forEach(f => { f.wins = 0; f.meter = 0; f.superUsed = false; });
  G.round = 1; startRound();
  $('title').classList.add('hide'); $('end').classList.add('hide'); $('hud').classList.remove('hide');
}
function startRound() {
  resetPositions(); G.timer = AUTO ? 30 : T.roundTime; G.tf = 0; G.mode = 'intro'; G.phaseT = 0; G.winner = null;
  showBanner('ROUND ' + G.round, 80); sfx('bell');
}
function endRound(winner, why) {
  if (G.mode !== 'fight') return;
  G.mode = 'roundEnd'; G.phaseT = 0; G.winner = winner;
  if (winner >= 0) F[winner].wins++;
  showBanner(why, 150); sfx('bell');
}
function afterRound() {
  if (F[0].wins >= 2 || F[1].wins >= 2 || G.round >= 3) {
    G.mode = 'end'; G.matchesDone++;
    const youWin = F[0].wins > F[1].wins;
    $('endTxt').textContent = youWin ? 'YOU WIN' : (F[0].wins === F[1].wins ? 'DRAW' : (F[1].name.split(' ')[0] + ' WINS'));
    $('endSub').textContent = `Rounds ${F[0].wins} to ${F[1].wins}`;
    $('end').classList.remove('hide'); $('banner').classList.remove('show');
    if (AUTO) setTimeout(() => { if (G.mode === 'end') startMatch(); }, 4000);
  } else { G.round++; startRound(); }
}
document.querySelectorAll('.diff button').forEach(b => b.onclick = () => { document.querySelectorAll('.diff button').forEach(x => x.classList.remove('on')); b.classList.add('on'); G.diff = b.dataset.d; });
// ---------------- opponent select (title screen) ----------------
// Tiles come from the fighter folders (roster.js). Tapping one loads that fighter into the ring behind the menu
// and sets ?cpu= in the address bar, so the link you share opens on the same fighter.
let pick = { id: START, dir: null, name: F[1].name }, picking = null;
function markPick() {
  $('pickName').textContent = pick.name;
  document.querySelectorAll('#roster .tile').forEach(b => {
    const on = pick.dir ? b.dataset.dir === pick.dir : b.dataset.id === pick.id;
    b.classList.toggle('on', on); b.setAttribute('aria-selected', on);
  });
}
function choose(t) {
  if (t.id === pick.id) return;
  pick = { id: t.id, dir: t.dir, name: t.name }; F[1].name = t.name; markPick();
  picking = setFighter(t.id).catch(e => console.error('fighter load failed', e));
  try { const u = new URL(location.href); u.searchParams.set('cpu', t.id); history.replaceState(null, '', u); } catch (e) { }
}
resolve(START).then(w => { if (pick.id === START) { pick.dir = w.dir; pick.name = w.name; F[1].name = w.name; markPick(); } });
tiles().then(list => {
  const box = $('roster'); box.textContent = '';
  for (const t of list) {
    const b = document.createElement('button'); b.className = 'tile'; b.type = 'button'; b.dataset.id = t.id; b.dataset.dir = t.dir;
    b.setAttribute('role', 'option'); b.setAttribute('aria-label', t.rig ? t.name + ' cut-out' : t.name);
    if (t.thumb) { const im = new Image(); im.src = t.thumb; im.alt = ''; im.draggable = false; b.append(im); }
    const s = document.createElement('span'); s.textContent = t.name; b.append(s);
    if (t.rig) { const k = document.createElement('i'); k.textContent = 'CUT-OUT'; b.append(k); }
    b.onclick = () => choose(t); box.append(b);
  }
  markPick();
  const on = box.querySelector('.tile.on'); if (on) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
});
$('roster').addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { $('roster').scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
markPick();

$('go').onclick = async () => { ac(); if (picking) await picking; startMatch(); };
$('again').onclick = () => { startMatch(); };
$('newOpp').onclick = () => { // back to the select screen
  G.mode = 'title'; resetPositions(); $('end').classList.add('hide'); $('hud').classList.add('hide'); $('banner').classList.remove('show'); $('title').classList.remove('hide');
};

function tick() { // one 60Hz logic frame
  G.frames++;
  if (G.bannerT > 0 && --G.bannerT === 0) $('banner').classList.remove('show');
  if (G.mode === 'intro') { G.phaseT++; if (G.phaseT === 90) showBanner('FIGHT', 40); if (G.phaseT > 100) G.mode = 'fight'; return; }
  if (G.mode === 'roundEnd') {
    G.phaseT++; for (const f of F) if (f.state === 'ko' || f.state === 'down') f.st++;
    if (G.phaseT > 210) afterRound(); return;
  }
  if (G.mode !== 'fight') return;
  if (G.hitstop > 0) { G.hitstop--; return; }
  if (AUTO && !(scriptHold && scriptHold.who === 0)) think(F[0], F[1], 10); else if (!AUTO) readPlayer();
  if (scriptHold) {
    const f = F[scriptHold.who]; f.inp.mx = scriptHold.mx; f.inp.mz = scriptHold.mz; f.inp.block = false; f.inp.atk = null; f.inp.dodge = 0;
    if (scriptHold.kind !== 'walk' && scriptHold.kind !== 'idle') { f.inp.mx = 0; f.inp.mz = 0; }
    if (--scriptHold.framesLeft <= 0) scriptHold = null;
  } else if (!qs.has('dummy')) think(F[1], F[0], DIFF[G.diff]); else { F[1].inp.atk = null; F[1].inp.block = qs.get('dummy') === 'block'; F[1].inp.mx = F[1].inp.mz = 0; }
  if (scriptHold && scriptHold.who === 1) { /* keep player AI soft so fight continues */ if (AUTO) think(F[0], F[1], 10); }
  stepFighter(F[0], F[1]); stepFighter(F[1], F[0]); separate();
  if (++G.tf >= 60) { G.tf = 0; G.timer--; if (G.timer <= 0) { G.timer = 0; const a = F[0].hp, b = F[1].hp; endRound(a === b ? -1 : a > b ? 0 : 1, 'TIME'); } }
}

// ---------------- loop + adaptive quality ----------------
let last = performance.now(), acc = 0, fpsAcc = 0, fpsN = 0, slowStreak = 0, qLevel = useBloom ? 2 : 1;
function setQuality(q) {
  qLevel = q;
  if (q < 2) setUseBloom(false);
  if (q < 1) { setPR(1); renderer.setPixelRatio(1); renderer.shadowMap.enabled = false; sun.castShadow = false; scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); }
  resize();
}
function frame(now) {
  if (!CAP) requestAnimationFrame(frame);
  let dt = Math.min(0.1, (now - last) / 1000); last = now;
  fpsAcc += dt; fpsN++;
  if (fpsAcc >= 1) { G.fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0;
    if (G.mode !== 'title' && !CAP) { if (G.fps < 42) slowStreak++; else slowStreak = 0; if (slowStreak >= 2 && qLevel > 0) { setQuality(qLevel - 1); slowStreak = 0; } } }
  const speed = qs.has('speed') ? +qs.get('speed') : AUTO ? 3 : 1;
  acc += dt * speed; let n = 0;
  while (acc >= 1 / 60 && n < 12) { tick(); acc -= 1 / 60; n++; }
  if (G.mode === 'title') { const a = 0.37 + Math.sin(now / 5000) * 0.6; F[0].x = Math.sin(a) * 2.6; F[0].z = Math.cos(a) * 2.6; F[1].x = 0; F[1].z = 0; } else if (0) { F[0].x = Math.sin(now / 4000) * 2.4; F[0].z = Math.cos(now / 4000) * 2.4; F[1].x = 0; F[1].z = 0; }
  updateVisuals(dt); drawTrails();
  if (G.mode !== 'title') updateHUD();
  if (useBloom && composer) composer.render(dt); else renderer.render(scene, camera);
}
resize();
applyPose(OJ, curPose);
if (AUTO) { startMatch(); }
if (!CAP) requestAnimationFrame(frame); else { let capNow = 0; last = 0; window.capStep = ms => { capNow += ms; frame(capNow); }; }


export { endRound, last };
