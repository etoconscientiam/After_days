import { Bus } from '../core/bus';
import { RngStreams } from '../core/rng';
import { BALANCE } from '../data/balance';
import type { GameData, GradeId } from '../data/types';
import type { SimEvents } from './events';
import { Stats, computeStats, applyEffects, checkCond, unmet, Reason, CondCtx } from './stats';
import { Bench, TorchIn, WeldCtx, emptyTorch, stepBench, newElectrode, reveal, faceSeam, skipStage } from './weld';
import { Power } from './power';
import { Order, makeOrder, rollBoardOrder } from './orders';
import { Recorder, Replayer, Habit } from './apprentice';
import { receipt, Receipt, gradeRank, idealSpeed } from './quality';
import type { SeamRun } from './seam';
import { computeGuide, Guide } from './guide';
import { Estate, placeAt } from './estate';
import { ESTATE, kindOfPart, SHOP_KINDS, ShopKind } from '../data/estate';
import { rodDef } from '../data/electrodes';
import { Market, emptyMarket, rollOffer, saleRate } from './flips';

export type Command =
  | { type: 'start' }
  | { type: 'takePile' }
  | { type: 'takeOrder'; uid: number }
  | { type: 'newElectrode' }
  | { type: 'handOver' }
  | { type: 'mask'; down?: boolean }
  | { type: 'buy'; id: string }
  /** Pick a pack of rods on the shelf for the next jobs (paid for when a job is taken). */
  | { type: 'rodPick'; id: string }
  | { type: 'rodBuy'; id: string }
  | { type: 'dismissEnd' }
  /** Turn the part on the bench so the next unwelded joint faces you. */
  | { type: 'faceNext' }
  /** Turn a given joint to face you (scripts; the apprentice turns his own work). */
  | { type: 'face'; seam: number; s: number }
  /** Leave the rest of the current stage (a seam, or the chipping) and move on, once SKIP_AT of it is done. */
  | { type: 'skip'; seam: number }
  /** The estate map: sell what waits at a place; buy a plot; build a workshop on it; raise it; the courier. */
  | { type: 'sell'; at: string }
  | { type: 'plotBuy'; id: string }
  | { type: 'shopBuild'; id: string; kind: ShopKind }
  | { type: 'shopUp'; id: string }
  | { type: 'courierBuy' }
  | { type: 'courierUp' }
  /** Remember something outside the sim that belongs to this shift (a chapter of the story seen). */
  | { type: 'flipBuy'; uid: number }
  | { type: 'flipTake'; uid: number }
  | { type: 'flipPrice'; uid: number; price: number }
  | { type: 'mark'; flag: string };

export interface FrameInput {
  torch: TorchIn;
}

export type ApprenticeState = 'away' | 'watching' | 'idle' | 'setup' | 'weld' | 'swap' | 'chip' | 'hand';

export interface ShiftLog {
  milestones: Record<string, number>;
  qualities: number[];
  best: number;
  holes: number;
  electrodes: number;
  blinded: number;
  earned: number;
  apprenticeJobs: number;
  apprenticeEarned: number;
}

/** The whole simulation. No DOM, no three.js, no audio: runs the same in Node. */
export class Game {
  readonly data: GameData;
  readonly bus = new Bus<SimEvents>();
  readonly seed: number;
  rng: RngStreams;

  started = false;
  t = 0;
  money = 0;
  owned: Record<string, boolean> = {};
  flags: Record<string, boolean> = {};
  ordersDone = 0;
  stats: Stats;
  /** Stats on the player's bench: the craft's, with the rod burning in the holder. */
  playerStats: Stats;
  /** Rods on the shelf, by kind (bought in packs at the shop); the pack the holder takes the next rod from. */
  rods: Record<string, number> = { plain: 9 };
  rodPick = 'plain';
  /** The buy-up: cards on offer, things bought and waiting, the window (sim/flips.ts). */
  market: Market = emptyMarket();

  pile: Order | null = null;
  introIndex = 0;
  board: Order[] = [];
  nextArrival = 0;
  uid = 1;

  mask = { down: false, pos: 0 };
  glare = 0;
  after = 0;

  clock = { dark: 0, snow: 0, cold: 0, night: false };
  nightBoost = 0;
  power = new Power();

  player = new Bench('player');
  app = new Bench('apprentice');
  appState: ApprenticeState = 'away';
  appTimer = 0;
  habit: Habit | null = null;
  recorder = new Recorder();
  replayer = new Replayer();
  private appTorch: TorchIn = emptyTorch();

  guide: Guide = { target: '', hint: '', x: 0, y: 0, z: 0, seam: -1, reach: true };
  private guideTmp: Guide = { target: '', hint: '', x: 0, y: 0, z: 0, seam: -1, reach: true };
  /** The hands bring the next joint round by themselves: after a seam closes, when nothing in view is left, and so on. */
  autoTurn = false;
  /** The player's own setting for it (a turntable does it regardless). */
  autoTurnSetting = false;
  private autoFaceT = -1;
  private noReachT = 0;
  /** Timers used by the guide (how long a condition has held). */
  cond = { maskUpLit: 0, long: 0, short: 0, fast: 0, slow: 0, maskDownDark: 0, idle: 0, reachMiss: 0 };

  /** How many jobs each customer has had from this workshop, and how the last of them came out. */
  visits: Record<string, number> = {};
  lastGrade: Record<string, GradeId> = {};
  /** After the gate: when the day began. */
  dayStart = 0;
  /** The land round the workshop: the house's store, plots, workshops, the courier. */
  estate = new Estate();
  /** Jobs that came apart and are on their way back (sim time they arrive). */
  returns: { at: number; o: Order }[] = [];

  finaleSeams: SeamRun[] | null = null;
  finalePart = '';
  finaleQuality = 0;
  finaleGrade: GradeId = 'bad';
  showEnd = false;
  howlT = 0;

  log: ShiftLog = {
    milestones: {},
    qualities: [],
    best: 0,
    holes: 0,
    electrodes: 0,
    blinded: 0,
    earned: 0,
    apprenticeJobs: 0,
    apprenticeEarned: 0,
  };

