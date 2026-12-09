import type { OrderTemplate } from './types';

/** The first jobs arrive one at a time, in this order, on the scrap heap by the door. */
export const INTRO: OrderTemplate[] = [
  { part: 'spade', customer: 'northerner', reward: [500, 500], minPay: 300 },
  { part: 'pan', customer: 'neighbour', reward: [600, 600] },
  { part: 'wheel', customer: 'carter', reward: [700, 700] },
  { part: 'kettle', customer: 'northwoman', reward: [800, 800] },
  { part: 'spear', customer: 'guard', reward: [900, 900] },
];

/** If the intro runs out before the board opens, walk-ins keep the heap busy. */
export const WALKIN: OrderTemplate[] = [
  { part: 'pan', customer: 'northwoman', reward: [600, 800] },
  { part: 'spade', customer: 'northerner', reward: [600, 700] },
  { part: 'spear', customer: 'guard', reward: [600, 800] },
];

/** The order board: each order shows customer, part, requirements and reward. */
export const BOARD: OrderTemplate[] = [
  // Pots, spades, spears.
  { part: 'bucket', customer: 'northwoman', reward: [900, 1100], weight: 3 },
  { part: 'kettle', customer: 'northwoman', reward: [900, 1100], weight: 2 },
  { part: 'spear', customer: 'guard', reward: [900, 1100], req: { noHoles: true }, weight: 2 },
  { part: 'spade', customer: 'northerner', reward: [800, 900], weight: 2 },
  { part: 'pan', customer: 'neighbour', reward: [800, 900], weight: 1 },
  // Wheels: steady current from the jar.
  { part: 'wheel', customer: 'carter', reward: [1200, 1400], req: { needs: 'jar' }, weight: 2 },
  // Many seams round the work.
  { part: 'cauldron', customer: 'northerner', reward: [1500, 1800], req: { minGrade: 'fair', needs: 'turntable' }, weight: 2 },
  { part: 'helmet', customer: 'guard', reward: [1600, 1900], req: { noHoles: true, needs: 'turntable' }, weight: 2 },
  // Thick forged iron: takes the current of two wheels.
  { part: 'hinge', customer: 'guard', reward: [1800, 2200], req: { needs: 'wheel2' }, weight: 2 },
  // A made thing from before, brought up by the river: an iron cradle round it, and not a hole burnt.
  { part: 'relic', customer: 'keeper', reward: [2200, 2600], req: { noHoles: true, minGrade: 'clean', needs: 'sign' }, weight: 2 },
];

/** Night order: the guard brings a broken section of the city gate's portcullis. */
export const FINALE: OrderTemplate = { part: 'grate', customer: 'guard', reward: [4500, 4500], req: { noHoles: true } };
