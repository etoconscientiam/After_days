import type { Cond, Effects, GameData, StatId } from '../data/types';
import { BALANCE } from '../data/balance';

export type Stats = Record<StatId, number>;

/** Base values before upgrades. */
export function baseStats(): Stats {
  return {
    maskTransmission: 0.03,
    /** How much of the unlit room shows through the glass (0 = black). */
    maskSee: 0.42,
    orderRate: 1,
    repCap: 0,
    maskWindow: 0.7,
    strikeMul: 1,
    // Spatter as an ordinary rod lays it; stubs lay more, better rods less (data/electrodes.ts).
    spatterMul: 1,
    poreMul: 1,
    electrodeSeconds: BALANCE.electrode.arcSeconds,
    powerSmooth: 0.2,
    dipMul: 0.7,
    dynamoGain: 1,
    stickL: BALANCE.arc.stickL,
    stableI: 0.86,
    wheels: 1,
    apprentice: 0,
    rodWild: 1,
    maskWear: 1,
    // A comfortable start: the rest under the elbow and the heavy hammer are the workshop's own.
    chipRadiusMul: 2.4,
    handSteady: 0.6,
    gear: 1,
    autoTempo: 0,
    semiauto: 0,
    autoweld: 0,
    autoChip: 0,
    torch: 1,
    chameleon: 0,
    dryRods: 0,
    autoTurn: 0,
    homeCap: BALANCE.estate.homeCap,
    lampSteady: 0,
    shelfSlots: 2,
    saleMul: 1,
    flipWorth: 1,
    tempoAssist: 0,
  };
}

export function computeStats(data: GameData, owned: Record<string, boolean>): Stats {
  return applyEffects(baseStats(), data.upgrades.filter((u) => owned[u.id]).map((u) => u.effects));
}

/** Effects on top of stats: every set, then every add, then every mul. */
export function applyEffects(s: Stats, list: Effects[]): Stats {
  for (const e of list) for (const [k, v] of Object.entries(e.set ?? {})) s[k as StatId] = v as number;
  for (const e of list) for (const [k, v] of Object.entries(e.add ?? {})) s[k as StatId] += v as number;
  for (const e of list) for (const [k, v] of Object.entries(e.mul ?? {})) s[k as StatId] *= v as number;
  return s;
}

export interface CondCtx {
  ordersDone: number;
  owned: Record<string, boolean>;
  flags: Record<string, boolean>;
  t: number;
}

export function checkCond(c: Cond, x: CondCtx): boolean {
  if (c.ordersDone !== undefined && x.ordersDone < c.ordersDone) return false;
  if (c.owns && !c.owns.every((id) => x.owned[id])) return false;
  if (c.flag && !x.flags[c.flag]) return false;
  if (c.time !== undefined && x.t < c.time) return false;
  if (c.all && !c.all.every((k) => checkCond(k, x))) return false;
  if (c.any && !c.any.some((k) => checkCond(k, x))) return false;
  return true;
}

/** Unmet pieces of a condition, for showing "why not". Only flat conditions are explained piece by piece. */
export type Reason =
  | { kind: 'coins'; need: number }
  | { kind: 'owns'; id: string }
  | { kind: 'orders'; have: number; need: number }
  | { kind: 'flag'; id: string }
  | { kind: 'owned' };

export function unmet(c: Cond | undefined, x: CondCtx): Reason[] {
  const out: Reason[] = [];
  if (!c) return out;
  if (c.owns) for (const id of c.owns) if (!x.owned[id]) out.push({ kind: 'owns', id });
  if (c.ordersDone !== undefined && x.ordersDone < c.ordersDone)
    out.push({ kind: 'orders', have: x.ordersDone, need: c.ordersDone });
  if (c.flag && !x.flags[c.flag]) out.push({ kind: 'flag', id: c.flag });
  return out;
}
