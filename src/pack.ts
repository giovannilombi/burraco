import { grade, type Meld } from '../shared/engine';

export interface Placed { m: Meld; left: number; top: number; tops: number[]; total: number; crop: number }
export interface Packing { w: number; placed: Placed[]; width: number; ghost: { left: number; top: number } | null }

const PAD = 8;
const TAG = 20;
const TAG_GRADE = 23;
/** Dal più arioso al più compatto: quota visibile di ogni carta, quota dell'ultima, peso nella scelta. */
const LEVELS = [
  { step: 0.5, last: 1.42, value: 1 },
  { step: 0.42, last: 1.05, value: 0.95 },
  { step: 0.38, last: 0.72, value: 0.9 },
];

function strips(m: Meld, w: number, H: number, lv: (typeof LEVELS)[number]) {
  const n = m.cards.length, min = w * 0.38;
  let step = w * lv.step, last = w * lv.last;
  let each: number[] | null = null;
  if (step * (n - 1) + last > H) {
    last = Math.min(w * 0.72, H * 0.6);
    step = Math.min(step, (H - last) / (n - 1));
    if (step < min) {
      // Non ci sta nemmeno compatta: restano sempre leggibili gli estremi e la matta.
      const key = (i: number) => m.type === 'run' && (i === 0 || i === m.wild || i === m.wild - 1);
      const idx = Array.from({ length: n - 1 }, (_, i) => i);
      const keys = idx.filter(key).length;
      const rest = (H - last - keys * min) / Math.max(1, n - 1 - keys);
      // Se lo spazio è minimo si divide in parti uguali: il totale non supera mai H.
      each = idx.map((i) => (rest < 3 ? step : key(i) ? min : Math.min(min, rest)));
    }
  }
  const tops = [0];
  for (let i = 0; i < n - 1; i++) tops.push(tops[i] + (each ? each[i] : step));
  return { tops, crop: last, total: tops[n - 1] + last, squeezed: !!each };
}

/**
 * Dispone le combinazioni impilandone più d'una per colonna quando serve, e sceglie le carte
 * più grandi con cui tutto resta visibile. Lo scorrimento orizzontale è solo l'ultima risorsa.
 */
export function pack(melds: Meld[], W: number, h: number, wide: boolean): Packing {
  const H = Math.max(60, h - PAD - 4);
  const gapX = wide ? 12 : 6, gapY = 5;
  const max = Math.round(Math.max(34, Math.min((H - TAG) * 0.36, 74)));
  const min = Math.min(max, 28);
  const n = melds.length;

  const attempt = (w: number, lv: (typeof LEVELS)[number], order: number[], k: number) => {
    const s = melds.map((m) => strips(m, w, H - (grade(m) ? TAG_GRADE : TAG), lv));
    const col = Array<number>(k).fill(0);
    const at: { c: number; y: number }[] = [];
    for (const i of order) {
      const size = s[i].total + (grade(melds[i]) ? TAG_GRADE : TAG);
      let c = 0;
      for (let j = 1; j < k; j++) if (col[j] < col[c]) c = j;
      const y = col[c] ? col[c] + gapY : 0;
      if (y + size > H + 0.5) return null;
      at[i] = { c, y };
      col[c] = y + size;
    }
    return { s, at, col, squeezed: s.some((x) => x.squeezed) };
  };

  const inOrder = melds.map((_, i) => i);
  const byHeight = [...inOrder].sort((a, b) => melds[b].cards.length - melds[a].cards.length || a - b);
  let best: { w: number; score: number; k: number; r: NonNullable<ReturnType<typeof attempt>> } | null = null;
  for (let w = max; w >= min; w--) {
    if (best && w <= best.score) break;
    const k = Math.max(1, Math.floor((W - PAD * 2 + gapX) / (w + gapX)));
    for (const lv of LEVELS) {
      for (const [order, bonus] of [[inOrder, 1], [byHeight, 0.97]] as const) {
        const r = attempt(w, lv, order, k);
        if (!r) continue;
        const score = w * lv.value * bonus * (r.squeezed ? 0.72 : 1);
        if (!best || score > best.score) best = { w, score, k, r };
      }
    }
  }
  if (!best) {
    let k = Math.max(1, Math.floor((W - PAD * 2 + gapX) / (min + gapX)));
    let r = null;
    // Con una colonna per combinazione ci sta sempre: strips non supera l'altezza disponibile.
    while (!r && k < n + 1) r = attempt(min, LEVELS[2], byHeight, ++k);
    if (!r) return { w: min, placed: [], ghost: null, width: 0 };
    best = { w: min, score: 0, k, r };
  }
  const { w, r, k } = best;
  const x = (c: number) => PAD + c * (w + gapX);
  const placed = melds.map((m, i) => ({ m, left: x(r.at[i].c), top: PAD + r.at[i].y, ...r.s[i] }));
  const used = n ? Math.max(...r.at.map((a) => a.c)) + 1 : 0;
  let c = 0;
  for (let j = 1; j < k; j++) if (r.col[j] < r.col[c]) c = j;
  const y = r.col[c] ? r.col[c] + gapY : 0;
  const ghost = y + w * 1.1 <= H && x(c) + w <= W ? { left: x(c), top: PAD + y } : null;
  return { w, placed, ghost, width: used ? x(used - 1) + w + PAD : 0 };
}
