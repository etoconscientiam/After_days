import { setFrameUnit } from './frames';
import type { Game } from '../sim/game';
import type { Reason } from '../sim/stats';
import type { GradeId } from '../data/types';
import { moneyHtml, moneyText } from './money';
import { t } from '../i18n';
import type { Order } from '../sim/orders';
import { jobSheet, payAtGrade, seamProgress, JobSheet } from '../sim/jobs';
import { bringLine } from './talk';
import { EstateMap } from './estateMap';
import { settings, setSettings } from '../settings';
import { getLang } from '../i18n';

/** The close button in a window's corner: a pixel cross on a small plate, which stays put while the window scrolls. */
const CLOSE_X = `<div class="x" title="Esc"><svg viewBox="0 0 7 7" aria-hidden="true">${[0, 1, 2, 3, 4, 5, 6].map((i) => `<rect x="${i}" y="${i}" width="1" height="1"/><rect x="${6 - i}" y="${i}" width="1" height="1"/>`).join('')}</svg></div>`;
import { payForSeams, seamLosses, seamSides, Receipt } from '../sim/quality';
import { SKIP_AT } from '../sim/weld';
import { BALANCE } from '../data/balance';
import { saleRate, type ShelfItem } from '../sim/flips';

/** A gauge by the holder: the needle and its green band, each 0..1 up the scale. */
export interface Gauge {
  v: number;
  lo: number;
  hi: number;
}

function el(tag: string, id?: string, cls?: string): HTMLElement {
  const e = document.createElement(tag);
  if (id) e.id = id;
  if (cls) e.className = cls;
  return e;
}

/**
 * DOM layer over the canvas. Content changes only on sim events; the only per-frame work is moving the hint
 * label and the cursor when they are visible.
 */
export class UI {
  readonly root: HTMLElement;
  readonly cursor = el('div', 'cursor');
  private money = el('div', 'money');
  private moneyVal = el('b');
  private hint = el('div', 'hint', 'label');
  private tip = el('div', 'tip', 'label');
  private stampEl = el('div', 'stamp');
  private toasts = el('div', 'toasts');
  private board = el('div', 'board', 'pe');
  private appStatus = el('div', 'app-status');
  private ctrl = el('div', 'ctrl');
  private promptEl = el('div', 'prompt');
  /** Why the held rod isn't burning, by the cursor. */
  private whyEl = el('div', 'why');
  private whyKey = '';
  /** The job sheet shown before taking a job, and the live list of stages while it is on the bench. */
  private jobEl = el('div', 'job', 'pe');
  private stagesEl = el('div', 'stages');
  private stagesHtml = '';
  private sheet: JobSheet | null = null;
  private sheetUid = -1;
  jobOpen = false;
  /** The craft book (upgrades) and the guided tour of the workshop. */
  private craftEl = el('div', 'craft', 'pe');
  /** Debug panel (the ` key): jump the progression to one of three levels. */
  private dbgEl = el('div', 'dbg', 'pe');
  onDebugLevel: (level: 1 | 2 | 3) => void = () => {};
  onDebugMoney: (n: number) => void = () => {};
  /** The «next» button on the job card: leave the rest of this seam (or of the chipping). */
  onSkip: (seam: number) => void = () => {};
  /** Seams seen closed on this job, and the one closed last (its losses are shown on a long job's card). */
  private filledSeen = new Set<number>();
  private lastFilled = -1;
  private craftBtn = el('div', 'craft-btn', 'pe');
  private tourEl = el('div', 'tour', 'label pe');
  craftOpen = false;
  onBuy: (id: string) => void = () => {};
  onCraftBtn: () => void = () => {};
  onLang: () => void = () => {};
  private langBtn = el('div', 'lang-btn', 'pe');
  /** The settings: a small gear in the corner (and a link on the start screen), never a key. */
  private setBtn = el('div', 'set-btn', 'pe');
  private setEl = el('div', 'settings', 'pe');
  settingsOpen = false;
  onSettingsClose: () => void = () => {};
  private hudL = el('div', 'hudl');
  /** How much of the rod is left. */
  private rodEl = el('div', 'rod');
  private rodKey = '';
  /** What the customer at the door says, over their head. */
  private sayEl = el('div', 'say');
  private sayT = 0;
  onTourNext: () => void = () => {};

  /** The estate map, opened from the wall. */
  readonly map: EstateMap;

  /** Any panel over the game that takes the mouse. */
  get modal(): boolean {
    return this.boardOpen || this.jobOpen || this.craftOpen || this.settingsOpen || this.map.isOpen;
  }
  private start = el('div', 'start', 'pe');
  private endEl = el('div', 'end');
  private stampT = 0;
  hintVisible = false;
  boardOpen = false;
  tipId = '';
  onTake: (uid: number) => void = () => {};
  onBoardClose: () => void = () => {};

