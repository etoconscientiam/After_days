import * as THREE from 'three';
import { lambert } from './ps1';
import { photo } from './textures';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import handGlb from '../../assets/models/hand_right.glb?inline';

/**
 * A gloved hand: a skinned hand model (assets/models/hand_right.glb) worked by a puppet skeleton of joints
 * with human ranges of motion.
 *
 * Hand frame (metres, right hand): origin at the wrist joint, +Y distal (toward the fingertips), +X radial
 * (thumb side), +Z palmar (X × Y). Flexion turns a finger toward +Z. The left hand is the mirror image.
 *
 * Joints: forearm → wrist (flexion, deviation) → palm → per finger MCP (flexion, spread) → PIP → DIP;
 * thumb CMC (flexion, abduction, roll) → MCP → IP. DIP follows PIP (two thirds of it, as the tendons
 * couple them), on top of its own small range.
 *
 * Grip is solved, not posed: each finger closes joint by joint (MCP, then PIP with DIP coupled, then DIP)
 * until that phalanx meets the handle, so the fist fits whatever it holds.
 */
const D2R = Math.PI / 180;

/** A hinge with limits; `set` clamps. Rotation order of the group is XZY: flexion (X), spread (Z), roll (Y). */
class Joint {
  readonly g = new THREE.Group();
  constructor(
    readonly flex: [number, number],
    readonly spread: [number, number] = [0, 0],
    readonly roll: [number, number] = [0, 0],
  ) {
    this.g.rotation.order = 'XZY';
  }
  set(flexDeg: number, spreadDeg = 0, rollDeg = 0): void {
    const c = (v: number, r: [number, number]) => Math.min(r[1], Math.max(r[0], v)) * D2R;
    // + spread turns toward the thumb (+x), which is a negative turn about z.
    this.g.rotation.set(c(flexDeg, this.flex), c(rollDeg, this.roll), -c(spreadDeg, this.spread));
  }
  get flexDeg(): number {
    return this.g.rotation.x / D2R;
  }
}

interface FingerDef {
  name: string;
  /** MCP position on the knuckle line (x across, y along). */
  x: number;
  y: number;
  /** Phalanx lengths: proximal, middle, distal. */
  len: [number, number, number];
  /** Width and thickness at the base of the proximal phalanx. */
  w: number;
  t: number;
  /** Natural spread at the MCP (degrees, + toward the thumb). */
  spread: number;
}

// The fingers of the hand model (assets/models/hand_right.glb) measured in the hand frame at the scale it is
// drawn (1.08: a glove is a size up on the hand): knuckle positions and phalanx lengths, so the grip solver
// closes the model's own fingers round the handle. Width and thickness are the glove's.
const FINGERS: FingerDef[] = [
  { name: 'index', x: 0.0229, y: 0.0963, len: [0.049, 0.0262, 0.022], w: 0.021, t: 0.02, spread: 0 },
  { name: 'middle', x: 0, y: 0.099, len: [0.0506, 0.0298, 0.023], w: 0.022, t: 0.021, spread: 0 },
  { name: 'ring', x: -0.021, y: 0.0913, len: [0.0463, 0.0287, 0.022], w: 0.021, t: 0.02, spread: 0 },
  { name: 'little', x: -0.0405, y: 0.0795, len: [0.0373, 0.0219, 0.021], w: 0.018, t: 0.018, spread: 0 },
];
/** Where a handle lies in the palm (hand frame: along, and out from the palm's bone line), and the thumb's
 *  wrap round it (CMC flexion, abduction, roll; MCP; IP), in degrees. */
export const GRIP = { cy: 0.09, cz: 0.026, thumb: [40, -15, -85, 40, 50] };
/** Bone name prefixes of the fingers in the model, in FINGERS order. */
const BONES = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
/** How much bigger than the bare hand of the model the glove is drawn, and how much fuller (metres). */
const GLOVE_SCALE = 1.08;
const GLOVE_PUFF = 0.0022;

export interface HandMats {
  glove: THREE.Material;
  cuff: THREE.Material;
  band: THREE.Material;
  sleeve: THREE.Material;
}

