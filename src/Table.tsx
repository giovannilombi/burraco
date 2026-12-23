import { memo } from 'preact/compat';
import { BONUS, grade, type Meld, type View } from '../shared/engine';
import type { Card } from '../shared/cards';
import { CardBack, CardFace, Icon, useSize } from './ui';

/** Altezza visibile di ogni carta di una colonna: gli estremi e la matta restano sempre leggibili. */
function strips(m: Meld, H: number, w: number): { tops: number[]; total: number; crop: number } {
  const n = m.cards.length, ch = w * 1.42, min = w * 0.38;
  let last = ch, step = Math.min(w * 0.5, (H - ch) / (n - 1));
  let each: number[] | null = null;
  if (step < min) {
    last = Math.max(w * 0.72, Math.min(ch, H - min * (n - 1)));
    step = min;
    if (min * (n - 1) + last > H + 1) {
      const key = (i: number) => m.type === 'run' && (i === 0 || i === m.wild || i === m.wild - 1);
      const idx = Array.from({ length: n - 1 }, (_, i) => i);
      const keys = idx.filter(key).length;
      const rest = Math.max(4, (H - last - keys * min) / Math.max(1, n - 1 - keys));
      each = idx.map((i) => (key(i) ? min : Math.min(min, rest)));
    }
  }
  const tops = [0];
  for (let i = 0; i < n - 1; i++) tops.push(tops[i] + (each ? each[i] : step));
  return { tops, total: tops[n - 1] + last, crop: last };
}

export const GRADE_LABEL = { puro: 'Puro', semipuro: 'Semipuro', sporco: 'Sporco' };

