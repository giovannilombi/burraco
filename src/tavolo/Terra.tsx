import { memo } from 'preact/compat';
import { BONUS, grade, type Meld } from '../../shared/engine';
import { cardName, rank, RANKS, suit, type Card } from '../../shared/cards';
import type { TableView } from '../../shared/tavolo';
import { list } from '../../shared/tavolo';
import { GRADE_LABEL, pileSpots } from '../Table';
import { CardBack, CardFace, Icon, Suit, useSize } from '../ui';
import type { Packed, Spot } from './pack';

/** Quando la scritta intera non ci sta. */
const SHORT = { puro: 'P', semipuro: 'SP', sporco: 'S' };

const Column = memo(({ p, w, slim, hot, laid, canTake, onTap }: { p: Spot; w: number; slim: boolean; hot: boolean; laid: Set<Card>; canTake: boolean; onTap?: (c: Card | null) => void }) => {
  const { m, tops, total, crop, fold = m.cards.length } = p, g = grade(m), last = m.cards.length - 1;
  // Le strisce possono essere sottili: vale la carta nuova più vicina al dito, entro pochi pixel.
  const nearest = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), y = e.clientY - r.top, second = fold <= last && e.clientX - r.left > w;
    let best: Card | null = null, dist = 10;
    m.cards.forEach((c, i) => {
      if (!laid.has(c) || (i >= fold) !== second) return;
      const d = Math.max(tops[i] - y, y - (i === fold - 1 ? total : tops[i + 1] ?? total), 0);
      if (d < dist) { best = c; dist = d; }
    });
    return best;
  };
  return (
    <div class={`meld ${slim ? 'slim' : ''} ${hot ? 'hot' : ''} ${g ?? ''}`} data-m={m.id} style={{ left: p.left, top: p.top, ...(fold <= last ? { width: w * 2 } : {}) }} data-drop={onTap ? `meld:${m.id}` : undefined} onClick={onTap && ((e) => { e.stopPropagation(); onTap(nearest(e)); })}>
      <div class="col" style={{ height: total }}>
        {m.cards.map((c, i) => (
          <CardFace key={c} c={c} cls={`h ${i === m.wild ? 'asw' : ''} ${laid.has(c) ? 'laid' : ''} ${(i === last || i === fold - 1) && (slim || crop < w * 1.3) ? 'crop' : ''}`} {...(canTake && laid.has(c) ? { role: 'button', tabIndex: 0, title: 'Riprendi in mano', onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter') onTap?.(c); } } : {})}
            style={{ top: tops[i], zIndex: i, ...(i >= fold ? { left: w } : {}), ...(i === last || i === fold - 1 ? { height: fold <= last ? total - tops[i] : crop } : {}) }} />
        ))}
      </div>
      {g ? <span class={`tag ${g}`} title={`Burraco ${GRADE_LABEL[g].toLowerCase()}`}>{slim || w < 54 ? SHORT[g] : GRADE_LABEL[g]}{!slim && w > 62 && ` ${BONUS[g]}`}</span> : <span class="tag n">{m.cards.length}</span>}
    </div>
  );
});

/** L'ultima risorsa: "4♥ – 9♥" è una scala, "4 × K" sono quattro re. */
function Chip({ m, hot, onTap }: { m: Meld; hot: boolean; onTap?: () => void }) {
  const g = grade(m), first = m.cards.findIndex((_, i) => i !== m.wild), c = m.cards[first], s = suit(c);
  let r = rank(c);
  if (r === 1 && first > 0) r = 14;
  const at = (x: number) => (x === 14 ? 'A' : RANKS[x]), lo = r - first;
  return (
    <button type="button" class={`gist s${m.type === 'set' ? 0 : s} ${g ?? ''} ${hot ? 'hot' : ''}`} data-m={m.id} data-drop={onTap ? `meld:${m.id}` : undefined} disabled={!onTap} aria-label={m.cards.map(cardName).join(', ')} onClick={(e) => { e.stopPropagation(); onTap?.(); }}>
      {m.type === 'set' ? <>{m.cards.length} × <b>{RANKS[r]}</b></> : <><b>{at(lo)}</b><Suit s={s} /> – <b>{at(lo + m.cards.length - 1)}</b><Suit s={s} /></>}
      {g && <em>{SHORT[g]}</em>}
    </button>
  );
}

interface ZoneProps {
  P: Packed; melds: Meld[]; side: number; mine?: boolean; empty: string; laid: Set<Card>;
  hot?: Set<number>; canMeld?: boolean; hover?: string | null; canTake?: boolean;
  onMeld?: (id: number, laid: Card | null) => void; onTable?: () => void;
}
const NONE = new Set<number>();
/** Le combinazioni di una squadra, già disposte da packAll. */
export function Melds({ P, melds, side, mine = false, empty, laid, hot = NONE, canMeld = false, hover = null, canTake = false, onMeld, onTable }: ZoneProps) {
  const isHot = (id: number) => hot.has(id) || hover === `meld:${id}`;
  return (
    <div class={`zone ${mine ? 'mine' : 'theirs'} ${P.mode} ${hover === 'table' && canMeld ? 'over' : ''}`} style={{ '--w': P.w + 'px', '--f': P.f + 'px' }}
      data-drop={mine ? 'table' : undefined} data-zone={`side${side}`} onClick={onTable}>
      {!melds.length && !canMeld && <p class="hint">{empty}</p>}
      {P.mode === 'list' && <div class="sums">{melds.map((m) => <Chip key={m.id} m={m} hot={isHot(m.id)} onTap={mine && onMeld ? () => onMeld(m.id, null) : undefined} />)}</div>}
      {P.placed.map((p) => (
        <Column key={p.m.id} p={p} w={P.w} slim={P.mode === 'narrow'} laid={laid} canTake={canTake} hot={isHot(p.m.id)} onTap={mine && onMeld ? (c) => onMeld(p.m.id, c) : undefined} />
      ))}
      {canMeld && P.ghost && <button class="ghost" style={P.ghost} onClick={(e) => { e.stopPropagation(); onTable?.(); }}>Cala qui</button>}
    </div>
  );
}

interface CenterProps {
  h: NonNullable<TableView['hand']>; view: TableView; canDraw: boolean; canDiscard: boolean; hover: string | null;
  onStock: () => void; onPile: () => void; onLook: () => void;
}
/** Chi ha già preso il pozzetto, visto da chi guarda. */
function taken({ options, names, you }: TableView, h: CenterProps['h']): string {
  const left = h.pozzetti;
  if (!left.length) return 'Tutti presi';
  if (options.kind === 'pairs') return left.length === 2 ? 'Pozzetti 2' : h.took[h.side[you]] ? 'Uno a voi' : 'Uno a loro';
  const who = names.flatMap((n, i) => (h.took[h.side[i]] ? [i === you ? 'te' : n!] : []));
  return who.length ? `A ${list(who)}` : h.alone !== undefined ? 'Pozzetti 11 e 18' : `Pozzetti ${left.length}`;
}
export function Middle({ h, view, canDraw, canDiscard, hover, onStock, onPile, onLook }: CenterProps) {
  const [ref, { w: W, h: H }] = useSize<HTMLDivElement>();
  const w = Math.max(38, Math.min(70, innerHeight * 0.066)), tall = innerWidth < innerHeight;
  const per = Math.max(1, Math.floor((W - w) / (w * 0.44)) + 1);
  const rows = Math.min(3, Math.max(1, Math.ceil(h.pile.length / per)));
  const pileH = w * 1.42 * (1 + (rows - 1) * 0.52) + 1;
  const spot = pileSpots(h.pile.length, W, tall ? pileH : H, w);
  const caption = taken(view, h);
  return (
    <div class="center" style={{ '--w': w + 'px' }}>
      <button class={`stock ${canDraw ? 'call' : ''}`} onClick={onStock} aria-label={`Tallone, ${h.stock} carte. Pesca`}>
        <span class="deck"><CardBack /></span>
        <span class="cap">Tallone <b>{h.stock}</b></span>
      </button>
      <div class="pozz" aria-label={`Pozzetti rimasti: ${h.pozzetti.length}. ${caption}`}>
        <div class="pozzetti">
          {h.pozzetti.map((n, i) => <span key={i} class={h.alone !== undefined ? 'num' : ''}><CardBack />{h.alone !== undefined && <b>{n}</b>}</span>)}
          {!h.pozzetti.length && <span class="gone"><CardBack /></span>}
        </div>
        <span class="cap">{caption}</span>
      </div>
      <div class={`pile ${canDraw && h.pile.length ? 'call' : ''} ${canDiscard ? 'drop' : ''} ${hover === 'pile' ? 'over' : ''}`} data-drop="pile" data-zone="pile" onClick={onPile} role="button" tabIndex={0} aria-label={`Scarti, ${h.pile.length} carte`}
        onKeyDown={(e) => { if (e.key === 'Enter') onPile(); }}>
        <div class="cards" ref={ref} style={tall ? { height: pileH } : undefined}>
          {W > 0 && h.pile.map((c, i) => <CardFace key={c} c={c} cls={`v ${i === h.pile.length - 1 ? 'top' : ''}`} style={{ ...spot(i), zIndex: i }} />)}
        </div>
        <span class="cap">Scarti <b>{h.pile.length}</b>
          {h.pile.length > 1 && <button class="look" onClick={(e) => { e.stopPropagation(); onLook(); }}><Icon n="eye" />Vedi tutti</button>}
        </span>
      </div>
    </div>
  );
}