let shared: HandMats | null = null;
export function handMats(): HandMats {
  return (shared ??= {
    // A split-leather welding glove; the gauntlet a shade darker.
    glove: lambert({ map: photo('glove_suede_64'), color: '#8a7864' }),
    cuff: lambert({ map: photo('glove_suede_64'), color: '#685a4a' }),
    band: lambert({ color: '#7a2418' }),
    sleeve: lambert({ color: '#3e3430' }),
  });
}

class Finger {
  readonly mcp = new Joint([-25, 95], [-22, 22]);
  readonly pip = new Joint([0, 110]);
  readonly dip = new Joint([-5, 85]);
  constructor(readonly def: FingerDef) {
    const [l1, l2] = def.len;
    this.mcp.g.position.set(def.x, def.y, 0);
    this.pip.g.position.y = l1;
    this.mcp.g.add(this.pip.g);
    this.dip.g.position.y = l2;
    this.pip.g.add(this.dip.g);
  }

  /** Flexion of all three joints, DIP coupled to PIP. */
  pose(mcp: number, pip: number, dipExtra = 0): void {
    this.mcp.set(mcp, this.def.spread);
    this.pip.set(pip);
    this.dip.set(pip * 0.66 + dipExtra);
  }

  /**
   * Close round a handle: a circle in this finger's plane (hand y, z) of radius `r` (handle radius plus half
   * the finger's thickness), centred at (cy, cz). Each joint bends until its phalanx touches, or to its limit.
   */
  grip(cy: number, cz: number, r: number, squeeze: number): void {
    const [l1, l2, l3] = this.def.len;
    const y0 = this.def.y, z0 = 0;
    const touches = (ay: number, az: number, ang: number, len: number) => {
      // Distance from the circle centre to the segment from (ay, az) at flexion angle `ang`.
      const dy = Math.cos(ang), dz = Math.sin(ang);
      const u = Math.max(0, Math.min(len, (cy - ay) * dy + (cz - az) * dz));
      return Math.hypot(ay + dy * u - cy, az + dz * u - cz) <= r;
    };
    const step = 1;
    let a1 = -10;
    while (a1 < this.mcp.flex[1] && !touches(y0, z0, a1 * D2R, l1)) a1 += step;
    const p1y = y0 + Math.cos(a1 * D2R) * l1, p1z = z0 + Math.sin(a1 * D2R) * l1;
    let a2 = 0;
    const seg2 = (a: number) => (a1 + a) * D2R;
    while (a2 < this.pip.flex[1] && !touches(p1y, p1z, seg2(a2), l2)) a2 += step;
    const p2y = p1y + Math.cos(seg2(a2)) * l2, p2z = p1z + Math.sin(seg2(a2)) * l2;
    let a3 = 0;
    const base3 = a2 * 0.66;
    while (base3 + a3 < this.dip.flex[1] && !touches(p2y, p2z, (a1 + a2 + base3 + a3) * D2R, l3)) a3 += step;
    // A firmer squeeze presses each joint a few degrees further into the (padded) handle.
    const k = squeeze * 6;
    this.pose(a1 + k, a2 + k, a3);
  }
}

class Thumb {
  readonly cmc = new Joint([-20, 60], [-25, 70], [-95, 40]);
  readonly mcp = new Joint([-10, 65]);
  readonly ip = new Joint([-15, 85]);
  constructor() {
    // The thumb's base on the radial side of the palm, as in the model; the chain runs along its +y.
    this.cmc.g.position.set(0.0271, 0.04, 0.0229);
    this.mcp.g.position.y = 0.037;
    this.cmc.g.add(this.mcp.g);
    this.ip.g.position.y = 0.037;
    this.mcp.g.add(this.ip.g);
  }
}

/** Solid of revolution about +Y from [radius, y] pairs (for the gauntlet and the sleeve). */
function shell(prof: [number, number][], mat: THREE.Material, sides = 16): THREE.Mesh {
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), sides);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
}

// --- The hand model ---------------------------------------------------------------------------------------

