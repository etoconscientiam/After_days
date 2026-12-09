import type { GameData, OrderTemplate, Requirement } from '../data/types';
import type { Rng } from '../core/rng';
import type { FlipOffer } from './flips';

export interface Order {
  uid: number;
  part: string;
  customer: string;
  /** What the job pays at best on plain rods: round(base × rep). */
  reward: number;
  /** The customer's price for the job, and the workshop's name when it was pinned up (the receipt's factors). */
  base: number;
  rep: number;
  req: Requirement;
  simple: boolean;
  urgent: boolean;
  minPay?: number;
  /** Rods it is welded with, set when it is taken (data/electrodes.ts). */
  /** Brought back: the last time it came apart. */
  ret?: boolean;
  /** Bought up to mend and sell (no customer, no pay: it goes to the window). */
  flip?: FlipOffer;
}

export function makeOrder(data: GameData, t: OrderTemplate, uid: number, rng: Rng, urgent = false, mul = 1): Order {
  const base = rng.int(t.reward[0], t.reward[1]);
  const rep = Math.round(mul * 100) / 100;
  return {
    uid,
    part: t.part,
    customer: t.customer,
    base,
    rep,
    reward: Math.round(base * rep),
    req: { ...(t.req ?? {}) },
    simple: data.parts[t.part].simple,
    urgent,
    ...(t.minPay ? { minPay: t.minPay } : {}),
  };
}

/**
 * Pick a board order from the pool, avoiding too many repeats of what is already pinned. Orders that need
 * something not yet bought are pinned too (to show what to save for), but never more than one at a time.
 */
export function rollBoardOrder(data: GameData, board: Order[], uid: number, rng: Rng, mul = 1, done = 0, simpleOnly = false, owned: Record<string, boolean> = {}): Order {
  const locked = (o: { req?: Requirement }) => !!o.req?.needs && !owned[o.req.needs];
  const lockedPinned = board.some((b) => locked(b));
  const pool = data.pools.board.filter((o) => (o.after ?? 0) <= done && (!simpleOnly || data.parts[o.part].simple) && !(lockedPinned && locked(o)));
  const t = rng.weighted(pool, (o) => {
    const same = board.filter((b) => b.part === o.part).length;
    return (o.weight ?? 1) / (1 + same * 2);
  });
  return makeOrder(data, t, uid, rng, false, mul);
}
