import { BALANCE } from '../data/balance';
import type { GameData } from '../data/types';
import type { Rng } from '../core/rng';

/**
 * The buy-up: broken things the town sells off cheap. Buy one, mend it on the bench, put it in the window at
 * a price of your own; how soon it goes depends on how well it was mended, how much the town wants such a
 * thing, and how the price sits against what it is worth.
 */

/** A card in the buy-up: a broken thing for sale. */
export interface FlipOffer {
  uid: number;
  part: string;
  /** What it costs as it is. */
  cost: number;
  /** What it is worth mended perfectly. */
  fair: number;
  /** How much the town wants such a thing (about 0.6..1.5). */
  demand: number;
}

/** A mended thing in the window. */
export interface ShelfItem {
  uid: number;
  part: string;
  /** How well it was mended (0..1). */
  q: number;
  /** What it is worth as mended. */
  worth: number;
  demand: number;
  /** The asking price. */
  price: number;
  /** Seconds in the window. */
  t: number;
}

export interface Market {
  offers: FlipOffer[];
  /** Bought, not yet mended. */
  stash: FlipOffer[];
  shelf: ShelfItem[];
  /** Seconds to the next new card. */
  nextOffer: number;
  /** Seconds to the market turning over its oldest card. */
  turnover: number;
}

export function emptyMarket(): Market {
  return { offers: [], stash: [], shelf: [], nextOffer: 0, turnover: BALANCE.flip.turnover };
}

/** What a mended thing of this part is worth at its best, read off what the board pays to mend it. */
export function partWorth(data: GameData, part: string, rep: number): number {
  const ts = data.pools.board.filter((o) => o.part === part);
  if (!ts.length) return 0;
  const avg = ts.reduce((s, o) => s + (o.reward[0] + o.reward[1]) / 2, 0) / ts.length;
  return Math.round(avg * rep * BALANCE.flip.worthMul);
}

export function rollOffer(data: GameData, uid: number, rng: Rng, rep: number, done: number, owned: Record<string, boolean>, avoid: string[]): FlipOffer {
  const pool = data.pools.board.filter((o) => (o.after ?? 0) <= done && !(o.req?.needs && !owned[o.req.needs]));
  const parts = [...new Set(pool.map((o) => o.part))];
  const fresh = parts.filter((p) => !avoid.includes(p));
  const part = rng.pick(fresh.length ? fresh : parts);
  const F = BALANCE.flip;
  const demand = Math.round((F.demand[0] + rng.next() * (F.demand[1] - F.demand[0])) * 100) / 100;
  // Worth swings a little with the market; the seller asks less when the town doesn't want it.
  const fair = Math.round(partWorth(data, part, rep) * (0.85 + 0.3 * rng.next()) * (0.8 + 0.2 * demand));
  const cost = Math.round(fair * (F.cost[0] + rng.next() * (F.cost[1] - F.cost[0])));
  return { uid, part, cost, fair, demand };
}

/** The price against the worth: how much it helps or puts buyers off (1 at the worth). */
export function priceFactor(price: number, worth: number): number {
  const r = price / Math.max(1, worth);
  if (r <= 1) return Math.min(BALANCE.flip.cheapMax, 1 + BALANCE.flip.cheapK * (1 - r));
  return Math.exp(-BALANCE.flip.dearK * (r - 1));
}

/** Buyers per second for a thing in the window (the chance it goes this second, roughly). */
export function saleRate(it: ShelfItem, saleMul: number): number {
  const F = BALANCE.flip;
  const qf = F.qBase + (1 - F.qBase) * it.q * it.q;
  return (it.demand * qf * priceFactor(it.price, it.worth) * saleMul) / F.saleSec;
}
