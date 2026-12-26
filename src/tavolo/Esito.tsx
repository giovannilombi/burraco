import { BONUS } from '../../shared/engine';
import { isDraw, list, type SideResult, type TableMsg, type TableView } from '../../shared/tavolo';
import { Ready } from '../Pause';
import { ReactionPicker } from '../Reactions';
import { GRADE_LABEL } from '../Table';
import { Sheet } from '../ui';
import { Missing } from './Pausa';

/** Come chiamare una squadra vista da te: "Tu", "Tu e Anna", "Marco". */
export const teamName = (view: TableView, seats: number[]) =>
  list([...seats].sort((a, b) => Number(b === view.you) - Number(a === view.you)).map((i) => (i === view.you ? 'Tu' : view.names[i]!)));
/** Le squadre che hanno un punteggio in comune: la tua per prima. In tre ognuno ha il suo. */
export function scoring(view: TableView): number[][] {
  const n = view.names.length, me = view.you;
  return view.options.kind === 'pairs' ? [[me, (me + 2) % n], [(me + 1) % n, (me + 3) % n]] : Array.from({ length: n }, (_, i) => [(me + i) % n]);
}

export function ScoreHistory({ view }: { view: TableView }) {
  if (!view.history.length) return null;
  const cols = scoring(view);
  return (
    <table class="scores">
      <thead><tr><th>Mano</th>{cols.map((c) => <th key={c[0]}>{teamName(view, c)}</th>)}</tr></thead>
      <tbody>{view.history.map((r, i) => <tr key={i}><td>{i + 1}</td>{cols.map((c) => <td key={c[0]}>{r.sides.find((s) => s.seats.includes(c[0]))!.each}</td>)}</tr>)}</tbody>
      <tfoot><tr><th>Totale</th>{cols.map((c) => <td key={c[0]}>{view.scores[c[0]]}</td>)}</tr></tfoot>
    </table>
  );
}

