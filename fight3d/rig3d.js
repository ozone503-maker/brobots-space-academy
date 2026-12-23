// fight3d/rig3d.js: 3D rigged SkinnedMesh fighter (?cpu=ryan3d) driven by anim.js combat poses.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { D2R, clamp, ease, qs } from './util.js?v=h3';
import { FLOOR, scene } from './stage.js?v=h3';

const CPU = (qs.get('cpu') || 'gavin').toLowerCase();
const RIG3D_ON = CPU === 'ryan3d';
const HUMAN_M = 1.83;

const root = new THREE.Group();
root.visible = false;
scene.add(root);

const shadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.55, 36),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false })
);
shadow.rotation.x = -Math.PI / 2;
shadow.visible = false;
scene.add(shadow);

// T-pose arm bind axes (+X left, -X right) -> OJ rest arm axis (-Y)
const Q_DOWN_L = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
const Q_DOWN_L_INV = Q_DOWN_L.clone().invert();
const Q_DOWN_R = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
const Q_DOWN_R_INV = Q_DOWN_R.clone().invert();
const _e = new THREE.Euler(0, 0, 0, 'XYZ');
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

let B = null, hipsRestY = 0.88, ready = false;

if (RIG3D_ON) {
  new GLTFLoader().load('fighter-art/ryan3d/ryan.glb?v=1', (gltf) => {
    const model = gltf.scene;
    const bones = {};
    model.traverse((o) => {
      if (o.isBone) bones[o.name] = o;
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
        const m = o.material;
        if (m) {
          m.metalness = 0.0;
          m.roughness = 0.8;
          if (m.map) {
            m.map.colorSpace = THREE.SRGBColorSpace;
            m.emissiveMap = m.map;
            m.emissive = new THREE.Color(0xffffff);
            m.emissiveIntensity = 0.16; // gentle fill so dark angles stay readable in ring lighting
          }
          m.needsUpdate = true;
        }
      }
    });
    B = bones;
    if (B.Hips) hipsRestY = B.Hips.position.y;
    root.add(model);
    root.visible = true;
    shadow.visible = true;
    ready = true;
    window.__rigReady = true;
    window.__fighter = 'ryan3d';
    window.__rigHeightPx = () => {
      const c = window.__cam;
      if (!c) return 0;
      const a = new THREE.Vector3(0, 0, 0), b = new THREE.Vector3(0, HUMAN_M, 0);
      root.localToWorld(a); root.localToWorld(b);
      a.project(c); b.project(c);
      return (b.y - a.y) / 2 * innerHeight * devicePixelRatio;
    };
  }, undefined, (err) => console.error('rig3d load failed', err));
}

function setEuler(bone, deg, dx = 0, dy = 0, dz = 0) {
  if (!bone) return;
  bone.rotation.set(deg[0] * D2R + dx, deg[1] * D2R + dy, deg[2] * D2R + dz);
}

function setArm(bone, deg, qDown, dx = 0) {
  if (!bone) return;
  _e.set(deg[0] * D2R + dx, deg[1] * D2R, deg[2] * D2R, 'XYZ');
  _q.setFromEuler(_e);
  bone.quaternion.copy(_q).multiply(qDown);
}

function setElbow(bone, deg, qDown, qDownInv) {
  if (!bone) return;
  _e.set(deg[0] * D2R, deg[1] * D2R, deg[2] * D2R, 'XYZ');
  _q.setFromEuler(_e);
  bone.quaternion.copy(qDownInv).multiply(_q).multiply(qDown);
}

const CHECK_BONES = [
  ['Foot_L', 0.10], ['Foot_R', 0.10],
  ['LowerLeg_L', 0.06], ['LowerLeg_R', 0.06],
  ['Hips', 0.12], ['Chest', 0.14], ['Head', 0.11],
  ['Hand_L', 0.06], ['Hand_R', 0.06],
];

function updateRig3d(op, p, bob, walkPh, walkAmp, animClock, ox, oz, px, pz) {
  if (!ready || !B) return null;
  const sw = walkAmp > 0.02 ? Math.sin(walkPh) : 0;
  const a = walkAmp > 0.02 ? walkAmp : 0;
  const walkBob = a ? (Math.abs(Math.cos(walkPh)) - 0.6) * 0.04 * a : 0;

  // Torso & head
  setEuler(B.Hips, p.hips);
  if (B.Hips) B.Hips.position.y = hipsRestY + p.y + bob + walkBob;
  setEuler(B.Spine, p.spine, 0, 0, sw * 0.05 * a);
  setEuler(B.Chest, p.chest);
  if (B.Chest) B.Chest.scale.setScalar(1 + Math.sin(animClock * 2.4) * 0.012);
  setEuler(B.Neck, p.neck);
  setEuler(B.Head, p.head);

  // Arms (mapped from OJ -Y rest convention to T-pose +/-X bind convention)
  setArm(B.UpperArm_L, p.sL, Q_DOWN_L, sw * 0.12 * a);
  setElbow(B.LowerArm_L, p.eL, Q_DOWN_L, Q_DOWN_L_INV);
  setArm(B.UpperArm_R, p.sR, Q_DOWN_R, -sw * 0.12 * a);
  setElbow(B.LowerArm_R, p.eR, Q_DOWN_R, Q_DOWN_R_INV);

  // Legs (bind pose already -Y, identical to OJ)
  setEuler(B.UpperLeg_L, p.tL, -sw * 0.45 * a);
  setEuler(B.LowerLeg_L, p.kL, Math.max(0, sw) * 0.7 * a);
  setEuler(B.UpperLeg_R, p.tR, sw * 0.45 * a);
  setEuler(B.LowerLeg_R, p.kR, Math.max(0, -sw) * 0.7 * a);

  // Root placement & facing toward player
  const hop = op.hop > 0 ? Math.sin(op.hop / 18 * Math.PI) * 0.28 : 0;
  root.position.set(ox, FLOOR + hop, oz);
  root.rotation.set(p.rx * D2R, Math.atan2(px - ox, pz - oz), 0, 'YXZ');
  root.updateMatrixWorld(true);

  // Keep feet grounded when standing, and never sink through canvas when falling
  if (p.rx > -5 && p.y > -0.3) {
    let minFoot = Infinity;
    for (const k of ['Foot_L', 'Foot_R']) {
      if (B[k]) { B[k].getWorldPosition(_v); minFoot = Math.min(minFoot, _v.y - 0.10); }
    }
    if (isFinite(minFoot)) root.position.y += (FLOOR + hop) - minFoot;
  } else {
    let minY = Infinity;
    for (const [k, rad] of CHECK_BONES) {
      if (B[k]) { B[k].getWorldPosition(_v); minY = Math.min(minY, _v.y - rad); }
    }
    if (isFinite(minY) && minY < FLOOR + 0.005) root.position.y += (FLOOR + 0.005) - minY;
  }
  root.updateMatrixWorld(true);

  const fallen = (op.state === 'down' || op.state === 'ko') ? ease(clamp(op.st / 40, 0, 1)) : (op.state === 'getup' ? 1 - ease(clamp(op.st / 40, 0, 1)) : 0);
  shadow.position.set(ox, FLOOR + 0.006, oz);
  shadow.scale.set(1 + fallen * 0.85, 0.65 + fallen * 0.55, 1);
  shadow.material.opacity = 0.42 + fallen * 0.18;

  return B.Head ? B.Head.getWorldPosition(_v).y : FLOOR + 1.65;
}

export { RIG3D_ON, updateRig3d, root as rig3dRoot };