  constructor(root: HTMLElement, private game: Game) {
    this.root = root;
    this.map = new EstateMap(game);
    this.map.onClose = () => this.onBoardClose();
    this.money.append(el('i'), this.moneyVal);
    this.endEl.style.display = 'none';
    // The start screen shows only when asked for (a shift begun from the intro never opens it).
    this.start.style.display = 'none';
    // Left column, one flow top to bottom: money, the craft book, the rod, the job's stages.
    this.hudL.append(this.money, this.craftBtn, this.rodEl, this.stagesEl);
    root.append(this.hudL, this.langBtn, this.setBtn, this.jobEl, this.craftEl, this.tourEl, this.ctrl, this.promptEl, this.whyEl, this.appStatus, this.sayEl, this.hint, this.tip, this.stampEl, this.toasts, this.board, this.map.el, this.endEl, this.start, this.setEl, this.dbgEl, this.cursor);
    this.dbgEl.style.display = 'none';
    this.setEl.style.display = 'none';
    // A pixel gear: eight teeth round a ring.
    const gear = [
      '..##..##..', '..######..', '.########.', '####..####', '.##....##.', '.##....##.', '####..####', '.########.', '..######..', '..##..##..',
    ];
    this.setBtn.innerHTML = `<svg viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true">${gear
      .flatMap((row, y) => [...row].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : '')))
      .join('')}</svg>`;
    this.setBtn.onpointerdown = (e) => {
      e.stopPropagation();
      if (this.settingsOpen) this.closeSettings();
      else this.openSettings();
    };
    this.setEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const tEl = e.target as HTMLElement;
      if (tEl.closest('.x, .close')) return this.closeSettings();
      const opt = tEl.closest<HTMLElement>('[data-k]');
      if (!opt) return;
      const k = opt.dataset.k!, v = opt.dataset.v!;
      if (k === 'vol') setSettings({ volume: Math.max(0, Math.min(1, v === '-' ? settings.volume - 0.1 : v === '+' ? settings.volume + 0.1 : +v / 10)) });
      else if (k === 'soft') setSettings({ soft: v === '1' });
      else if (k === 'fast') setSettings({ fastText: v === '1' });
      else if (k === 'turn') setSettings({ autoTurn: v === '1' });
      else if (k === 'voice') setSettings({ voice: v === '1' });
      else if (k === 'lang' && v !== getLang()) this.onLang();
      this.renderSettings();
    });
    this.stagesEl.addEventListener('pointerdown', (e) => {
      const n = (e.target as HTMLElement).closest<HTMLElement>('.next');
      if (!n) return;
      e.stopPropagation();
      if (!n.classList.contains('off')) this.onSkip(+n.dataset.seam!);
    });
  }

  /** Bottom strip: how to act in the current mode. At the bench, the mask and which way SPACE moves it. */
  setCtrl(mode: string, maskDown: boolean, stage = 'weld'): void {
    this.ctrl.style.display = mode ? 'flex' : 'none';
    if (!mode) return;
    if (mode === 'walk') {
      this.ctrl.innerHTML = `<span class="k">WASD</span><span class="k">◉</span><span class="k">E</span><span>${t('ctrl.walk')}</span>`;
      return;
    }
    const mask = `<svg viewBox="0 0 12 12" shape-rendering="crispEdges"><rect x="2" y="1" width="8" height="10" fill="#4a4640"/><rect x="3" y="2" width="6" height="8" fill="#6a665e"/><rect x="3" y="4" width="6" height="3" fill="${maskDown ? '#1e3a24' : '#2a2620'}"/><rect x="4" y="5" width="4" height="1" fill="${maskDown ? '#5a9a5a' : '#3a3630'}"/></svg>`;
    // A new rod is shown where it is needed, when it is needed.
    // Turning by hand is shown while the work doesn't turn by itself.
    const turn = this.game.autoTurn ? '' : `<span class="k">A/D</span><span class="k">W/S</span><span class="k">TAB</span><span>${t('ctrl.turn')}</span>`;
    const wheel = `<span class="k">${t('ctrl.wheel')}</span><span>${t('ctrl.height')}</span>`;
    // Only what works now: the mask and the arc's height while welding, turning while there is work in the hands.
    const leave = `<span class="k">E</span><span>${t('ctrl.leave')}</span>`;
    if (stage === 'weld') this.ctrl.innerHTML = `<span class="k">◉</span>${mask}<span>${maskDown ? '▲' : '▼'}</span><span class="k">SPACE</span>${wheel}${turn}${leave}`;
    else if (stage === 'chip') this.ctrl.innerHTML = `${maskDown ? `${mask}<span>▲</span><span class="k">SPACE</span>` : ''}${turn}${leave}`;
    else this.ctrl.innerHTML = leave;
  }

  get promptShown(): boolean {
    return this.promptEl.style.display === 'block';
  }

  muteHint(m: boolean): void {
    this.hint.style.visibility = m ? 'hidden' : '';
  }

  /** "E · take the job" under the crosshair while walking. */
  setPrompt(text: string): void {
    this.promptEl.textContent = text;
    this.promptEl.style.display = text ? 'block' : 'none';
  }

  placePrompt(x: number, y: number): void {
    if (this.promptEl.style.display === 'none') return;
    this.promptEl.style.left = x + 'px';
    this.promptEl.style.top = y + 'px';
  }

  setScale(px: number): void {
    this.root.style.setProperty('--px', px + 'px');
    document.documentElement.style.setProperty('--px', px + 'px');
    // The pixel font only stays crisp at whole pixel sizes.
    // Strata Pixel is drawn on a 16 px grid: whole multiples of 16 only. Headings a step up, in Strata Stone
    // (32 px grid) where that lands on 32/64, else in Strata Pixel.
    const fs = 16 * Math.max(1, Math.round((px * 7) / 16));
    const fh = fs === 16 ? 32 : fs + 16;
    const root = document.documentElement.style;
    root.setProperty('--fs', fs + 'px');
    root.setProperty('--fh', fh + 'px');
    root.setProperty('--fhf', fh % 32 === 0 ? "'Strata Stone', 'Strata Pixel', monospace" : "'Strata Pixel', monospace");
    setFrameUnit(px);
  }

  showMoney(v: number, bump = false): void {
    this.money.style.opacity = '1';
    this.moneyVal.innerHTML = moneyHtml(v);
    if (bump) {
      this.money.classList.remove('bump');
      void this.money.offsetWidth;
      this.money.classList.add('bump');
    }
  }

  setHint(text: string, top = false): void {
    this.hintVisible = !!text;
    this.hint.textContent = text;
    this.hint.style.display = text ? 'block' : 'none';
    this.hint.classList.toggle('top', top);
  }

  hintEdge(side: string): void {
    this.hint.classList.toggle('edge-l', side === 'l');
    this.hint.classList.toggle('edge-r', side === 'r');
  }

  /** Hang the label under its point (when the point is near the top of the picture). */
  hintBelow(on: boolean): void {
    this.hint.classList.toggle('below', on);
  }

  /** `lead`: how far above its point the label hangs (CSS px), its stroke spanning the gap; 0 = the usual. */
  placeHint(x: number, y: number, lead = 0): void {
    this.hint.style.left = x + 'px';
    this.hint.style.top = y + 'px';
    if (lead > 0) this.hint.style.setProperty('--lead', lead + 'px');
    else this.hint.style.removeProperty('--lead');
  }

  /** Name of a stage: a seam by its id (numbered ones get their number), chipping, handing over. */
  private stageName(id: string): string {
    const m = /^(.*?)(\d+)$/.exec(id);
    return m ? `${t('seam.' + m[1])} ${+m[2] + 1}` : t('seam.' + id);
  }

  /** How well something came out: five stars, filled by quality. */
  private rating(q: number): string {
    const n = Math.max(0, Math.min(5, Math.round(q * 5)));
    return `<span class="on">${'★'.repeat(n)}</span><span class="off">${'★'.repeat(5 - n)}</span>`;
  }

  /** A stage's name that fills with colour, left to right, as the work on it goes (0..1). */
  private filled(text: string, k: number): string {
    return `<span class="fill" style="--p:${Math.round(Math.max(0, Math.min(1, k)) * 100)}%">${text}</span>`;
  }

  /** Difficulty, 1..5: filled stars, the rest dim (the pixel font draws ☆ like ★). */
  private stars(n: number): string {
    return `<span class="on">${'★'.repeat(n)}</span><span class="off">${'★'.repeat(5 - n)}</span>`;
  }


  private reqText(o: Order): string[] {
    const req: string[] = [];
    if (o.req.minGrade) req.push(t('req.minPay', { n: moneyText(Math.ceil(payAtGrade(o.reward, o.req.minGrade))) }));
    if (o.req.noHoles) req.push(t('req.noHoles'));
    return req;
  }

  /** The job sheet: what it is, for whom, how hard, its stages with what each pays at best, conditions. */
  showJob(o: Order, onTake: () => void): void {
    const s = jobSheet(this.game.data, o);
    const rows = s.stages
      .map((st, i) => {
        const what = st.kind === 'seam' ? `${t('job.seam')}: ${this.stageName(st.id)} · ${Math.round(st.len)} ${t('job.mm')}` : t('stage.' + st.kind);
        return `<li><span>${i + 1}. ${what}</span>${st.kind === 'seam' ? `<em>${t('job.upTo')} ${moneyHtml(st.max)}</em>` : ''}</li>`;
      })
      .join('');
    const req = this.reqText(o);
    this.jobEl.innerHTML = `<div class="head"><b>${t('part.' + o.part)}</b><span class="pay">${t('job.upTo')} ${moneyHtml(this.game.bestPay(o))}</span></div>
      <div class="who">${t('cust.' + o.customer)}${o.ret ? ` · <span class="ret">${t('req.back')}</span>` : ''}</div>
      <div class="said">«${bringLine(this.game, o)}»</div>
      <div class="row">${t('job.diff')} <span class="stars">${this.stars(s.stars)}</span></div>
      <div class="row">${t('job.stages', { n: s.stages.length })}</div>
      <ol>${rows}</ol>
      ${req.length ? `<div class="row">${t('job.req')}: ${req.join(' · ')}</div>` : ''}
      <div class="btns"><span class="take">${t('job.take')}</span><span class="later">${t('job.later')}</span></div>`;
    this.jobEl.style.display = 'block';
    this.jobOpen = true;
    this.jobEl.querySelector('.take')!.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.closeJob();
      onTake();
    });
    this.jobEl.querySelector('.later')!.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.closeJob();
    });
  }

  closeJob(): void {
    if (!this.jobOpen) return;
    this.jobOpen = false;
    this.jobEl.style.display = 'none';
    this.onBoardClose();
  }

  /**
   * The stages of the job on the bench: the one in hand marked, each finished seam with how well it came out
   * in money, chipping with how much slag is left, and the running total.
   */
  updateStages(): void {
    const g = this.game, b = g.player;
    if (!b.order || !b.part || b.stage === 'empty') {
      if (this.stagesHtml) {
        this.stagesHtml = '';
        this.stagesEl.style.display = 'none';
      }
      return;
    }
    if (this.sheetUid !== b.order.uid) {
      this.sheet = jobSheet(g.data, b.order);
      this.sheetUid = b.order.uid;
      this.filledSeen.clear();
      this.lastFilled = -1;
    }
    const s = this.sheet!;
    const reward = b.order.reward;
    // Which seam is in hand: the one burning, else the one the guide points to, else the first unfinished.
    let cur = -1;
    if (b.stage === 'weld') {
      cur = b.arc.lit ? b.arc.seam : g.guide.seam;
      if (cur < 0) cur = b.seams.findIndex((x) => !x.filled);
    }
    const done = b.stage !== 'weld';
    let total = 0;
    // Which seam was closed last: its losses are the ones worth reading now.
    for (let i = 0; i < b.seams.length; i++) {
      const f = b.seams[i].filled;
      if (f && !this.filledSeen.has(i)) this.lastFilled = i;
      if (f) this.filledSeen.add(i);
    }
    type Item = { html: string; seamDone: boolean; pay: number; max: number; seam: number };
    const items: Item[] = s.stages.map((st, i) => {
      const n = `${i + 1}. `;
      if (st.kind === 'seam') {
        const p = seamProgress(b.seams, st.seam, reward);
        const finished = p.filled || done;
        if (finished) {
          const pay = done ? seamProgress(b.seams, st.seam, reward).pay : p.pay;
          total += pay;
          return { html: `<li class="ok"><s>✓</s>${n}${this.stageName(st.id)}<em class="q">${this.rating(b.seams[st.seam].quality)}</em></li>`, seamDone: true, pay, max: st.max, seam: st.seam };
        }
        const on = st.seam === cur;
        return { html: `<li class="${on ? 'on' : ''}"><s>${on ? '▶' : ''}</s>${this.filled(n + this.stageName(st.id), p.laid)}</li>`, seamDone: false, pay: 0, max: st.max, seam: st.seam };
      }
      const none = { seamDone: false, pay: 0, max: 0, seam: -1 };
      if (st.kind === 'chip') {
        if (b.stage === 'chip') return { ...none, html: `<li class="on"><s>▶</s>${this.filled(n + t('stage.chip'), 1 - b.slagLeft)}</li>` };
        if (b.stage === 'inspect' || b.stage === 'ready') return { ...none, html: `<li class="ok"><s>✓</s>${n}${t('stage.chip')}</li>` };
        return { ...none, html: `<li><s></s>${n}${t('stage.chip')}</li>` };
      }
      return { ...none, html: `<li class="${b.stage === 'ready' ? 'on' : ''}"><s>${b.stage === 'ready' ? '▶' : ''}</s>${n}${t('stage.hand')}</li>` };
    });
    const causesOf = (seam: number) => {
      const c = this.causes(seam);
      return c ? `<li class="causes">${c}</li>` : '';
    };
    const rows: string[] = [];
    if (items.length <= 5) {
      for (const it of items) rows.push(it.html + (it.seamDone ? causesOf(it.seam) : ''));
    } else {
      // A long job (a gate of many joints): the closed seams fold into one line, then what is in hand and
      // the next two; the rest is counted. The card stays short whatever the job.
      const fin = items.filter((it) => it.seamDone);
      const seams = items.filter((it) => it.seam >= 0).length;
      if (fin.length) {
        const pay = fin.reduce((a, it) => a + it.pay, 0), max = fin.reduce((a, it) => a + it.max, 0);
        const q = fin.reduce((a, it) => a + b.seams[it.seam].quality, 0) / fin.length;
        void pay;
        void max;
        rows.push(`<li class="ok"><s>✓</s>${t('job.seamsDone', { n: fin.length, m: seams })}<em class="q">${this.rating(q)}</em></li>`);
        const last = fin.find((it) => it.seam === this.lastFilled) ?? fin[fin.length - 1];
        rows.push(causesOf(last.seam));
      }
      const rest = items.filter((it) => !it.seamDone);
      const on = Math.max(0, rest.findIndex((it) => it.html.startsWith('<li class="on"')));
      const ordered = [...rest.slice(on), ...rest.slice(0, on)];
      for (const it of ordered.slice(0, 3)) rows.push(it.html);
      if (ordered.length > 3) rows.push(`<li class="more"><s></s>${t('job.more', { n: ordered.length - 3 })}</li>`);
    }
    // The whole job so far: how well (stars over the seams closed) and what it will bring, in whole coins.
    const closed = b.seams.filter((x) => x.filled || done);
    const qAll = closed.length ? closed.reduce((a, x) => a + x.quality, 0) / closed.length : 0;
    const rcp = b.stage === 'inspect' || b.stage === 'ready' ? this.game.receiptFor(b) : null;
    const coinsNow = rcp ? rcp.pay : Math.round(done ? payForSeams(b.seams, reward) : total);
    const sum = closed.length ? `<div class="sum"><span>${t(done ? 'job.total' : 'job.sofar')}</span><span class="q">${this.rating(qAll)}</span><em>${moneyHtml(coinsNow)}</em></div>` : '';
    // «Next»: leave the rest of the seam in hand (or of the chipping) once two thirds of it are done.
    let next = '';
    const W = BALANCE.weld.fillMin;
    if (b.stage === 'weld' && cur >= 0 && !b.seams[cur].filled) {
      const ok = b.seams[cur].coverage(W) >= SKIP_AT;
      next = `<div class="next${ok ? '' : ' off'}" data-seam="${cur}">${t('job.next')}</div>`;
    } else if (b.stage === 'chip') {
      const ok = 1 - b.slagLeft >= SKIP_AT;
      next = `<div class="next${ok ? '' : ' off'}" data-seam="-1">${t('job.next')}</div>`;
    }
    const html = `<b>${t('part.' + b.order.part)}</b><ol>${rows.join('')}</ol>${sum}${next}`;
    if (html !== this.stagesHtml) {
      this.stagesHtml = html;
      this.stagesEl.innerHTML = html;
      this.stagesEl.style.display = 'block';
    }
  }

  // ---------------------------------------------------------------- craft book

  /** Show or hide the debug panel. */
  toggleDebug(): void {
    const on = this.dbgEl.style.display === 'none';
    this.dbgEl.style.display = on ? 'block' : 'none';
    if (!on) return;
    const lv: [1 | 2 | 3, string][] = [
      [1, t('dbg.l1')],
      [2, t('dbg.l2')],
      [3, t('dbg.l3')],
    ];
    this.dbgEl.innerHTML = `${CLOSE_X}<h3>${t('dbg.title')}</h3><div class="lvls">${lv.map(([n, s]) => `<span class="lvl" data-l="${n}"><b>${n}</b> ${s}</span>`).join('')}</div>
      <h3>${t('dbg.money')}</h3><div class="lvls">${[100, 1000, 10000, 100000].map((n) => `<span class="lvl" data-m="${n}"><b>${moneyHtml(n, true)}</b></span>`).join('')}</div>`;
    this.dbgEl.querySelectorAll<HTMLElement>('.lvl[data-m]').forEach((b) =>
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.onDebugMoney(+b.dataset.m!);
      }),
    );
    this.dbgEl.querySelectorAll<HTMLElement>('.lvl[data-l]').forEach((b) =>
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.onDebugLevel(+b.dataset.l! as 1 | 2 | 3);
        this.dbgEl.querySelectorAll('.lvl[data-l]').forEach((x) => x.classList.toggle('on', x === b));
      }),
    );
    this.dbgEl.querySelector('.x')!.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.toggleDebug();
    });
  }

  /** Language plate in the top-right corner: shows the other language, switches on click. */
  setLangButton(cur: string): void {
    this.langBtn.textContent = cur === 'ru' ? 'EN' : 'RU';
    this.langBtn.onpointerdown = (e) => {
      e.stopPropagation();
      this.onLang();
    };
  }

  openSettings(): void {
    this.settingsOpen = true;
    this.hideTip();
    this.renderSettings();
    this.setEl.style.display = 'block';
  }

  closeSettings(): void {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    this.setEl.style.display = 'none';
    this.onSettingsClose();
  }

  /** Volume as a row of pixel cells, the rest as pairs of choices; what is chosen is lit. */
  renderSettings(): void {
    if (!this.settingsOpen) return;
    const vol = Math.round(settings.volume * 10);
    const cells = Array.from({ length: 10 }, (_, i) => `<i data-k="vol" data-v="${i + 1}" class="${i < vol ? 'on' : ''}"></i>`).join('');
    const pair = (k: string, label: string, a: [string, string], b: [string, string], cur: string) =>
      `<div class="row"><span>${label}</span><span class="opts">${[a, b].map(([v, txt]) => `<span data-k="${k}" data-v="${v}" class="opt${v === cur ? ' on' : ''}">${txt}</span>`).join('')}</span></div>`;
    this.setEl.innerHTML = `${CLOSE_X}<h3>${t('set.title')}</h3>
      <div class="row"><span>${t('set.volume')}</span><span class="vol"><span data-k="vol" data-v="-" class="opt">−</span><span class="cells">${cells}</span><span data-k="vol" data-v="+" class="opt">+</span></span></div>
      ${pair('soft', t('set.flash'), ['0', t('set.flash.full')], ['1', t('set.flash.soft')], settings.soft ? '1' : '0')}
      ${pair('fast', t('set.text'), ['0', t('set.text.normal')], ['1', t('set.text.fast')], settings.fastText ? '1' : '0')}
      ${pair('turn', t('set.turn'), ['1', t('set.on')], ['0', t('set.off')], settings.autoTurn ? '1' : '0')}
      ${pair('voice', t('set.voice'), ['1', t('set.on')], ['0', t('set.off')], settings.voice ? '1' : '0')}
      ${pair('lang', t('set.lang'), ['ru', 'Русский'], ['en', 'English'], getLang())}
      <div class="close">${t('board.close')}</div>`;
  }

  /** Everything drawn from text: repaint after a language change. */
  relabelAll(): void {
    this.renderSettings();
    this.stagesHtml = '';
    this.renderCraft();
    this.renderBoard();
  }

  /** The small plate under the money that opens the craft book (shown once the book is open to you). */
  setCraftButton(show: boolean, glow: boolean): void {
    this.craftBtn.style.display = show ? 'block' : 'none';
    this.craftBtn.classList.toggle('glow', glow);
    this.craftBtn.innerHTML = `${t('craft.title')} <span class="k">U</span>`;
    this.craftBtn.onpointerdown = (e) => {
      e.stopPropagation();
      this.onCraftBtn();
    };
  }

  /** The shop's tab open now (remembered while the game runs). */
  private shopTab = '';

  openCraft(tab?: string): void {
    this.craftOpen = true;
    if (tab) this.shopTab = tab;
    this.hideTip();
    this.renderCraft();
    this.craftEl.style.display = 'block';
  }

  closeCraft(): void {
    if (!this.craftOpen) return;
    this.craftOpen = false;
    this.craftEl.style.display = 'none';
    this.onBoardClose();
  }

  /**
   * The shop, in tabs: rods (bought in packs and burnt), the machine (the arc's powers one by one), the mask,
   * tools, the workshop. Each entry: what it does, price, why not yet. Before the guild there is only the guild
   * (and rods).
   */
  /** A price slider is being dragged: the shop holds still under the hand. */
  private sliding = false;

  /** How keen buyers are on a thing in the window: a meter (1 = plain) and the wait, roughly. */
  private interest(it: ShelfItem): string {
    const r = saleRate(it, this.game.stats.saleMul);
    const k = r * BALANCE.flip.saleSec;
    const w = Math.round(Math.min(1, k / 2) * 100);
    const s = Math.max(1, Math.round(1 / Math.max(1e-4, r)));
    const hot = k >= 1.2 ? 'hi' : k >= 0.5 ? '' : 'lo';
    return `<i class="meter ${hot}"><i style="width:${w}%"></i></i><span class="eta">${t('flip.eta', { s: s > 999 ? '999+' : s })}</span>`;
  }

  /** The buy-up: cards for sale, things bought and waiting for the bench, the window with its prices. */
  private flipTab(): string {
    const g = this.game;
    const m = g.market;
    const F = BALANCE.flip;
    const dots = (d: number) => {
      const n = d >= 1.2 ? 3 : d >= 0.85 ? 2 : 1;
      return `<span class="dots">${'●'.repeat(n)}<s>${'●'.repeat(3 - n)}</s></span>`;
    };
    const offers = m.offers
      .map((o) => {
        const why = m.stash.length >= F.stash ? t('flip.no.stash') : g.money < o.cost ? t('why.coins', { n: moneyHtml(o.cost - g.money) }) : '';
        const btn = why ? `<div class="no">${why}</div>` : `<div class="buy" data-flip="${o.uid}">${t('buy')} · ${moneyHtml(o.cost)}</div>`;
        return `<div class="item flip ${why ? 'off' : 'can'}"><b>${t('part.' + o.part)}</b><span class="cost">${moneyHtml(o.cost)}</span><p class="dim">${t('flip.market')} ~${moneyHtml(o.fair)}</p><p class="dim">${t('flip.demand')} ${dots(o.demand)}</p>${btn}</div>`;
      })
      .join('');
    const whyTake = g.flipWhyNot();
    const stash = m.stash.length
      ? m.stash
          .map((o) => {
            const btn = whyTake ? `<span class="no">${t('flip.no.' + whyTake)}</span>` : `<span class="buy alt" data-take="${o.uid}">${t('flip.take')}</span>`;
            return `<div class="line"><b>${t('part.' + o.part)}</b><span class="dim">~${moneyHtml(o.fair)} ${dots(o.demand)}</span>${btn}</div>`;
          })
          .join('')
      : `<div class="line dim">${t('flip.empty')}</div>`;
    const [lo, hi] = F.priceRange;
    const shelf = m.shelf.length
      ? m.shelf
          .map((it) => {
            const step = Math.max(1, Math.round(it.worth / 100));
            return `<div class="item shelf" data-uid="${it.uid}"><b>${t('part.' + it.part)}</b><span class="q">${this.rating(it.q)}</span><p class="dim">${t('flip.worth')} ${moneyHtml(it.worth)} · ${t('flip.demand')} ${dots(it.demand)}</p>
<input type="range" class="price" data-price="${it.uid}" min="${Math.round(lo * it.worth)}" max="${Math.round(hi * it.worth)}" step="${step}" value="${it.price}">
<div class="row"><span>${t('flip.price')}</span><b class="pv">${moneyHtml(it.price)}</b></div><div class="row int"><span>${t('flip.interest')}</span>${this.interest(it)}</div></div>`;
          })
          .join('')
      : `<div class="line dim">${t('flip.empty')}</div>`;
    const ups = g.data.upgrades.filter((u) => u.group === 'flip').map((u) => this.upCard(u)).join('');
    return `<h4>${t('flip.offers')}</h4>${offers}<h4>${t('flip.stash')} <span class="dim">${m.stash.length}/${F.stash}</span></h4><div class="lines">${stash}</div><h4>${t('flip.shelf')} <span class="dim">${m.shelf.length}/${g.stats.shelfSlots}</span></h4>${shelf}<h4>${t('flip.ups')}</h4>${ups}`;
  }

  /** One thing the shop sells for keeps: what it does, price, why not yet. */
  private upCard(u: Game['data']['upgrades'][number]): string {
    const g = this.game;
    const owned = !!g.owned[u.id];
    const why = owned ? [] : g.whyNot(u.id).map((r) => this.reason(r));
    const state = owned ? `<div class="own">✓ ${t('why.owned')}</div>` : why.length ? why.map((w) => `<div class="no">${w}</div>`).join('') : `<div class="buy" data-id="${u.id}">${t('buy')} · ${moneyHtml(u.cost)}</div>`;
    // What it opens on the board, read off the orders that need it.
    const parts = [...new Set(g.data.pools.board.filter((o) => o.req?.needs === u.id).map((o) => t('part.' + o.part)))];
    const opens = parts.length ? `<p class="opens">${t('craft.opens', { list: parts.join(', ') })}</p>` : '';
    return `<div class="item ${owned ? 'owned' : why.length ? 'off' : 'can'}"><b>${t('up.' + u.id + '.name')}</b><span class="cost">${owned ? '' : moneyHtml(u.cost)}</span><p>${t('up.' + u.id + '.desc')}</p>${opens}${state}</div>`;
  }

  renderCraft(): void {
    if (!this.craftOpen || this.sliding) return;
    const g = this.game;
    const TABS = ['rods', 'machine', 'mask', 'tools', 'shop', ...(g.marketOpen() ? ['flip'] : [])];
    if (!g.owned.guild) this.shopTab = this.shopTab === 'rods' ? 'rods' : 'shop';
    if (!TABS.includes(this.shopTab)) this.shopTab = 'machine';
    const card = (u: (typeof g.data.upgrades)[number]) => this.upCard(u);
    const ups = (group: string) => {
      const items = g.data.upgrades.filter((u) => u.group === group || (group === 'shop' && u.group === 'craft'));
      // Before the guild there is only the guild; after it, whatever its own prerequisites allow (one step
      // ahead in a line: the next power of the machine shows, the one after it not yet).
      const visible = items.filter((u) => (u.id === 'guild' || g.owned.guild) && (g.owned[u.id] || !u.requires?.owns || u.requires.owns.every((o) => g.owned[o])));
      return visible.map(card).join('');
    };
    const rods = () =>
      g.data.rods
        .map((d) => {
          const n = g.rods[d.id] ?? 0;
          const on = g.rodPick === d.id;
          const stats = d.count ? `<p class="dim">${t('rods.pack', { n: d.count })} · ${t('rods.pay', { k: (d.payThick ? d.pay + '–' + d.payThick : d.pay).toString() })}</p>` : `<p class="dim">${t('rods.free')} · ${t('rods.pay', { k: String(d.pay) })}</p>`;
          const have = d.count ? `<div class="row"><span>${t('rods.shelf')}</span><b>${n}</b></div>` : '';
          const btns =
            (d.count ? `<div class="buy" data-rod="${d.id}">${t('rods.buyPack')} · ${moneyHtml(d.pack)}</div>` : '') +
            (on ? `<div class="own">✓ ${t('tier.on')}</div>` : d.id === 'stub' || n > 0 ? `<div class="buy alt" data-pick="${d.id}">${t('rods.take')}</div>` : '');
          return `<div class="item rod ${on ? 'picked' : ''}"><b><i class="sw" style="background:${d.rod}"></i>${t('rod.' + d.id)}</b>${d.count ? `<span class="cost">${moneyHtml(d.pack)}</span>` : ''}<p>${t('rod.' + d.id + '.desc')}</p>${stats}${have}<div class="btns">${btns}</div></div>`;
        })
        .join('');
    const tabs = TABS.map((k) => {
      const shut = !g.owned.guild && k !== 'rods' && k !== 'shop';
      return `<span class="tab ${k === this.shopTab ? 'on' : ''} ${shut ? 'shut' : ''}" data-tab="${k}">${t('craft.' + k)}</span>`;
    }).join('');
    const body = this.shopTab === 'rods' ? rods() : this.shopTab === 'flip' ? this.flipTab() : ups(this.shopTab);
    this.craftEl.innerHTML = `${CLOSE_X}<h3>${t('craft.title')}</h3><div class="money-line">${moneyHtml(g.money)}</div><div class="tabs">${tabs}</div><div class="items">${body}</div><div class="close">${t('board.close')}</div>`;
    const on = (sel: string, f: (el: HTMLElement) => void) =>
      this.craftEl.querySelectorAll<HTMLElement>(sel).forEach((b) =>
        b.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          f(b);
        }),
      );
    on('.buy[data-id]', (b) => this.onBuy(b.dataset.id!));
    on('.buy[data-rod]', (b) => g.queue({ type: 'rodBuy', id: b.dataset.rod! }));
    on('.buy[data-pick]', (b) => g.queue({ type: 'rodPick', id: b.dataset.pick! }));
    on('.buy[data-flip]', (b) => g.queue({ type: 'flipBuy', uid: +b.dataset.flip! }));
    on('.buy[data-take]', (b) => {
      g.queue({ type: 'flipTake', uid: +b.dataset.take! });
      this.closeCraft();
    });
    // The price: the label and the buyers' interest follow the slider; the price is set when it is let go.
    this.craftEl.querySelectorAll<HTMLInputElement>('input.price').forEach((inp) => {
      const it = g.market.shelf.find((x) => x.uid === +inp.dataset.price!);
      if (!it) return;
      const box = inp.closest('.item')!;
      inp.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.sliding = true;
        addEventListener(
          'pointerup',
          () =>
            setTimeout(() => {
              if (!this.sliding) return;
              this.sliding = false;
              this.renderCraft();
            }, 60),
          { once: true },
        );
      });
      inp.addEventListener('input', () => {
        const probe = { ...it, price: +inp.value };
        box.querySelector('.pv')!.innerHTML = moneyHtml(probe.price);
        box.querySelector('.row.int')!.innerHTML = `<span>${t('flip.interest')}</span>${this.interest(probe)}`;
      });
      inp.addEventListener('change', () => {
        this.sliding = false;
        g.queue({ type: 'flipPrice', uid: it.uid, price: +inp.value });
      });
    });
    on('.tab:not(.shut)', (b) => {
      this.shopTab = b.dataset.tab!;
      this.renderCraft();
    });
    on('.close, .x', () => this.closeCraft());
  }

  /** One step of the workshop tour: a label at (x, y) with what this is and a "next" mark. */
  setTour(text: string, x: number, y: number, last: boolean): void {
    if (!text) {
      this.tourEl.style.display = 'none';
      return;
    }
    const html = `<p>${text}</p><span class="next">${last ? t('tour.done') : t('tour.next')}</span>`;
    if (this.tourEl.dataset.t !== text) {
      this.tourEl.dataset.t = text;
      this.tourEl.innerHTML = html;
      this.tourEl.onpointerdown = (e) => {
        e.stopPropagation();
        this.onTourNext();
      };
    }
    this.tourEl.style.display = 'block';
    this.tourEl.style.left = x + 'px';
    this.tourEl.style.top = y + 'px';
  }

  /** Why a seam lost most of what it lost, with the way to put it right. */
  private causes(seam: number): string {
    const b = this.game.player;
    const sr = b.seams[seam];
    const th = b.part?.thick ?? 1;
    const L = seamLosses(sr, th);
    const side = seamSides(sr, th);
    const key: Record<string, string> = { tempo: 'cause.tempo.' + side.tempo, arc: 'cause.arc.' + side.arc, fusion: side.tempo === 'slow' ? 'cause.fusionArc' : 'cause.fusion', hand: 'cause.hand', fit: 'cause.fit' };
    // Losses can add up past the whole seam (it is then simply worthless): show them as shares of what was lost.
    const sum = L.tempo + L.arc + L.fusion + L.hand + L.fit;
    const k1 = sum > 1 ? 1 / sum : 1;
    const rows = (['tempo', 'arc', 'fusion', 'hand', 'fit'] as const)
      .map((k) => ({ k, v: L[k] * k1 }))
      .filter((x) => x.v >= 0.03)
      .sort((x, y) => y.v - x.v);
    // The one that cost most (several at once read as a list of contradictions).
    return rows.slice(0, 1).map((x) => `<span class="cause">${t(key[x.k])} <em>−${Math.round(x.v * 100)}%</em></span>`).join('');
  }

  /** A word or a sum that rises from a point on the work and fades (a chip's worth, a closed seam). */
  /** The showcase: no sums rising from the work (they pile onto the grade over a part seen this close). */
  quiet = false;

  popup(text: string, x: number, y: number, cls = ''): void {
    if (this.quiet) return;
    const d = el('div', undefined, 'pop ' + cls);
    d.innerHTML = text;
    d.style.left = x + 'px';
    d.style.top = y + 'px';
    this.root.append(d);
    setTimeout(() => d.remove(), 1300);
  }

  /** Gauges by the holder while the arc burns: arc length and travel speed, each with its green band. */
  /** The arc-height ring by the rod: a band where the arc is right, and a live circle as long as the arc. */
  private gaugeEl = (() => {
    const g = el('div', 'gauges');
    g.innerHTML =
      '<svg viewBox="-40 -40 80 80"><circle class="band" r="15" /><circle class="edge lo" r="10" /><circle class="edge hi" r="20" /><circle class="live" r="15" /></svg><em></em><b class="warn"></b>';
    return g;
  })();
  private warnKey = '';
  private gaugeMounted = false;

  /**
   * By the rod: the arc-height ring (`arc` on 0..1 of the ring's reach, with its good band), and under it the
   * one thing going wrong right now (an i18n key under 'warn.'), red when it spoils the work.
   */
  setGauges(arc: Gauge | null, warn: string, bad: boolean, x: number, y: number): void {
    if (!this.gaugeMounted) {
      this.root.append(this.gaugeEl);
      this.gaugeMounted = true;
    }
    this.gaugeEl.style.display = arc ? 'block' : 'none';
    if (!arc) return;
    this.gaugeEl.style.left = x + 'px';
    this.gaugeEl.style.top = y + 'px';
    const R = 36;
    const band = this.gaugeEl.querySelector<SVGCircleElement>('.band')!;
    band.setAttribute('r', (((arc.lo + arc.hi) / 2) * R).toFixed(2));
    band.style.strokeWidth = ((arc.hi - arc.lo) * R).toFixed(2);
    this.gaugeEl.querySelector('.edge.lo')!.setAttribute('r', (arc.lo * R).toFixed(2));
    this.gaugeEl.querySelector('.edge.hi')!.setAttribute('r', (arc.hi * R).toFixed(2));
    this.gaugeEl.querySelector<SVGCircleElement>('.live')!.setAttribute('r', (Math.max(0.02, Math.min(1, arc.v)) * R).toFixed(2));
    const off = arc.v < arc.lo || arc.v > arc.hi;
    this.gaugeEl.classList.toggle('off', off);
    // Which way to roll the wheel.
    this.gaugeEl.querySelector('em')!.textContent = arc.v > arc.hi ? '▼' : arc.v < arc.lo ? '▲' : '';
    const w = this.gaugeEl.querySelector<HTMLElement>('.warn')!;
    if (warn !== this.warnKey) {
      this.warnKey = warn;
      w.textContent = warn ? t('warn.' + warn) : '';
    }
    w.classList.toggle('bad', bad);
  }



  /** The rod in the holder: a bar of what's left, red when it's nearly gone; hidden with no job on the bench. */
  setRod(show: boolean, remain: number, swapping: boolean): void {
    const pct = Math.max(0, Math.min(100, Math.round(remain * 100)));
    const key = show ? `${pct}|${swapping}` : '';
    if (key === this.rodKey) return;
    this.rodKey = key;
    this.rodEl.style.display = show ? 'flex' : 'none';
    if (!show) return;
    const low = pct <= 15;
    this.rodEl.className = low ? 'low' : '';
    this.rodEl.innerHTML = `<span>${swapping ? t('rod.swap') : t('rod.label')}</span><i class="bar"><i style="width:${swapping ? 0 : pct}%"></i></i>${low && !swapping ? '<span class="k">R</span>' : ''}`;
  }

  /** Short reason under the cursor ('' hides it). */
  setWhy(key: string, x: number, y: number): void {
    if (key !== this.whyKey) {
      this.whyKey = key;
      this.whyEl.textContent = key ? t('why.' + key) : '';
      this.whyEl.style.display = key ? 'block' : 'none';
    }
    if (key) {
      this.whyEl.style.left = x + 'px';
      this.whyEl.style.top = y + 'px';
    }
  }

  placeCursor(x: number, y: number, show: boolean): void {
    this.cursor.style.display = show ? 'block' : 'none';
    if (show) {
      this.cursor.style.left = x + 'px';
      this.cursor.style.top = y + 'px';
    }
  }

  /** Shelf tooltip: name, what it does, price, and every reason it can't be bought yet. */
  showTip(id: string, x: number, y: number): void {
    this.tipId = id;
    this.tip.classList.remove('ready');
    const u = this.game.data.upgrades.find((q) => q.id === id);
    if (!u) return this.hideTip();
    const why = this.game.whyNot(id);
    const reasons = why.map((r) => this.reason(r));
    const owned = why.some((r) => r.kind === 'owned');
    this.tip.innerHTML =
      `<h4>${t('up.' + id + '.name')}</h4><p>${t('up.' + id + '.desc')}</p>` +
      (owned
        ? `<div class="ok">${t('why.owned')}</div>`
        : `<div class="cost">${moneyHtml(u.cost)}</div>` + (reasons.length ? reasons.map((r) => `<div class="why">${r}</div>`).join('') : `<div class="ok">${t('buy')}</div>`));
    this.tip.style.display = 'block';
    this.tip.style.left = x + 'px';
    this.tip.style.top = y + 'px';
  }

  /**
   * A small note on a thing under the cursor at the bench: a title and a line or two of what it is now.
   * Follows the cursor; repainted only when its words change.
   */
  showInfo(title: string, lines: string[], x: number, y: number): void {
    const html = `<h4>${title}</h4>` + lines.map((l) => `<div class="cost">${l}</div>`).join('');
    if (this.tipId !== 'info' || this.tip.innerHTML !== html) this.tip.innerHTML = html;
    this.tipId = 'info';
    this.tip.classList.add('ready');
    this.tip.style.display = 'block';
    this.tip.style.left = x + 'px';
    this.tip.style.top = y + 'px';
  }

  get infoShown(): boolean {
    return this.tipId === 'info';
  }

  /** What a finished job will fetch, for its note. */
  readyLine(): string {
    const b = this.game.player;
    const r = this.game.receiptFor(b);
    return r ? moneyHtml(r.pay) : '';
  }

  refreshTip(): void {
    if (this.tipId === 'info') return;
    if (this.tipId && this.tip.style.display === 'block') this.showTip(this.tipId, parseFloat(this.tip.style.left), parseFloat(this.tip.style.top));
  }

  hideTip(): void {
    this.tipId = '';
    this.tip.style.display = 'none';
  }

  reason(r: Reason): string {
    switch (r.kind) {
      case 'coins':
        return t('why.coins', { n: moneyText(r.need) });
      case 'owns':
        return t('why.owns', { name: t('up.' + r.id + '.name') });
      case 'orders':
        return t('why.orders', { have: r.have, need: r.need });
      case 'flag':
        return t('why.flag.' + r.id);
      case 'owned':
        return t('why.owned');
    }
  }

  /** The receipt as one line: base × seam (× the rod, the name, the terms where they count) = pay. The first
   *  jobs only say what they pay: the sum comes once there is more than the seam to it. */
  receiptLine(r: Receipt): string {
    if (this.game.ordersDone < 2) return `${t('rc.pay')} <b>${moneyHtml(r.pay)}</b>`;
    const parts = [`${t('rc.base')} ${moneyHtml(r.base)}`, `${t('rc.seam')} ${r.seam.toFixed(2)}`];
    if (r.tier !== 1) parts.push(`${t('rc.tier')} ×${r.tier.toFixed(2)}`);
    if (r.rep !== 1) parts.push(`${t('rc.rep')} ×${r.rep.toFixed(2)}`);
    if (r.req !== 1) parts.push(`${t('rc.req')} ×${r.req}`);
    return `${parts.join(' × ')} = <b>${moneyHtml(r.pay)}</b>${r.floor ? ` (${t('rc.min')})` : ''}`;
  }

  /**
   * The grade slams down big in the middle; after a moment it settles higher up with the receipt under it,
   * and stays there until the job is handed over.
   */
  stamp(grade: GradeId, line: string, r?: Receipt, worth?: number): void {
    const rc = r
      ? `<span class="rc">${this.receiptLine(r)}</span><span class="give">${t('stamp.give')}</span>`
      : worth !== undefined
        ? `<span class="rc">${t('flip.worth')} ${moneyHtml(worth)}</span><span class="give">${t('flip.toShelf')}</span>`
        : '';
    this.stampEl.innerHTML = `${t('grade.' + grade)}<small>${line}</small>${rc}`;
    this.stampEl.className = (grade === 'bad' || grade === 'rough' ? 'bad' : grade === 'clean' ? 'gold' : '') + ' slam big';
    this.stampEl.style.display = 'block';
    void this.stampEl.offsetWidth;
    this.stampT = r || worth !== undefined ? 1e9 : 2.4;
    clearTimeout(this.stampBig);
    this.stampBig = window.setTimeout(() => this.stampEl.classList.remove('big'), 1500);
  }

  private stampBig = 0;

  /** Words from off screen, at the bottom: who speaks and what (the father's voice). */
  private subEl: HTMLElement | null = null;
  private subTimer = 0;
  subtitle(who: string, text: string, sec: number): void {
    if (!this.subEl) {
      this.subEl = el('div', 'sub');
      this.root.append(this.subEl);
    }
    const d = this.subEl;
    d.innerHTML = `<b>${who}</b> ${text}`;
    d.classList.remove('gone');
    d.style.display = 'block';
    clearTimeout(this.subTimer);
    this.subTimer = window.setTimeout(() => {
      d.classList.add('gone');
      this.subTimer = window.setTimeout(() => (d.style.display = 'none'), 600);
    }, sec * 1000);
  }

  toast(text: string): void {
    const d = el('div', undefined, 'toast');
    d.innerHTML = text;
    this.toasts.append(d);
    setTimeout(() => d.remove(), 4100);
  }

  beat(text: string): void {
    const d = el('div', 'beat');
    d.textContent = text;
    this.root.append(d);
    setTimeout(() => d.remove(), 6100);
  }

  private appText = '';
  private workText = '';
  setApprentice(text: string): void {
    this.appText = text;
    this.showStatus();
  }

  /** The hired hands' line, under the apprentice's. */
  setWorkers(text: string): void {
    this.workText = text;
    this.showStatus();
  }

  private showStatus(): void {
    const lines = [this.appText, this.workText].filter(Boolean);
    this.appStatus.style.display = lines.length ? 'block' : 'none';
    this.appStatus.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
  }

  openBoard(): void {
    this.boardOpen = true;
    this.renderBoard();
    this.board.style.display = 'block';
  }

  closeBoard(): void {
    if (!this.boardOpen) return;
    this.boardOpen = false;
    this.board.style.display = 'none';
    this.onBoardClose();
  }

  renderBoard(): void {
    if (!this.boardOpen) return;
    const g = this.game;
    const cards = g.board.map((o) => {
      const ok = g.canTake(o);
      const req = this.reqText(o);
      const sh = jobSheet(g.data, o);
      req.unshift(`<span class="stars">${this.stars(sh.stars)}</span> · ${t('job.stages', { n: sh.stages.length })}`);
      if (o.simple && g.owned.apprentice && !o.ret) req.push(t('req.simple'));
      if (o.ret) req.unshift(`<span class="ret">${t('req.back')}</span>`);
      const why = ok.ok ? '' : ok.why === 'needs' ? t('lock.' + o.req.needs) : t('board.' + ok.why);
      return `<div class="card ${ok.ok ? '' : 'off'}${o.ret ? ' ret' : ''}" data-uid="${o.uid}">
        <span class="pay">${t('job.upTo')} ${moneyHtml(g.bestPay(o))}</span>
        <b>${t('part.' + o.part)}</b><span class="who">${t('cust.' + o.customer)}</span>
        <ul>${req.map((r) => `<li>${r}</li>`).join('')}</ul>
        ${why ? `<div class="why">${why}</div>` : ''}
      </div>`;
    });
    this.board.innerHTML = `${CLOSE_X}<h3>${t('board.title')}</h3><div class="cards">${cards.join('') || `<div class="empty">${t('board.empty')}</div>`}</div><div class="close">${t('board.close')}</div>`;
    this.board.querySelectorAll<HTMLElement>('.card').forEach((c) =>
      c.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (c.classList.contains('off')) return;
        const uid = +c.dataset.uid!;
        const o = g.board.find((x) => x.uid === uid);
        if (!o) return;
        this.board.style.display = 'none';
        this.boardOpen = false;
        this.showJob(o, () => this.onTake(uid));
      }),
    );
    this.board.querySelectorAll('.close, .x').forEach((b) =>
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.closeBoard();
      }),
    );
  }

  showStart(resume: boolean, onGo: (fresh: boolean) => void, onLang: () => void, onIntro?: () => void): void {
    this.start.style.display = 'flex';
    this.start.innerHTML = `<h1>${t('title')}</h1><div class="sub">${t('subtitle')}</div>
      <div class="go">${resume ? t('resume') : t('start')}</div>
      <div class="small">${t('controls')}</div>
      <div class="links">${resume ? `<span data-a="new">${t('newShift')}</span>` : ''}${onIntro ? `<span data-a="intro">${t('intro')}</span>` : ''}<span data-a="set">${t('set.open')}</span><span data-a="lang">${t('lang')}</span></div>`;
    this.start.onpointerdown = (e) => {
      const a = (e.target as HTMLElement).dataset.a;
      e.stopPropagation();
      if (a === 'lang') return onLang();
      if (a === 'set') return this.openSettings();
      this.start.style.display = 'none';
      if (a === 'intro' && onIntro) return onIntro();
      onGo(a === 'new');
    };
  }

  hideStart(): void {
    this.start.style.display = 'none';
  }

  /** The end of the shift: the gate's numbers, a word on what comes next, and on or out to the menu. */
  showEnd(rows: [string, string][], onGo: (menu: boolean) => void): void {
    this.endEl.style.display = 'flex';
    this.endEl.innerHTML = `<div class="panel pe"><h2>${t('end.title')}</h2><p>${t('end.sub')}</p>
      <table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>
      <p class="promise">${t('end.promise')}</p>
      <div class="gos"><div class="go" data-a="on">${t('end.continue')}</div><div class="go" data-a="menu">${t('end.menu')}</div></div></div>`;
    for (const b of this.endEl.querySelectorAll<HTMLElement>('.go'))
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.endEl.style.display = 'none';
        onGo(b.dataset.a === 'menu');
      });
  }

  get endOpen(): boolean {
    return this.endEl.style.display !== 'none';
  }

  clearStamp(): void {
    this.stampT = 0;
    this.stampEl.style.display = 'none';
  }

  /** A line over the customer's head for a few seconds. */
  say(text: string, sec: number, who = ''): void {
    this.sayEl.innerHTML = (who ? `<b>${who}</b>` : '') + text.replace(/</g, '&lt;');
    this.sayEl.style.display = text ? 'block' : 'none';
    this.sayEl.classList.remove('in');
    void this.sayEl.offsetWidth;
    this.sayEl.classList.add('in');
    this.sayT = text ? sec : 0;
  }

  get saying(): boolean {
    return this.sayT > 0;
  }

  placeSay(x: number, y: number): void {
    if (this.sayT <= 0) return;
    this.sayEl.style.left = x + 'px';
    this.sayEl.style.top = y + 'px';
  }

  update(dt: number): void {
    if (this.sayT > 0) {
      this.sayT -= dt;
      if (this.sayT <= 0) this.sayEl.style.display = 'none';
    }
    if (this.stampT > 0) {
      this.stampT -= dt;
      if (this.stampT <= 0) this.stampEl.style.display = 'none';
    }
  }
}