  private cmds: Command[] = [];
  private lastCursor = { x: 0, y: 0, z: 0, has: false };
  private saveT = 0;
  private ctx: WeldCtx;
  /** The auto-weld hurried on by clicks: the machine runs this many times its gear for a while. */
  turbo = 1;

  constructor(data: GameData, seed = 1) {
    this.data = data;
    this.bus.on('cantReach', (e) => {
      if (e.bench === 'player') this.cond.reachMiss = 4;
    });
    this.seed = seed >>> 0;
    this.rng = new RngStreams(this.seed);
    this.stats = computeStats(data, this.owned);
    this.playerStats = this.stats;
    this.ctx = {
      dt: BALANCE.dt,
      I: 1,
      stats: this.stats,
      data,
      weld: this.rng.get('weld'),
      spatter: this.rng.get('spatter'),
      power: this.rng.get('power'),
      bus: this.bus,
    };
    this.bus.on('weldDone', (e) => this.onWeldDone(e.bench));
    // A seam closed, the welding done: the next thing to work on comes round of itself in a moment.
    this.bus.on('seamFilled', (e) => {
      if (e.bench === 'player') this.autoFace(0.55);
    });
    this.bus.on('weldDone', (e) => {
      if (e.bench === 'player') this.autoFace(0.7);
    });
  }

  /**
   * The showcase before the first shift: everything learned and bought, the shift begun, a job on the bench.
   * Undone by reset().
   */
  showcase(part: string, customer: string): void {
    for (const u of this.data.upgrades) this.owned[u.id] = true;
    this.recalc();
    this.ctx.stats = this.stats;
    this.started = true;
    this.appState = 'watching';
    this.power.flow = 1;
    this.power.wheel = 1;
    const o: Order = { uid: 99000, part, customer, reward: 20, base: 20, rep: 1, req: {}, simple: false, urgent: false };
    this.player.load(o, this.data.parts[part]);
    this.bus.emit('orderTaken', { bench: 'player', uid: o.uid, part });
  }

  /** Back to a new shift, as if just made (the event bus and whoever listens to it stay). */
  reset(): void {
    const f = new Game(this.data, this.seed) as unknown as Record<string, unknown>;
    const me = this as unknown as Record<string, unknown>;
    for (const k of Object.keys(f)) if (k !== 'bus' && k !== 'data' && k !== 'ctx' && k !== 'seed') me[k] = f[k];
    this.ctx.stats = this.stats;
    this.rebindRng();
  }

  /** Re-create RNG-backed context after loading a save. */
  rebindRng(): void {
    this.ctx.weld = this.rng.get('weld');
    this.ctx.spatter = this.rng.get('spatter');
    this.ctx.power = this.rng.get('power');
  }

  queue(c: Command): void {
    this.cmds.push(c);
  }

  condCtx(): CondCtx {
    return { ordersDone: this.ordersDone, owned: this.owned, flags: this.flags, t: this.t };
  }

  /** Upgrades changed (bought, loaded): the stats again, and the player's with the rods in hand. */
  recalc(): void {
    this.stats = computeStats(this.data, this.owned);
    const As = BALANCE.assist.tempo;
    this.stats.tempoAssist = Math.max(this.stats.tempoAssist, As[Math.min(this.ordersDone, As.length - 1)]);
    if (this.stats.autoTempo) this.stats.tempoAssist = 1;
    const rd = rodDef(this.player.rod);
    const eff = [rd.effects];
    // Basic rods out of the drying oven lose their pores.
    if (rd.id === 'basic' && this.stats.dryRods > 0) eff.push({ mul: { poreMul: 0.3 } });
    this.playerStats = applyEffects({ ...this.stats }, eff);
    this.ctx.stats = this.stats;
    this.autoTurn = this.autoTurnSetting || this.stats.autoTurn > 0;
  }

  /** The tempo's green band on the player's bench: travel speed as a share of the right one, low and high. */
  tempoBand(): [number, number] {
    const k = this.playerStats.tempoAssist;
    const A = BALANCE.assist;
    if (k >= 0.95) return [0.3, 2.5];
    const e = 1 / (k - 1);
    return [Math.max(0.3, Math.pow(A.fillHi, e)), Math.min(2.5, Math.pow(A.fillLo, e))];
  }

  /** What a kind of rod adds to a job's pay (basic rods pay more on thick work and no-holes orders). */
  rodMul(id: string, o: Order): number {
    const d = rodDef(id);
    const thick = (this.data.parts[o.part]?.thick ?? 1) >= 1.2 || !!o.req.noHoles;
    return d.payThick && thick ? d.payThick : d.pay;
  }

  /** The rods a job was welded with, as a factor on its pay: each kind by how long it burnt on the job. */
  rodPay(b: Bench): number {
    if (!b.order) return 1;
    if (b.id !== 'player') return 1;
    let sum = 0, w = 0;
    for (const [id, tt] of Object.entries(b.rodTime)) {
      sum += tt * this.rodMul(id, b.order);
      w += tt;
    }
    return Math.round((w > 0 ? sum / w : this.rodMul(b.rod, b.order)) * 100) / 100;
  }

  /** The rod the holder takes next: from the pack picked, or stubs when it is empty. */
  nextRod(): string {
    return this.rodPick !== 'stub' && (this.rods[this.rodPick] ?? 0) > 0 ? this.rodPick : 'stub';
  }

  /** The most a job pays: perfect seams, on the rods picked. */
  bestPay(o: Order): number {
    const id = this.player.order === o ? this.player.rod : this.nextRod();
    return Math.round(o.base * this.rodMul(id, o) * o.rep);
  }

  /** A fresh rod into the holder, off the pack picked (stubs once it is empty). */
  takeRod(): void {
    const id = this.nextRod();
    if (id !== 'stub') this.rods[id]--;
    else if (this.rodPick !== 'stub') this.bus.emit('rodsOut', { id: this.rodPick });
    this.player.rod = id;
    this.recalc();
    this.bus.emit('rodsChanged', {});
  }

