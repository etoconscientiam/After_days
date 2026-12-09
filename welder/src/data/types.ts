/** Shapes of the game data. Everything in data/ is plain records: a new part, order or upgrade is a new entry. */

export type GradeId = 'clean' | 'fair' | 'rough' | 'bad';

/**
 * A seam is the joint between two pieces: a polyline in part-local millimetres (y up, x right, z toward the
 * welder when the part lies as it arrives) with, at every point, the direction from which it is welded.
 * The part has to be turned until that direction faces the welder.
 */
export interface SeamDef {
  id: string;
  pts: [number, number, number][];
  nrm: [number, number, number][];
  /** A ring that closes on itself (around a pipe, a bucket bottom). */
  closed?: boolean;
  /** How hands bring it round: spin on the bench (default) or roll about the left-right axis. */
  turn?: 'spin' | 'roll';
}

export type PieceMat = 'iron' | 'dark' | 'steel' | 'rust' | 'wood' | 'copper' | 'leather' | 'relic';

/**
 * One piece of the job, for the view only. Kinds (all sizes in mm, centred on `pos`):
 *   box {w,h,d} · cyl {r, h, r2?, seg?} along y · tube {r, h, t, r2?, seg?, phi0?, phiLen?} along y, open ends ·
 *   lathe pts=[[r, y]...] {seg?, phi0?, phiLen?} · torus {R, r, arc?} in the xz plane ·
 *   cone {r, h, seg?} · plate pts=[[x, z]...] {t} flat outline extruded up · sphere {r}
 */
export interface PieceDef {
  kind: 'box' | 'cyl' | 'tube' | 'lathe' | 'torus' | 'cone' | 'plate' | 'sphere';
  p?: Record<string, number>;
  pts?: [number, number][];
  pos?: [number, number, number];
  /** Euler angles in degrees (three.js 'XYZ' order: the Z turn is applied first). */
  rot?: [number, number, number];
  mat?: PieceMat;
}

export interface PartDef {
  id: string;
  pieces: PieceDef[];
  seams: SeamDef[];
  /** How the part lies when it is brought to the bench (Euler degrees, as `rot`). */
  rest?: [number, number, number];
  /** Heat sink: 1 = plain sheet. Thicker parts need slower travel or more current. */
  thick: number;
  /** Heat at which the metal burns through. */
  burn: number;
  /** Simple parts can be welded by the apprentice. */
  simple: boolean;
  /** Size in mm the work camera frames. */
  frame: number;
}

export interface CustomerLook {
  cloak: string;
  hood: string;
  hat: 'hood' | 'helmet' | 'cap';
  height: number;
  /** The rest is picked from the colours if not given (view/people.ts). */
  skin?: string;
  hair?: string;
  beard?: 'none' | 'stubble' | 'short' | 'long' | 'mustache';
  female?: boolean;
  coat?: 'cloak' | 'coat' | 'robe' | 'apron';
  role?: 'guard' | 'carter' | 'north' | 'keeper' | 'neighbour' | 'smith' | 'plain';
  trousers?: string;
}

export interface CustomerDef {
  id: string;
  look: CustomerLook;
}

export interface Requirement {
  minGrade?: GradeId;
  noHoles?: boolean;
  /** Upgrade that must be owned before the order can be taken. */
  needs?: string;
}

export interface OrderTemplate {
  part: string;
  customer: string;
  reward: [number, number];
  req?: Requirement;
  weight?: number;
  /** Pays at least this whatever the quality (the first job of the shift). */
  minPay?: number;
  /** Only pinned on the board once this many orders have been handed over. */
  after?: number;
}

/** Condition language shared by story beats and upgrade requirements. */
export interface Cond {
  ordersDone?: number;
  owns?: string[];
  flag?: string;
  time?: number;
  any?: Cond[];
  all?: Cond[];
}

