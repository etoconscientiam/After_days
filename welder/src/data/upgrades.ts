import type { UpgradeDef } from './types';

/**
 * The craft book. Every purchase either takes away a pain the hand feels right now (slag that won't come
 * off, a hand that wanders, a rod that burns out mid-seam, a job that has to be turned by hand) or opens a
 * dearer class of orders (orders name the upgrade they need in `req.needs`). Each one shows up in the
 * workshop as a thing (`model`, placed by the view). `requires` is checked as a whole and every unmet piece
 * is shown as the reason. Effects modify stats in sim/stats.ts (set, then add, then mul).
 */
export const UPGRADES: UpgradeDef[] = [
  { id: 'guild', group: 'craft', cost: 300, effects: {}, slot: -1, model: 'charter' },
  { id: 'hammer', group: 'tools', cost: 600, requires: { owns: ['guild'] }, effects: { mul: { chipRadiusMul: 2.4 } }, slot: -1, model: 'hammer' },
  { id: 'rest', group: 'tools', cost: 800, requires: { owns: ['guild'] }, effects: { mul: { handSteady: 0.6 } }, slot: -1, model: 'rest' },
  {
    id: 'jar',
    group: 'shop',
    cost: 1000,
    requires: { owns: ['guild'] },
    effects: { set: { powerSmooth: 0.55, lampSteady: 1 }, mul: { dipMul: 0.5 } },
    slot: -1,
    model: 'jar',
  },
  { id: 'coatedpack', group: 'tools', cost: 1200, requires: { owns: ['guild'] }, effects: { set: { electrodeTier2: 1 } }, slot: -1, model: 'pack' },
  { id: 'longrod', group: 'tools', cost: 1000, requires: { owns: ['guild'] }, effects: { add: { electrodeSeconds: 15 } }, slot: -1, model: 'longrod' },
  { id: 'turntable', group: 'shop', cost: 1400, requires: { owns: ['guild'], ordersDone: 3 }, effects: { set: { autoTurn: 1 } }, slot: -1, model: 'turntable' },
  {
    id: 'apprentice',
    group: 'shop',
    cost: 1600,
    requires: { owns: ['guild'], ordersDone: 5 },
    effects: { set: { apprentice: 1 }, add: { homeCap: 3 } },
    slot: -1,
    model: 'apron',
  },
  {
    id: 'wheel2',
    group: 'shop',
    cost: 2000,
    requires: { owns: ['jar'] },
    effects: { add: { dynamoGain: 0.3, wheels: 1 }, mul: { dipMul: 0.75 } },
    slot: -1,
    model: 'wheel',
  },
  { id: 'sign', group: 'shop', cost: 2400, requires: { owns: ['guild'], ordersDone: 6 }, effects: {}, slot: -1, model: 'sign' },
  {
    id: 'masterpack',
    group: 'tools',
    cost: 2600,
    requires: { owns: ['coatedpack'], ordersDone: 7 },
    effects: { set: { electrodeTier3: 1 } },
    slot: -1,
    model: 'pack',
  },
];

/** What the old craft book sold, at its prices: a save that owns any of them gets the coins back. */
export const RETIRED_UPGRADES: Record<string, number> = { tempo: 600, ear: 700, fusion: 900, hand: 900, tack: 800, coated: 500, glass: 600, chameleon: 1800, cable: 1500 };
