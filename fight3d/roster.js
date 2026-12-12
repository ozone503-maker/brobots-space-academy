// fight3d/roster.js: who you can fight. The roster comes from the fighter folders (fighter-art/rig/roster.json,
// rebuilt by fight3d/tools/build_roster.py). ?cpu=<id> picks one; old ids keep their folders.
import { qs } from './util.js?v=h3';

const RIG = 'fighter-art/rig/';
const DEFAULT = 'gavin';
// existing ?cpu= ids that point at a specific folder (old cut-outs, Gavin's drawn frames)
const DIR = { gavin: 'gavin', jeff: 'jeff_frames', jeffrig: 'jeff', ozone: 'ozone_frames', ozonerig: 'ozone', ryan: 'ryan_frames', ryanrig: 'ryan', gavin2: 'gavin_frames', rich: 'rich_frames', erv: 'erv_frames', buffbro: 'buffbro_frames', ipo: 'ipo_frames', iporig: 'ipo', tank: 'tank_frames', tankrig: 'tank' };
const NAMES = { gavin: 'GAVIN DAWSON', ipo: 'IPO', tank: 'TANK', ozone: 'OZONE', ryan: 'RYAN', jeff: 'JEFF', jeffrig: 'JEFF', ozonerig: 'OZONE', ryanrig: 'RYAN', gavin2: 'GAVIN DAWSON', rich: 'RICH', erv: 'ERV', buffbro: 'BUFF BRO BOT', iporig: 'IPO', tankrig: 'TANK', jay: 'JAY', monkey: 'MONKEY JOCKEY', nonna: 'NONNA', shockbot: 'SHOCKBOT' };

const clean = s => String(s || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
const START = clean(qs.get('cpu')) || DEFAULT;
const nameOf = (id, entry) => NAMES[id] || (entry && entry.name) || id.replace(/_frames$/, '').replace(/_/g, ' ').toUpperCase();

let rosterP = null;
function loadRoster() {
  if (!rosterP) rosterP = fetch(RIG + 'roster.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : { skins: [] }).then(d => d.skins || []).catch(() => []);
  return rosterP;
}
// folder for an id: the fixed table first, then <id>_frames, then <id>
function dirFor(id, skins) {
  if (DIR[id]) return DIR[id];
  const has = d => skins.some(s => s.dir === d);
  if (has(id + '_frames')) return id + '_frames';
  if (has(id)) return id;
  if (/rig$/.test(id) && has(id.slice(0, -3))) return id.slice(0, -3); // <fighter>rig = the cut-out folder
  return null;
}
// resolve an id to { id, dir, name }; unknown ids fall back to the default fighter like before
async function resolve(id) {
  const skins = await loadRoster();
  let dir = dirFor(id, skins);
  if (!dir) { // not in roster.json (new folder, file not rebuilt yet): try the folders directly
    for (const d of [id + '_frames', id]) if (await fetch(RIG + d + '/skin.json', { method: 'HEAD' }).then(r => r.ok).catch(() => false)) { dir = d; break; }
  }
  if (!dir) { id = DEFAULT; dir = dirFor(DEFAULT, skins) || DEFAULT; }
  return { id, dir, name: nameOf(id, skins.find(s => s.dir === dir)) };
}
// one tile per fighter folder (drawn frames and cut-out rigs both), default first, then by fighter
const byDir = Object.fromEntries(Object.entries(DIR).map(([id, d]) => [d, id]));
function idFor(s, skins) {
  if (byDir[s.dir]) return byDir[s.dir];
  const f = clean(s.fighter || s.dir.replace(/_frames$/, ''));
  if (s.mode === 'frames') return f;
  return skins.some(o => o !== s && clean(o.fighter) === f) ? f + 'rig' : f;
}
async function tiles() {
  const skins = await loadRoster();
  const out = skins.map(s => {
    const id = idFor(s, skins);
    return { id, dir: s.dir, fighter: clean(s.fighter || id), rig: s.mode !== 'frames', name: nameOf(id, s), thumb: s.thumb ? RIG + s.dir + '/' + s.thumb : null };
  });
  const def = dirFor(DEFAULT, skins);
  out.sort((a, b) => (b.dir === def) - (a.dir === def) || a.fighter.localeCompare(b.fighter) || a.rig - b.rig);
  return out;
}

export { RIG, DEFAULT, START, nameOf, resolve, tiles };
