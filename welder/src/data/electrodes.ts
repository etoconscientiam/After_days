import type { RodDef } from './types';

/**
 * Rods are bought in packs at the shop and burnt one by one: each fresh rod clamped in the holder comes off
 * the pack in use. With the pack empty the holder takes stubs from the bucket (free and endless, but they run
 * worst of all). Each kind welds its own way (effects on the player's stats while it burns), pays its own way
 * (a factor on the receipt, by how long each kind burnt on the job) and looks its own way: the rod, the bead,
 * the sparks, the arc and the smoke.
 */
export const RODS: RodDef[] = [
  {
    id: 'stub',
    pack: 0,
    count: 0,
    pay: 0.8,
    effects: { mul: { spatterMul: 1.7, strikeMul: 1.3, poreMul: 1.3 }, set: { rodWild: 1 } },
    rod: '#5a5854',
    bead: '#26272a',
    spark: '#ff9a40',
    arc: '#c8d8ff',
    smoke: 1,
  },
  {
    id: 'plain',
    pack: 60,
    count: 10,
    pay: 1,
    effects: { mul: { spatterMul: 0.8, strikeMul: 0.8 }, set: { rodWild: 0.55 } },
    rod: '#7a7468',
    bead: '#3a3836',
    spark: '#ffb050',
    arc: '#d0e0ff',
    smoke: 1,
  },
  {
    id: 'rutile',
    pack: 180,
    count: 10,
    pay: 1.15,
    effects: { mul: { spatterMul: 0.35, strikeMul: 0.45, poreMul: 0.6, chipRadiusMul: 1.6 }, set: { rodWild: 0.2 }, add: { stickL: -0.2 } },
    rod: '#b07a50',
    bead: '#7a3c1e',
    spark: '#fff0c0',
    arc: '#e8f0ff',
    smoke: 0.7,
  },
  {
    id: 'basic',
    pack: 320,
    count: 10,
    pay: 1,
    payThick: 1.45,
    effects: { mul: { spatterMul: 0.45, strikeMul: 1.1, poreMul: 1.4 }, set: { rodWild: 0.3 } },
    rod: '#4a6a9a',
    bead: '#33465e',
    spark: '#a8c8ff',
    arc: '#a0b8ff',
    smoke: 0.8,
  },
  {
    id: 'fast',
    pack: 260,
    count: 10,
    pay: 1,
    effects: { mul: { spatterMul: 0.9, strikeMul: 0.6, gear: 1.5 }, set: { rodWild: 0.65 } },
    rod: '#8a9a5a',
    bead: '#4a4a30',
    spark: '#ffd060',
    arc: '#f0f4ff',
    smoke: 2.6,
  },
  {
    id: 'master',
    pack: 700,
    count: 5,
    pay: 1.4,
    effects: { mul: { spatterMul: 0.12, strikeMul: 0.3, poreMul: 0.3, chipRadiusMul: 2, gear: 1.3 }, set: { rodWild: 0.08 }, add: { stickL: -0.3 } },
    rod: '#e0b860',
    bead: '#a88a48',
    spark: '#ffd84a',
    arc: '#fff4d0',
    smoke: 0.5,
  },
];

export const rodDef = (id: string): RodDef => RODS.find((r) => r.id === id) ?? RODS[0];
