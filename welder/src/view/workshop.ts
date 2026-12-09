import * as THREE from 'three';
import { SKIN } from '../skin/default';
import { person, type Look } from './people';
import { lambert } from './ps1';
import {
  Textures,
  priceTag,
  dynTex,
  pixDigits,
  clayTex,
  barrelTex,
  doorTex,
  postTex,
  batteryTex,
  bigDialTex,
  counterTex,
  signTex,
  photo,
} from './textures';
import type { GameData, CustomerLook } from '../data/types';

/**
 * The welding station, composed like a Dish Pit station: you stand at the bench, the job lies big in the
 * middle, both hands are in the picture, the bench is crowded, and the wall in front carries everything you
 * read at a glance (window, chalk tally, ammeter, shelf of things for sale with paper tags).
 * Units are metres; the eye is at (0, 1.5, 0) looking 30° down.
 */
export const TABLE = 0.9;
/** Centre of the job on the bench. */
export const BENCH = new THREE.Vector3(0, TABLE + 0.006, -0.68);
export const PART_ROT = 0;
/** How wide (m) a job is drawn: parts are scaled to fill the middle of the view. */
export const PART_SPAN = 0.62;

const BACK_Z = -1.15;
/** Largest polygon edge on textured surfaces, metres. */
const CELL = 0.3;
const P = SKIN.palette;
/** Share of the bench lamp's intensity in the shadowed spot on the bench and in the room-filling glow. */
export const KEY_K = 3.2;
export const LAMP_K = 0.16;

/**
 * A shaft of light hanging in the air: additive, brightest along its axis and toward its source, gone at the
 * edges and where it lands, and faint when the eye is inside it.
 */
