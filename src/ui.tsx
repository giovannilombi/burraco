import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { cardName, isJolly, isWild, rank, RANKS, suit, type Card } from '../shared/cards';

const SUITS = [
  'M12 2C9 7 3 10 3 15a4.6 4.6 0 0 0 7.6 3.5C10.400 20.500 9.500 21.500 8 22h8c-1.500-.5-2.400-1.500-2.600-3.500A4.600 4.600 0 0 0 21 15c0-5-6-8-9-13z',
  'M12 21.500C7 17 2.500 13.300 2.500 8.400A5 5 0 0 1 12 6a5 5 0 0 1 9.500 2.400c0 4.900-4.500 8.600-9.500 13.100z',
  'M12 2a4.600 4.600 0 0 0-4.100 6.700 4.700 4.700 0 1 0 2.900 8c-.2 2.500-1.100 4.500-2.800 5.300h8c-1.700-.8-2.600-2.800-2.800-5.300a4.700 4.700 0 1 0 2.900-8A4.600 4.600 0 0 0 12 2z',
  'M12 1.500 20.500 12 12 22.500 3.500 12z',
];
export const Suit = ({ s }: { s: number }) => (
  <svg class={`suit s${s}`} viewBox="0 0 24 24" aria-hidden="true"><path d={SUITS[s]} /></svg>
);
const Star = () => (
  <svg class="suit star" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 1.500 3.100 7 7.400.7-5.600 5 1.700 7.500L12 17.800l-6.600 3.900 1.700-7.500-5.600-5 7.400-.7z" /></svg>
);

export function CardFace({ c, cls = '', ...rest }: { c: Card; cls?: string; [k: string]: any }) {
  const j = isJolly(c);
  return (
    <div class={`card s${suit(c)} ${isWild(c) ? 'wild' : ''} ${j ? 'jolly' : ''} ${cls}`} data-c={c} aria-label={cardName(c)} {...rest}>
      <span class="ix">{j ? <Star /> : <b>{RANKS[rank(c)]}</b>}{j ? <b class="jl">Jolly</b> : <Suit s={suit(c)} />}</span>
      <span class="pip">{j ? <Star /> : <Suit s={suit(c)} />}</span>
    </div>
  );
}
export const CardBack = ({ cls = '', style }: { cls?: string; style?: any }) => <div class={`card back ${cls}`} style={style} />;

export function useSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, set] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const read = () => set((p) => (p.w === el.clientWidth && p.h === el.clientHeight ? p : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, size];
}

export function Sheet({ title, onClose, children, cls = '' }: { title: string; onClose?: () => void; children: ComponentChildren; cls?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref} class={`sheet ${cls}`} aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose?.(); }}
      onClick={(e) => { if (e.target === ref.current) onClose?.(); }}
    >
      <div class="sheet-in">
        <header>
          <h2>{title}</h2>
          {onClose && <button class="icon" aria-label="Chiudi" onClick={onClose}><Icon n="close" /></button>}
        </header>
        {children}
      </div>
    </dialog>
  );
}

const ICONS = {
  close: 'M6 6l12 12M18 6 6 18',
  menu: 'M4 7h16M4 12h16M4 17h16',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.500 14.500c1.800 2.300 5.200 2.300 7 0M9 9.500v.01M15 9.500v.01',
  share: 'M12 15V4M8 7.500 12 3.500l4 4M5 12v7h14v-7',
  copy: 'M9 9h10v11H9zM15 9V4H5v11h4',
  back: 'M15 5l-7 7 7 7',
  eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 14.800a2.800 2.800 0 1 0 0-5.600 2.800 2.800 0 0 0 0 5.600z',
  install: 'M12 4v10M8 10.500l4 4 4-4M5 19h14',
};
export const Icon = ({ n }: { n: keyof typeof ICONS }) => (
  <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[n]} /></svg>
);

export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, ComponentChildren][]; onChange: (v: T) => void; label: string }) {
  return (
    <div class="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button type="button" key={v} role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}
export const Toggle = ({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: ComponentChildren }) => (
  <label class="toggle"><span>{children}</span><input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.currentTarget.checked)} /></label>
);