  milestone(id: string): void {
    if (this.log.milestones[id] !== undefined) return;
    this.log.milestones[id] = this.t;
    this.bus.emit('milestone', { id, t: this.t });
  }

  /** What the workshop's name adds to new orders' pay: grows with every order handed over, up to a cap. */
  repMul(): number {
    const R = BALANCE.reputation;
    return Math.max(0.6, 1 + R.perOrder * Math.min(this.ordersDone, R.maxOrders + this.stats.repCap) - R.perReturn * this.openReturns());
  }

  /** Pay for something on the estate, if there is the money. */
  private spend(n: number): boolean {
    if (this.money < n) return false;
    this.money -= n;
    this.bus.emit('money', { money: this.money, delta: -n });
    return true;
  }

  /** Coins from a sale on the estate (by hand from the map, or the courier at market). */
  private earn(n: number, at: string, by: 'hand' | 'courier'): void {
    this.money += n;
    this.log.earned += n;
    this.bus.emit('sold', { amount: n, at, by });
    this.bus.emit('money', { money: this.money, delta: n });
    this.estateChanged();
  }

  private estateChanged(): void {
    this.bus.emit('estate', {});
    this.bus.emit('shopChanged', {});
  }

  /** Jobs brought back and not yet put right: each one costs the workshop some of its name. */
  openReturns(): number {
    let n = this.returns.length + this.board.filter((o) => o.ret).length;
    if (this.pile?.ret) n++;
    if (this.player.order?.ret) n++;
    return n;
  }

  /** A job handed over: the customer remembers it, and a bad one may come back to be done again. */
  private remember(o: Order, b: Bench): void {
    this.visits[o.customer] = (this.visits[o.customer] ?? 0) + 1;
    this.lastGrade[o.customer] = b.grade;
    const R = BALANCE.returns;
    if (o.urgent || !this.owned.guild || b.id !== 'player' || this.ordersDone <= R.afterOrders) return;
    const r = this.rng.get('returns');
    const back = b.grade === 'bad' || (b.grade === 'rough' && r.chance(R.roughChance));
    if (!back) return;
    const base = Math.max(R.minPay, Math.round(o.base * R.payMul));
    const ret: Order = { ...o, uid: this.uid++, ret: true, base, reward: Math.round(base * o.rep), req: { ...o.req } };
    delete ret.minPay;
    this.returns.push({ at: this.t + r.range(R.after[0], R.after[1]), o: ret });
  }

  /** A job that came back: on the board if there is one, else on the heap once it is free. Not during the night order. */
  private stepReturns(): void {
    if (!this.returns.length || (this.flags.finale && !this.flags.finaleDone)) return;
    const due = this.returns.findIndex((x) => x.at <= this.t);
    if (due < 0) return;
    const o = this.returns[due].o;
    if (this.flags.board) {
      this.board.unshift(o);
      this.bus.emit('boardChanged', { count: this.board.length });
    } else if (!this.pile) {
      this.pile = o;
      this.bus.emit('pileChanged', { has: true });
    } else return;
    this.returns.splice(due, 1);
    this.bus.emit('returned', { uid: o.uid, customer: o.customer, part: o.part });
  }

  // ---------------------------------------------------------------- shop

  /** Why an upgrade cannot be bought right now (empty = can buy). */
  whyNot(id: string): Reason[] {
    const u = this.data.upgrades.find((x) => x.id === id);
    if (!u) return [];
    if (this.owned[id]) return [{ kind: 'owned' }];
    const r = unmet(u.requires, this.condCtx());
    if (this.money < u.cost) r.push({ kind: 'coins', need: u.cost - this.money });
    return r;
  }

  canTake(o: Order): { ok: boolean; why: string } {
    if (this.player.stage !== 'empty') return { ok: false, why: 'busy' };
    if (o.req.needs && !this.owned[o.req.needs]) return { ok: false, why: 'needs' };
    if (this.flags.finale && !this.flags.finaleDone && !o.urgent) return { ok: false, why: 'urgent' };
    return { ok: true, why: '' };
  }

  // ---------------------------------------------------------------- step

  step(input: FrameInput): void {
    const dt = BALANCE.dt;
    for (const c of this.cmds) this.apply(c);
    this.cmds.length = 0;
    if (!this.started) return;

    this.t += dt;
    this.updateClock(dt);

    let load = (this.player.arc.lit ? 1 : 0) + (this.app.arc.lit ? 0.6 : 0);
    this.power.step(dt, this.clock.cold, this.stats, load, this.rng.get('power'), this.bus);
    this.ctx.I = this.power.I;
    this.ctx.stats = this.stats;

    // Mask and glare.
    const M = BALANCE.mask;
    const tgt = this.mask.down ? 1 : 0;
    const dm = dt / M.animTime;
    this.mask.pos = this.mask.pos < tgt ? Math.min(tgt, this.mask.pos + dm) : Math.max(tgt, this.mask.pos - dm);
    const lit = this.player.arc.lit ? 1 : 0;
    const exposed = lit * (1 - this.mask.pos);
    const gT = exposed > this.glare ? M.glareRise : M.glareFall;
    this.glare += (exposed - this.glare) * (1 - Math.exp(-dt / gT));
    if (exposed > 0.3) this.after = Math.min(1, this.after + M.afterRise * exposed * dt);
    else this.after *= Math.exp(-dt / M.afterFall);
    if (this.glare > 0.7) this.log.blinded += dt;

    // Player bench.
    const torch = input.torch;
    const lc = this.lastCursor;
    const cs = torch.has && lc.has ? Math.hypot(torch.x - lc.x, torch.y - lc.y, torch.z - lc.z) / dt : 0;
    lc.x = torch.x;
    lc.y = torch.y;
    lc.z = torch.z;
    this.lastCursor.has = torch.has;
    const wasLit = this.player.arc.lit;
    this.ctx.stats = this.playerStats;
    const gear0 = this.playerStats.gear;
    this.playerStats.gear = gear0 * this.turbo;
    stepBench(this.player, torch, this.ctx);
    this.playerStats.gear = gear0;
    this.ctx.stats = this.stats;
    // How long each kind of rod burnt on this job (the receipt pays by it).
    if (this.player.arc.lit) this.player.rodTime[this.player.rod] = (this.player.rodTime[this.player.rod] ?? 0) + dt;
    if (this.player.stage === 'weld' && this.player.order?.simple) this.recorder.sample(this.player, torch.press, cs, dt);
    if (!wasLit && this.player.arc.lit) this.milestone('firstStrike');
    if (this.player.stage === 'ready' && this.player.order?.urgent) this.handOver();

    this.stepAutoFace(dt);
    this.stepApprentice(dt);
    this.estate.step(
      dt,
      this.repMul(),
      () => this.money,
      (d) => {
        this.money += d;
        this.bus.emit('money', { money: this.money, delta: d });
        this.bus.emit('wagesPaid', { amount: -d });
      },
      (n, at) => this.earn(n, at, 'courier'),
      () => this.bus.emit('estate', {}),
    );
    this.stepOrders(dt);
    this.stepMarket(dt);
    this.stepReturns();
    this.stepStory();
    this.stepFinale(dt);
    this.updateGuideTimers(dt);
    const g = computeGuide(this, this.guideTmp);
    const changed = g.target !== this.guide.target || g.hint !== this.guide.hint;
    this.guide.target = g.target;
    this.guide.hint = g.hint;
    this.guide.x = g.x;
    this.guide.y = g.y;
    this.guide.z = g.z;
    this.guide.seam = g.seam;
    if (changed) this.bus.emit('focus', { target: g.target, hint: g.hint });

    this.saveT += dt;
    if (this.saveT >= BALANCE.saveEvery) {
      this.saveT = 0;
      this.bus.emit('save', {});
    }
  }

