import { rank, type Card } from '../../shared/cards';
import type { Meld } from '../../shared/engine';
import { pack, type Placed } from '../pack';

/** full: carte intere. narrow: solo numero e seme, senza il bianco di lato. list: riassunto a parole, se proprio non ci stanno. */
/** fold: da questa carta in poi la combinazione continua in una seconda colonna, attaccata alla prima. */
export type Spot = Placed & { fold?: number };
export interface Packed { mode: 'full' | 'narrow' | 'list'; w: number; f: number; placed: Spot[]; ghost: { left: number; top: number; width?: number } | null }
export interface Box { melds: Meld[]; W: number; h: number }

const F_MAX = 18, F_MIN = 13, TAG = 17, GAP_X = 5, GAP_Y = 4;
const narrowWidth = (f: number) => Math.ceil(f * 1.42) + 3;
/** In questo carattere Q e J scendono sotto la riga: per leggerle serve una striscia più alta. */
const strip = (c: Card, f: number) => f * (rank(c) === 11 || rank(c) === 12 ? 0.94 : 0.78);

type Step = 'larga' | 'stretta' | 'piega' | 'centro';
/** Una combinazione lunga su due colonne: ogni numero resta intero. */
function folded(m: Meld, f: number) {
  const fold = Math.ceil(m.cards.length / 2), crop = f * 1.12, tops: number[] = [];
  let y = 0, total = 0;
  m.cards.forEach((c, i) => {
    if (i === fold) y = 0;
    tops.push(y);
    total = Math.max(total, y + crop);
    y += strip(c, f);
  });
  return { fold, tops, total };
}

function stripTops(m: Meld, f: number, step: Step, room: number): number[] | null {
  const n = m.cards.length, all = m.cards.slice(0, -1);
  let heights = all.map((c) => (step === 'larga' ? f * 0.98 : strip(c, f)));
  if (step === 'centro') {
    const key = (j: number) => j === 0 || j === n - 2 || j === m.wild || j === m.wild - 1 || n < 8;
    const fixed = heights.reduce((a, x, j) => a + (key(j) ? x : 0), 0);
    const rest = (room - fixed) / Math.max(1, all.filter((_, j) => !key(j)).length);
    if (rest < f * 0.3) return null;
    heights = heights.map((x, j) => (key(j) ? x : Math.min(x, rest)));
  }
  const tops = [0];
  for (const x of heights) tops.push(tops[tops.length - 1] + x);
  return tops;
}

/** Carte strette; `f` è l'altezza del carattere. Null se non ci stanno nemmeno al minimo leggibile. */
export function packNarrow(melds: Meld[], W: number, h: number, fMax = F_MAX): Packed | null {
  const H = h - 10;
  const inOrder = melds.map((_, i) => i);
  const byHeight = [...inOrder].sort((a, b) => melds[b].cards.length - melds[a].cards.length || a - b);
  const attempt = (f: number, step: Step): Packed | null => {
    const w = narrowWidth(f), k = Math.floor((W - 12 + GAP_X) / (w + GAP_X));
    if (k < 1) return null;
    for (const order of [inOrder, byHeight]) {
      const col = Array<number>(k).fill(0), placed: Spot[] = [];
      /** La colonna più corta; per chi ne occupa due, la coppia di colonne più corta. */
      const under = (c: number, span: number) => Math.max(...col.slice(c, c + span));
      const lowest = (span = 1) => col.reduce((c, _, j) => (j + span <= k && under(j, span) < under(c, span) ? j : c), 0);
      const ok = order.every((i) => {
        const tops = stripTops(melds[i], f, step, H - TAG - f * 1.12);
        if (!tops) return false;
        const crop = f * 1.12;
        let one: { tops: number[]; total: number; fold?: number } = { tops, total: tops[tops.length - 1] + crop };
        if (step === 'piega' && one.total + TAG > H) one = folded(melds[i], f);
        const span = one.fold ? 2 : 1, size = one.total + TAG;
        if (span > k) return false;
        const c = lowest(span), low = under(c, span), y = low ? low + GAP_Y : 0;
        if (y + size > H) return false;
        placed[i] = { m: melds[i], left: 6 + c * (w + GAP_X), top: 6 + y, crop, ...one };
        col.fill(y + size, c, c + span);
        return true;
      });
      if (!ok) continue;
      const c = lowest(), y = col[c] ? col[c] + GAP_Y : 0;
      return { mode: 'narrow', w, f, placed, ghost: y + 46 <= H ? { left: 6 + c * (w + GAP_X), top: 6 + y } : null };
    }
    return null;
  };
  // Prima si riduce il carattere tenendo ogni numero intero.
  for (let f = fMax; f >= 14; f -= 0.5) {
    const P = attempt(f, 'larga') ?? attempt(f, 'stretta');
    if (P) return P;
  }
  // Poi le combinazioni più alte del tavolo continuano in una seconda colonna.
  for (let f = Math.min(fMax, 16); f >= F_MIN; f -= 0.5) {
    const P = attempt(f, 'piega');
    if (P) return P;
  }
  // Se manca anche la larghezza, si avvicinano le carte di mezzo.
  for (let f = Math.min(fMax, 16); f >= F_MIN; f -= 0.5) {
    const P = attempt(f, 'stretta') ?? attempt(f, 'centro');
    if (P) return P;
  }
  return null;
}

/** Con le carte intere non si legge più bene: meglio passare a quelle strette. Sul computer c'è larghezza, e basta che i numeri restino visibili. */
function tooSmall(P: Packed, h: number, wide: boolean) {
  const strips = P.placed.flatMap((p) => p.tops.slice(1).map((t, i) => t - p.tops[i]));
  if (wide) return P.w < 30 || strips.some((x) => x < 10);
  return P.w < Math.min(42, Math.max(34, Math.round((h - 32) * 0.36))) || strips.some((x) => x < P.w * 0.36);
}

/** Dal più ricco al più compatto, con lo stesso aspetto per tutti i tavoli dati insieme. */
export function packAll(boxes: Box[], wide: boolean): Packed[] {
  const full = boxes.map((b): Packed => ({ mode: 'full', f: 0, ...pack(b.melds, b.W, b.h, wide) }));
  if (!full.some((P, i) => tooSmall(P, boxes[i].h, wide))) return full;
  let narrow = boxes.map((b) => packNarrow(b.melds, b.W, b.h));
  if (narrow.every(Boolean)) {
    const f = Math.min(...narrow.map((n) => n!.f));
    narrow = boxes.map((b) => packNarrow(b.melds, b.W, b.h, f));
  }
  return narrow.map((n) => n ?? { mode: 'list', w: 0, f: 0, placed: [], ghost: null });
}

/** Due avversari affiancati: chi ha calato di più prende più larghezza, così le carte restano grandi uguali. */
export function packPair(a: Meld[], b: Meld[], W: number, h: number, wide: boolean): { left: number; packs: Packed[] } {
  let best: { left: number; packs: Packed[] } | null = null, score = -1;
  for (const left of [0.5, 0.46, 0.54, 0.42, 0.58, 0.38, 0.62]) {
    const packs = packAll([{ melds: a, W: W * left, h }, { melds: b, W: W * (1 - left), h }], wide);
    const v = Math.min(...packs.map((x) => (x.mode === 'full' ? 100 + x.w : x.f)));
    if (v > score + 0.4) { score = v; best = { left, packs }; }
  }
  return best!;
}
