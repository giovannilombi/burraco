import { useEffect, useRef, useState } from 'preact/hooks';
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

/** [posizione orizzontale %, grandezza px, ritardo s, durata s, oscillazione px] */
const FLOATS = [
  [50, 120, 0, 4.2, 18], [20, 60, 0.25, 3.8, -26], [80, 66, 0.45, 4, 24], [35, 46, 0.8, 3.6, 20],
  [66, 50, 1, 3.7, -22], [10, 42, 1.25, 3.5, 18], [90, 44, 1.4, 3.5, -18],
];
export const FLOAT_MS = 5000;

/** Emoticon ricevuta: fluttua sopra tutto, finestre comprese. Con le animazioni ridotte resta ferma ma ben visibile. */
export function FloatingReaction({ i, from }: { i: number; from: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.showPopover?.(); }, []);
  return (
    <div class="floats" popover="manual" ref={ref} role="status" aria-label={`${from}: ${REACTIONS[i]}`}>
      {FLOATS.map(([x, size, delay, dur, sway], k) => (
        <span key={k} aria-hidden="true" style={{ left: `${x}%`, fontSize: size, animationDelay: `${delay}s`, animationDuration: `${dur}s`, '--sway': `${sway}px`, '--rest': `${20 + ((k * 37) % 55)}%` }}>
          {REACTIONS[i]}{k === 0 && <b>{from}</b>}
        </span>
      ))}
    </div>
  );
}
