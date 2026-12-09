import { t } from '../i18n';

/**
 * Money is counted in coppers: 100 coppers make a silver, 100 silvers a gold. On screen a sum shows as
 * coins of the three metals, largest first, leaving out the ones at nought.
 */
export const COPPER = 1;
export const SILVER = 100;
export const GOLD = 100 * SILVER;

export interface Coins {
  g: number;
  s: number;
  c: number;
}

export function split(v: number): Coins {
  const n = Math.max(0, Math.round(Math.abs(v)));
  return { g: Math.floor(n / GOLD), s: Math.floor(n / SILVER) % 100, c: n % SILVER };
}

/** Which metals a sum shows: every non-zero one; nought shows as 0 coppers. */
function pieces(v: number): ['g' | 's' | 'c', number][] {
  const m = split(v);
  const out = (['g', 's', 'c'] as const).filter((k) => m[k] > 0).map((k) => [k, m[k]] as ['g' | 's' | 'c', number]);
  return out.length ? out : [['c', 0]];
}

/** Plain text, for the plan's canvas and the like: "1з 20с 5м" / "1g 20s 5c". */
export function moneyText(v: number, sign = false): string {
  const pre = v < 0 ? '−' : sign ? '+' : '';
  return pre + pieces(v).map(([k, n]) => `${n}${t('cur.' + k)}`).join(' ');
}

/** As coins: a small round coin of the metal before each figure. */
export function moneyHtml(v: number, sign = false): string {
  const pre = v < 0 ? '−' : sign ? '+' : '';
  return `<span class="mn">${pre}${pieces(v)
    .map(([k, n]) => `<span class="cn ${k}"><i></i>${n}</span>`)
    .join('')}</span>`;
}