  private updateClock(dt: number): void {
    const C = BALANCE.clock;
    // After the gate the days go round: morning, dusk, a short night, morning again.
    const tt = this.flags.season2 ? (this.t - this.dayStart) % BALANCE.day : this.t;
    const ph = Math.min(1, tt / C.duskEnd);
    if (this.flags.finale && !this.flags.season2) this.nightBoost = Math.min(1, this.nightBoost + dt / BALANCE.finale.nightBlend);
    else if (this.flags.season2) this.nightBoost = Math.max(0, this.nightBoost - dt / BALANCE.finale.nightBlend);
    const p = Math.max(ph, this.nightBoost);
    this.clock.dark = p * p * (3 - 2 * p);
    this.clock.snow = 0.15 + 0.85 * p;
    this.clock.cold = Math.pow(p, 1.3);
    this.clock.night = tt >= C.nightAt || this.nightBoost >= 1;
  }

  private updateGuideTimers(dt: number): void {
    const a = this.player.arc;
    const c = this.cond;
    const A = BALANCE.arc;
    const tick = (v: number, on: boolean) => (on ? v + dt : 0);
    c.maskUpLit = tick(c.maskUpLit, a.lit && this.mask.pos < 0.5);
    c.long = tick(c.long, a.lit && a.L > A.goodHi + 0.4);
    c.short = tick(c.short, a.lit && a.L < A.goodLo - 0.1);
    const vI = this.idealSpeed(this.player);
    c.fast = tick(c.fast, a.lit && a.onSeam && a.v > vI * 1.6);
    c.slow = tick(c.slow, a.lit && a.onSeam && a.v < vI * 0.4);
    c.maskDownDark = tick(c.maskDownDark, !a.lit && this.mask.down && this.player.stage === 'weld');
    c.idle = tick(c.idle, !a.lit);
    c.reachMiss = Math.max(0, c.reachMiss - dt);
  }

  /** Travel speed that gives a good bead on this bench's part with the current current. */
  idealSpeed(b: Bench): number {
    const th = b.part ? b.part.thick : 1;
    // The machine's boost (and fast rods) lay the right bead that many times faster.
    return idealSpeed(th, this.power.I) * (b === this.player ? this.playerStats.gear * this.turbo : 1);
  }

  // ---------------------------------------------------------------- commands

