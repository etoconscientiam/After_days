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

/** The coins as pixel sprites (8×8, drawn once and scaled without smoothing, like the rest of the UI). */
const COIN = ['..OOOO..', '.OHHMMO.', 'OHHMMMDO', 'OHMMMMDO', 'OMMMMMDO', 'OMMMMDDO', '.ODDDDO.', '..OOOO..'];
const METALS: Record<'g' | 's' | 'c', Record<string, string>> = {
  g: { O: '#3a2206', H: '#fff2a8', M: '#e8b830', D: '#a06a0c' },
  s: { O: '#24252a', H: '#ffffff', M: '#c4c8cc', D: '#7c828a' },
  c: { O: '#341606', H: '#f4ac7c', M: '#c06a34', D: '#7c3a16' },
};
function coinSprites(): void {
  if (typeof document === 'undefined') return;
  const css: string[] = [];
  for (const k of ['g', 's', 'c'] as const) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 8;
    const x = cv.getContext('2d');
    if (!x) return;
    COIN.forEach((row, y) =>
      [...row].forEach((ch, i) => {
        if (ch === '.') return;
        x.fillStyle = METALS[k][ch];
        x.fillRect(i, y, 1, 1);
      }),
    );
    css.push(`.cn.${k} i{background-image:url(${cv.toDataURL()})}`);
  }
  const st = document.createElement('style');
  st.textContent = css.join('\n');
  document.head.append(st);
}
coinSprites();

/** As coins: a small pixel coin of the metal before each figure. */
export function moneyHtml(v: number, sign = false): string {
  const pre = v < 0 ? '−' : sign ? '+' : '';
  return `<span class="mn">${pre}${pieces(v)
    .map(([k, n]) => `<span class="cn ${k}"><i></i>${n}</span>`)
    .join('')}</span>`;
}
