import type { UpgradeDef } from './types';

/**
 * What the shop sells for good (rods are bought apart, data/electrodes.ts). The machine's line gives the arc
 * new powers one by one (a sure strike, a faster bead, a rod held on the joint, the bead evened to any
 * speed, wire that never burns down, a machine that runs the seam); the mask, the tools and the workshop take
 * away a pain or open a dearer class of orders (orders name the upgrade they need in `req.needs`). Each one shows up in the
 * workshop as a thing (`model`, placed by the view). `requires` is checked as a whole and every unmet piece
 * is shown as the reason. Effects modify stats in sim/stats.ts (set, then add, then mul).
 */
export const UPGRADES: UpgradeDef[] = [
  { id: 'guild', group: 'craft', cost: 300, effects: {}, slot: -1, model: 'charter' },
  // The machine: each step is a new power of the arc, up to a machine that runs the seam by itself.
  { id: 'hotstart', group: 'machine', cost: 400, requires: { owns: ['guild'] }, effects: { mul: { strikeMul: 0.3 }, add: { stickL: -0.5 } }, slot: -1, model: 'lamp' },
  { id: 'boost2', group: 'machine', cost: 1000, requires: { owns: ['hotstart'], ordersDone: 2 }, effects: { mul: { gear: 2 } }, slot: -1, model: 'lamp' },
  { id: 'magnet', group: 'machine', cost: 1600, requires: { owns: ['boost2'], ordersDone: 4 }, effects: { mul: { handSteady: 0.25 } }, slot: -1, model: 'lamp' },
  { id: 'boost3', group: 'machine', cost: 2600, requires: { owns: ['magnet'], ordersDone: 5 }, effects: { mul: { gear: 1.5 } }, slot: -1, model: 'lamp' },
  { id: 'autotempo', group: 'machine', cost: 3600, requires: { owns: ['boost3'], ordersDone: 6 }, effects: { set: { autoTempo: 1 } }, slot: -1, model: 'lamp' },
  { id: 'semiauto', group: 'machine', cost: 5000, requires: { owns: ['autotempo'], ordersDone: 7 }, effects: { set: { semiauto: 1 } }, slot: -1, model: 'spool' },
  { id: 'autoweld', group: 'machine', cost: 7000, requires: { owns: ['semiauto'], ordersDone: 8 }, effects: { set: { autoweld: 1 } }, slot: -1, model: 'lamp' },
  // The mask.
  { id: 'lens', group: 'mask', cost: 400, requires: { owns: ['guild'] }, effects: { mul: { maskSee: 1.6, maskWear: 0.4 }, add: { maskWindow: 0.1 } }, slot: -1, model: 'lens' },
  { id: 'headlamp', group: 'mask', cost: 700, requires: { owns: ['guild'] }, effects: { mul: { torch: 1.8 } }, slot: -1, model: 'headlamp' },
  { id: 'autodark', group: 'mask', cost: 2000, requires: { owns: ['lens'], ordersDone: 4 }, effects: { set: { chameleon: 1 } }, slot: -1, model: 'lens' },
  // Tools.
  { id: 'longrod', group: 'tools', cost: 800, requires: { owns: ['guild'] }, effects: { add: { electrodeSeconds: 10 } }, slot: -1, model: 'longrod' },
  { id: 'needle', group: 'tools', cost: 2800, requires: { owns: ['guild'], ordersDone: 5 }, effects: { set: { autoChip: 1 } }, slot: -1, model: 'needle' },
  // The workshop: each opens dearer orders (`req.needs`) or a new hand.
  {
    id: 'jar',
    group: 'shop',
    cost: 1000,
    requires: { owns: ['guild'] },
    effects: { set: { powerSmooth: 0.55, lampSteady: 1 }, mul: { dipMul: 0.5 } },
    slot: -1,
    model: 'jar',
  },
  { id: 'oven', group: 'shop', cost: 1200, requires: { owns: ['guild'] }, effects: { set: { dryRods: 1 } }, slot: -1, model: 'oven' },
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
  // The buy-up's own: a bigger window, a crier at the door, a pot of paint.
  { id: 'window', group: 'flip', cost: 1500, requires: { owns: ['guild'] }, effects: { add: { shelfSlots: 2 } }, slot: -1, model: 'window' },
  { id: 'crier', group: 'flip', cost: 2200, requires: { owns: ['guild'], ordersDone: 5 }, effects: { mul: { saleMul: 1.6 } }, slot: -1, model: 'crier' },
  { id: 'paint', group: 'flip', cost: 1200, requires: { owns: ['guild'], ordersDone: 4 }, effects: { mul: { flipWorth: 1.25 } }, slot: -1, model: 'paint' },
];

/** What the old craft book sold, at its prices: a save that owns any of them gets the coins back. */
export const RETIRED_UPGRADES: Record<string, number> = { tempo: 600, ear: 700, fusion: 900, hand: 900, tack: 800, coated: 500, glass: 600, chameleon: 1800, cable: 1500, hammer: 600, rest: 800, coatedpack: 1200, masterpack: 2600 };