function beamMat(color: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uK: { value: 1 } },
    vertexShader: `
      varying float vEdge;
      varying float vY;
      varying float vNear;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vEdge = abs(dot(n, normalize(-mv.xyz)));
        vY = uv.y;
        vNear = smoothstep(0.25, 1.1, length(mv.xyz));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uK;
      varying float vEdge;
      varying float vY;
      varying float vNear;
      void main() {
        float a = pow(vEdge, 2.5) * smoothstep(0.0, 0.45, vY) * (0.35 + 0.65 * vY) * vNear;
        gl_FragColor = vec4(uColor * a * uK, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });
}

export interface Workshop {
  scene: THREE.Scene;
  lights: {
    hemi: THREE.HemisphereLight;
    window: THREE.SpotLight;
    door: THREE.SpotLight;
    lamp: THREE.PointLight;
    key: THREE.SpotLight;
    lampBulb: THREE.MeshBasicMaterial;
    /** The visible shafts of light in the air: under the lamp, from the window. */
    lampBeam: THREE.ShaderMaterial;
    winBeam: THREE.ShaderMaterial;
    stove: THREE.PointLight;
    fire: THREE.MeshBasicMaterial;
    arc: THREE.PointLight;
    appArc: THREE.PointLight;
  };
  wheels: THREE.Group[];
  wheel2: THREE.Group;
  sky: THREE.MeshBasicMaterial;
  far: THREE.MeshBasicMaterial[];
  snow: THREE.Points;
  snowVel: Float32Array;
  queue: THREE.Group[];
  customer: THREE.Group;
  apprentice: THREE.Group;
  appBench: THREE.Group;
  /** The red pin in the estate map: up while something waits to be sold. */
  mapPin: THREE.Object3D;
  /** The bar over the apprentice's bench (scaled along x, 0..1). */
  appFill: THREE.Mesh;
  pileSlot: THREE.Group;
  boardTags: THREE.Mesh[];
  shelfItems: Record<string, THREE.Object3D>;
  ownedItems: Record<string, THREE.Object3D>;
  electrodeBox: THREE.Group;
  restHammer: THREE.Object3D;
  anchors: Record<string, THREE.Vector3>;
  pickables: THREE.Object3D[];
  hiMats: Record<string, THREE.MeshLambertMaterial[]>;
  relabel: (sign: string) => void;
  floorAt: (x: number, z: number) => number;
  setMoney: (n: number) => void;
  setRods: (n: number) => void;
  /** The apprentice's crate by the door: how many finished jobs are in it. */
  setStore: (n: number) => void;
  setLongRods: (on: boolean) => void;
  /** The rod packs: which are open, which is in use (1..3). */
  setPacks: (stock: number[], picked: string) => void;
  setOrders: (done: number, waiting: number) => void;
  setGauge: (I: number) => void;
  /** How many jobs wait in the heap and how many mended ones stand in the stack. */
  setPiles: (waiting: number, done: number) => void;
  /** Would a body of radius r standing at (x, z) be inside a wall or a piece of furniture? */
  blocked: (x: number, z: number, r: number) => boolean;
  /** Drift the dust in the light beams (t = seconds). */
  tickAir: (t: number) => void;
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0, shadow = false): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = shadow;
  o.receiveShadow = true;
  return o;
}

function boxAt(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, shadow = false): THREE.Mesh {
  return mesh(new THREE.BoxGeometry(w, h, d), m, x, y, z, shadow);
}

/** Box whose texture repeats by world size, so planks and stones keep their scale on every face. */
function texBox(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, tile: number, shadow = false): THREE.Mesh {
  // Cut big faces into ~30 cm cells: affine texture mapping (as on the PS1) only stays straight on small triangles.
  const seg = (v: number) => Math.min(16, Math.max(1, Math.ceil(v / CELL)));
  const g = new THREE.BoxGeometry(w, h, d, seg(w), seg(h), seg(d));
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nrm.getX(i)), ny = Math.abs(nrm.getY(i));
    const px = pos.getX(i) + x, py = pos.getY(i) + y, pz = pos.getZ(i) + z;
    let u: number, v: number;
    if (nx > 0.5) [u, v] = [pz, py];
    else if (ny > 0.5) [u, v] = [px, pz];
    else [u, v] = [px, py];
    uv.setXY(i, u / tile, v / tile);
  }
  return mesh(g, m, x, y, z, shadow);
}

/** Stretch a plane's 0..1 UVs so its texture repeats every `tile` metres. */
function tileUV(g: THREE.BufferGeometry, w: number, h: number, tile: number): THREE.BufferGeometry {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * h) / tile);
  return g;
}

function tag(o: THREE.Object3D, pick: string): THREE.Object3D {
  o.traverse((c) => (c.userData.pick = pick));
  return o;
}

/** Face an object toward the eye (around y only). */
function faceEye(o: THREE.Object3D): void {
  o.rotation.y = Math.atan2(-o.position.x, -o.position.z) + Math.PI;
}

/** A hooded figure: low poly, faceless, the way people look against the snow. */
/** A person (view/people.ts); the skin material is kept for the customer swap. */
export function figure(look: Look, mats: { skin: THREE.Material }): THREE.Group {
  const g = person(look);
  g.userData.skin = mats.skin;
  return g;
}

export function buildWorkshop(tx: Textures, data: GameData, signText: string): Workshop {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#000000');
  const pick: THREE.Object3D[] = [];

  const stone = lambert({ map: tx.stone, color: '#8c8478' });
  // Grime by height in the world: dirt and damp along the floor, soot under the ceiling.
  stone.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying float vGrimeY;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrimeY = (modelMatrix * vec4(transformed, 1.0)).y;');
    sh.fragmentShader =
      'varying float vGrimeY;\n' +
      sh.fragmentShader.replace(
        '#include <map_fragment>',
        '#include <map_fragment>\ndiffuseColor.rgb *= mix(0.42, 1.0, smoothstep(0.0, 0.6, vGrimeY)) * mix(1.0, 0.5, smoothstep(1.6, 2.5, vGrimeY));',
      );
  };
  stone.customProgramCacheKey = () => 'stone-grime';
  const paintM = lambert({ map: tx.paint, color: '#ffffff' });
  const pegM = lambert({ map: tx.peg, color: '#ffffff' });
  const floorM = lambert({ map: tx.floor, color: '#8a8682' });
  const wood = lambert({ map: tx.wood, color: '#c8b8a4' });
  const woodD = lambert({ map: tx.woodDark, color: '#b0a294' });
  const iron = lambert({ map: tx.iron, color: '#a8a4a0' });
  const rustM = lambert({ map: tx.rust, color: '#948a82' });
  const dark = lambert({ color: '#1a1918' });
  const copper = lambert({ map: tx.copper, color: '#e8c8b0' });
  const copperB = lambert({ map: tx.copperB, color: '#c8b8a8' });
  const benchTopM = lambert({ map: tx.benchTop, color: '#c8bcae' });
  const brickM = lambert({ map: tx.brick, color: '#b8aca0' });
  const blocksM = lambert({ map: tx.stoneBlocks, color: '#a8a49e' });
  const skinM = lambert({ color: '#6a5446' });
  const paper = lambert({ map: tx.paper, color: '#e0d4b8' });
  const snowM = lambert({ color: '#5a6478' });
  const glassM = lambert({ color: P.glassGreen });
  const leather = lambert({ map: tx.leather, color: '#c8b8a0' });

  // --- Room: a stone workshop about 4.4 x 3.6 m; the bench stands against the north wall ------
  const RX = 2.2; // inner faces of the side walls at x = ±RX
  const FZ = 2.4; // inner face of the wall behind the bench
  const FW = 2 * RX + 0.5, FD = FZ - BACK_Z + 0.5;
  const floor = mesh(tileUV(new THREE.PlaneGeometry(FW, FD, Math.ceil(FW / CELL), Math.ceil(FD / CELL)), FW, FD, 0.8), floorM, 0, 0, (FZ + BACK_Z) / 2);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const ceil = mesh(tileUV(new THREE.PlaneGeometry(FW, FD, Math.ceil(FW / CELL), Math.ceil(FD / CELL)), FW, FD, 1.2), woodD, 0, 2.5, (FZ + BACK_Z) / 2);
  ceil.rotation.x = Math.PI / 2;
  scene.add(ceil);
  // North wall (in front of the bench) with a window hole (x -1.02..-0.48, y 1.0..1.75).
  const wall = (x0: number, x1: number, y0: number, y1: number) => scene.add(texBox(x1 - x0, y1 - y0, 0.24, stone, (x0 + x1) / 2, (y0 + y1) / 2, BACK_Z - 0.12, 1.8));
  wall(-RX - 0.24, -1.02, 0, 2.5);
  wall(-1.02, -0.48, 0, 1.0);
  wall(-1.02, -0.48, 1.75, 2.5);
  wall(-0.48, RX + 0.24, 0, 2.5);
  // West wall with a window onto the river (z -0.62..0.02, y 1.0..1.7).
  const wwall = (z0: number, z1: number, y0: number, y1: number) => scene.add(texBox(0.24, y1 - y0, z1 - z0, stone, -RX - 0.12, (y0 + y1) / 2, (z0 + z1) / 2, 1.8));
  wwall(BACK_Z, -0.62, 0, 2.5);
  wwall(-0.62, 0.02, 0, 1.0);
  wwall(-0.62, 0.02, 1.7, 2.5);
  wwall(0.02, FZ, 0, 2.5);
  scene.add(texBox(0.3, 0.08, 0.7, woodD, -RX + 0.02, 0.97, -0.3, 0.4));
  scene.add(boxAt(0.05, 0.7, 0.035, woodD, -RX - 0.1, 1.35, -0.3));
  scene.add(boxAt(0.05, 0.035, 0.64, woodD, -RX - 0.1, 1.35, -0.3));
  // East wall with the door (z 0.25..1.1).
  const ewall = (z0: number, z1: number, y0: number, y1: number) => scene.add(texBox(0.24, y1 - y0, z1 - z0, stone, RX + 0.12, (y0 + y1) / 2, (z0 + z1) / 2, 1.8));
  ewall(BACK_Z, 0.25, 0, 2.5);
  ewall(0.25, 1.1, 1.95, 2.5);
  ewall(1.1, FZ, 0, 2.5);
  scene.add(texBox(0.3, 1.95, 0.08, woodD, RX, 0.975, 0.25, 0.4));
  scene.add(texBox(0.3, 1.95, 0.08, woodD, RX, 0.975, 1.1, 0.4));
  scene.add(texBox(0.3, 0.1, 0.93, woodD, RX, 1.98, 0.675, 0.4));
  // South wall behind you.
  const southWhole = texBox(2 * RX + 0.48, 2.5, 0.24, stone, 0, 1.25, FZ + 0.12, 1.8);
  scene.add(southWhole);
  // A stone footing along the bottom of the walls (the house stands on it), the door left open.
  {
    const H = 0.28, T = 0.035;
    scene.add(texBox(2 * RX, H, T, blocksM, 0, H / 2, BACK_Z + T / 2, 1.2));
    scene.add(texBox(2 * RX, H, T, blocksM, 0, H / 2, FZ - T / 2, 1.2));
    scene.add(texBox(T, H, FZ - BACK_Z, blocksM, -RX + T / 2, H / 2, (FZ + BACK_Z) / 2, 1.2));
    scene.add(texBox(T, H, 0.25 - BACK_Z, blocksM, RX - T / 2, H / 2, (0.25 + BACK_Z) / 2, 1.2));
    scene.add(texBox(T, H, FZ - 1.1, blocksM, RX - T / 2, H / 2, (FZ + 1.1) / 2, 1.2));
  }
  for (const x of [-RX + 0.06, RX - 0.06]) for (const z of [BACK_Z + 0.06, FZ - 0.06]) scene.add(texBox(0.14, 2.5, 0.14, woodD, x, 1.25, z, 0.5));
  // Timber: posts and a beam across the wall, ceiling joists.
  for (const x of [-1.1, -0.48, 1.3]) scene.add(texBox(0.12, 2.5, 0.12, woodD, x, 1.25, BACK_Z + 0.04, 0.5));
  scene.add(texBox(4.4, 0.14, 0.14, woodD, 0, 1.6, BACK_Z + 0.05, 0.5));
  for (const x of [-1.6, -0.5, 0.6, 1.7]) scene.add(texBox(0.14, 0.16, 3.6, woodD, x, 2.4, 0.62, 0.5));
  // Window frame, bars, snow on the sill.
  scene.add(texBox(0.64, 0.08, 0.3, woodD, -0.75, 0.97, BACK_Z - 0.05, 0.4));
  // Tool rail: what a welder keeps within reach.
  scene.add(texBox(0.24, 0.04, 0.03, woodD, -0.16, 1.24, BACK_Z + 0.03, 0.3));
  const hang = (o: THREE.Object3D, x: number) => {
    o.position.set(x, 1.22, BACK_Z + 0.05);
    scene.add(o);
    scene.add(boxAt(0.008, 0.008, 0.03, dark, x, 1.235, BACK_Z + 0.04));
  };
  {
    const tongs = new THREE.Group();
    for (const s of [-1, 1]) {
      const b = boxAt(0.007, 0.22, 0.006, iron, s * 0.008, -0.11, 0, true);
      b.rotation.z = s * 0.05;
      tongs.add(b);
    }
    hang(tongs, -0.25);
    const file = new THREE.Group();
    file.add(boxAt(0.012, 0.16, 0.004, iron, 0, -0.1, 0, true));
    file.add(boxAt(0.016, 0.06, 0.012, wood, 0, -0.01, 0, true));
    hang(file, -0.2);
    const ham = new THREE.Group();
    ham.add(boxAt(0.012, 0.2, 0.012, wood, 0, -0.1, 0, true));
    ham.add(boxAt(0.07, 0.022, 0.022, iron, 0.0, -0.2, 0, true));
    hang(ham, -0.145);
    const coil = new THREE.Group();
    const cc = mesh(new THREE.TorusGeometry(0.045, 0.01, 4, 10), copper, 0, -0.06, 0, true);
    coil.add(cc);
    hang(coil, -0.08);
    const brush = new THREE.Group();
    brush.add(boxAt(0.012, 0.15, 0.01, wood, 0, -0.075, 0, true));
    brush.add(boxAt(0.03, 0.045, 0.016, dark, 0, -0.17, 0.004, true));
  }
  // A notice nailed by the window, and a few hooks with scrap wire.
  scene.add(mesh(new THREE.PlaneGeometry(0.09, 0.12), paper, -0.41, 1.04, BACK_Z + 0.015));
  scene.add(texBox(0.64, 0.08, 0.3, woodD, -0.75, 1.78, BACK_Z - 0.08, 0.4));
  scene.add(boxAt(0.035, 0.75, 0.05, woodD, -0.75, 1.375, BACK_Z - 0.14));
  for (const y of [1.25, 1.5]) scene.add(boxAt(0.54, 0.035, 0.05, woodD, -0.75, y, BACK_Z - 0.14));
  scene.add(boxAt(0.54, 0.02, 0.12, snowM, -0.75, 1.02, BACK_Z - 0.18));
  // The door, swung inward against the wall, onto the snow.
  const doorLeaf = new THREE.Group();
  doorLeaf.add(mesh(new THREE.BoxGeometry(0.05, 1.92, 0.84), lambert({ map: doorTex(), color: '#b8a898' }), 0, 0.96, -0.42));
  doorLeaf.add(mesh(new THREE.TorusGeometry(0.05, 0.008, 4, 10), iron, -0.03, 1.0, -0.75));
  doorLeaf.position.set(RX + 0.12, 0, 1.08);
  doorLeaf.rotation.y = -1.3;
  tag(doorLeaf, 'door');
  scene.add(doorLeaf);
  pick.push(doorLeaf);

  // --- Outside ------------------------------------------------------------------------
  const skyM = new THREE.MeshBasicMaterial({ map: tx.sky, depthWrite: false, fog: false });
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(90, 40), skyM);
  sky.position.set(0, 12, -40);
  scene.add(sky);
  const skyR = new THREE.Mesh(new THREE.PlaneGeometry(90, 40), skyM);
  skyR.position.set(40, 12, 0);
  skyR.rotation.y = -Math.PI / 2;
  scene.add(skyR);
  const skyL = new THREE.Mesh(new THREE.PlaneGeometry(90, 40), skyM);
  skyL.position.set(-40, 12, 0);
  skyL.rotation.y = Math.PI / 2;
  scene.add(skyL);
  const far: THREE.MeshBasicMaterial[] = [];
  const silo = (color: string) => {
    const m = new THREE.MeshBasicMaterial({ color, fog: false });
    m.userData.base = m.color.clone();
    far.push(m);
    return m;
  };
  const hills = silo(P.hills);
  for (let i = 0; i < 9; i++) scene.add(mesh(new THREE.ConeGeometry(4 + (i % 3) * 2, 2.5 + (i % 4), 5), hills, -22 + i * 5.5, 0.6, -30 + (i % 2) * 3));
  const cw = silo(P.cityWall);
  scene.add(boxAt(60, 3.2, 1, cw, 0, 1.4, -15));
  for (let i = -6; i <= 6; i++) {
    scene.add(boxAt(0.5, 0.5, 1, cw, i * 2.1, 3.2, -15));
    if (i % 3 === 0) {
      scene.add(boxAt(1.8, 5.2, 1.8, cw, i * 2.1 + 0.4, 2.6, -15.4));
      scene.add(mesh(new THREE.ConeGeometry(1.4, 1.6, 4), cw, i * 2.1 + 0.4, 6, -15.4));
    }
  }
  const ember = silo('#4a2a14');
  for (let i = 0; i < 6; i++) scene.add(boxAt(0.25, 0.3, 0.05, ember, -8 + i * 3.1, 2.2 + (i % 2) * 1.2, -14.4));
  const ground = mesh(new THREE.PlaneGeometry(90, 60), snowM, 0, -0.02, -20);
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const river = mesh(new THREE.PlaneGeometry(60, 1.6), new THREE.MeshLambertMaterial({ color: P.water }), 0, -0.15, -3.2);
  river.rotation.x = -Math.PI / 2;
  scene.add(river);
  const river2 = mesh(new THREE.PlaneGeometry(1.6, 12), new THREE.MeshLambertMaterial({ color: P.water }), -4.0, -0.15, 1.5);
  river2.rotation.x = -Math.PI / 2;
  scene.add(river2);
  // Water wheels with dynamos, seen through the window; the second one appears when bought.
  const makeWheel = (r: number) => {
    const g = new THREE.Group();
    const rot = new THREE.Group();
    rot.add(new THREE.Mesh(new THREE.TorusGeometry(r, 0.04, 4, 16), woodD));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const spoke = boxAt(0.05, r * 2, 0.05, woodD, 0, 0, 0);
      spoke.rotation.z = a;
      rot.add(spoke);
      const pad = boxAt(0.24, 0.05, 0.3, wood, Math.cos(a) * r, Math.sin(a) * r, 0);
      pad.rotation.z = a;
      rot.add(pad);
    }
    g.add(rot);
    g.add(boxAt(0.3, 0.3, 0.3, copper, 0, 0, 0.3));
    g.userData.rot = rot;
    return g;
  };
  const w1 = makeWheel(0.75);
  w1.position.set(-2.1, 0.55, -3.0);
  w1.rotation.y = 0.35;
  scene.add(w1);
  const w2 = makeWheel(0.62);
  w2.position.set(-0.5, 0.45, -3.4);
  w2.visible = false;
  scene.add(w2);
  const NS = 800;
  const sp = new Float32Array(NS * 3);
  const sv = new Float32Array(NS);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < NS; i++) {
    sp[i * 3] = -4 + rnd() * 6;
    sp[i * 3 + 1] = rnd() * 3.6;
    sp[i * 3 + 2] = -1.25 - rnd() * 5;
    sv[i] = 0.25 + rnd() * 0.35;
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(sp, 3).setUsage(THREE.DynamicDrawUsage));
  const snow = new THREE.Points(sg, new THREE.PointsMaterial({ color: P.snow, size: 1.5, sizeAttenuation: false }));
  snow.frustumCulled = false;
  scene.add(snow);
  // People waiting in the snow beyond the window; the one whose job is on the bench stands close and looks in.
  const looks = Object.values(data.customers);
  const queue: THREE.Group[] = [];
  for (let k = 0; k < 7; k++) {
    const f = figure(looks[(k * 3 + 1) % looks.length].look, { skin: skinM });
    if (k < 4) {
      f.position.set(-1.0 - 0.32 * k, 0, -2.1 - 0.5 * k);
      f.rotation.y = 0.3 + (k % 2) * 0.4;
    } else {
      f.position.set(3.0 + (k - 4) * 0.55, 0, 0.5 + (k - 4) * 0.45);
      f.rotation.y = -Math.PI / 2 + (k % 2) * 0.3;
    }
    f.visible = false;
    scene.add(f);
    queue.push(f);
  }
  const customer = figure(looks[0].look, { skin: skinM });
  customer.position.set(-0.72, 0, -1.55);
  customer.visible = false;
  tag(customer, 'door');
  scene.add(customer);
  pick.push(customer);

  // --- Bench ------------------------------------------------------------------------
  const bench = new THREE.Group();
  bench.add(texBox(2.3, 0.07, 0.88, benchTopM, 0, TABLE - 0.035, -0.72, 0.8));
  bench.add(texBox(2.3, 0.012, 0.045, rustM, 0, TABLE + 0.002, -0.305, 0.25, true));
  bench.add(texBox(2.3, 0.14, 0.05, woodD, 0, TABLE - 0.12, -0.3, 0.4));
  for (const x of [-1.05, 1.05]) bench.add(texBox(0.1, TABLE - 0.07, 0.1, woodD, x, (TABLE - 0.07) / 2, -0.4, 0.5));
  // The welding plate: one whole picture (old beads, spatter, heat tint, chalk), not a repeating tile.
  bench.add(mesh(new THREE.BoxGeometry(0.8, 0.008, 0.54, 3, 1, 2), lambert({ map: photo('bench_plate'), color: '#5a5652' }), 0, TABLE + 0.002, -0.68));
  tag(bench, 'bench');
  scene.add(bench);
  pick.push(bench);
  const floorAt = (x: number, z: number) => (Math.abs(x) < 1.15 && z < -0.28 && z > -1.16 ? TABLE : 0);

  // C-clamp gripping the front edge on the right.
  const clamp = new THREE.Group();
  clamp.add(boxAt(0.03, 0.2, 0.028, rustM, 0, -0.06, 0.05, true));
  clamp.add(boxAt(0.03, 0.028, 0.1, rustM, 0, 0.03, 0.01, true));
  clamp.add(boxAt(0.03, 0.028, 0.1, rustM, 0, -0.15, 0.01, true));
  clamp.add(mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.11, 5), iron, 0, -0.1, -0.02, true));
  clamp.position.set(0.42, TABLE, -0.29);
  scene.add(clamp);

  // Clay pot of coins, the money painted on its belly.
  const pot = new THREE.Group();
  const prof = [[0.06, 0], [0.095, 0.025], [0.115, 0.085], [0.1, 0.155], [0.08, 0.185], [0.09, 0.2]].map(([r, y]) => new THREE.Vector2(r, y));
  pot.add(mesh(new THREE.LatheGeometry(prof, 9), lambert({ map: clayTex(), color: '#d0b8a8' }), 0, 0, 0, true));
  const gold = lambert({ color: '#c8a038', emissive: '#2a1a00' });
  pot.add(mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.025, 9), gold, 0, 0.19, 0));
  for (let i = 0; i < 7; i++) {
    const c = mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.007, 8), gold, Math.cos(i * 2.1) * 0.045, 0.208 + (i % 3) * 0.008, Math.sin(i * 2.1) * 0.045);
    c.rotation.set(Math.sin(i) * 0.5, 0, Math.cos(i * 1.7) * 0.5);
    pot.add(c);
  }
  const money = dynTex(48, 32);
  pot.add(mesh(new THREE.PlaneGeometry(0.17, 0.113), new THREE.MeshLambertMaterial({ map: money.tex, transparent: true, alphaTest: 0.5 }), 0, 0.09, 0.117));
  pot.position.set(-0.5, TABLE, -1.0);
  faceEye(pot);
  scene.add(pot);
  const setMoney = (n: number) => {
    const x = money.ctx;
    x.clearRect(0, 0, 48, 32);
    const s = n >= 1000 ? `${Math.floor(n / 1000)},${String(n % 1000).padStart(3, '0')}` : String(n);
    const digits = s.replace(',', '');
    const k = digits.length > 3 ? 2 : 3;
    const w = digits.length * 4 * k - k + (s.includes(',') ? 3 : 0);
    let x0 = 24 - w / 2;
    for (const ch of s) {
      if (ch === ',') {
        x.fillStyle = '#e8e0cc';
        x.fillRect(x0, 11 + 2 * k, 2, 3);
        x0 += 3;
        continue;
      }
      pixDigits(x, ch, x0 + 1.5 * k, 11, k, '#e8e0cc');
      x0 += 4 * k;
    }
    x.fillStyle = '#e8e0cc';
    x.fillRect(19, 22, 10, 1);
    x.fillRect(19, 30, 10, 1);
    x.fillRect(18, 23, 1, 7);
    x.fillRect(29, 23, 1, 7);
    x.fillRect(22, 25, 4, 1);
    x.fillRect(22, 28, 4, 1);
    x.fillRect(21, 25, 1, 4);
    money.flush();
  };

  // Tin can of rods, the count painted on it.
  const ebox = new THREE.Group();
  ebox.add(mesh(new THREE.CylinderGeometry(0.055, 0.052, 0.15, 9, 1, true), lambert({ map: tx.plate, color: '#c8c0b8', side: THREE.DoubleSide }), 0, 0.075, 0, true));
  ebox.add(mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.01, 9), dark, 0, 0.005, 0));
  // Each rod stands on the can's floor and leans out against the rim, so none goes through the tin.
  const rodFeet: THREE.Group[] = [];
  for (let i = 0; i < 12; i++) {
    const a = i * 2.4, r = 0.012 + 0.012 * ((i * 7) % 5) / 4;
    const c = Math.cos(a), sn = Math.sin(a);
    const foot = new THREE.Group();
    rodFeet.push(foot);
    foot.position.set(c * r, 0.01, sn * r);
    foot.quaternion.setFromAxisAngle(new THREE.Vector3(sn, 0, -c), Math.min(0.14, (0.045 - r) / 0.15));
    foot.add(boxAt(0.005, 0.32, 0.005, i % 3 ? lambert({ color: '#8a8478' }) : iron, 0, 0.16, 0, true));
    ebox.add(foot);
  }
  const rods = dynTex(24, 16);
  ebox.add(mesh(new THREE.PlaneGeometry(0.08, 0.053), new THREE.MeshLambertMaterial({ map: rods.tex, transparent: true, alphaTest: 0.5 }), 0, 0.075, 0.056));
  ebox.position.set(-0.12, TABLE, -1.06);
  faceEye(ebox);
  tag(ebox, 'electrodes');
  scene.add(ebox);
  pick.push(ebox);
  const setRods = (n: number) => {
    rods.ctx.clearRect(0, 0, 24, 16);
    pixDigits(rods.ctx, String(n), 12, 8, 3, '#e8e0cc');
    rods.flush();
  };

  // Welding mask on a painted post at the back corner: the arrow and the mask say SPACE lowers it.
  const maskG = new THREE.Group();
  maskG.add(mesh(new THREE.BoxGeometry(0.07, 0.34, 0.07), lambert({ map: postTex(), color: '#d8ccbc' }), 0, 0.17, 0));
  const helmet = new THREE.Group();
  const shell = lambert({ map: tx.leather, color: '#b0a090' });
  helmet.add(mesh(new THREE.BoxGeometry(0.2, 0.24, 0.16), shell, 0, 0, 0, true));
  helmet.add(mesh(new THREE.BoxGeometry(0.17, 0.08, 0.08), shell, 0, 0.14, -0.02, true));
  helmet.add(mesh(new THREE.BoxGeometry(0.12, 0.045, 0.02), lambert({ color: '#0c140e' }), 0, 0.03, 0.085));
  helmet.add(mesh(new THREE.BoxGeometry(0.15, 0.08, 0.02), dark, 0, 0.03, 0.078));
  helmet.add(mesh(new THREE.BoxGeometry(0.23, 0.025, 0.025), iron, 0, 0.03, 0));
  helmet.position.set(0, 0.44, 0);
  helmet.rotation.x = -0.08;
  maskG.add(helmet);
  maskG.position.set(-0.86, TABLE, -0.98);
  faceEye(maskG);
  scene.add(maskG);

  // Heap of jobs waiting (left) and the stack of mended work (right), like dirty and clean plates.
  const heap = new THREE.Group();
  const scrap: THREE.Object3D[] = [];
  let ss = 99;
  const sr = () => (ss = (ss * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 9; i++) {
    const kind = i % 3;
    const m = i % 2 ? iron : rustM;
    const o =
      kind === 0
        ? boxAt(0.18 + sr() * 0.08, 0.012, 0.12 + sr() * 0.06, m, 0, 0, 0, true)
        : kind === 1
          ? mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 6), m, 0, 0, 0, true)
          : boxAt(0.2, 0.025, 0.025, m, 0, 0, 0, true);
    if (kind === 1) o.rotation.z = Math.PI / 2;
    o.position.set((sr() - 0.5) * 0.2, 0.1 + i * 0.018, (sr() - 0.5) * 0.14);
    o.rotation.set((sr() - 0.5) * 0.6, sr() * 3, (sr() - 0.5) * 0.6);
    heap.add(o);
    scrap.push(o);
  }
  // A low crate the scrap leans in.
  heap.add(texBox(0.36, 0.12, 0.28, wood, 0, 0.06, 0, 0.25, true));
  heap.add(texBox(0.38, 0.03, 0.03, woodD, 0, 0.11, 0.14, 0.25));
  heap.add(texBox(0.38, 0.03, 0.03, woodD, 0, 0.11, -0.14, 0.25));
  heap.position.set(-0.6, TABLE, -0.66);
  tag(heap, 'pile');
  scene.add(heap);
  pick.push(heap);
  const pileSlot = new THREE.Group();
  pileSlot.position.set(-0.6, TABLE + 0.14, -0.66);
  pileSlot.rotation.y = 0.25;
  scene.add(pileSlot);
  const doneStack = new THREE.Group();
  const done: THREE.Object3D[] = [];
  for (let i = 0; i < 12; i++) {
    const o = boxAt(0.22, 0.016, 0.16, i % 2 ? rustM : iron, (sr() - 0.5) * 0.02, 0.01 + i * 0.018, (sr() - 0.5) * 0.02, true);
    o.rotation.y = (sr() - 0.5) * 0.3;
    // A bright bead across each mended piece.
    o.add(boxAt(0.012, 0.006, 0.15, lambert({ color: '#8a8c92' }), 0.02, 0.011, 0));
    o.visible = false;
    doneStack.add(o);
    done.push(o);
  }
  doneStack.position.set(0.6, TABLE, -0.66);
  tag(doneStack, 'done');
  scene.add(doneStack);
  pick.push(doneStack);
  const setPiles = (waiting: number, nDone: number) => {
    scrap.forEach((o, i) => (o.visible = i < Math.min(scrap.length, waiting * 2 + 1)));
    done.forEach((o, i) => (o.visible = i < Math.min(done.length, nDone)));
  };
  // Chipping hammer lying on the bench when it isn't in the hand.
  const restHammer = new THREE.Group();
  restHammer.add(boxAt(0.065, 0.016, 0.016, iron, 0, 0.008, 0, true));
  restHammer.add(boxAt(0.012, 0.012, 0.2, lambert({ map: tx.wood, color: '#d8c8b0' }), 0.01, 0.006, 0.1, true));
  restHammer.position.set(0.36, TABLE, -0.42);
  restHammer.rotation.y = -0.6;
  scene.add(restHammer);
  // Bench vise bolted at the back right, an oil can beside it.
  const vise = new THREE.Group();
  vise.add(boxAt(0.14, 0.05, 0.1, paintM, 0, 0.025, 0, true));
  vise.add(boxAt(0.05, 0.09, 0.08, paintM, -0.045, 0.095, 0, true));
  vise.add(boxAt(0.05, 0.09, 0.08, paintM, 0.045, 0.095, 0, true));
  const screw = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 5), iron, 0.13, 0.09, 0, true);
  screw.rotation.z = Math.PI / 2;
  vise.add(screw);
  vise.add(boxAt(0.012, 0.012, 0.1, iron, 0.2, 0.09, 0, true));
  vise.position.set(0.6, TABLE, -1.0);
  vise.rotation.y = -0.3;
  scene.add(vise);
  const oil = new THREE.Group();
  oil.add(mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.06, 8), lambert({ color: '#5a4a2c' }), 0, 0.03, 0, true));
  const spout = mesh(new THREE.CylinderGeometry(0.004, 0.008, 0.12, 5), iron, 0.03, 0.1, 0, true);
  spout.rotation.z = -0.6;
  oil.add(spout);
  oil.position.set(0.72, TABLE, -0.82);
  scene.add(oil);
  // Nuts and bolts scattered by the job.
  for (let i = 0; i < 7; i++) {
    const n = mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.007, 6), iron, -0.35 + (i * 0.37) % 0.9, TABLE + 0.004, -0.36 - (i % 3) * 0.05, true);
    scene.add(n);
  }

  // Barrel by the door.
  const barrel = new THREE.Group();
  barrel.add(mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.9, 10), lambert({ map: barrelTex(), color: '#c0b0a0' }), 0, 0.45, 0, true));
  barrel.add(mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.02, 10), woodD, 0, 0.9, 0));
  barrel.position.set(1.85, 0, -0.72);
  scene.add(barrel);

  /** Interactables get their own copies of materials so they can glow faintly when they are the next step. */
  const hiMats: Record<string, THREE.MeshLambertMaterial[]> = {};
  const glowable = (id: string, o: THREE.Object3D) => {
    const list: THREE.MeshLambertMaterial[] = (hiMats[id] = []);
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh || !(m.material as THREE.MeshLambertMaterial).isMeshLambertMaterial) return;
      const cl = (m.material as THREE.MeshLambertMaterial).clone();
      m.material = cl;
      list.push(cl);
    });
  };

  // --- The wall in front: chalk tally, ammeter, shelf with tags ------------------------
  // Chalkboard hung on a rope: a part, an arrow, a stack of mended work, and done / waiting.
  const board = new THREE.Group();
  const chalk = dynTex(48, 64);
  board.add(texBox(0.25, 0.32, 0.02, woodD, 0, 0, 0, 0.3));
  board.add(mesh(new THREE.PlaneGeometry(0.22, 0.29), new THREE.MeshLambertMaterial({ map: chalk.tex, color: '#ffffff' }), 0, 0, 0.012));
  for (const s of [-1, 1]) {
    const rope = boxAt(0.005, 0.14, 0.005, lambert({ color: '#8a7a5a' }), s * 0.06, 0.21, 0.0);
    rope.rotation.z = -s * 0.6;
    board.add(rope);
  }
  const boardTags: THREE.Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const t = mesh(new THREE.PlaneGeometry(0.036, 0.044), paper, -0.09 + i * 0.036, -0.15, 0.016);
    t.rotation.z = ((i * 37) % 7 - 3) * 0.05;
    t.visible = false;
    board.add(t);
    boardTags.push(t);
  }
  board.position.set(-0.34, 1.13, BACK_Z + 0.02);
  board.rotation.z = -0.03;
  tag(board, 'board');
  scene.add(board);
  pick.push(board);
  const setOrders = (nDone: number, waiting: number) => {
    const x = chalk.ctx;
    x.fillStyle = '#1e2422';
    x.fillRect(0, 0, 48, 64);
    x.globalAlpha = 0.18;
    x.fillStyle = '#c8ccc4';
    for (let i = 0; i < 12; i++) x.fillRect((i * 13) % 44, (i * 29) % 60, 6 + (i % 3) * 4, 1);
    x.globalAlpha = 1;
    const ink = '#d8dcd4';
    x.fillStyle = ink;
    x.fillRect(4, 8, 14, 1);
    x.fillRect(4, 22, 14, 1);
    x.fillRect(4, 8, 1, 15);
    x.fillRect(17, 8, 1, 15);
    x.fillRect(7, 15, 3, 1);
    x.fillRect(10, 13, 1, 3);
    x.fillRect(11, 13, 3, 1);
    x.fillRect(21, 15, 7, 1);
    x.fillRect(26, 13, 1, 5);
    x.fillRect(27, 14, 1, 3);
    for (let i = 0; i < 3; i++) {
      x.fillRect(31, 10 + i * 4, 12, 1);
      x.fillRect(31, 13 + i * 4, 12, 1);
      x.fillRect(31, 10 + i * 4, 1, 3);
      x.fillRect(42, 10 + i * 4, 1, 3);
    }
    pixDigits(x, String(nDone).padStart(2, '0'), 12, 40, 2, ink);
    x.fillRect(22, 36, 1, 9);
    pixDigits(x, String(waiting).padStart(2, '0'), 33, 40, 2, ink);
    x.fillRect(19, 52, 10, 1);
    x.fillRect(19, 61, 10, 1);
    x.fillRect(18, 53, 1, 8);
    x.fillRect(29, 53, 1, 8);
    chalk.flush();
  };

  // Ammeter on the wall: the needle and the number follow the river's current.
  const gauge = new THREE.Group();
  gauge.add(texBox(0.34, 0.27, 0.016, rustM, 0, 0, -0.012, 0.2));
  gauge.add(mesh(new THREE.PlaneGeometry(0.28, 0.175), new THREE.MeshLambertMaterial({ map: bigDialTex(), color: '#ffffff', emissive: '#141210' }), 0, 0.03, 0.022));
  const needle = new THREE.Group();
  needle.add(boxAt(0.007, 0.11, 0.005, dark, 0, 0.055, 0));
  needle.position.set(0, -0.05, 0.028);
  gauge.add(needle);
  const gCount = counterTex();
  gauge.add(mesh(new THREE.PlaneGeometry(0.2, 0.07), new THREE.MeshBasicMaterial({ map: gCount.tex, color: '#ffffff' }), 0, -0.1, 0.022));
  for (const [x, y] of [[-0.15, 0.115], [0.15, 0.115], [-0.15, -0.115], [0.15, -0.115]]) gauge.add(boxAt(0.016, 0.016, 0.01, dark, x, y, 0.024));
  gauge.position.set(0.12, 1.12, BACK_Z + 0.03);
  gauge.scale.setScalar(0.92);

  tag(gauge, 'gauge');
  pick.push(gauge);
  scene.add(gauge);
  let gShown = -1;
  const setGauge = (I: number) => {
    const f = Math.max(0, Math.min(1.5, I)) / 1.5;
    needle.rotation.z = Math.PI / 2 - f * Math.PI;
    const a = Math.round(I * 110);
    if (a !== gShown) {
      gShown = a;
      gCount.redraw(String(a).padStart(3, '0'));
    }
  };
  // Copper wiring: window → ammeter → shelf.
  const wire = (a: THREE.Vector3, b: THREE.Vector3) => {
    const len = a.distanceTo(b);
    const w = boxAt(0.01, len, 0.01, copper, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    w.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    scene.add(w);
  };
  const wz = BACK_Z + 0.015;
  wire(new THREE.Vector3(-0.46, 1.36, wz), new THREE.Vector3(0.07, 1.36, wz));
  wire(new THREE.Vector3(0.07, 1.36, wz), new THREE.Vector3(0.11, 1.24, wz));
  wire(new THREE.Vector3(0.28, 1.2, wz), new THREE.Vector3(0.37, 1.32, wz));
  wire(new THREE.Vector3(0.37, 1.32, wz), new THREE.Vector3(1.2, 1.32, wz));
  wire(new THREE.Vector3(0.26, 1.04, wz), new THREE.Vector3(0.28, 0.92, wz));

  // Shelf of things for sale; a paper tag with the price hangs under each one.
  const SHELF_Y = 1.03;
  scene.add(texBox(0.5, 0.03, 0.2, wood, 0.58, SHELF_Y, BACK_Z + 0.1, 0.3));
  for (const x of [0.35, 0.81]) scene.add(texBox(0.03, 0.1, 0.16, woodD, x, SHELF_Y - 0.06, BACK_Z + 0.08, 0.3));
  const signMat = new THREE.MeshLambertMaterial({ map: signTex(signText), color: '#ffffff', emissive: '#2a2016' });
  const sign = mesh(new THREE.PlaneGeometry(0.38, 0.1), signMat, 0.6, 1.25, BACK_Z + 0.03);
  scene.add(sign);
  // The sign opens the craft book.
  tag(sign, 'craft');
  pick.push(sign);
  glowable('craft', sign);
  for (const x of [0.48, 0.68]) scene.add(boxAt(0.004, 0.08, 0.004, dark, x, 1.3, BACK_Z + 0.03));
  const shelfItems: Record<string, THREE.Object3D> = {};
  const ownedItems: Record<string, THREE.Object3D> = {};
  const battery = (lit: boolean) => {
    const g = new THREE.Group();
    const face = lambert({ map: batteryTex(), color: '#ffffff', emissive: lit ? '#0a0a04' : '#000000' });
    const body = copperB;
    g.add(mesh(new THREE.BoxGeometry(0.1, 0.065, 0.06), [body, body, body, body, face, body], 0, 0.0325, 0, true));
    for (const x of [-0.03, 0.03]) g.add(mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.012, 6), x < 0 ? copper : dark, x, 0.07, 0));
    return g;
  };
  const models: Record<string, () => THREE.Object3D> = {
    rods: () => {
      const g = new THREE.Group();
      for (let i = 0; i < 9; i++) g.add(boxAt(0.005, 0.005, 0.12, lambert({ color: '#8a7a5a' }), (i % 3) * 0.007 - 0.007, 0.003 + Math.floor(i / 3) * 0.006, 0));
      g.add(boxAt(0.03, 0.02, 0.012, copper, 0, 0.008, 0));
      g.rotation.y = 0.5;
      return g;
    },
    glass: () => {
      const g = new THREE.Group();
      const gl = boxAt(0.08, 0.05, 0.008, glassM, 0, 0.03, 0);
      gl.rotation.x = -0.2;
      g.add(gl);
      g.add(boxAt(0.085, 0.008, 0.012, dark, 0, 0.056, 0.005));
      return g;
    },
    jar: () => battery(true),
    cable: () => {
      const g = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const t = mesh(new THREE.TorusGeometry(0.035 - i * 0.004, 0.008, 4, 10), copper, 0, 0.02 + i * 0.008, 0);
        t.rotation.x = Math.PI / 2;
        g.add(t);
      }
      return g;
    },
    apron: () => {
      const g = new THREE.Group();
      const a = boxAt(0.08, 0.11, 0.008, leather, 0, 0.055, 0);
      a.rotation.x = -0.12;
      g.add(a);
      return g;
    },
    wheel: () => {
      const g = new THREE.Group();
      const drum = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.07, 8), copper, 0, 0.04, 0, true);
      drum.rotation.z = Math.PI / 2;
      g.add(drum);
      for (const x of [-0.04, 0.04]) g.add(boxAt(0.012, 0.07, 0.06, iron, x, 0.035, 0));
      const pul = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.012, 8), dark, 0.055, 0.04, 0);
      pul.rotation.z = Math.PI / 2;
      g.add(pul);
      g.add(boxAt(0.1, 0.008, 0.065, iron, 0, 0.004, 0));
      return g;
    },
  };
  for (const u of data.upgrades) {
    if (u.slot < 0) continue;
    const o = (models[u.model] ?? models.rods)();
    o.position.set(0.37 + u.slot * 0.084, SHELF_Y + 0.016, BACK_Z + 0.11);
    o.scale.setScalar(0.8);
    const tg = new THREE.Group();
    const t = mesh(new THREE.PlaneGeometry(0.075, 0.044), new THREE.MeshLambertMaterial({ map: priceTag(u.cost), color: '#e8dcc0' }), 0, -0.085, 0.1);
    t.rotation.z = Math.PI / 2 + (u.slot % 2 ? 0.12 : -0.1);
    tg.add(t);
    tg.add(boxAt(0.0015, 0.045, 0.0015, lambert({ color: '#8a7a5a' }), 0, -0.04, 0.1));
    o.add(tg);
    tag(o, 'shelf:' + u.id);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.2), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(0, -0.01, 0.04);
    hit.userData.pick = 'shelf:' + u.id;
    o.add(hit);
    o.visible = false;
    scene.add(o);
    shelfItems[u.id] = o;
    pick.push(o);
    glowable('shelf:' + u.id, o);
  }
  // Bought things live on the bench: the battery by the can, the thick cable to the holder.
  const ownedJar = battery(true);
  ownedJar.position.set(0.3, TABLE, -1.04);
  ownedJar.scale.setScalar(1.3);
  ownedJar.visible = false;
  tag(ownedJar, 'own:jar');
  pick.push(ownedJar);
  scene.add(ownedJar);
  ownedItems.jar = ownedJar;
  // What the craft book bought stands in the workshop. The guild's charter on the wall by the door.
  {
    const ch = new THREE.Group();
    ch.add(boxAt(0.012, 0.36, 0.28, woodD, 0, 0, 0));
    ch.add(mesh(new THREE.PlaneGeometry(0.24, 0.32), lambert({ color: '#d8c49a' }), -0.008, 0, 0));
    for (let i = 0; i < 6; i++) ch.add(mesh(new THREE.PlaneGeometry(0.16 - (i % 3) * 0.03, 0.008), lambert({ color: '#6a5a44' }), -0.009, 0.1 - i * 0.032, 0));
    const seal = mesh(new THREE.CircleGeometry(0.026, 10), lambert({ color: '#8a1c14' }), -0.01, -0.11, 0.06);
    ch.add(seal);
    ch.add(boxAt(0.003, 0.05, 0.012, lambert({ color: '#a8241a' }), -0.009, -0.15, 0.06));
    // The paper faces into the room (−x).
    ch.children.forEach((c) => {
      const g = (c as THREE.Mesh).geometry;
      if (g instanceof THREE.PlaneGeometry || g instanceof THREE.CircleGeometry) c.rotation.y = -Math.PI / 2;
    });
    ch.position.set(RX - 0.01, 1.5, -0.12);
    tag(ch, 'own:guild');
    scene.add(ch);
    ownedItems.guild = ch;
  }
  // The needle scaler on a hook over the bench, right of the ammeter: a steel barrel, a bundle of needles.
  {
    const nd = new THREE.Group();
    const steel = lambert({ map: tx.iron, color: '#d8d4d0', emissive: '#0e0e0e' });
    nd.add(mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.2, 10), steel, 0, -0.1, 0, true));
    nd.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.06, 8), dark, 0, -0.23, 0));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      nd.add(boxAt(0.003, 0.05, 0.003, iron, Math.cos(a) * 0.008, -0.285, Math.sin(a) * 0.008));
    }
    nd.add(boxAt(0.03, 0.07, 0.03, woodD, 0.03, -0.05, 0));
    nd.add(boxAt(0.006, 0.04, 0.03, dark, 0, 0.02, -0.02));
    nd.position.set(0.36, 1.24, BACK_Z + 0.05);
    nd.rotation.z = 0.08;
    tag(nd, 'own:needle');
    scene.add(nd);
    ownedItems.needle = nd;
  }
  // The machine's own lamps over the ammeter: one more lit for each step of power bought.
  {
    const glassOff = lambert({ color: '#3a3430' });
    const lampAt = (x: number, color: string, id: string) => {
      scene.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 8), dark, x, 1.285, BACK_Z + 0.03).rotateX(Math.PI / 2));
      scene.add(mesh(new THREE.SphereGeometry(0.012, 8, 6), glassOff, x, 1.285, BACK_Z + 0.042));
      const on = mesh(new THREE.SphereGeometry(0.0125, 8, 6), new THREE.MeshBasicMaterial({ color }), x, 1.285, BACK_Z + 0.042);
      on.visible = false;
      scene.add(on);
      ownedItems[id] = on;
    };
    lampAt(0.03, '#ff5a2a', 'hotstart');
    lampAt(0.08, '#ffb030', 'boost2');
    lampAt(0.13, '#ffd860', 'magnet');
    lampAt(0.18, '#a8ff60', 'boost3');
    lampAt(0.23, '#60d8ff', 'autotempo');
  }
  // The wire feeder: a spool of copper wire on a bracket at the back of the bench.
  {
    const sp = new THREE.Group();
    const drum = mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 16), copper, 0, 0, 0, true);
    drum.rotation.z = Math.PI / 2;
    sp.add(drum);
    for (const x of [-0.03, 0.03]) {
      const fl = mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.006, 16), dark, x, 0, 0);
      fl.rotation.z = Math.PI / 2;
      sp.add(fl);
    }
    sp.add(boxAt(0.1, 0.012, 0.05, iron, 0, -0.08, 0));
    for (const x of [-0.045, 0.045]) sp.add(boxAt(0.008, 0.08, 0.01, iron, x, -0.04, 0));
    sp.position.set(-0.08, TABLE + 0.088, BACK_Z + 0.12);
    tag(sp, 'own:semiauto');
    scene.add(sp);
    ownedItems.semiauto = sp;
  }
  // The auto-weld: a brass box with a geared arm on the shelf beside the ammeter.
  {
    const aw = new THREE.Group();
    const brass = lambert({ color: '#a88048', emissive: '#0a0602' });
    aw.add(boxAt(0.09, 0.07, 0.06, brass, 0, 0.035, 0, true));
    const gear = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.01, 10), dark, 0, 0.04, 0.035);
    gear.rotation.x = Math.PI / 2;
    aw.add(gear);
    aw.add(boxAt(0.012, 0.09, 0.012, brass, 0.03, 0.11, 0));
    aw.add(boxAt(0.06, 0.012, 0.012, brass, 0.0, 0.155, 0));
    aw.add(mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff4020' }), -0.03, 0.08, 0.02));
    aw.position.set(-0.25, TABLE + 0.006, BACK_Z + 0.13);
    aw.scale.setScalar(0.85);
    tag(aw, 'own:autoweld');
    scene.add(aw);
    ownedItems.autoweld = aw;
  }
  // The rod oven: a little iron cabinet on the floor by the bench, its lamp glowing red.
  {
    const ov = new THREE.Group();
    ov.add(texBox(0.2, 0.28, 0.2, rustM, 0, 0.14, 0, 0.3));
    ov.add(boxAt(0.16, 0.2, 0.006, iron, 0, 0.14, 0.102));
    ov.add(boxAt(0.012, 0.06, 0.02, dark, 0.06, 0.14, 0.11));
    ov.add(mesh(new THREE.SphereGeometry(0.01, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff3010' }), -0.06, 0.25, 0.106));
    ov.add(boxAt(0.03, 0.06, 0.03, dark, 0, 0.31, 0));
    ov.position.set(0.62, 0, -0.95);
    ov.rotation.y = -0.4;
    tag(ov, 'own:oven');
    scene.add(ov);
    ownedItems.oven = ov;
  }
  // On the mask: the head lamp, the gold lens, the cell of the auto-darkening glass.
  {
    const hl = new THREE.Group();
    hl.add(mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.04, 10), dark, 0, 0, 0).rotateX(Math.PI / 2));
    hl.add(mesh(new THREE.CircleGeometry(0.02, 10), new THREE.MeshBasicMaterial({ color: '#fff4c8' }), 0, 0, 0.021));
    hl.position.set(0, 0.15, 0.03);
    helmet.add(hl);
    ownedItems.headlamp = hl;
    const ln = mesh(new THREE.BoxGeometry(0.12, 0.045, 0.004), lambert({ color: '#c8a040', emissive: '#3a2a08' }), 0, 0.03, 0.09);
    helmet.add(ln);
    ownedItems.lens = ln;
    const cell = mesh(new THREE.BoxGeometry(0.05, 0.014, 0.004), new THREE.MeshBasicMaterial({ color: '#203a70' }), 0, 0.075, 0.09);
    helmet.add(cell);
    ownedItems.autodark = cell;
  }
  // A wooden elbow rest on the near edge of the bench, under the welding arm; a pad of leather on top.
  {
    const rs = new THREE.Group();
    rs.add(boxAt(0.14, 0.05, 0.07, woodD, 0, 0.025, 0, true));
    rs.add(boxAt(0.12, 0.016, 0.06, leather, 0, 0.058, 0));
    for (const x of [-0.05, 0.05]) rs.add(boxAt(0.012, 0.012, 0.012, iron, x, 0.068, 0.02));
    rs.position.set(0.17, TABLE + 0.006, -0.44);
    rs.rotation.y = -0.25;
    tag(rs, 'own:rest');
    rs.visible = false;
    scene.add(rs);
    ownedItems.rest = rs;
  }
  // The turntable: an iron disc on a pivot under the work.
  {
    const tt = new THREE.Group();
    // It lies on the bench plate (its top 6 mm up), barely under the work.
    tt.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.003, 28), iron, 0, 0.0075, 0));
    const rim = mesh(new THREE.TorusGeometry(0.2, 0.006, 4, 28), dark, 0, 0.009, 0);
    rim.rotation.x = Math.PI / 2;
    tt.add(rim);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      tt.add(boxAt(0.012, 0.004, 0.012, dark, Math.cos(a) * 0.17, 0.01, Math.sin(a) * 0.17));
    }
    tt.position.set(BENCH.x, TABLE, BENCH.z);
    tag(tt, 'own:turntable');
    scene.add(tt);
    ownedItems.turntable = tt;
  }
  // The forged "Master" sign over the door, inside: an iron plate on scrolls with a brass anvil.
  {
    const sg = new THREE.Group();
    sg.add(boxAt(0.02, 0.22, 0.64, lambert({ map: tx.iron, color: '#6a645e', emissive: '#0a0806' }), 0, 0, 0, true));
    sg.add(boxAt(0.024, 0.18, 0.6, lambert({ map: tx.iron, color: '#b4aca4', emissive: '#16120e' }), -0.004, 0, 0));
    const brassM = lambert({ color: '#f0c060', emissive: '#3a2408' });
    sg.add(boxAt(0.01, 0.03, 0.2, brassM, -0.02, 0.02, 0));
    sg.add(boxAt(0.01, 0.03, 0.08, brassM, -0.02, -0.015, 0));
    sg.add(boxAt(0.01, 0.022, 0.16, brassM, -0.02, -0.05, 0));
    for (const z of [-0.36, 0.36]) {
      const sc = mesh(new THREE.TorusGeometry(0.04, 0.008, 4, 10, Math.PI * 1.5), dark, 0, 0.05, z);
      sc.rotation.y = Math.PI / 2;
      sg.add(sc);
    }
    sg.position.set(RX - 0.03, 2.2, 0.675);
    tag(sg, 'own:sign');
    scene.add(sg);
    ownedItems.sign = sg;
  }
  // The apprentice's store by the door: a crate of finished jobs, to be sold from here.
  const storeCrate = new THREE.Group();
  {
    storeCrate.add(texBox(0.36, 0.26, 0.3, woodD, 0, 0.13, 0, 0.4));
    storeCrate.add(boxAt(0.37, 0.02, 0.31, iron, 0, 0.24, 0));
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.36), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 0.2;
    hit.userData.pick = 'store';
    storeCrate.add(hit);
    storeCrate.position.set(RX - 0.32, 0, 1.45);
    tag(storeCrate, 'store');
    scene.add(storeCrate);
    pick.push(storeCrate);
    glowable('store', storeCrate);
    ownedItems.apprentice = storeCrate;
  }
  const storeGoods: THREE.Object3D[] = [];
  for (let i = 0; i < 6; i++) {
    const it = boxAt(0.08, 0.06, 0.08, i % 2 ? rustM : iron, -0.11 + (i % 3) * 0.11, 0.29 + Math.floor(i / 3) * 0.06, (i % 2 ? 0.05 : -0.05));
    it.visible = false;
    storeCrate.add(it);
    storeGoods.push(it);
  }
  const setStore = (n: number) => storeGoods.forEach((g, i) => (g.visible = i < n));
  // Long rods stand taller in the can.
  const setLongRods = (on: boolean) => rodFeet.forEach((f) => (f.scale.y = on ? 1.45 : 1));
  // Rods on a shelf over the bench: a pack of each kind bought at the shop, and a tin of stubs at the end.
  // The pack in use stands forward over a lit strip; a tag on each says how many rods are left; an empty
  // pack is dark.
  const packShelf = new THREE.Group();
  const PW = 0.054;
  const nP = data.rods.length;
  packShelf.add(boxAt(PW * nP + 0.03, 0.012, 0.07, woodD, 0, 0, 0, true));
  for (const x of [-1, 1]) packShelf.add(boxAt(0.012, 0.05, 0.05, dark, x * (PW * nP * 0.5 - 0.01), -0.03, -0.01));
  const packMark = mesh(new THREE.BoxGeometry(0.05, 0.004, 0.006), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffc860').multiplyScalar(1.6) }), 0, 0.004, 0.036);
  packShelf.add(packMark);
  const packX = (i: number) => (i - (nP - 1) / 2) * PW;
  const packs: { o: THREE.Group; tag: THREE.Mesh; n: number; mats: THREE.MeshLambertMaterial[]; base: THREE.Color[] }[] = [];
  data.rods.forEach((d, i) => {
    const o = new THREE.Group();
    const key = 'pack:' + d.id;
    if (d.id === 'stub') {
      // A tin of stubs: short ends of rods standing in it.
      o.add(mesh(new THREE.CylinderGeometry(0.02, 0.018, 0.045, 8), lambert({ map: tx.iron, color: '#8a8278' }), 0, 0.0225, 0, true));
      for (let k = 0; k < 6; k++) o.add(boxAt(0.003, 0.02 + (k % 3) * 0.008, 0.003, lambert({ color: d.rod }), Math.cos(k) * 0.009, 0.05, Math.sin(k) * 0.009));
    } else {
      const box = new THREE.Color(d.rod).multiplyScalar(0.8);
      o.add(boxAt(0.042, 0.068, 0.026, lambert({ color: box }), 0, 0.04, 0, true));
      o.add(boxAt(0.0435, 0.014, 0.0275, lambert({ color: d.id === 'master' ? '#f4dc8c' : '#d8cdb0' }), 0, 0.048, 0));
      for (const x of [-0.011, 0, 0.011]) o.add(boxAt(0.003, 0.03, 0.003, lambert({ color: d.rod }), x, 0.084, -0.004));
    }
    const tg = mesh(new THREE.PlaneGeometry(0.04, 0.024), new THREE.MeshLambertMaterial({ map: priceTag(0), color: '#e8dcc0' }), 0, -0.028, 0.037);
    tg.rotation.z = i % 2 ? 0.08 : -0.06;
    tg.visible = d.id !== 'stub';
    o.add(tg);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.13, 0.06), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(0, 0.04, 0.01);
    hit.userData.pick = key;
    o.add(hit);
    o.position.x = packX(i);
    tag(o, key);
    packShelf.add(o);
    pick.push(o);
    glowable(key, o);
    const mats = hiMats[key];
    packs.push({ o, tag: tg, n: -1, mats, base: mats.map((m) => m.color.clone()) });
  });
  packShelf.position.set(-0.34, 1.1, BACK_Z + 0.05);
  scene.add(packShelf);
  /** How many rods are left in each pack (in data order), and which kind is in use. */
  const setPacks = (stock: number[], picked: string) => {
    packs.forEach((p, i) => {
      const d = data.rods[i];
      const n = stock[i] ?? 0;
      const on = d.id === 'stub' || n > 0;
      p.mats.forEach((m, j) => m.color.copy(p.base[j]).multiplyScalar(on ? 1 : 0.3));
      if (n !== p.n && d.id !== 'stub') {
        const m = p.tag.material as THREE.MeshLambertMaterial;
        m.map?.dispose();
        m.map = priceTag(n);
        m.needsUpdate = true;
        p.n = n;
      }
      p.o.position.z = d.id === picked ? 0.018 : 0;
    });
    packMark.position.x = packX(Math.max(0, data.rods.findIndex((d) => d.id === picked)));
  };
  setPacks([], 'plain');

  glowable('board', board);
  glowable('electrodes', ebox);
  glowable('pile', heap);
  glowable('done', doneStack);

  // The estate map, pinned to the wall right of the shelf: a drawn plan in a frame; a red pin stands in it
  // while something waits to be sold.
  const mapBoard = new THREE.Group();
  {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 44;
    const x = c.getContext('2d')!;
    const f = (col: string, X: number, Y: number, w: number, h: number) => {
      x.fillStyle = col;
      x.fillRect(X, Y, w, h);
    };
    f('#d8c49a', 0, 0, 64, 44);
    for (let i = 0; i < 160; i++) f(i % 2 ? '#c4ac80' : '#e6d6b0', (i * 37) % 64, (i * 23) % 44, 1, 1);
    for (let y = 0; y < 44; y++) f('#6a8aa0', 6 + Math.round(Math.sin(y * 0.2) * 2), y, 4, 1);
    f('#a8885c', 32, 21, 30, 3);
    f('#6a3a2a', 27, 16, 10, 3);
    f('#a07850', 28, 19, 8, 6);
    for (const [px, py] of [[16, 5], [30, 4], [46, 5], [16, 20], [46, 30], [16, 34], [30, 35]]) {
      f('#4a3420', px, py, 10, 1);
      f('#4a3420', px, py + 7, 10, 1);
      f('#4a3420', px, py, 1, 8);
      f('#4a3420', px + 9, py, 1, 8);
    }
    for (let i = 0; i < 3; i++) f(i % 2 ? '#e8dcc0' : '#a8402a', 56 + i * 2, 17, 2, 2);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    mapBoard.add(texBox(0.58, 0.44, 0.03, woodD, 0, 0, 0, 0.4));
    mapBoard.add(mesh(new THREE.PlaneGeometry(0.52, 0.38), lambert({ map: tex }), 0, 0, 0.017));
  }
  const mapPin = new THREE.Group();
  mapPin.add(boxAt(0.006, 0.05, 0.006, dark, 0, 0.0, 0.04));
  mapPin.add(boxAt(0.03, 0.022, 0.006, lambert({ color: '#c8402a', emissive: '#501008' }), 0.016, 0.014, 0.04));
  mapPin.position.set(0.02, 0.02, 0);
  mapPin.visible = false;
  mapBoard.add(mapPin);
  mapBoard.position.set(1.72, 1.4, BACK_Z + 0.03);
  // A small wall lamp over the map, so it reads from across the room (it goes with the board).
  {
    mapBoard.add(boxAt(0.012, 0.012, 0.16, dark, 0, 0.36, 0.08));
    mapBoard.add(mesh(new THREE.BoxGeometry(0.07, 0.05, 0.07), lambert({ color: '#2a2622', emissive: '#3a2008' }), 0, 0.36, 0.17));
    mapBoard.add(mesh(new THREE.BoxGeometry(0.04, 0.03, 0.04), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 1.3) }), 0, 0.33, 0.17));
    const ml = new THREE.PointLight('#ffb070', 0.8, 1.5, 1.6);
    ml.position.set(0, 0.28, 0.24);
    mapBoard.add(ml);
  }
  tag(mapBoard, 'map');
  scene.add(mapBoard);
  pick.push(mapBoard);
  glowable('map', mapBoard);

  // Apprentice at a small bench by the left wall (turn your head to see him).
  const appBench = new THREE.Group();
  appBench.add(texBox(0.7, 0.04, 0.5, wood, 0, 0.8, 0, 0.4));
  for (const x of [-0.3, 0.3]) appBench.add(texBox(0.06, 0.78, 0.4, woodD, x, 0.39, 0, 0.4));
  appBench.add(boxAt(0.2, 0.02, 0.14, iron, 0.05, 0.83, 0));
  appBench.position.set(-1.92, 0, 0.62);
  // A stub of candle in a tin on the apprentice's bench: his corner shows from across the room.
  {
    appBench.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.02, 8), iron, -0.25, 0.83, 0.15));
    appBench.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.05, 6), lambert({ color: '#d8ccb0', emissive: '#2a1a08' }), -0.25, 0.865, 0.15));
    appBench.add(mesh(new THREE.BoxGeometry(0.012, 0.022, 0.012), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3, 1.2) }), -0.25, 0.9, 0.15));
    const cl = new THREE.PointLight('#ffa860', 0.6, 1.4, 1.6);
    cl.position.set(-0.25, 0.98, 0.15);
    appBench.add(cl);
  }
  appBench.rotation.y = Math.PI / 2;
  scene.add(appBench);
  // A bar over his bench: how far along his job is.
  const appBar = new THREE.Group();
  appBar.add(boxAt(0.42, 0.045, 0.01, new THREE.MeshBasicMaterial({ color: '#1a120a' }), 0, 0, 0));
  const appFill = boxAt(0.4, 0.03, 0.012, new THREE.MeshBasicMaterial({ color: '#f0b850' }), 0, 0, 0.004);
  appFill.geometry.translate(0.2, 0, 0);
  appFill.position.x = -0.2;
  appBar.add(appFill);
  appBar.position.set(0, 1.5, 0.1);
  appBar.visible = false;
  appBench.add(appBar);
  const apprentice = figure({ cloak: '#3a3028', hood: '#4a3a2c', hat: 'cap', height: 1.5, coat: 'apron', role: 'smith', beard: 'none', hair: '#8a5a30', skin: '#d8a582' }, { skin: skinM });
  apprentice.position.set(-1.5, 0, 0.62);
  apprentice.rotation.y = Math.PI / 2;
  apprentice.visible = false;
  scene.add(apprentice);

  // --- Behind you: stove, coal, a cot, the switchboard; jars and the river window to the west -----
  const coal = lambert({ color: '#141414' });
  // A pot-bellied cast-iron stove: legs, ribbed belly, a door whose grille glows, the pipe into the wall.
  const stoveG = new THREE.Group();
  const castM = lambert({ map: tx.iron, color: '#7a726c' });
  for (const [lx, lz] of [[-0.17, -0.13], [0.17, -0.13], [-0.17, 0.13], [0.17, 0.13]] as [number, number][]) stoveG.add(mesh(new THREE.CylinderGeometry(0.022, 0.04, 0.14, 6), castM, lx, 0.07, lz, true));
  stoveG.add(mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.05, 14), castM, 0, 0.16, 0, true));
  const bellyProf = [[0.24, 0.18], [0.3, 0.29], [0.325, 0.44], [0.31, 0.6], [0.25, 0.7], [0.21, 0.74]].map(([rr, yy]) => new THREE.Vector2(rr, yy));
  stoveG.add(mesh(new THREE.LatheGeometry(bellyProf, 16), castM, 0, 0, 0, true));
  for (const ry of [0.32, 0.56]) {
    const rib = mesh(new THREE.TorusGeometry(ry === 0.32 ? 0.31 : 0.315, 0.012, 4, 18), castM, 0, ry, 0);
    rib.rotation.x = Math.PI / 2;
    stoveG.add(rib);
  }
  stoveG.add(mesh(new THREE.CylinderGeometry(0.24, 0.22, 0.04, 14), castM, 0, 0.76, 0, true));
  // The fire door: frame, glowing slits, and the fire seen through them.
  const fireMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff6a18').multiplyScalar(3) });
  stoveG.add(boxAt(0.2, 0.16, 0.03, dark, 0, 0.36, -0.31));
  for (let i = 0; i < 4; i++) stoveG.add(boxAt(0.022, 0.1, 0.01, fireMat, -0.06 + i * 0.04, 0.39, -0.328));
  stoveG.add(boxAt(0.14, 0.018, 0.01, fireMat, 0, 0.31, -0.328));
  stoveG.add(boxAt(0.03, 0.03, 0.03, copper, 0.11, 0.39, -0.33));
  // Glow spilling on the floor in front.
  const glowFloor = new THREE.Mesh(new THREE.CircleGeometry(0.45, 16), new THREE.MeshBasicMaterial({ color: '#ff6a20', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
  glowFloor.rotation.x = -Math.PI / 2;
  glowFloor.position.set(0, 0.004, -0.55);
  stoveG.add(glowFloor);
  // Pipe up and into the wall.
  stoveG.add(mesh(new THREE.CylinderGeometry(0.065, 0.065, 1.35, 9), castM, 0, 1.44, 0.04, true));
  const elbow = mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.32, 9), castM, 0, 2.12, 0.2, true);
  elbow.rotation.x = Math.PI / 2;
  stoveG.add(elbow);
  stoveG.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.04, 9), castM, 0, 1.0, 0.04));
  // A kettle keeps warm on top.
  stoveG.add(mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.11, 10), lambert({ color: '#3a3430' }), -0.1, 0.835, 0, true));
  stoveG.add(mesh(new THREE.TorusGeometry(0.06, 0.006, 3, 10, Math.PI), dark, -0.1, 0.9, 0));
  stoveG.position.set(-1.3, 0, 2.08);
  scene.add(stoveG);
  // The stove stands on a stone hearth; the wall behind it is bare brick, black from the fire.
  scene.add(texBox(0.9, 0.06, 0.8, blocksM, -1.3, 0.03, 2.0, 1.2, true));
  scene.add(texBox(1.3, 1.9, 0.02, brickM, -1.3, 0.95, FZ - 0.01, 1.8));
  const bin = new THREE.Group();
  bin.add(texBox(0.5, 0.36, 0.4, woodD, 0, 0.18, 0, 0.3, true));
  for (let i = 0; i < 10; i++) bin.add(mesh(new THREE.IcosahedronGeometry(0.05, 0), coal, (i % 4) * 0.1 - 0.15, 0.34 + (i % 2) * 0.03, Math.floor(i / 4) * 0.1 - 0.1));
  bin.add(boxAt(0.04, 0.5, 0.04, wood, 0.28, 0.4, 0.05, true));
  bin.position.set(-0.55, 0, 2.12);
  scene.add(bin);
  // A cot where the welder sleeps between shifts.
  const cot = new THREE.Group();
  cot.add(texBox(1.8, 0.08, 0.75, wood, 0, 0.38, 0, 0.4, true));
  for (const x of [-0.85, 0.85]) for (const z of [-0.32, 0.32]) cot.add(texBox(0.07, 0.38, 0.07, woodD, x, 0.19, z, 0.4));
  cot.add(boxAt(1.55, 0.08, 0.66, lambert({ map: tx.wool, color: '#7a5a48' }), 0.08, 0.46, 0, true));
  cot.add(boxAt(0.32, 0.1, 0.5, lambert({ color: '#9a8c78' }), -0.7, 0.5, 0, true));
  cot.position.set(1.15, 0, 1.98);
  scene.add(cot);
  // Shelf over the cot: a cup, a candle, a folded letter from the north.
  const cotShelf = new THREE.Group();
  cotShelf.add(texBox(0.9, 0.03, 0.2, wood, 1.15, 1.3, FZ - 0.1, 0.3));
  cotShelf.add(mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.08, 7), lambert({ color: '#6a5a4a' }), 0.85, 1.355, FZ - 0.1));
  cotShelf.add(mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.07, 6), lambert({ color: '#d8ccb0' }), 1.1, 1.35, FZ - 0.1));
  cotShelf.add(boxAt(0.12, 0.01, 0.08, paper, 1.35, 1.32, FZ - 0.1));
  scene.add(cotShelf);




  // Switchboard: knife switches and fuses, copper running up into the ceiling.
  const board2 = new THREE.Group();
  board2.add(texBox(0.6, 0.5, 0.04, woodD, 0, 0, 0, 0.3));
  for (let i = 0; i < 3; i++) {
    const sw = new THREE.Group();
    sw.add(boxAt(0.06, 0.03, 0.03, dark, 0, -0.06, 0.03));
    const blade = boxAt(0.012, 0.13, 0.012, copper, 0, 0.0, 0.05);
    blade.rotation.x = i === 1 ? 0.5 : 0;
    sw.add(blade);
    sw.position.set(-0.18 + i * 0.18, 0.06, 0);
    board2.add(sw);
  }
  for (let i = 0; i < 4; i++) board2.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.05, 6), lambert({ color: '#c8bca0' }), -0.18 + i * 0.12, -0.17, 0.03));
  for (let i = 0; i < 3; i++) board2.add(boxAt(0.012, 1.0, 0.012, copper, -0.18 + i * 0.18, 0.72, 0.0));
  board2.position.set(-0.05, 1.45, FZ - 0.03);
  board2.rotation.y = Math.PI;
  scene.add(board2);
  // A coat and a hat on pegs by the door.
  scene.add(boxAt(0.05, 0.75, 0.42, lambert({ map: tx.wool, color: '#6a5a4c' }), RX - 0.06, 1.25, 1.55, true));
  scene.add(mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.04, 8), lambert({ color: '#3a3028' }), RX - 0.1, 1.72, 1.95));
  // Rack of bar stock by the door.
  for (let i = 0; i < 6; i++) {
    const bar = boxAt(0.025, 1.3, 0.025, i % 2 ? iron : rustM, RX - 0.08, 0.65, -0.3 - i * 0.06, true);
    bar.rotation.x = 0.12;
    scene.add(bar);
  }
  // Acid cells on two shelves by the west wall, wired in a chain.
  const cellLive = lambert({ color: P.acid, emissive: '#0c140a' });
  const cellDead = lambert({ color: '#4a5444' });
  for (const y of [0.55, 1.0]) scene.add(texBox(0.24, 0.03, 0.9, wood, -RX + 0.12, y, 1.55, 0.3));
  // Each jar its own: size, glass tint, how much acid is left, which ones still hold a charge (they glow).
  const glassJar = new THREE.MeshLambertMaterial({ color: '#4a7a5a', transparent: true, opacity: 0.45, depthWrite: false });
  const acidLive = new THREE.MeshBasicMaterial({ color: new THREE.Color('#7adf6a').multiplyScalar(1.6) });
  const acidDead = lambert({ color: '#3a5a34' });
  const lidM = lambert({ color: '#5a4a38' });
  void cellLive;
  void cellDead;
  for (let row = 0; row < 2; row++)
    for (let i = 0; i < 5; i++) {
      const j = new THREE.Group();
      const rr = 0.045 + ((i * 7 + row * 3) % 4) * 0.008, hh = 0.13 + ((i * 5 + row) % 3) * 0.03;
      const live = (i + row) % 3 === 0;
      const level = 0.4 + ((i * 3 + row * 2) % 5) * 0.12;
      j.add(mesh(new THREE.CylinderGeometry(rr * 0.85, rr * 0.85, hh * level, 9), live ? acidLive : acidDead, 0, (hh * level) / 2 + 0.004, 0));
      j.add(mesh(new THREE.CylinderGeometry(rr, rr * 1.02, hh, 9), glassJar, 0, hh / 2, 0));
      j.add(mesh(new THREE.CylinderGeometry(rr * 0.75, rr * 0.8, 0.025, 9), lidM, 0, hh + 0.012, 0));
      j.add(boxAt(0.008, 0.035, 0.008, copper, -rr * 0.4, hh + 0.04, 0));
      j.add(boxAt(0.008, 0.035, 0.008, copper, rr * 0.4, hh + 0.04, 0));
      if (i % 2 === 0) j.add(boxAt(0.002, hh * 0.35, rr * 1.1, paper, rr * 1.0, hh * 0.45, 0));
      j.position.set(-RX + 0.12, [0.565, 1.015][row], 1.2 + i * 0.17);
      scene.add(j);
    }
  scene.add(boxAt(0.012, 0.012, 0.75, copper, -RX + 0.12, 1.24, 1.55));
  scene.add(boxAt(0.012, 0.012, 0.75, copper, -RX + 0.12, 0.79, 1.55));

  // What you can't walk through (x0, z0, x1, z1).
  const solids: [number, number, number, number][] = [
    [-1.15, BACK_Z, 1.15, -0.28], // bench
    [-2.2, 0.3, -1.65, 0.95], // apprentice bench
    [-1.62, 1.8, -0.98, 2.4], // stove
    [-0.82, 1.9, -0.28, 2.4], // coal
    [0.22, 1.58, 2.2, 2.4], // cot
    [1.55, -1.0, 2.2, -0.42], // barrel
    [-2.2, 1.05, -1.95, 2.05], // cells
  ];
  const blockedMain = (x: number, z: number, r: number) => {
    if (x < -RX + r || x > RX - r || z < BACK_Z + r || z > FZ - r) return true;
    for (const [a, b, c, d] of solids) {
      if (x > a - r && x < c + r && z > b - r && z < d + r) return true;
    }
    return false;
  };
  const blocked = blockedMain;

  // --- More of the lived-in clutter --------------------------------------------------------
  // Pegboard behind the tool rail and the chalkboard.
  scene.add(texBox(0.5, 0.42, 0.015, pegM, -0.22, 1.16, BACK_Z + 0.01, 0.2));
  // Bench grinder in old green paint, at the back right.
  const grinder = new THREE.Group();
  grinder.add(boxAt(0.16, 0.03, 0.1, paintM, 0, 0.015, 0, true));
  const motor = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.12, 8), paintM, 0, 0.08, 0, true);
  motor.rotation.z = Math.PI / 2;
  grinder.add(motor);
  for (const sx of [-1, 1]) {
    const wheel = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 10), lambert({ color: '#8a8478' }), sx * 0.085, 0.08, 0, true);
    wheel.rotation.z = Math.PI / 2;
    grinder.add(wheel);
    grinder.add(boxAt(0.02, 0.07, 0.06, paintM, sx * 0.085, 0.115, -0.01, true));
  }
  grinder.position.set(0.88, TABLE, -1.0);
  grinder.rotation.y = -0.4;
  scene.add(grinder);
  // An anvil on a stump by the west side of the bench, a bucket and a coiled hose on the floor.
  const anvil = new THREE.Group();
  anvil.add(mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.5, 9), wood, 0, 0.25, 0, true));
  anvil.add(boxAt(0.3, 0.07, 0.12, iron, 0, 0.57, 0, true));
  anvil.add(boxAt(0.16, 0.08, 0.08, iron, 0, 0.5, 0, true));
  const horn = mesh(new THREE.ConeGeometry(0.05, 0.16, 6), iron, 0.22, 0.58, 0, true);
  horn.rotation.z = -Math.PI / 2;
  anvil.add(horn);
  anvil.position.set(-1.45, 0, -0.85);
  scene.add(anvil);
  const bucket = new THREE.Group();
  bucket.add(mesh(new THREE.CylinderGeometry(0.15, 0.12, 0.3, 10, 1, true), lambert({ map: tx.plate, color: '#c8c0b8', side: THREE.DoubleSide }), 0, 0.15, 0, true));
  bucket.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.01, 10), dark, 0, 0.01, 0));
  bucket.add(mesh(new THREE.TorusGeometry(0.15, 0.006, 4, 12, Math.PI), iron, 0, 0.3, 0));
  bucket.position.set(-0.95, 0, -0.1);
  scene.add(bucket);
  for (let i = 0; i < 3; i++) {
    const hose = mesh(new THREE.TorusGeometry(0.2 - i * 0.03, 0.02, 4, 14), lambert({ color: '#3a3430' }), 1.1, 0.02 + i * 0.03, -0.05);
    hose.rotation.x = Math.PI / 2;
    hose.castShadow = true;
    scene.add(hose);
  }
  // Sacks of coal dust and rags under the bench.
  for (const [x, z] of [[-0.75, -0.75], [-0.45, -0.85]] as [number, number][]) scene.add(mesh(new THREE.SphereGeometry(0.17, 7, 5), lambert({ map: tx.wool, color: '#b8a888' }), x, 0.13, z, true));

  // --- The street beyond the east door: mud, the houses across the way, a lantern, mist -------
  {
    // Moonlit: the street keeps a faint cold glow of its own (a moon light would shine through the walls).
    const mud = lambert({ map: tx.floor, color: '#5a5650', emissive: '#141a26' });
    const street = mesh(tileUV(new THREE.PlaneGeometry(10, 14, 8, 10), 10, 14, 2.4), mud, RX + 5.2, 0.005, 0.5);
    street.rotation.x = -Math.PI / 2;
    street.receiveShadow = true;
    scene.add(street);
    const wallC = lambert({ map: tx.stone, color: '#7a7470', emissive: '#1a2232' });
    const roofC = lambert({ map: tx.woodDark, color: '#6a6058', emissive: '#121826' });
    const winLit = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb060').multiplyScalar(1.6) });
    const shutter = lambert({ color: '#3a2a1e' });
    const houses: [number, number, number][] = [[-3.4, 2.6, 3.4], [0.4, 3.2, 3.0], [4.0, 2.4, 3.6]];
    for (const [hz, hh, hw] of houses) {
      const hx = RX + 6.4;
      scene.add(texBox(2.2, hh, hw, wallC, hx, hh / 2, hz, 1.8));
      const roof = mesh(new THREE.ConeGeometry(hw * 0.78, 1.2, 4), roofC, hx, hh + 0.6, hz);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1, 1, 0.75);
      scene.add(roof);
      // Two windows facing the street, one lit.
      for (const [wz, lit] of [[hz - hw * 0.25, (Math.round(hz * 10) % 2) === 0], [hz + hw * 0.25, true]] as [number, boolean][]) {
        scene.add(boxAt(0.02, 0.36, 0.28, lit ? winLit : shutter, hx - 1.11, 1.3, wz));
        scene.add(boxAt(0.03, 0.04, 0.36, roofC, hx - 1.12, 1.1, wz));
      }
      scene.add(boxAt(0.03, 1.0, 0.5, shutter, hx - 1.11, 0.5, hz));
    }
    // A lantern on a post across the street: warm light on wet mud.
    const postM = lambert({ color: '#2a2420' });
    scene.add(boxAt(0.06, 2.2, 0.06, postM, RX + 3.6, 1.1, -0.9));
    scene.add(boxAt(0.4, 0.04, 0.04, postM, RX + 3.45, 2.15, -0.9));
    scene.add(boxAt(0.1, 0.14, 0.1, new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffc070').multiplyScalar(2.2) }), RX + 3.3, 2.02, -0.9));
    const streetLamp = new THREE.PointLight('#ffb060', 3.5, 6, 1.8);
    streetLamp.position.set(RX + 3.3, 1.95, -0.9);
    scene.add(streetLamp);
    // Barrels and a cart wheel by the wall outside.
    const barrelM = lambert({ map: tx.woodDark, color: '#8a7a6a' });
    scene.add(mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.6, 9), barrelM, RX + 0.6, 0.3, 1.9, true));
    scene.add(mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.55, 9), barrelM, RX + 1.0, 0.28, 2.3, true));
  }

  // --- Accents: red rags, one on the bench edge, one hung on the vise -------------------------
  {
    const rag = lambert({ color: '#9a2a1e' });
    const r1 = mesh(new THREE.BoxGeometry(0.16, 0.012, 0.11, 3, 1, 2), rag, -0.92, TABLE + 0.006, -0.42, true);
    r1.rotation.y = 0.35;
    scene.add(r1);
    const r2 = mesh(new THREE.BoxGeometry(0.1, 0.16, 0.01), rag, 0.98, TABLE - 0.06, -0.3, true);
    r2.rotation.y = 0.2;
    scene.add(r2);
  }

  // --- Air: mist in the depth, dust hanging in the beams of the lamp, the door and the stove -----
  scene.fog = new THREE.FogExp2('#000000', 0.1);
  const dustZones: { box: [number, number, number, number, number, number]; color: string; n: number }[] = [
    { box: [-0.5, 0.95, -1.05, 0.55, 1.5, -0.3], color: '#ffe0b0', n: 120 },
    { box: [1.5, 0.4, 0.2, 2.2, 1.8, 1.1], color: '#8ca8e0', n: 45 },
    { box: [-1.8, 0.2, 1.2, -0.8, 1.2, 2.0], color: '#ffb070', n: 70 },
  ];
  const dustSets: { pts: THREE.Points; base: Float32Array }[] = [];
  {
    let seed = 99;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const z of dustZones) {
      const base = new Float32Array(z.n * 3);
      for (let i = 0; i < z.n; i++) {
        base[i * 3] = z.box[0] + rnd() * (z.box[3] - z.box[0]);
        base[i * 3 + 1] = z.box[1] + rnd() * (z.box[4] - z.box[1]);
        base[i * 3 + 2] = z.box[2] + rnd() * (z.box[5] - z.box[2]);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(base.slice(), 3).setUsage(THREE.DynamicDrawUsage));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: z.color, size: 1, sizeAttenuation: false, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      pts.frustumCulled = false;
      pts.visible = SKIN.dust;
      scene.add(pts);
      dustSets.push({ pts, base });
    }
  }
  const tickAir = (t: number) => {
    if (!SKIN.dust) return;
    for (const d of dustSets) {
      const a = d.pts.geometry.attributes.position as THREE.BufferAttribute;
      const arr = a.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        const k = i * 0.37;
        arr[i] = d.base[i] + Math.sin(t * 0.21 + k) * 0.05;
        arr[i + 1] = d.base[i + 1] + Math.sin(t * 0.13 + k * 1.7) * 0.06;
        arr[i + 2] = d.base[i + 2] + Math.cos(t * 0.17 + k * 0.9) * 0.05;
      }
      a.needsUpdate = true;
    }
  };

  // --- Lights: cold moonlight from the window and the door; warmth only from behind you ---------
  const L = SKIN.light;
  const hemi = new THREE.HemisphereLight(L.ambient.sky, L.ambient.ground, L.ambient.intensity);
  scene.add(hemi);
  const win = new THREE.SpotLight(L.window.color, L.window.intensity, 6, 0.3, 0.25, 1.5);
  win.position.set(-0.75, 1.8, -2.0);
  win.target.position.set(-0.4, 0.4, -0.2);
  scene.add(win, win.target);
  const door = new THREE.SpotLight(L.window.color, L.window.intensity * 0.5, 6, 0.35, 0.3, 1.5);
  door.position.set(2.6, 1.6, 0.3);
  door.target.position.set(0.6, 0.8, -0.6);
  scene.add(door, door.target);
  const bulbM0 = new THREE.MeshBasicMaterial({ color: '#ffb070' });
  // Key light: the lamp over the bench throws soft shadows of everything on it.
  const key = new THREE.SpotLight(L.lamp.color, L.lamp.intensity * KEY_K, 3.4, 0.72, 0.45, 1.6);
  key.position.set(0.05, 1.52, -0.6);
  key.target.position.set(0.0, TABLE, -0.72);
  key.castShadow = true;
  key.shadow.mapSize.set(512, 512);
  key.shadow.camera.near = 0.1;
  key.shadow.camera.far = 3;
  key.shadow.bias = -0.0015;
  key.shadow.radius = 3;
  scene.add(key, key.target);
  const lamp = new THREE.PointLight(L.lamp.color, L.lamp.intensity * LAMP_K, 4, 2);
  lamp.position.set(0.05, 1.5, -0.66);
  scene.add(mesh(new THREE.ConeGeometry(0.12, 0.09, 8, 1, true), iron, 0.05, 1.56, -0.66));
  // The inside of the shade, lit by the bulb, and the bulb itself bright enough to glow.
  scene.add(mesh(new THREE.ConeGeometry(0.115, 0.086, 8, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.05, 0.6), side: THREE.BackSide }), 0.05, 1.558, -0.66));
  bulbM0.color.setRGB(7, 4.6, 2.4);
  scene.add(mesh(new THREE.SphereGeometry(0.025, 6, 4), bulbM0, 0.05, 1.53, -0.66));
  scene.add(lamp);
  const bulbM = bulbM0;
  // The lamp's shaft down onto the bench.
  const lampBeam = beamMat('#ffcf8a');
  {
    const h = 1.5 - TABLE - 0.02;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.5, h, 20, 1, true), lampBeam);
    b.position.set(0.04, 1.51 - h / 2, -0.69);
    b.renderOrder = 5;
    scene.add(b);
  }
  // Moonlight through the window: a slanted square shaft onto the floor by the bench.
  const winBeam = beamMat('#7f9fd8');
  {
    const len = 1.9;
    const g = new THREE.CylinderGeometry(0.38, 0.6, len, 4, 1, true);
    g.rotateY(Math.PI / 4);
    const b = new THREE.Mesh(g, winBeam);
    const top = new THREE.Vector3(-0.75, 1.38, BACK_Z), dir = new THREE.Vector3(0.12, -0.62, 1).normalize();
    b.position.copy(top).addScaledVector(dir, len / 2);
    b.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    b.renderOrder = 5;
    scene.add(b);
  }
  // A lantern on a hook in the middle of the room, so the far half isn't black.
  const lantern = new THREE.PointLight('#ffb070', 0.9, 3.2, 1.8);
  lantern.position.set(0.3, 1.95, 1.2);
  scene.add(lantern);
  scene.add(mesh(new THREE.BoxGeometry(0.1, 0.14, 0.1), lambert({ color: '#2a2622', emissive: '#3a2008' }), 0.3, 2.02, 1.2));
  scene.add(mesh(new THREE.BoxGeometry(0.06, 0.08, 0.06), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 1.3) }), 0.3, 2.0, 1.2));
  scene.add(boxAt(0.006, 0.4, 0.006, dark, 0.3, 2.3, 1.2));
  // The stove's fire: a strong, low, flickering light that paints the walls around it orange.
  const stove = new THREE.PointLight(L.stove.color, L.stove.intensity, 4.5, 1.7);
  stove.position.set(-1.3, 0.35, 1.7);
  scene.add(stove);
  const arc = new THREE.PointLight(L.arc.color, 0, 3.5, 2);
  arc.castShadow = true;
  arc.shadow.mapSize.set(256, 256);
  arc.shadow.camera.near = 0.004;
  arc.shadow.camera.far = 2.0;
  arc.shadow.bias = -0.002;
  arc.position.copy(BENCH).add(new THREE.Vector3(0, 0.01, 0));
  scene.add(arc);
  const appArc = new THREE.PointLight(L.appArc.color, 0, 0, 2);
  appArc.position.set(-1.9, 0.9, 0.62);
  scene.add(appArc);

  const anchors: Record<string, THREE.Vector3> = {
    pile: new THREE.Vector3(-0.6, TABLE + 0.3, -0.66),
    board: new THREE.Vector3(-0.34, 1.32, BACK_Z),
    shelf: new THREE.Vector3(0.58, 1.3, BACK_Z),
    electrodes: new THREE.Vector3(-0.12, TABLE + 0.36, -1.06),
    packs: new THREE.Vector3(-0.34, 1.24, BACK_Z + 0.08),
    store: new THREE.Vector3(RX - 0.32, 0.5, 1.45),
    door: new THREE.Vector3(0.6, TABLE + 0.3, -0.66),
    apprentice: new THREE.Vector3(-1.5, 1.62, 0.62),
    map: new THREE.Vector3(1.72, 1.66, BACK_Z + 0.05),
    bench: new THREE.Vector3(0, TABLE + 0.35, -0.7),
  };

  setMoney(0);
  setRods(12);
  setOrders(0, 0);
  setGauge(1);
  setPiles(1, 0);

  return {
    scene,
    lights: { hemi, window: win, door, lamp, key, lampBulb: bulbM, lampBeam, winBeam, stove, fire: fireMat, arc, appArc },
    wheels: [w1, w2],
    wheel2: w2,
    sky: skyM,
    far,
    snow,
    snowVel: sv,
    queue,
    customer,
    apprentice,
    appBench,
    mapPin,
    appFill,
    pileSlot,
    boardTags,
    shelfItems,
    ownedItems,
    electrodeBox: ebox,
    restHammer,
    anchors,
    pickables: pick,
    hiMats,
    relabel: (s: string) => {
      // The highlight swaps the sign's material for a copy: repaint the one it actually wears.
      const m = sign.material as THREE.MeshLambertMaterial;
      m.map?.dispose();
      m.map = signTex(s);
      m.needsUpdate = true;
    },
    floorAt,
    setMoney,
    setRods,
    setPacks,
    setStore,
    setLongRods,
    setOrders,
    setGauge,
    setPiles,
    blocked,
    tickAir,
  };
}
