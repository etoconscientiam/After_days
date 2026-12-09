import type { GradeId } from '../data/types';

export type BenchId = 'player' | 'apprentice';
export type ArcOutReason = 'release' | 'long' | 'power' | 'electrode' | 'off' | 'reach';

/** Every event the sim emits. View, audio and UI subscribe; the sim never looks back at them. */
export interface SimEvents {
  started: { resumed: boolean };
  money: { money: number; delta: number };
  orderTaken: { bench: BenchId; uid: number; part: string };
  pileChanged: { has: boolean };
  boardChanged: { count: number };
  /** Something on the estate changed (the map and the wall map redraw). */
  estate: Record<string, never>;
  /** Sold at a place on the estate: by hand from the map, or by the courier at market. */
  sold: { amount: number; at: string; by: 'hand' | 'courier' };
  /** The estate's pay day went out. */
  wagesPaid: { amount: number };
  /** A job that came apart is back. */
  returned: { uid: number; customer: string; part: string };
  arcStrike: { bench: BenchId; x: number; y: number; z: number };
  /** Tried to strike on a joint that faces away: turn the part. */
  cantReach: { bench: BenchId; seam: number };
  arcOut: { bench: BenchId; reason: ArcOutReason };
  arcStick: { bench: BenchId };
  /** A short touch of the arc that holds a long joint in place. */
  tack: { bench: BenchId; seam: number; s: number };
  arcUnstick: { bench: BenchId };
  burnThrough: { bench: BenchId; seam: number; s: number; x: number; y: number; z: number };
  seamFilled: { bench: BenchId; seam: number; quality: number };
  /** Every few mm of bead laid: how clean the stretch went (0..1). */
  beadBeat: { bench: BenchId; x: number; y: number; z: number; q: number };
  weldDone: { bench: BenchId };
  slagChip: { bench: BenchId; seam: number; s0: number; s1: number; x: number; y: number; z: number; amount: number; q: number; value: number };
  hammerMiss: { bench: BenchId; x: number; y: number; z: number; onMetal: boolean };
  revealed: { bench: BenchId; quality: number; grade: GradeId; holes: number; pores: number };
  handedOver: { bench: BenchId; uid: number; pay: number; grade: GradeId; reqMet: boolean; part: string };
  electrodeEmpty: { bench: BenchId };
  electrodeSwap: { bench: BenchId };
  electrodeNew: { bench: BenchId };
  mask: { down: boolean };
  bought: { id: string };
  /** The pack of rods picked on the shelf; or, taking a job, too few coins for it (plain rods instead). */
  /** The buy-up changed: a card, a purchase, the window. */
  market: {};
  flipShelved: { uid: number; part: string; worth: number; grade: GradeId };
  flipSold: { uid: number; part: string; price: number };
  rodPicked: { id: string };
  rodsOut: { id: string };
  rodsChanged: Record<string, never>;
  shopChanged: Record<string, never>;
  beat: { id: string };
  focus: { target: string; hint: string };
  habitRecorded: { seconds: number };
  apprentice: { state: string };
  powerDip: { depth: number };
  howl: { pan: number; pitch: number };
  finaleStart: Record<string, never>;
  finaleEnd: { quality: number; grade: GradeId };
  milestone: { id: string; t: number };
  save: Record<string, never>;
}
