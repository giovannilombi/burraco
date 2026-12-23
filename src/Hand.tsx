import { useEffect, useRef, useState } from 'preact/hooks';
import { isWild, type Card } from '../shared/cards';
import { CardFace, useSize } from './ui';

interface Row { start: number; count: number; step: number; left: number; y: number; gapAt: number }
const RISE = 16;

function layout(n: number, split: number, W: number, cw: number) {
  const ch = cw * 1.42, gap = split > 0 && split < n ? cw * 0.4 : 0;
  const minStep = cw * 0.45;
  const per = Math.max(4, Math.floor((W - cw - gap) / minStep) + 1);
  const nr = Math.max(1, Math.ceil(n / per)), base = Math.ceil(n / nr);
  const rows: Row[] = [];
  for (let r = 0, s = 0; r < nr; r++) {
    const count = Math.min(base, n - s);
    const gapAt = gap && split > s && split < s + count ? split - s : Infinity;
    const g = gapAt < Infinity ? gap : 0;
    const step = Math.min(cw + 5, count > 1 ? (W - cw - g) / (count - 1) : 0);
    rows.push({ start: s, count, step, gapAt, left: (W - (step * (count - 1) + cw + g)) / 2, y: RISE + r * ch * 0.6 });
    s += count;
  }
  const pos = (i: number) => {
    const r = rows.find((x) => i < x.start + x.count) ?? rows[rows.length - 1];
    const k = i - r.start;
    return { x: r.left + k * r.step + (k >= r.gapAt ? gap : 0), y: r.y };
  };
  const indexAt = (x: number, y: number) => {
    let r = rows[0];
    for (const o of rows) if (y > o.y + ch * 0.05) r = o;
    let k = (x - r.left) / (r.step || 1);
    if (k > r.gapAt) k = Math.max(r.gapAt, k - gap / (r.step || 1));
    return r.start + Math.max(0, Math.min(r.count - 1, Math.round(k)));
  };
  return { pos, indexAt, height: RISE + (nr - 1) * ch * 0.6 + ch + 4 };
}

interface Drag { ids: Card[]; x: number; y: number; ox: number; oy: number; at: number; held: boolean }
interface Props {
  cards: Card[]; drawn: Card[]; selected: Set<Card>; marked: Set<Card>; separate: boolean; epoch: number;
  onTap: (c: Card) => void; onMark: (c: Card) => void; onReorder: (o: Card[]) => void;
  onHover: (target: string | null, cards: Card[]) => void;
  /** true se il rilascio ha generato una mossa in attesa di risposta */
  onDrop: (target: string, cards: Card[]) => boolean;
}
export function Hand(p: Props) {
  const [ref, size] = useSize<HTMLDivElement>();
  const [drag, setDrag] = useState<Drag | null>(null);
  const press = useRef<{ c: Card; x: number; y: number; timer: number; done: boolean } | null>(null);
  const pointer = useRef('mouse');
  useEffect(() => setDrag((d) => (d?.held ? null : d)), [p.epoch]);
  useEffect(() => {
    if (!drag?.held) return;
    const t = setTimeout(() => setDrag(null), 1500);
    return () => clearTimeout(t);
  }, [drag?.held]);

  const W = size.w;
  const cw = Math.max(46, Math.min(W * 0.15, innerHeight * 0.105, 88));
  let cards = p.cards;
  if (drag && !drag.held && drag.at >= 0) {
    const rest = cards.filter((c) => !drag.ids.includes(c));
    cards = [...rest.slice(0, drag.at), ...drag.ids, ...rest.slice(drag.at)];
    if (p.separate) cards = [...cards.filter((c) => !isWild(c)), ...cards.filter(isWild)];
  }
  const split = p.separate ? cards.filter((c) => !isWild(c)).length : 0;
  const L = layout(cards.length, split, W || 340, cw);
  const latest = useRef({ L, cards });
  latest.current = { L, cards };

  const local = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const target = (e: PointerEvent) =>
    document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest<HTMLElement>('[data-drop]')?.dataset.drop).find(Boolean) ?? null;
  const cancel = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  const down = (e: PointerEvent, c: Card) => {
    if (e.button !== 0 || press.current || drag) return;
    pointer.current = e.pointerType;
    const { x, y } = local(e);
    ref.current!.setPointerCapture(e.pointerId);
    press.current = {
      c, x, y, done: false,
      timer: window.setTimeout(() => {
        if (!press.current) return;
        press.current.done = true;
        p.onMark(c);
      }, 430),
    };
  };
  const move = (e: PointerEvent) => {
    const s = press.current;
    if (!s) return;
    const { x, y } = local(e);
    if (!drag) {
      if (s.done || Math.hypot(x - s.x, y - s.y) < 9) return;
      clearTimeout(s.timer);
      const ids = p.selected.has(s.c) ? p.cards.filter((c) => p.selected.has(c)) : [s.c];
      const o = L.pos(p.cards.indexOf(s.c));
      setDrag({ ids, x, y, ox: s.x - o.x, oy: s.y - o.y, at: -1, held: false });
      return;
    }
    const inside = y > -10;
    const t = inside ? null : target(e);
    p.onHover(t, drag.ids);
    const rest = p.cards.length - drag.ids.length;
    const at = inside ? Math.min(rest, L.indexAt(x - drag.ox, y)) : drag.at;
    setDrag({ ...drag, x, y, at });
  };
  const up = (e: PointerEvent) => {
    const s = press.current;
    cancel();
    if (!s) return;
    if (!drag) {
      if (!s.done) p.onTap(s.c);
      return;
    }
    p.onHover(null, []);
    const inside = local(e).y > -10;
    if (inside) {
      if (drag.at >= 0) p.onReorder(latest.current.cards);
      setDrag(null);
    } else {
      const t = target(e);
      setDrag(t && p.onDrop(t, drag.ids) ? { ...drag, held: true } : null);
    }
  };
  const abort = () => { cancel(); p.onHover(null, []); setDrag(null); };

  return (
    <div
      class="hand" ref={ref} data-zone="hand" style={{ height: L.height, '--w': cw + 'px' }}
      onPointerMove={move} onPointerUp={up} onPointerCancel={abort}
      onContextMenu={(e) => e.preventDefault()}
    >
      {W > 0 && [...p.cards].sort((a, b) => a - b).map((c) => {
        const i = cards.indexOf(c), o = L.pos(i);
        const k = drag ? drag.ids.indexOf(c) : -1;
        const sel = p.selected.has(c);
        const style = k >= 0
          ? { transform: `translate(${drag!.x - drag!.ox + (k - (drag!.ids.length - 1) / 2) * cw * 0.36}px,${drag!.y - drag!.oy - 12}px) scale(1.06)`, zIndex: 100 + k }
          : { transform: `translate(${o.x}px,${o.y - (sel ? RISE - 2 : 0)}px)`, zIndex: i };
        return (
          <CardFace
            key={c} c={c} style={style} role="button" tabIndex={0} aria-pressed={sel}
            cls={`v ${sel ? 'sel' : ''} ${k >= 0 ? 'drag' : ''} ${p.marked.has(c) ? 'marked' : ''} ${p.drawn.includes(c) ? 'new' : ''}`}
            onPointerDown={(e: PointerEvent) => down(e, c)}
            onContextMenu={() => { if (pointer.current === 'mouse') p.onMark(c); }}
            onKeyDown={(e: KeyboardEvent) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onTap(c); }
              if (e.key.toLowerCase() === 's') p.onMark(c);
            }}
          />
        );
      })}
    </div>
  );
}
