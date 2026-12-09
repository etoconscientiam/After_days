import type { Game } from './game';
import { RETIRED_UPGRADES } from '../data/upgrades';
import type { Order } from './orders';
import type { Habit } from './apprentice';
import type { EstateSave } from './estate';
import { emptyMarket, type Market } from './flips';

/** Save format: a version, ids and numbers only. The bead in progress is not saved; its order goes back. */
export const SAVE_VERSION = 4;
/** Older saves still open: version 2 had the old craft book (its purchases come back as coins); before 4 money
 * was in whole coins, now in coppers (an old coin is a silver). */
const OLDEST = 2;

/** uid, part, customer, reward, minGrade, noHoles, needs, simple, urgent, returned, base, rep (older saves stop at reward…returned). */
type OrderRow = [number, string, string, number, string, number, string, number, number, number?, number?, number?];

export interface SaveData {
  v: number;
  seed: number;
  t: number;
  money: number;
  owned: string[];
  flags: string[];
  ordersDone: number;
  introIndex: number;
  uid: number;
  pile: OrderRow | null;
  board: OrderRow[];
  nextArrival: number;
  habit: Habit | null;
  app: string;
  rng: number[];
  log: Game['log'];
  power: [number, number];
  /** Customers: visits and the last grade; jobs on their way back. (Older saves have none.) */
  visits?: Record<string, number>;
  lastGrade?: Record<string, string>;
  returns?: [number, OrderRow][];
  /** After the gate: seconds into the current day. */
  day?: number;
  /** The estate (older saves have none). */
  estate?: EstateSave;
  /** Rods on the shelf by kind, the pack picked and the kind in the holder (older saves: a new pack of plain). */
  rods?: Record<string, number>;
  rodPick?: string;
  rod?: string;
  /** The buy-up: cards, things bought, the window (older saves: none). */
  market?: Market;
}

function row(o: Order): OrderRow {
  return [o.uid, o.part, o.customer, o.reward, o.req.minGrade ?? '', o.req.noHoles ? 1 : 0, o.req.needs ?? '', o.simple ? 1 : 0, o.urgent ? 1 : 0, o.ret ? 1 : 0, o.base, o.rep];
}

function unrow(r: OrderRow, k = 1): Order {
  return {
    uid: r[0],
    part: r[1],
    customer: r[2],
    reward: r[3] * k,
    // An older save kept only the price as pinned up: that is the base, on the name as it was.
    base: (r[10] ?? r[3]) * k,
    rep: r[11] ?? 1,
    req: {
      ...(r[4] ? { minGrade: r[4] as Order['req']['minGrade'] } : {}),
      ...(r[5] ? { noHoles: true } : {}),
      ...(r[6] ? { needs: r[6] } : {}),
    },
    simple: !!r[7],
    urgent: !!r[8],
    ...(r[9] ? { ret: true } : {}),
  };
}

export function serialize(g: Game): SaveData {
  const board = g.board.map(row);
  let pile = g.pile ? row(g.pile) : null;
  // Jobs in progress go back where they came from.
  const po = g.player.order;
  const market: Market = JSON.parse(JSON.stringify(g.market));
  if (po?.flip) market.stash.unshift(po.flip);
  else if (po) {
    if (po.urgent || !g.flags.board) pile = row(po);
    else board.unshift(row(po));
  }
  const ao = g.app.order;
  if (ao) board.unshift(row(ao));
  return {
    v: SAVE_VERSION,
    seed: g.seed,
    t: Math.round(g.t * 100) / 100,
    money: g.money,
    owned: Object.keys(g.owned).filter((k) => g.owned[k]),
    flags: Object.keys(g.flags).filter((k) => g.flags[k] && k !== 'finaleQueued'),
    ordersDone: g.ordersDone,
    introIndex: g.introIndex,
    uid: g.uid,
    pile,
    board,
    nextArrival: g.nextArrival,
    habit: g.habit,
    app: g.appState === 'away' ? 'away' : g.habit ? 'idle' : 'watching',
    rng: g.rng.snapshot(),
    log: g.log,
    power: [g.power.flow, g.power.wheel],
    visits: g.visits,
    lastGrade: g.lastGrade,
    day: Math.round((g.t - g.dayStart) * 10) / 10,
    estate: g.estate.save(),
    rods: g.rods,
    rodPick: g.rodPick,
    rod: g.player.rod,
    market,
    returns: g.returns.map((x) => [Math.round((x.at - g.t) * 10) / 10, row(x.o)]),
  };
}

export function restore(g: Game, d: SaveData): boolean {
  if (!d || d.v < OLDEST || d.v > SAVE_VERSION) return false;
  // Coins of an older save become silvers.
  const k = d.v < 4 ? 100 : 1;
  g.t = d.t;
  g.money = d.money * k;
  // What the craft book no longer sells is paid back at its price; what it never had is dropped.
  const owned = d.owned.filter((k) => {
    if (RETIRED_UPGRADES[k] !== undefined) g.money += RETIRED_UPGRADES[k];
    return g.data.upgrades.some((u) => u.id === k);
  });
  g.owned = Object.fromEntries(owned.map((k) => [k, true]));
  g.flags = Object.fromEntries(d.flags.map((k) => [k, true]));
  g.ordersDone = d.ordersDone;
  g.introIndex = d.introIndex;
  g.uid = d.uid;
  // Orders for parts this build doesn't have (an older save) are dropped.
  const known = (o: Order) => !!g.data.parts[o.part] && !!g.data.customers[o.customer];
  g.pile = d.pile ? unrow(d.pile, k) : null;
  if (g.pile && !known(g.pile)) g.pile = null;
  if (g.pile?.urgent) g.flags.finaleQueued = true;
  g.board = d.board.map((r) => unrow(r, k)).filter(known);
  g.nextArrival = d.nextArrival;
  g.habit = d.habit;
  g.appState = d.app as Game['appState'];
  g.rng.restore(d.rng);
  g.rebindRng();
  g.log = d.log;
  if (k !== 1) {
    g.log.earned *= k;
    g.log.apprenticeEarned *= k;
  }
  g.power.flow = d.power[0];
  g.power.wheel = d.power[1];
  g.visits = { ...(d.visits ?? {}) };
  g.lastGrade = { ...(d.lastGrade ?? {}) } as Game['lastGrade'];
  g.returns = (d.returns ?? []).map(([dt, r]) => ({ at: d.t + dt, o: unrow(r, k) })).filter((x) => known(x.o));
  g.rods = { ...(d.rods ?? { plain: 9 }) };
  g.rodPick = d.rodPick ?? 'plain';
  g.player.rod = d.rod ?? 'plain';
  g.market = d.market ? { ...emptyMarket(), ...JSON.parse(JSON.stringify(d.market)) } : emptyMarket();
  g.recalc();
  g.dayStart = d.t - (d.day ?? d.t);
  g.estate.load(d.estate);
  if (k !== 1) g.estate.home = g.estate.home.map((v) => v * k);
  if (g.flags.finale && !g.flags.season2) g.nightBoost = 1;
  return true;
}