  private apply(c: Command): void {
    switch (c.type) {
      case 'start':
        if (!this.started) {
          this.started = true;
          this.bus.emit('started', { resumed: this.t > 0 });
          this.refillPile();
        }
        break;
      case 'mask':
        this.mask.down = c.down ?? !this.mask.down;
        this.bus.emit('mask', { down: this.mask.down });
        break;
      case 'takePile':
        if (this.pile && this.canTake(this.pile).ok) {
          const o = this.pile;
          this.pile = null;
          this.load(o);
          this.bus.emit('pileChanged', { has: false });
        }
        break;
      case 'takeOrder': {
        const o = this.board.find((x) => x.uid === c.uid);
        if (o && this.canTake(o).ok) {
          this.board.splice(this.board.indexOf(o), 1);
          this.load(o);
          this.bus.emit('boardChanged', { count: this.board.length });
        }
        break;
      }
      case 'newElectrode':
        if (this.player.stage === 'weld' && !this.stats.semiauto && newElectrode(this.player, this.ctx, BALANCE.electrode.swapTime)) {
          this.log.electrodes++;
          this.takeRod();
        }
        break;
      case 'flipBuy': {
        const m = this.market;
        const o = m.offers.find((x) => x.uid === c.uid);
        if (!o || !this.marketOpen() || m.stash.length >= BALANCE.flip.stash || this.money < o.cost) break;
        m.offers.splice(m.offers.indexOf(o), 1);
        m.stash.push(o);
        if (m.nextOffer <= 0) m.nextOffer = BALANCE.flip.refill;
        this.money -= o.cost;
        this.bus.emit('money', { money: this.money, delta: -o.cost });
        this.bus.emit('market', {});
        this.bus.emit('save', {});
        break;
      }
      case 'flipTake': {
        const m = this.market;
        const o = m.stash.find((x) => x.uid === c.uid);
        if (!o || this.flipWhyNot() !== '') break;
        m.stash.splice(m.stash.indexOf(o), 1);
        this.load({ uid: o.uid, part: o.part, customer: '', reward: o.fair, base: o.fair, rep: 1, req: {}, simple: false, urgent: false, flip: o });
        this.bus.emit('market', {});
        break;
      }
      case 'flipPrice': {
        const it = this.market.shelf.find((x) => x.uid === c.uid);
        if (!it) break;
        const [lo, hi] = BALANCE.flip.priceRange;
        it.price = Math.round(Math.max(lo * it.worth, Math.min(hi * it.worth, c.price)));
        this.bus.emit('market', {});
        break;
      }
      case 'handOver':
        this.handOver();
        break;
      case 'skip':
        skipStage(this.player, c.seam, this.ctx);
        break;
      case 'buy':
        this.buy(c.id);
        break;
      case 'rodPick': {
        // A pack off the shelf: the next rod comes from it; picked between jobs, it goes in the holder now.
        const d = this.data.rods.find((r) => r.id === c.id);
        if (!d || (c.id !== 'stub' && !(this.rods[c.id] > 0))) break;
        this.rodPick = c.id;
        if (this.player.rod !== c.id) {
          if (this.player.stage === 'empty' || this.stats.semiauto) this.takeRod();
          else if (this.player.stage === 'weld' && newElectrode(this.player, this.ctx, BALANCE.electrode.swapTime)) this.takeRod();
        }
        this.bus.emit('rodPicked', { id: c.id });
        this.bus.emit('save', {});
        break;
      }
      case 'rodBuy': {
        const d = this.data.rods.find((r) => r.id === c.id);
        if (!d || !d.count || this.money < d.pack) break;
        this.money -= d.pack;
        this.rods[d.id] = (this.rods[d.id] ?? 0) + d.count;
        this.bus.emit('money', { money: this.money, delta: -d.pack });
        // Bought while on stubs: the new pack is picked.
        if (this.rodPick === 'stub' || !(this.rods[this.rodPick] > 0) || this.player.rod === 'stub') {
          this.rodPick = d.id;
          if (this.player.stage === 'empty' || this.player.rod === 'stub') {
            if (this.player.stage !== 'weld' || newElectrode(this.player, this.ctx, BALANCE.electrode.swapTime)) this.takeRod();
          }
          this.bus.emit('rodPicked', { id: d.id });
        }
        this.bus.emit('rodsChanged', {});
        this.bus.emit('save', {});
        break;
      }
      case 'dismissEnd':
        this.showEnd = false;
        if (this.flags.finaleDone && !this.flags.season2) this.beginSeason2();
        break;
      case 'faceNext':
        this.faceNext();
        break;
      case 'sell': {
        const sum = this.estate.sellAt(c.at);
        if (sum) this.earn(sum, c.at, 'hand');
        break;
      }
      case 'plotBuy': {
        if (!ESTATE.estateEnabled) break;
        const p = this.estate.plots[c.id], d = this.estate.def(c.id);
        if (!p || !d || p.owned || !this.flags.season2 || !this.spend(d.price)) break;
        p.owned = true;
        this.estateChanged();
        break;
      }
      case 'shopBuild': {
        if (!ESTATE.estateEnabled) break;
        const p = this.estate.plots[c.id];
        if (!p || !p.owned || p.shop || !SHOP_KINDS[c.kind] || !this.spend(SHOP_KINDS[c.kind].cost)) break;
        p.shop = { kind: c.kind, lvl: 1, t: 0, stock: [] };
        this.milestone('shop:' + c.kind);
        this.estateChanged();
        break;
      }
      case 'shopUp': {
        if (!ESTATE.estateEnabled) break;
        const s = this.estate.plots[c.id]?.shop;
        const cost = s ? this.estate.shopUpCost(s) : 0;
        if (!s || !cost || !this.spend(cost)) break;
        s.lvl++;
        this.estateChanged();
        break;
      }
      case 'courierBuy': {
        if (!ESTATE.estateEnabled) break;
        if (this.estate.courier || !this.owned.apprentice || !this.spend(BALANCE.estate.courier.cost)) break;
        const h = placeAt('home');
        this.estate.courier = { lvl: 1, x: h.x, y: h.y, bag: [], to: '', path: [], left: false };
        this.milestone('courier');
        this.estateChanged();
        break;
      }
      case 'courierUp': {
        if (!ESTATE.estateEnabled) break;
        const cost = this.estate.courierUpCost();
        if (!cost || !this.spend(cost)) break;
        this.estate.courier!.lvl++;
        this.estateChanged();
        break;
      }
      case 'mark':
        this.flags[c.flag] = true;
        break;
      case 'face':
        if (this.player.stage !== 'empty' && !this.player.arc.lit) faceSeam(this.player, c.seam, c.s);
        break;
    }
  }

  /**
   * Turn to the next joint that still needs work: the first gap after the one in view (round-robin), so
   * repeated presses step through the seams.
   */
  private faceNext(): void {
    const b = this.player;
    if (b.stage === 'empty' || b.arc.lit) return;
    const fill = BALANCE.weld.fillMin;
    const n = b.seams.length;
    if (!n) return;
    const cur = this.faceIdx % n;
    for (let k = 1; k <= n; k++) {
      const i = (cur + k) % n;
      const sr = b.seams[i];
      let s = -1;
      if (b.stage === 'weld') s = sr.firstGap(fill);
      else if (b.stage === 'chip') {
        for (let c = 0; c < sr.n; c++)
          if (sr.slag[c] > 0) {
            s = (c + 0.5) * sr.cell;
            break;
          }
      } else s = sr.len / 2;
      if (s < 0) continue;
      // Short joints: face the middle. Long ones: face the way the next stretch of the gap looks on average.
      if (sr.len < 60) faceSeam(b, i, sr.len / 2);
      else if (sr.count === 0 && sr.def.turn !== 'roll') faceSeam(b, i, 0, sr.len);
      else faceSeam(b, i, s, Math.min(sr.closed ? sr.len * 0.4 : sr.len - s, 70));
      this.faceIdx = i;
      return;
    }
  }