const Column = memo(({ m, H, w, hot, laid, canTake, onTap }: { m: Meld; H: number; w: number; hot: boolean; laid: Set<Card>; canTake: boolean; onTap?: (c: Card | null) => void }) => {
  const g = grade(m);
  const { tops, total, crop } = strips(m, H, w);
  // Le strisce possono essere sottili: vale la carta nuova più vicina al dito, entro pochi pixel.
  const nearest = (e: MouseEvent) => {
    const y = e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top;
    let best: Card | null = null, dist = 10;
    m.cards.forEach((c, i) => {
      if (!laid.has(c)) return;
      const d = Math.max(tops[i] - y, y - (tops[i + 1] ?? total), 0);
      if (d < dist) { best = c; dist = d; }
    });
    return best;
  };
  return (
    <div class={`meld ${hot ? 'hot' : ''} ${g ?? ''}`} data-drop={onTap ? `meld:${m.id}` : undefined} onClick={onTap && ((e) => { e.stopPropagation(); onTap(nearest(e)); })}>
      <div class="col" style={{ height: total }}>
        {m.cards.map((c, i) => (
          <CardFace key={c} c={c} cls={`h ${i === m.wild ? 'asw' : ''} ${laid.has(c) ? 'laid' : ''} ${i === m.cards.length - 1 && crop < w * 1.3 ? 'crop' : ''}`} {...(canTake && laid.has(c) ? { role: 'button', tabIndex: 0, title: 'Riprendi in mano', onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter') onTap?.(c); } } : {})}
            style={{ top: tops[i], zIndex: i, ...(i === m.cards.length - 1 ? { height: crop } : {}) }} />
        ))}
      </div>
      {g ? <span class={`tag ${g}`}>{GRADE_LABEL[g]}{w > 62 && ` ${BONUS[g]}`}</span> : <span class="tag n">{m.cards.length}</span>}
    </div>
  );
});

interface ZoneProps {
  melds: Meld[]; mine: boolean; hot: Set<number>; canMeld: boolean; hover: string | null; empty: string;
  laid: Set<Card>; canTake?: boolean; onMeld?: (id: number, laid: Card | null) => void; onTable?: () => void;
}
export function Zone({ melds, mine, hot, canMeld, hover, empty, laid, canTake = false, onMeld, onTable }: ZoneProps) {
  const [ref, { w: W, h }] = useSize<HTMLDivElement>();
  const H = h - 34;
  const n = melds.length + (canMeld ? 1 : 0);
  const base = Math.max(30, Math.min(H * 0.36, 74));
  const gap = innerWidth < innerHeight ? (n > 7 ? 5 : 7) : 12;
  const w = Math.max(Math.min(31, base), Math.min(base, n ? (W - 16) / n - gap : base));
  return (
    <div
      class={`zone ${mine ? 'mine' : 'theirs'} ${hover === 'table' && canMeld ? 'over' : ''}`} ref={ref} style={{ '--w': w + 'px', gap }}
      data-drop={mine ? 'table' : undefined} data-zone={mine ? 'mine' : 'theirs'} onClick={onTable}
    >
      {!n && <p class="hint">{empty}</p>}
      {W > 0 && melds.map((m) => (
        <Column key={m.id} m={m} laid={laid} canTake={canTake} H={H} w={w} hot={hot.has(m.id) || hover === `meld:${m.id}`} onTap={mine && onMeld ? (c) => onMeld(m.id, c) : undefined} />
      ))}
      {canMeld && <button class="ghost" onClick={(e) => { e.stopPropagation(); onTable?.(); }}>Cala qui</button>}
    </div>
  );
}

function pileSpots(n: number, W: number, H: number, w: number) {
  const ch = w * 1.42, min = w * 0.44;
  const per = Math.max(1, Math.floor((W - w) / min) + 1);
  const maxRows = Math.max(1, Math.floor((H - ch) / (ch * 0.42)) + 1);
  const rows = Math.min(maxRows, Math.ceil(n / per)), base = Math.ceil(n / rows);
  return (i: number) => {
    const r = Math.floor(i / base), k = i % base;
    const step = Math.min(w * 0.62, base > 1 ? (W - w) / (base - 1) : 0);
    const dy = rows > 1 ? (H - ch) / (rows - 1) : 0;
    return { left: k * step, top: Math.min(dy, ch * 0.54) * r };
  };
}

interface CenterProps {
  h: NonNullable<View['hand']>; you: 0 | 1; names: [string, string | null]; canDraw: boolean; canDiscard: boolean; hover: string | null;
  onStock: () => void; onPile: () => void; onLook: () => void;
}
export function Center({ h, you, names, canDraw, canDiscard, hover, onStock, onPile, onLook }: CenterProps) {
  const [ref, { w: W, h: H }] = useSize<HTMLDivElement>();
  const w = Math.max(38, Math.min(70, innerHeight * 0.066));
  // In verticale la fascia centrale cresce fino a quattro righe, così ogni scarto resta leggibile.
  const tall = innerWidth < innerHeight;
  const per = Math.max(1, Math.floor((W - w) / (w * 0.44)) + 1);
  const rows = Math.min(4, Math.max(1, Math.ceil(h.pile.length / per)));
  const pileH = w * 1.42 * (1 + (rows - 1) * 0.52) + 1;
  const spot = pileSpots(h.pile.length, W, tall ? pileH : H, w);
  // I pozzetti si prendono dall'ultimo: il primo che va a pozzetto svuota il posto di destra.
  const takers = ([0, 1] as const).filter((s) => h.took[s]);
  return (
    <div class="center" style={{ '--w': w + 'px' }}>
      <button class={`stock ${canDraw ? 'call' : ''}`} onClick={onStock} aria-label={`Tallone, ${h.stock} carte. Pesca`}>
        <span class="deck"><CardBack /></span>
        <span class="cap">Tallone <b>{h.stock}</b></span>
      </button>
      <div class="pozz" aria-label={`Pozzetti rimasti: ${h.pozzetti}`}>
        <div class="pozzetti">
          <span class={h.pozzetti >= 1 ? '' : 'gone'}><CardBack /></span>
          <span class={h.pozzetti >= 2 ? '' : 'gone'}><CardBack /></span>
        </div>
        <span class="cap">{takers.length === 0 ? 'Pozzetti 2' : takers.length === 2 ? 'Pozzetti presi' : takers[0] === you ? 'Uno preso da te' : `Uno a ${names[takers[0]]}`}</span>
      </div>
      <div class={`pile ${canDraw && h.pile.length ? 'call' : ''} ${canDiscard ? 'drop' : ''} ${hover === 'pile' ? 'over' : ''}`} data-drop="pile" data-zone="pile" onClick={onPile} role="button" tabIndex={0} aria-label={`Scarti, ${h.pile.length} carte`}
        onKeyDown={(e) => { if (e.key === 'Enter') onPile(); }}>
        <div class="cards" ref={ref} style={tall ? { height: pileH } : undefined}>
          {W > 0 && h.pile.map((c: Card, i) => <CardFace key={c} c={c} cls={`v ${i === h.pile.length - 1 ? 'top' : ''}`} style={{ ...spot(i), zIndex: i }} />)}
        </div>
        <span class="cap">Scarti <b>{h.pile.length}</b>
          {h.pile.length > 1 && <button class="look" onClick={(e) => { e.stopPropagation(); onLook(); }}><Icon n="eye" />Vedi tutti</button>}
        </span>
      </div>
    </div>
  );
}
