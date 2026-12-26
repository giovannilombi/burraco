import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { REACTIONS, REACTIONS_PER_TURN } from '../shared/protocol';

export function ReactionPicker({ left, onPick }: { left: number; onPick: (i: number) => boolean }) {
  const [sent, setSent] = useState<number | null>(null);
  return (
    <div class="picker">
      <div class="faces">{REACTIONS.map((r, i) => <button key={r} type="button" disabled={!left} aria-label={`Manda ${r}`} onClick={() => { if (onPick(i)) setSent(i); }}>{r}</button>)}</div>
      <p class="dim">{sent !== null && `${REACTIONS[sent]} mandata. `}{left ? `Ancora ${left} su ${REACTIONS_PER_TURN} per questo turno` : 'Finite: ne riavrai tre al prossimo turno'}</p>
    </div>
  );
}

export const FLOAT_MS = 2600;

/** Emoticon ricevuta: sale una volta sola sul tavolo di chi l'ha mandata, senza mai coprire le tue carte. */
export function FloatingReaction({ i, from }: { i: number; from: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!, r = document.querySelector('.zone.theirs')?.getBoundingClientRect();
    if (r) Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    const h = r?.height ?? 200;
    el.style.setProperty('--h', `${h}px`);
    el.style.setProperty('--size', `${Math.round(Math.min(92, h * 0.6))}px`);
    // Nel livello più alto si vede anche sopra il riepilogo di fine mano.
    el.showPopover?.();
  }, []);
  return <div class="floats" popover="manual" ref={ref} role="status" aria-label={`${from}: ${REACTIONS[i]}`}><span aria-hidden="true">{REACTIONS[i]}</span></div>;
}