  private faceIdx = -1;

  private autoFace(delay: number): void {
    if (this.autoTurn) this.autoFaceT = this.autoFaceT >= 0 ? Math.min(this.autoFaceT, delay) : delay;
  }

  /**
   * Turning by hand is there, but rarely needed: the job is turned to its next joint after a seam closes,
   * when welding gives way to chipping, when a seam's slag is all off, and when nothing left to weld can be
   * reached as the work lies (once the rod has been off the work for a moment).
   */
  private stepAutoFace(dt: number): void {
    const b = this.player;
    if (!this.autoTurn || b.stage === 'empty') {
      this.autoFaceT = -1;
      this.noReachT = 0;
      return;
    }
    const idle = !b.arc.lit && !b.arc.stuck;
    if (b.stage === 'weld' && idle && !this.guide.reach && this.guide.seam >= 0) {
      this.noReachT += dt;
      if (this.noReachT > 0.6) {
        this.noReachT = -2;
        this.autoFace(0);
      }
    } else if (this.noReachT > 0) this.noReachT = 0;
    else if (this.noReachT < 0) this.noReachT = Math.min(0, this.noReachT + dt);
    if (b.stage === 'chip') {
      const sr = b.seams[this.faceIdx];
      if (sr && this.faceIdx >= 0 && !sr.slag.some((v) => v > 0) && b.seams.some((x) => x.slag.some((v) => v > 0))) this.autoFace(0.35);
    }
    if (this.autoFaceT < 0) return;
    this.autoFaceT -= dt;
    if (this.autoFaceT > 0 || !idle) return;
    this.autoFaceT = -1;
    if (b.stage === 'weld' || b.stage === 'chip') this.faceNext();
  }

  private load(o: Order): void {
    this.faceIdx = -1;
    const part = this.data.parts[o.part];
    this.player.load(o, part);
    // Wire off the spool: one rod's worth a job.
    if (this.stats.semiauto) this.takeRod();
    this.recalc();
    this.autoFace(0.5);
    if (o.simple) this.recorder.begin();
    this.bus.emit('orderTaken', { bench: 'player', uid: o.uid, part: o.part });
  }

  /**
   * Debug: put the progression at one of three levels — 1 the start (nothing bought), 2 the middle (the
   * guild, the first knowledge and tools), 3 everything bought — with money and orders to match.
   */
  devLevel(level: 1 | 2 | 3): void {
    const mid = ['guild', 'hammer', 'rest', 'jar'];
    const ids = level === 3 ? this.data.upgrades.map((u) => u.id) : level === 2 ? mid : [];
    this.owned = {};
    for (const id of ids) this.owned[id] = true;
    this.recalc();
    this.ctx.stats = this.stats;
    if (level >= 2) this.flags.shelf = true;
    if (level === 3) this.flags.board = true;
    this.ordersDone = Math.max(this.ordersDone, level === 3 ? 8 : level === 2 ? 3 : 0);
    const was = this.money;
    this.money = level === 1 ? 0 : level === 2 ? 1000 : 6000;
    this.appState = this.owned.apprentice ? (this.habit ? 'idle' : 'watching') : 'away';
    this.bus.emit('apprentice', { state: this.appState });
    if (this.owned.guild && !this.pile) this.refillPile();
    this.bus.emit('money', { money: this.money, delta: this.money - was });
    this.bus.emit('shopChanged', {});
    this.bus.emit('save', {});
  }

  /** Debug: coins out of nowhere. */
  devMoney(n: number): void {
    this.money += n;
    this.bus.emit('money', { money: this.money, delta: n });
    this.bus.emit('shopChanged', {});
    this.bus.emit('save', {});
  }

  private buy(id: string): void {
    const u = this.data.upgrades.find((x) => x.id === id);
    if (!u || this.whyNot(id).length) return;
    this.money -= u.cost;
    this.owned[id] = true;
    this.recalc();
    this.bus.emit('money', { money: this.money, delta: -u.cost });
    this.bus.emit('bought', { id });
    this.bus.emit('shopChanged', {});
    this.milestone('buy:' + id);
    if (id === 'guild') this.refillPile();
    if (id === 'apprentice') {
      this.appState = this.habit ? 'idle' : 'watching';
      this.bus.emit('apprentice', { state: this.appState });
    }
    this.bus.emit('save', {});
  }

  /** The buy-up opens with the board (the town has started coming). */
  marketOpen(): boolean {
    return !!this.flags.board && !!this.owned.guild;
  }

  /** Why a bought thing can't go on the bench now: '' when it can. */
  flipWhyNot(): string {
    if (this.player.stage !== 'empty') return 'busy';
    if (this.flags.finale && !this.flags.finaleDone) return 'urgent';
    if (this.market.shelf.length >= this.stats.shelfSlots) return 'full';
    return '';
  }

  /** What the thing on this bench will be worth as mended now (its quality, the rods, the paint). */
  flipWorth(b: Bench): number {
    const o = b.order;
    if (!o?.flip) return 0;
    const r = receipt({ base: o.flip.fair, rep: 1 }, b.quality, true, this.rodPay(b));
    return Math.round(o.flip.fair * r.seam * r.tier * this.stats.flipWorth);
  }

