import type { ElectrodeTier } from './types';

/**
 * Rods, chosen before a job from three packs on the shelf over the bench: dearer rods lay a cleaner bead and
 * the customer pays more for it. A pack past the first is opened by a craft purchase (`opens`: a stat that
 * must be above zero). The cost is paid when the job is taken; short of coins, plain rods are used.
 */
export const ELECTRODES: ElectrodeTier[] = [
  { tier: 1, id: 'plain', cost: 0, pay: 1, effects: {}, rod: '#6e6c68', bead: '#2c2d30' },
  {
    tier: 2,
    id: 'coated',
    cost: 100,
    pay: 1.5,
    opens: 'electrodeTier2',
    effects: { mul: { strikeMul: 0.55, spatterMul: 0.33, poreMul: 0.45, rodWild: 0.3 }, add: { stickL: -0.2 } },
    rod: '#a8724a',
    bead: '#7a3c1e',
  },
  {
    tier: 3,
    id: 'master',
    cost: 300,
    pay: 2.2,
    opens: 'electrodeTier3',
    effects: { mul: { strikeMul: 0.55, spatterMul: 0.33, poreMul: 0.45 * 0.5, rodWild: 0.3 }, add: { stickL: -0.2 } },
    rod: '#e0b860',
    bead: '#a88a48',
  },
];