export type StatId =
  | 'maskTransmission'
  | 'maskSee'
  /** How often new orders are pinned on the board (1 = as at first). */
  | 'orderRate'
  /** How many more orders the workshop's name keeps growing for. */
  | 'repCap'
  | 'maskWindow'
  | 'strikeMul'
  | 'spatterMul'
  | 'poreMul'
  | 'electrodeSeconds'
  | 'powerSmooth'
  | 'dipMul'
  | 'dynamoGain'
  | 'stickL'
  | 'stableI'
  | 'wheels'
  | 'apprentice'
  /** How wildly a bare rod runs: 1 bare (spattery, uneven puddle), less with coated rods. Looks only. */
  | 'rodWild'
  /** How worn the mask's glass is: 1 the old scratched one, less on better glass. Looks only. */
  | 'maskWear'
  /** How many times faster the bead runs at the right heat (the machine's boost, fast rods). 1 = as at first. */
  | 'gear'
  /** The machine evens the filler to the travel: any speed lays the right bead. */
  | 'autoTempo'
  /** Wire from a spool: the rod in the holder never burns down (one rod's worth used per job). */
  | 'semiauto'
  /** A click on a joint and the machine runs the seam itself; clicks drive it faster. */
  | 'autoweld'
  /** The slag knocks itself off once the seams are laid (a needle scaler). */
  | 'autoChip'
  /** The lamp on the hood: how bright and wide its pool is (1 = the plain lamp). */
  | 'torch'
  /** The glass stays clear until the arc strikes (a self-darkening lens). */
  | 'chameleon'
  /** Basic rods come out of a drying oven: they lose their pores. */
  | 'dryRods'
  /** Places in the window for mended things on sale. */
  | 'shelfSlots'
  /** How fast things in the window find buyers. */
  | 'saleMul'
  /** What a mended thing is worth (fresh paint). */
  | 'flipWorth'
  /** How much the tempo forgives: filler and heat follow the travel this far (0..1; the hand gets set with jobs). */
  | 'tempoAssist'
  /** How far the hammer reaches and how much slag one knock takes off (1 = the old light hammer). */
  | 'chipRadiusMul'
  /** How much of the hand's wandering off the joint reaches the rod (1 = all of it; an elbow rest steadies it). */
  | 'handSteady'
  /** The work turns its next joint to you by itself (a turntable). */
  | 'autoTurn'
  /** How many of the apprentice's finished jobs the house holds. */
  | 'homeCap'
  /** The lamp runs steady off the jar instead of dipping with the dynamo. */
  | 'lampSteady';

export interface Effects {
  add?: Partial<Record<StatId, number>>;
  mul?: Partial<Record<StatId, number>>;
  set?: Partial<Record<StatId, number>>;
}

/** A kind of rod, bought in packs at the shop (data/electrodes.ts). */
export interface RodDef {
  id: string;
  /** What a pack costs (coppers) and how many rods are in it (0: not sold, the stubs). */
  pack: number;
  count: number;
  /** What a job welded with these pays for it (a factor on the receipt); on thick work or no-holes orders, payThick. */
  pay: number;
  payThick?: number;
  /** On the player's stats while one of these burns. */
  effects: Effects;
  /** Colours: the rod in the holder, the bare bead it lays, its sparks and its arc; how much it smokes. */
  rod: string;
  bead: string;
  spark: string;
  arc: string;
  smoke: number;
}

export interface UpgradeDef {
  id: string;
  /** Section of the craft book: what you know, what you work with, the workshop itself. */
  group: 'craft' | 'machine' | 'mask' | 'tools' | 'shop' | 'flip';
  cost: number;
  /** All must hold to buy; anything missing is shown as the reason. */
  requires?: Cond;
  effects: Effects;
  /** Shelf slot index (view places the item). */
  slot: number;
  /** View model key. */
  model: string;
}

export interface StoryBeat {
  id: string;
  when: Cond;
}

export interface GameData {
  parts: Record<string, PartDef>;
  customers: Record<string, CustomerDef>;
  intro: OrderTemplate[];
  pools: { walkin: OrderTemplate[]; board: OrderTemplate[] };
  finale: OrderTemplate;
  upgrades: UpgradeDef[];
  rods: RodDef[];
  story: StoryBeat[];
}