  /** Cards come in, the oldest turns over now and then; things in the window find their buyers. */
  private stepMarket(dt: number): void {
    if (!this.marketOpen()) return;
    const m = this.market;
    const F = BALANCE.flip;
    const roll = () => rollOffer(this.data, this.uid++, this.rng.get('market'), this.repMul(), this.ordersDone, this.owned, m.offers.map((x) => x.part));
    let changed = false;
    if (m.offers.length < F.offers) {
      m.nextOffer -= dt;
      if (m.nextOffer <= 0 || m.offers.length === 0) {
        // The first time the whole row at once; after that one card at a time.
        const want = m.offers.length === 0 && m.shelf.length + m.stash.length === 0 ? F.offers : m.offers.length + 1;
        while (m.offers.length < want) m.offers.push(roll());
        m.nextOffer = m.offers.length < F.offers ? F.refill : 0;
        changed = true;
      }
    }
    m.turnover -= dt;
    if (m.turnover <= 0) {
      m.turnover = F.turnover;
      if (m.offers.length) {
        m.offers.shift();
        m.offers.push(roll());
        changed = true;
      }
    }
    for (let i = m.shelf.length - 1; i >= 0; i--) {
      const it = m.shelf[i];
      it.t += dt;
      if (this.rng.get('market').next() < saleRate(it, this.stats.saleMul) * dt) {
        m.shelf.splice(i, 1);
        this.money += it.price;
        this.log.earned += it.price;
        this.bus.emit('flipSold', { uid: it.uid, part: it.part, price: it.price });
        this.bus.emit('money', { money: this.money, delta: it.price });
        this.bus.emit('shopChanged', {});
        this.bus.emit('save', {});
        changed = true;
      }
    }
    if (changed) this.bus.emit('market', {});
  }

  /** What a finished job on this bench pays, factor by factor (the receipt shown at the hand-over). */
  receiptFor(b: Bench): Receipt | null {
    const o = b.order;
    if (!o || o.flip) return null;
    let met = true;
    if (o.req.minGrade && gradeRank(b.grade) < gradeRank(o.req.minGrade)) met = false;
    if (o.req.noHoles && b.holes > 0) met = false;
    // Until the welder has joined the guild, a finished job always pays at least its fee: however rough
    // the first seam, the first step forward is always open.
    const guild = this.owned.guild ? 0 : (this.data.upgrades.find((u) => u.id === 'guild')?.cost ?? 0);
    return receipt(o, b.quality, met, this.rodPay(b), guild);
  }

  private settle(o: Order, b: Bench): { pay: number; met: boolean } {
    const r = this.receiptFor(b)!;
    return { pay: r.pay, met: r.req === 1 };
  }

  private handOver(): void {
    const b = this.player;
    if (b.stage !== 'ready' || !b.order) return;
    const o = b.order;
    if (o.flip) {
      // Mended for yourself: into the window, priced at what it is worth (the price is yours to change).
      const worth = this.flipWorth(b);
      this.market.shelf.push({ uid: o.uid, part: o.part, q: b.quality, worth, demand: o.flip.demand, price: worth, t: 0 });
      this.bus.emit('flipShelved', { uid: o.uid, part: o.part, worth, grade: b.grade });
      b.clear();
      this.bus.emit('market', {});
      this.refillPile();
      this.bus.emit('save', {});
      return;
    }
    const { pay, met } = this.settle(o, b);
    this.money += pay;
    this.log.earned += pay;
    this.ordersDone++;
    this.log.qualities.push(b.quality);
    this.log.best = Math.max(this.log.best, b.quality);
    this.log.holes += b.holes;
    this.remember(o, b);
    // Your work shows the estate's workshops of its trade how it is done.
    const kind = kindOfPart(o.part);
    if (kind && !o.urgent) this.estate.teach(kind, b.quality);
    if (o.urgent) {
      // The gate: keep its seams for the end card, then let the night calm down.
      this.finaleSeams = b.seams;
      this.finalePart = o.part;
      this.finaleQuality = b.quality;
      this.finaleGrade = b.grade;
      this.flags.finaleDone = true;
      this.flags.calm = true;
      this.showEnd = true;
    }
    this.bus.emit('handedOver', { bench: 'player', uid: o.uid, pay, grade: b.grade, reqMet: met, part: o.part });
    this.bus.emit('money', { money: this.money, delta: pay });
    this.bus.emit('shopChanged', {});
    this.milestone('firstCoin');
    if (o.urgent) {
      this.milestone('finaleEnd');
      this.bus.emit('finaleEnd', { quality: b.quality, grade: b.grade });
      b.order = null;
      b.part = null;
      b.stage = 'empty';
      b.seams = [];
      b.rev++;
    } else {
      b.clear();
    }
    this.refillPile();
    this.bus.emit('save', {});
  }

  private onWeldDone(bench: string): void {
    if (bench !== 'player') return;
    if (this.player.order?.simple && this.recorder.active) {
      const h = this.recorder.commit();
      if (h) {
        this.habit = h;
        this.bus.emit('habitRecorded', { seconds: h.seconds });
        if (this.appState === 'watching') {
          this.appState = 'idle';
          this.bus.emit('apprentice', { state: 'idle' });
        }
      }
    }
  }

  // ---------------------------------------------------------------- orders & story

  private refillPile(): void {
    if (this.pile) return;
    if (this.flags.finale && !this.flags.finaleDone) {
      if (!this.flags.finaleQueued && this.player.stage === 'empty') {
        this.flags.finaleQueued = true;
        this.pile = makeOrder(this.data, this.data.finale, this.uid++, this.rng.get('orders'), true);
        this.bus.emit('pileChanged', { has: true });
      }
      return;
    }
    if (this.flags.board) return;
    // After the first job the next waits until you've joined the guild.
    if (this.introIndex >= 1 && !this.owned.guild) return;
    // The intro jobs pay what they say (they already climb); walk-ins pay with the workshop's name.
    const intro = this.introIndex < this.data.intro.length;
    const tpl = intro ? this.data.intro[this.introIndex++] : this.rng.get('orders').pick(this.data.pools.walkin);
    this.pile = makeOrder(this.data, tpl, this.uid++, this.rng.get('orders'), false, intro ? 1 : this.repMul());
    this.bus.emit('pileChanged', { has: true });
  }

  private stepOrders(dt: number): void {
    if (!this.flags.board) return;
    this.nextArrival -= dt;
    if (this.nextArrival <= 0) {
      this.nextArrival = BALANCE.board.arriveEvery / this.stats.orderRate;
      if (this.board.length < BALANCE.board.size) {
        this.board.push(rollBoardOrder(this.data, this.board, this.uid++, this.rng.get('orders'), this.repMul(), this.ordersDone, false, this.owned));
        this.bus.emit('boardChanged', { count: this.board.length });
      }
    }
  }

