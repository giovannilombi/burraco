import { useEffect, useRef, useState } from 'preact/hooks';
import { modeLabel, type Options } from '../shared/engine';
import type { RoomStatus } from '../shared/protocol';
import { addHistory, forgetGame, pastGames, savedGames, saveGame, token, type SavedGame } from './prefs';
import { PushInvite } from './Notifiche';
import { buzz, sfx } from './sound';
import { Icon, Sheet } from './ui';

const n = (x: number) => x.toLocaleString('it-IT', { useGrouping: 'always' } as Intl.NumberFormatOptions);
const kind = (mode: string, secs?: number) => (secs ? `${mode}, ${secs} secondi` : mode);
export const typeLabel = (o: Options) => kind(modeLabel(o.mode), o.turnSecs);

const time = (t: number) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
export function stamp(t: number) {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return `oggi alle ${time(t)}`;
  return `${d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })} alle ${time(t)}`;
}
/** Minuti fino a un'ora, poi data e ora. */
export function ago(t: number, now = Date.now()) {
  const m = Math.floor((now - t) / 60_000);
  return m < 1 ? 'adesso' : m === 1 ? 'un minuto fa' : m < 60 ? `${m} minuti fa` : stamp(t);
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

const WHY = {
  rematch: ['Vuole la rivincita', 'Accetta e gioca'], next: ['Vuole giocare la prossima mano', 'Entra e gioca'],
  resume: ['Vuole riprendere la partita in pausa', 'Entra e riprendi'], here: ['È al tavolo adesso', 'Entra e gioca'],
} as const;

type Row = SavedGame & { s?: RoomStatus };
/** Per ogni avversario una sola partita per tipo (punti e tempo): prima chi ti aspetta, poi quelle in corso, poi l'ultima finita. */
export function pick(rows: Row[]): Row[] {
  const score = (r: Row) => (r.s?.wait ? 2 : r.s && r.s.status !== 'over' ? 1 : 0);
  const best = new Map<string, Row>();
  for (const r of rows) {
    const k = r.rival ? group(r) : r.code, b = best.get(k);
    if (!b || score(r) > score(b) || (score(r) === score(b) && r.at > b.at)) best.set(k, r);
  }
  return [...best.values()].sort((a, b) => Number(!!b.s?.yourTurn) - Number(!!a.s?.yourTurn) || b.at - a.at);
}
const group = (g: SavedGame) => `${g.rival?.toLowerCase()}|${g.mode}|${g.secs ?? 0}`;

function useStatuses() {
  const [rows, setRows] = useState<Row[]>(savedGames);
  const [, tick] = useState(0);
  const load = useRef(async () => {
    const games = savedGames();
    if (!games.length || document.hidden) return;
    const r = await fetch('/api/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, codes: games.map((g) => g.code) }) });
    if (!r.ok) return;
    const all = (await r.json()) as Record<string, RoomStatus | null>;
    for (const g of games) {
      const s = all[g.code];
      if (s === null) forgetGame(g.code);
      if (!s) continue;
      const mode = modeLabel(s.options.mode), secs = s.options.turnSecs;
      addHistory(s.past.map((p) => ({ ...p, id: `${g.code}-${p.at}`, rival: s.rival ?? 'Avversario', mode, secs })));
    }
    // Riscritte dalla meno recente, così l'elenco resta in ordine di attività.
    for (const g of [...savedGames()].sort((a, b) => a.at - b.at)) {
      const s = all[g.code];
      if (s) saveGame({ code: g.code, rival: s.rival, mode: modeLabel(s.options.mode), secs: s.options.turnSecs, at: s.at });
    }
    setRows(savedGames().map((g) => ({ ...g, s: all[g.code] ?? undefined })));
  });
  useEffect(() => {
    const go = () => { tick((x) => x + 1); load.current().catch(() => { /* senza rete resta l'elenco salvato */ }); };
    go();
    const i = setInterval(go, 8000);
    document.addEventListener('visibilitychange', go);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', go); };
  }, []);
  return [rows, () => setRows(savedGames().map((g) => rows.find((r) => r.code === g.code) ?? g))] as const;
}

function state(r: Row): string {
  const s = r.s;
  if (!r.rival) return s ? `Invito creato ${stamp(s.created)}` : 'Invito non ancora accettato';
  if (!s) return '';
  if (s.youReady) return s.status === 'over' ? 'Rivincita proposta' : `Aspetti ${r.rival}`;
  if (s.paused) return 'In pausa';
  if (s.status === 'playing') return s.yourTurn ? 'Tocca a te' : `Tocca a ${r.rival}`;
  if (s.status === 'handover') return 'Prossima mano';
  const last = s.past[s.past.length - 1];
  return last ? `Finita ${n(last.mine)} a ${n(last.theirs)}` : 'Finita';
}

export function useGames() {
  const [rows, refresh] = useStatuses();
  const shown = pick(rows), calls = shown.filter((r) => r.s?.wait).sort((a, b) => b.s!.wait!.since - a.s!.wait!.since);
  const key = calls.map((r) => `${r.code}${r.s!.wait!.kind}`).join();
  const old = useRef('');
  useEffect(() => {
    // Solo quando arriva qualcuno di nuovo, non a ogni controllo.
    if (key.split(',').some((k) => k && !old.current.includes(k))) { sfx('turn'); buzz([40, 60, 40]); }
    old.current = key;
    document.title = calls.length ? `${calls[0].rival} ti aspetta! Burraco` : 'Burraco';
    return () => { document.title = 'Burraco'; };
  }, [key]);
  const remove = (r: Row) => {
    for (const x of savedGames()) if (x.code === r.code || (r.rival && group(x) === group(r))) forgetGame(x.code);
    refresh();
  };
  return { calls, rest: shown.filter((r) => !r.s?.wait), remove };
}

/** Chi ti aspetta: in cima a tutto. */
export const Calls = ({ calls, go }: { calls: Row[]; go: (path: string) => void }) => (
  <>
    {calls.map((r) => {
      const w = r.s!.wait!, when = ago(w.since);
      return (
        <section class="hot" key={r.code} role="status">
          <h2>{r.rival} ti aspetta</h2>
          <p>{WHY[w.kind][0]}{r.s!.yourTurn && ', tocca a te'}. {typeLabel(r.s!.options)}.</p>
          <small>{w.kind === 'rematch' ? `Proposta ${when}` : cap(when)}</small>
          <button class="btn xl" onClick={() => go(`/p/${r.code}`)}>{WHY[w.kind][1]}</button>
        </section>
      );
    })}
  </>
);

export function GameList({ rest, remove, go, any }: { rest: Row[]; remove: (r: Row) => void; go: (path: string) => void; any: boolean }) {
  if (!any) return null;
  return (
    <section class="resume">
      {rest.length > 0 && <h2>Le tue partite</h2>}
      {rest.map((r) => (
        <div class="saved" key={r.code}>
          <button onClick={() => go(`/p/${r.code}`)}><b>{r.rival ? `Con ${r.rival}` : 'In attesa di un avversario'}</b>
            <span>{state(r) && <em class={r.s?.yourTurn ? 'you' : ''}>{state(r)}. </em>}{kind(r.mode, r.secs)}</span></button>
          <button class="icon" aria-label={`Togli dall’elenco la partita ${r.rival ? `con ${r.rival}` : 'in attesa'}`} onClick={() => remove(r)}><Icon n="close" /></button>
        </div>
      ))}
      <PushInvite text="Ti avviso quando tocca a te o qualcuno ti aspetta, anche ad app chiusa?" />
    </section>
  );
}

export function History({ onClose }: { onClose: () => void }) {
  const all = pastGames(), rivals = new Map<string, { name: string; won: number; lost: number; even: number }>();
  for (const g of all) {
    const k = g.rival.toLowerCase(), r = rivals.get(k) ?? { name: g.rival, won: 0, lost: 0, even: 0 };
    if (g.won === null) r.even++; else if (g.won) r.won++; else r.lost++;
    rivals.set(k, r);
  }
  return (
    <Sheet title="Storico" onClose={onClose}>
      {!all.length && <p>Qui trovi le partite concluse. La prima comparirà appena ne finisci una.</p>}
      {rivals.size > 0 && (
        <table class="scores">
          <thead><tr><th>Avversario</th><th>Vinte</th><th>Perse</th>{[...rivals.values()].some((r) => r.even) && <th>Pari</th>}</tr></thead>
          <tbody>{[...rivals.values()].map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.won}</td><td>{r.lost}</td>{[...rivals.values()].some((x) => x.even) && <td>{r.even}</td>}</tr>)}</tbody>
        </table>
      )}
      <ul class="past">
        {all.map((g) => (
          <li key={g.id}>
            <div><b>{g.won === null ? 'Pareggio con' : g.won ? 'Vinta con' : 'Persa con'} {g.rival}</b><span>{kind(g.mode, g.secs)}{g.resigned && ', per abbandono'}</span><small>{cap(stamp(g.at))}</small></div>
            <strong>{n(g.mine)} a {n(g.theirs)}</strong>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