interface HandModel {
  scene: THREE.Object3D;
  /** Model space → hand frame (wrist at the origin, +y distal, +x radial, +z palmar), glove-sized. */
  toHand: THREE.Matrix4;
}
let model: HandModel | null = null;
const waiting: ((m: HandModel) => void)[] = [];
function whenModel(f: (m: HandModel) => void): void {
  if (model) f(model);
  else waiting.push(f);
}
function b64(url: string): ArrayBuffer {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return a.buffer;
}
new GLTFLoader().parse(b64(handGlb), '', (g) => {
  const scene = g.scene;
  scene.updateMatrixWorld(true);
  const P = (n: string) => scene.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
  // The hand frame from the skeleton: distal along wrist → middle knuckle, radial from little to index.
  const W = P('wrist');
  const Y = P('middle-finger-phalanx-proximal').sub(W).normalize();
  const X = P('index-finger-phalanx-proximal').sub(P('pinky-finger-phalanx-proximal'));
  X.addScaledVector(Y, -X.dot(Y)).normalize();
  const Z = new THREE.Vector3().crossVectors(X, Y);
  const R = new THREE.Matrix4().makeBasis(X, Y, Z).transpose();
  const toHand = new THREE.Matrix4().makeScale(GLOVE_SCALE, GLOVE_SCALE, GLOVE_SCALE).multiply(R).multiply(new THREE.Matrix4().makeTranslation(-W.x, -W.y, -W.z));
  scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    // The glove: the bare hand puffed out along its normals.
    const p = m.geometry.attributes.position as THREE.BufferAttribute, n = m.geometry.attributes.normal as THREE.BufferAttribute;
    const k = GLOVE_PUFF / GLOVE_SCALE;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * k, p.getY(i) + n.getY(i) * k, p.getZ(i) + n.getZ(i) * k);
    m.geometry.computeBoundingSphere();
  });
  model = { scene, toHand };
  for (const f of waiting) f(model);
  waiting.length = 0;
});

/** Rotation of `o` relative to `top` (an ancestor), from the local rotations alone (mirroring above is fine). */
function relQ(o: THREE.Object3D, top: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
  out.identity();
  for (let c: THREE.Object3D | null = o; c && c !== top; c = c.parent) out.premultiply(c.quaternion);
  return out;
}
/** Transform of `o` relative to `top` (an ancestor), from the local matrices. */
function relM(o: THREE.Object3D, top: THREE.Object3D, out: THREE.Matrix4): THREE.Matrix4 {
  out.identity();
  for (let c: THREE.Object3D | null = o; c && c !== top; c = c.parent) {
    c.updateMatrix();
    out.premultiply(c.matrix);
  }
  return out;
}

interface Chain {
  /** The bones from the first moving one to the tip, and the puppet joint turning each (the tip: none). */
  bones: THREE.Object3D[];
  joints: (THREE.Group | null)[];
  /** Rest positions and rotations in the palm's frame. */
  pos: THREE.Vector3[];
  rot: THREE.Quaternion[];
  /** Takes the puppet's rest onto the model's (identity for the fingers). */
  pre: THREE.Quaternion;
}

/**
 * One hand's copy of the model, driven by the puppet joints. The model's bones all hang straight off its
 * armature (no chain), so each digit is walked here: every bone turns, in the palm's frame, by as much as
 * its puppet segment has turned from rest, and sits at the end of the bone before it. The puppet thumb
 * rests straight along +y while the model's points out and forward, so its turns start from the model's.
 */
class HandSkin {
  private readonly mg = new THREE.Group();
  private readonly chains: Chain[] = [];
  private readonly armInv = new THREE.Matrix4();
  private readonly scl = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly d = new THREE.Quaternion();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly v = new THREE.Vector3();

