import type { OrderTemplate } from './types';

/** The first jobs arrive one at a time, in this order, on the scrap heap by the door. */
export const INTRO: OrderTemplate[] = [
  { part: 'spade', customer: 'northerner', reward: [5, 5], minPay: 3 },
  { part: 'pan', customer: 'neighbour', reward: [6, 6] },
  { part: 'wheel', customer: 'carter', reward: [7, 7] },
  { part: 'kettle', customer: 'northwoman', reward: [8, 8] },
  { part: 'spear', customer: 'guard', reward: [9, 9] },
];

/** If the intro runs out before the board opens, walk-ins keep the heap busy. */
export const WALKIN: OrderTemplate[] = [
  { part: 'pan', customer: 'northwoman', reward: [6, 8] },
  { part: 'spade', customer: 'northerner', reward: [6, 7] },
  { part: 'spear', customer: 'guard', reward: [6, 8] },
];

/** The order board: each order shows customer, part, requirements and reward. */
export const BOARD: OrderTemplate[] = [
  // Pots, spades, spears.
  { part: 'bucket', customer: 'northwoman', reward: [8, 10], weight: 3 },
  { part: 'kettle', customer: 'northwoman', reward: [8, 10], weight: 2 },
  { part: 'spear', customer: 'guard', reward: [8, 10], req: { noHoles: true }, weight: 2 },
  { part: 'spade', customer: 'northerner', reward: [8, 9], weight: 2 },
  { part: 'pan', customer: 'neighbour', reward: [8, 9], weight: 1 },
  // Wheels: steady current from the jar.
  { part: 'wheel', customer: 'carter', reward: [10, 12], req: { needs: 'jar' }, weight: 2 },
  // Many seams round the work.
  { part: 'cauldron', customer: 'northerner', reward: [12, 15], req: { minGrade: 'fair', needs: 'turntable' }, weight: 2 },
  { part: 'helmet', customer: 'guard', reward: [13, 16], req: { noHoles: true, needs: 'turntable' }, weight: 2 },
  // Thick forged iron: takes the current of two wheels.
  { part: 'hinge', customer: 'guard', reward: [14, 18], req: { needs: 'wheel2' }, weight: 2 },
  // A made thing from before, brought up by the river: an iron cradle round it, and not a hole burnt.
  { part: 'relic', customer: 'keeper', reward: [18, 22], req: { noHoles: true, minGrade: 'clean', needs: 'sign' }, weight: 2 },
];

/** Night order: the guard brings a broken section of the city gate's portcullis. */
export const FINALE: OrderTemplate = { part: 'grate', customer: 'guard', reward: [45, 45], req: { noHoles: true } };