  private stepStory(): void {
    const x = this.condCtx();
    for (const b of this.data.story) {
      if (this.flags[b.id] || !checkCond(b.when, x)) continue;
      this.flags[b.id] = true;
      this.milestone(b.id);
      this.bus.emit('beat', { id: b.id });
      this.bus.emit('shopChanged', {});
      if (b.id === 'board') {
        this.pile = null;
        this.bus.emit('pileChanged', { has: false });
        for (let i = 0; i < BALANCE.board.startOrders; i++)
          this.board.push(rollBoardOrder(this.data, this.board, this.uid++, this.rng.get('orders'), this.repMul(), this.ordersDone, false, this.owned));
        this.nextArrival = BALANCE.board.arriveEvery;
        this.bus.emit('boardChanged', { count: this.board.length });
      }
      if (b.id === 'finale') {
        this.howlT = 2;
        this.milestone('finaleStart');
        this.bus.emit('finaleStart', {});
      }
    }
    if (this.flags.finale && !this.flags.finaleQueued) this.refillPile();
  }

  private stepFinale(dt: number): void {
    if (!this.flags.finale || this.flags.calm) return;
    this.howlT -= dt;
    if (this.howlT <= 0) {
      const r = this.rng.get('world');
      this.howlT = r.range(BALANCE.finale.howlEvery[0], BALANCE.finale.howlEvery[1]);
      this.bus.emit('howl', { pan: r.signed(), pitch: r.range(0.8, 1.25) });
    }
  }

  // ---------------------------------------------------------------- after the gate

  /** Morning after the gate: the days go round again, and the workshop can grow (benches, hired hands). */
  private beginSeason2(): void {
    this.flags.season2 = true;
    this.dayStart = this.t;
    this.milestone('season2');
    this.bus.emit('beat', { id: 'season2' });
    this.bus.emit('shopChanged', {});
    this.bus.emit('save', {});
  }

  /** How far along the apprentice's job is, 0..1 (for the bar over his bench). */
  appProgress(): number {
    const AP = BALANCE.apprentice;
    return jobProgress(this.appState, this.app, this.appTimer, AP.setup, AP.chip, AP.handOver);
  }

  // ---------------------------------------------------------------- apprentice

  private stepApprentice(dt: number): void {
    const AP = BALANCE.apprentice;
    const b = this.app;
    const set = (s: ApprenticeState) => {
      this.appState = s;
      this.bus.emit('apprentice', { state: s });
    };
    const t = this.appTorch;
    t.press = false;
    switch (this.appState) {
      case 'away':
      case 'watching':
        return;
      case 'idle': {
        if (!this.habit) return set('watching');
        if (this.flags.finale && !this.flags.finaleDone) return;
        const o = this.board.find((x) => x.simple && !x.ret && (!x.req.needs || this.owned[x.req.needs]));
        if (!o) return;
        this.board.splice(this.board.indexOf(o), 1);
        this.bus.emit('boardChanged', { count: this.board.length });
        b.load(o, this.data.parts[o.part]);
        b.electrode = Math.max(b.electrode, 0.0001);
        this.replayer.reset();
        this.appTimer = AP.setup;
        this.bus.emit('orderTaken', { bench: 'apprentice', uid: o.uid, part: o.part });
        return set('setup');
      }
      case 'setup':
        this.appTimer -= dt;
        if (this.appTimer <= 0) set('weld');
        break;
      case 'weld':
        if (b.electrode <= 0 && b.swap <= 0) {
          newElectrode(b, this.ctx, AP.swap);
          break;
        }
        if (b.swap <= 0 && this.habit) this.replayer.drive(b, this.habit, dt, t);
        break;
      case 'chip':
        this.appTimer -= dt;
        if (this.appTimer <= 0) {
          reveal(b, this.ctx);
          this.appTimer = AP.handOver;
          set('hand');
        }
        break;
      case 'hand':
        this.appTimer -= dt;
        if (this.appTimer <= 0 && b.order) {
          // His job goes to the house's store, to be sold from the map; with the store full he waits.
          if (this.estate.home.length >= this.stats.homeCap) {
            this.appTimer = 0.5;
            if (!this.flags.storeFull) {
              this.flags.storeFull = true;
              this.bus.emit('estate', {});
            }
            break;
          }
          this.flags.storeFull = false;
          const o = b.order;
          const { pay, met } = this.settle(o, b);
          this.estate.home.push(pay);
          this.log.apprenticeJobs++;
          this.log.apprenticeEarned += pay;
          this.remember(o, b);
          this.milestone('apprenticeFirst');
          this.bus.emit('handedOver', { bench: 'apprentice', uid: o.uid, pay, grade: b.grade, reqMet: met, part: o.part });
          this.estateChanged();
          b.clear();
          set('idle');
        }
        break;
    }
    if (b.stage !== 'empty') stepBench(b, t, this.ctx);
    if (this.appState === 'weld' && b.stage === 'chip') {
      this.appTimer = AP.chip;
      set('chip');
    }
  }
}

/**
 * How far along a bench's job is, 0..1: setting up (timer), welding (how much of the joints is laid),
 * chipping (how much slag is off), handing over.
 */
function jobProgress(state: string, b: Bench, timer: number, setup: number, chip: number, hand: number): number {
  const W = BALANCE.weld;
  const laid = () => {
    let a = 0, l = 0;
    for (const sr of b.seams) {
      a += sr.coverage(W.fillMin) * sr.len;
      l += sr.len;
    }
    return l ? a / l : 0;
  };
  switch (state) {
    case 'setup':
      return 0.1 * (1 - Math.max(0, timer) / setup);
    case 'weld':
    case 'swap':
      return 0.1 + 0.65 * laid();
    case 'chip':
      return 0.75 + 0.2 * (1 - Math.max(0, timer) / chip);
    case 'hand':
      return 0.95 + 0.05 * (1 - Math.max(0, timer) / hand);
  }
  return 0;
}

export type { Habit };