  constructor(t: HandModel, private readonly hand: Hand, mat: THREE.Material) {
    const obj = cloneSkinned(t.scene);
    obj.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh) {
        m.material = mat;
        m.castShadow = true;
        m.frustumCulled = false;
      }
    });
    t.toHand.decompose(this.mg.position, this.mg.quaternion, this.mg.scale);
    this.mg.add(obj);
    hand.palm.add(this.mg);
    const palm = hand.palm;
    const by = (n: string) => obj.getObjectByName(n)!;
    const arm = by('wrist').parent!;
    this.armInv.copy(relM(arm, palm, this.m)).invert();
    this.scl.setScalar(GLOVE_SCALE);
    const chain = (names: string[], joints: THREE.Group[], thumb = false) => {
      const bones = names.map(by);
      const pos: THREE.Vector3[] = [], rot: THREE.Quaternion[] = [];
      for (const b of bones) {
        relM(b, palm, this.m).decompose(this.p, this.q, this.v);
        pos.push(this.p.clone());
        rot.push(this.q.clone());
      }
      const pre = new THREE.Quaternion();
      if (thumb) pre.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pos[pos.length - 1].clone().sub(pos[0]).normalize()).invert();
      this.chains.push({ bones, joints: [...joints, null], pos, rot, pre });
    };
    chain(['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'], [hand.thumb.cmc.g, hand.thumb.mcp.g, hand.thumb.ip.g], true);
    hand.fingers.forEach((f, i) => {
      const n = BONES[i];
      chain([n + '-phalanx-proximal', n + '-phalanx-intermediate', n + '-phalanx-distal', n + '-tip'], [f.mcp.g, f.pip.g, f.dip.g]);
    });
  }

  apply(): void {
    const palm = this.hand.palm;
    for (const c of this.chains) {
      // The first bone stays where it is (on its metacarpal); each later one at the end of the one before.
      this.p.copy(c.pos[0]);
      for (let i = 0; i < c.bones.length; i++) {
        if (i > 0) this.p.add(this.v.copy(c.pos[i]).sub(c.pos[i - 1]).applyQuaternion(this.d));
        // The turn of this bone: its puppet segment's (the tip goes with the last segment).
        const j = c.joints[i];
        if (j) relQ(j, palm, this.d).multiply(c.pre);
        this.q.copy(this.d).multiply(c.rot[i]);
        this.m.compose(this.p, this.q, this.scl).premultiply(this.armInv);
        this.m.decompose(c.bones[i].position, c.bones[i].quaternion, c.bones[i].scale);
      }
    }
  }
}

export class Hand {
  /** Place this at the wrist; the forearm hangs off it along −Y. */
  readonly root = new THREE.Group();
  readonly wrist = new Joint([-70, 75], [-25, 35]);
  readonly palm = new THREE.Group();
  readonly forearm = new THREE.Group();
  readonly fingers: Finger[];
  readonly thumb: Thumb;
  private skin: HandSkin | null = null;

  constructor(left = false) {
    const m = handMats();
    // The forearm is fixed to the root; the wrist joint turns the hand on it.
    this.root.add(this.forearm, this.wrist.g);
    this.wrist.g.add(this.palm);
    this.fingers = FINGERS.map((f) => {
      const fg = new Finger(f);
      this.palm.add(fg.mcp.g);
      return fg;
    });
    this.thumb = new Thumb();
    this.palm.add(this.thumb.cmc.g);
    // The visible hand is the skinned model, dressed in the glove once it has loaded; the joints above
    // are its puppet strings.
    whenModel((t) => {
      this.skin = new HandSkin(t, this, m.glove);
      this.skin.apply();
    });
    // Forearm: gauntlet flaring back from the wrist, a red band, then the sleeve, all along −Y.
    const cuff = shell([[0, 0.012], [0.036, 0.012], [0.04, -0.03], [0.05, -0.08], [0.058, -0.115], [0, -0.115]], m.cuff);
    cuff.scale.set(1, 1, 0.82);
    const band = shell([[0.0595, -0.088], [0.061, -0.1], [0.06, -0.112], [0.058, -0.112], [0.0575, -0.088]], m.band);
    band.scale.set(1, 1, 0.82);
    const sleeve = shell([[0, -0.1], [0.056, -0.1], [0.066, -0.14], [0.063, -0.18], [0.07, -0.22], [0.074, -0.5], [0.078, -0.9], [0, -0.9]], m.sleeve);
    sleeve.scale.set(1, 1, 0.85);
    this.forearm.add(cuff, band, sleeve);
    if (left) this.root.scale.x = -1;
    this.relax();
  }