export function Result({ view, at, send, onReact, onPeek, onExit }: { view: TableView; at: number; send: (m: TableMsg) => boolean; onReact: (i: number) => boolean; onPeek: () => void; onExit: () => void }) {
  const you = view.you, name = (i: number) => view.names[i]!, over = view.status === 'over', n = view.names.length;
  const last = view.aborted ? undefined : view.history[view.history.length - 1];
  const won = view.winners.includes(you), draw = isDraw(view.winners, n), pairs = view.options.kind === 'pairs';
  const title = over
    ? view.aborted ? 'Partita interrotta' : draw ? (n === 4 || view.winners.length === n ? 'Pareggio' : `Pareggio tra ${teamName(view, view.winners).toLowerCase().startsWith('tu') ? `te e ${list(view.winners.filter((i) => i !== you).map(name))}` : list(view.winners.map(name))}`)
      : won ? (pairs ? 'Avete vinto!' : 'Hai vinto!') : `${view.winners.length > 1 ? 'Hanno' : 'Ha'} vinto ${list(view.winners.map(name))}`
    : last?.closer === you ? 'Hai chiuso!' : last && last.closer !== null ? `Ha chiuso ${name(last.closer)}` : 'Tallone finito';
  const sides = last ? [...last.sides].sort((a, b) => Number(b.seats.includes(you)) - Number(a.seats.includes(you)) || (a.seats[0] - you + n) % n - (b.seats[0] - you + n) % n) : [];
  // Nell'alleanza la colonna della coppia non è quella dei totali: ognuno ha i suoi.
  const split = sides.length === 2 && !pairs, cols = scoring(view);
  const rows: [string, (r: SideResult) => string | number | null][] = [
    ['Carte a terra', (r) => r.cards],
    ...(['puro', 'semipuro', 'sporco'] as const).map((g): [string, (r: SideResult) => string | number | null] =>
      [`Burraco ${GRADE_LABEL[g].toLowerCase()}`, (r) => (r[g] ? `${r[g] > 1 ? `${r[g]} × ` : ''}${BONUS[g]}` : null)]),
    ['Chiusura', (r) => r.close || null],
    ['Pozzetto non preso', (r) => r.pozzetto || null],
    ['Carte in mano', (r) => r.left || null],
  ];
  const ready = view.ready, others = view.names.flatMap((_, i) => (i === you ? [] : [i])), go = others.filter((i) => ready[i]), left = others.filter((i) => !ready[i]);
  const call = go.length > 0 && !ready[you], who = list(go.map(name)), many = go.length > 1;
  const totals = <tr><th>Totale</th>{cols.map((c) => <td key={c[0]}>{view.scores[c[0]]}</td>)}</tr>;
  return (
    <Sheet title={title} cls="result">
      {view.aborted && <p>L’avete chiusa di comune accordo. Resta nello storico, senza vincitore.</p>}
      <table class={`scores ${cols.length > 2 && !split ? 'three' : ''}`}>
        {(last || !split) && <thead><tr><th />{(last ? sides.map((s) => s.seats) : cols).map((s) => <th key={s[0]}>{teamName(view, s)}</th>)}</tr></thead>}
        {last && (
          <tbody>
            {rows.map(([l, f]) => {
              const v = sides.map(f);
              return v.every((x) => x === null) ? null : <tr key={l}><td>{l}</td>{v.map((x, i) => <td key={i}>{x ?? '–'}</td>)}</tr>;
            })}
            <tr class="sum"><td>Questa mano</td>{sides.map((s, i) => <td key={i}>{s.total}</td>)}</tr>
            {split && <tr class="half"><td>A testa</td>{sides.map((s, i) => <td key={i}>{s.each}</td>)}</tr>}
          </tbody>
        )}
        {!split && <tfoot>{totals}</tfoot>}
      </table>
      {split && <table class="scores three totals"><thead><tr><th />{cols.map((c) => <th key={c[0]}>{teamName(view, c)}</th>)}</tr></thead><tfoot>{totals}</tfoot></table>}
      {!over && <p class="dim">{split && 'Chi è in coppia segna la metà, arrotondata per eccesso. '}{view.options.mode.type === 'hands' ? `Mano ${view.history.length} di ${view.options.mode.count}.` : view.options.mode.type === 'points' ? `Si arriva a ${view.options.mode.target}.` : ''}</p>}
      <Ready names={['Tu', ...others.map(name)]} ready={[ready[you], ...others.map((i) => ready[i])]} call={call}>
        {call
          ? over ? `${who} ${many ? 'vogliono' : 'vuole'} la rivincita` : `${who} ${many ? 'ti aspettano' : 'ti aspetta'} per la prossima mano`
          : ready[you] ? `Fatto. ${left.length > 1 ? 'Mancano' : 'Manca'} ancora ${list(left.map(name))}`
            : view.refused !== null && view.refused !== you ? (over ? `${name(view.refused)} per ora non vuole la rivincita. Puoi riproporla quando vuoi` : `${name(view.refused)} per ora non può. Puoi riprovare quando vuoi`)
              : over ? 'La rivincita parte quando la volete tutti, con gli stessi posti' : 'Si riparte quando confermate tutti'}
      </Ready>
      <button class="btn main" disabled={ready[you]} onClick={() => send({ t: over ? 'rematch' : 'next' })}>
        {ready[you] ? 'Aspetto gli altri…' : over ? (call ? 'Accetta la rivincita' : 'Rivincita') : 'Prossima mano'}
      </button>
      {ready[you] && <button class="btn" onClick={() => send({ t: 'withdraw' })}>{over ? 'Annulla la proposta' : 'Annulla'}</button>}
      {call && <button class="btn" onClick={() => send({ t: 'decline' })}>{over ? 'Rifiuta' : 'Non ora'}</button>}
      {!over && <Missing view={view} at={at} send={send} />}
      <ReactionPicker left={view.reactLeft} onPick={onReact} />
      <div class="row">
        <button class="btn" onClick={onPeek}>Vedi il tavolo</button>
        <button class="btn" onClick={onExit}>Torna alla home</button>
      </div>
    </Sheet>
  );
}
