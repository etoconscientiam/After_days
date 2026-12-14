import { BALANCE } from '../data/balance';
import type { Game } from './game';
import { TorchIn, canReach, faceSeam } from './weld';
import { seamPoint } from './seam';

/**
 * A master's hand for the showcase: welds every joint of the job on the player's bench at the right speed
 * and arc length, turning the work as it goes, then knocks the slag off. One call per sim step; it fills the
 * torch input and the welding direction at the rod (part-local) for the view.
 */
export class Autopilot {
  private phase: 'face' | 'strike' | 'run' | 'chip' = 'face';
  private seam = -1;
  private s = 0;
  private t = 0;
  private wait = 0;
  private turnT = 0;
  private hitT = 0;
  private pt = seamPoint();
  /** Welding direction at the rod tip (part-local), for drawing the holder. */
  readonly nrm = { x: 0, y: 1, z: 0 };
  /** Travel at this many times the right speed (the auto-weld hurried along by clicks). */
  speed = 1;
  /**
   * The player's hand on the holder with the master's (the showcase): the arc burns only while they press,
   * and the rod leans toward where their cursor is along and across the joint; the master keeps the height and
   * holds the tempo within reach of the right one. Null: the master works alone.
   */
  guide: { press: boolean; seam: number; s: number; d: number } | null = null;
  /** Seconds the player has not pressed (after a long while the master goes on alone). */
  idle = 0;
  /** The master goes on alone after this long without the player's hand. */
  static IDLE = 7;

  private get led(): boolean {
    return !!this.guide && this.idle < Autopilot.IDLE;
  }

  /** Where along the current joint the master's rod is (for the view's cue). */
  get at(): { seam: number; s: number; phase: string } {
    return { seam: this.seam, s: this.s, phase: this.phase };
  }

  step(g: Game, tr: TorchIn): void {
    const dt = BALANCE.dt;
    const b = g.player;
    this.t += dt;
    tr.dL = 0;
    tr.turnX = tr.turnY = 0;
    tr.press = false;
    if (b.electrode < 0.2) b.electrode = 1;
    const gd = this.guide;
    if (gd) this.idle = gd.press ? 0 : this.idle + dt;
    const led = this.led;
    if (this.wait > 0) {
      this.wait -= dt;
      return;
    }
    if (b.stage === 'weld') {
      if (this.phase === 'chip') this.phase = 'face';
      const fill = BALANCE.weld.fillMin;
      if (this.phase === 'face') {
        this.seam = b.seams.findIndex((sr) => sr.firstGap(fill) >= 0);
        if (this.seam < 0) return;
        const sr = b.seams[this.seam];
        this.s = Math.max(0, sr.firstGap(fill) - 5);
        if (!canReach(b, this.seam, this.s + 4)) {
          faceSeam(b, this.seam, Math.min(sr.len, this.s + 8));
          if (b.rotT) return;
        }
        if (b.rotT) return;
        this.phase = 'strike';
      }
      const sr = b.seams[this.seam];
      if (!sr) {
        this.phase = 'face';
        return;
      }
      const p = sr.pointAt(Math.min(this.s, sr.len), this.pt);
      let lat = 0, side = 0;
      // Led: no hand on the holder, no arc; the master waits with the rod over the joint.
      if (led && !gd!.press) {
        if (this.phase === 'run') this.phase = 'strike';
        tr.has = true;
        tr.x = p.x;
        tr.y = p.y;
        tr.z = p.z;
        return;
      }
      // The player's cursor on this joint: how far ahead of (or behind) the rod, and to which side.
      const on = led && gd!.seam === this.seam;
      const ahead = on ? sr.delta(this.s, gd!.s) : 0;
      if (on) side = Math.max(-1.5, Math.min(1.5, gd!.d * 0.3));
      if (this.phase === 'strike') {
        // A quick scratch across the joint until it catches; the mask comes down with the arc.
        lat = Math.sin(this.t * 50) * 3;
        if (b.arc.lit) {
          this.phase = 'run';
          g.queue({ type: 'mask', down: true });
        }
      } else {
        // Led, the rod follows the player's cursor along the joint, never far from the right speed.
        const lead = on ? Math.max(0.7, Math.min(1.3, 1 + ahead / 25)) : 1;
        const v = g.idealSpeed(b) * this.speed * lead;
        if (b.arc.lit) this.s += v * dt;
        tr.forceL = BALANCE.arc.idealL;
        // Round a ring the hands keep the work turning just ahead of the rod.
        this.turnT -= dt;
        if (this.turnT <= 0) {
          this.turnT = 0.12;
          const ahead = sr.closed ? (this.s + 10) % sr.len : Math.min(sr.len, this.s + 10);
          if (sr.def.pts.length > 2 && !canReach(b, this.seam, ahead)) faceSeam(b, this.seam, ahead);
        }
        // At the end of an open joint the hand stays a moment to fill the crater.
        // (as long as the machine's gear lays a crater's worth: shorter the faster it runs).
        const end = sr.closed ? sr.len + 0.5 : sr.len + (v * 0.35) / Math.max(1, g.playerStats.gear * g.turbo * Math.pow(0.3, g.playerStats.tempoAssist) * Math.pow(Math.max(1, g.power.I), 1.2));
        if (this.s >= end || (sr.filled && sr.closed) || (!b.arc.lit && !b.arc.stuck)) {
          this.phase = 'face';
          this.wait = 0.08;
          return;
        }
      }
      tr.has = true;
      tr.x = p.x + p.tx * lat + p.bx * side;
      tr.y = p.y + p.ty * lat + p.by * side;
      tr.z = p.z + p.tz * lat + p.bz * side;
      tr.press = true;
      this.nrm.x = p.nx;
      this.nrm.y = p.ny;
      this.nrm.z = p.nz;
      return;
    }
    tr.forceL = NaN;
    if (b.stage === 'chip') {
      if (this.phase !== 'chip') {
        this.phase = 'chip';
        g.queue({ type: 'mask', down: false });
        this.wait = 0.15;
        return;
      }
      // The hammer goes along the bead, a knock at each piece of slag.
      for (let i = 0; i < b.seams.length; i++) {
        const sr = b.seams[i];
        for (let c = 0; c < sr.n; c++)
          if (sr.slag[c] > 0) {
            const p = sr.pointAt(Math.min(sr.len, (c + 0.5) * sr.cell + 4), this.pt);
            if (!canReach(b, i, (c + 0.5) * sr.cell)) {
              faceSeam(b, i, (c + 0.5) * sr.cell);
              if (b.rotT) return;
            }
            tr.has = true;
            tr.x = p.x;
            tr.y = p.y;
            tr.z = p.z;
            this.nrm.x = p.nx;
            this.nrm.y = p.ny;
            this.nrm.z = p.nz;
            this.hitT -= dt;
            if (led && !gd!.press) return;
            if (this.hitT <= 0) {
              this.hitT = 0.11;
              tr.press = true;
            }
            return;
          }
      }
    }
  }
}