  /** An open, resting hand (fingers gently curled). */
  relax(): void {
    const curl = [12, 16, 20, 26];
    this.fingers.forEach((f, i) => f.pose(curl[i], curl[i] * 1.4));
    this.thumb.cmc.set(10, 25, 10);
    this.thumb.mcp.set(10);
    this.thumb.ip.set(10);
    this.wrist.set(0, 0);
    this.skin?.apply();
  }

  /**
   * Power grip round a handle of radius `r` lying across the palm at (cy, cz) where it crosses the middle
   * finger. `oblique` (degrees): how far the handle runs diagonally, from the base of the index finger down
   * to the heel of the hand by the little finger (a real power grip is oblique, 0 = straight across).
   * `squeeze` 0..1 tightens it. The thumb wraps the other way, over the index and middle fingers.
   */
  grip(r: number, cy: number, cz: number, squeeze = 0, oblique = 0): void {
    const t = Math.tan(oblique * D2R), c = Math.cos(oblique * D2R);
    // Each finger meets the slanted handle a little higher (index) or lower (little finger); its section
    // through the handle is a little longer than round.
    for (const f of this.fingers) f.grip(cy + f.def.x * t, cz, (r + f.def.t * 0.5) / Math.sqrt(c), squeeze);
    const k = squeeze * 5, T = GRIP.thumb;
    this.thumb.cmc.set(T[0] + k, T[1], T[2]);
    this.thumb.mcp.set(T[3] + k);
    this.thumb.ip.set(T[4] + k);
    this.skin?.apply();
  }
}

/**
 * A hand gripping a tool, in the tool's frame (handle along +y, working end below, forearm leaving along +x
 * toward the elbow, back of the hand toward +z for the right hand). `r`: handle radius; `y`: where along
 * the handle the fist sits; `x`: the handle axis's offset in the tool. The left hand is the mirror image.
 */
export function holdingHand(r: number, y: number, x = 0, left = false, oblique = 0): { group: THREE.Group; hand: Hand } {
  const hand = new Hand();
  // Across the palm, in the hollow under the knuckles, resting on the palm.
  const cy = GRIP.cy, cz = GRIP.cz + r;
  hand.grip(r, cy, cz, 0, oblique);
  // The handle in the hand: from the index side (the working end) toward the little finger, slanting down
  // toward the wrist by `oblique`. It becomes the tool's +y; across it in the palm plane becomes +x (toward
  // the elbow when straight); palmar becomes −z.
  const o = oblique * D2R;
  const hDir = new THREE.Vector3(-Math.cos(o), -Math.sin(o), 0);
  const pDir = new THREE.Vector3(Math.sin(o), -Math.cos(o), 0);
  const H = new THREE.Matrix4().makeBasis(pDir, hDir, new THREE.Vector3(0, 0, 1));
  const T = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1));
  const M = T.multiply(H.transpose());
  hand.root.quaternion.setFromRotationMatrix(M);
  // The point where the handle crosses the middle finger's line goes onto the handle axis.
  const c0 = new THREE.Vector3(0, cy, cz).applyQuaternion(hand.root.quaternion);
  hand.root.position.set(x - c0.x, y - c0.y, -c0.z);
  const group = new THREE.Group();
  group.add(hand.root);
  if (left) group.scale.z = -1;
  return { group, hand };
}

/**
 * Orientation for a tool held in the hand: the handle along `handle` (unit, from the working end toward the
 * hand) and the forearm leaving toward `elbow` (any direction not along the handle).
 */
export function gripFrame(handle: THREE.Vector3, elbow: THREE.Vector3, out: THREE.Quaternion): void {
  const x = tmpX.copy(elbow).addScaledVector(handle, -elbow.dot(handle));
  if (x.lengthSq() < 1e-8) x.set(1, 0, 0).addScaledVector(handle, -handle.x);
  x.normalize();
  const z = tmpZ.crossVectors(x, handle);
  out.setFromRotationMatrix(tmpM.makeBasis(x, handle, z));
}
const tmpX = new THREE.Vector3();
const tmpZ = new THREE.Vector3();
const tmpM = new THREE.Matrix4();
