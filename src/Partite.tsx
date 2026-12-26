import { useEffect, useRef, useState } from 'preact/hooks';
import { modeLabel, type Options } from '../shared/engine';
import { list } from '../shared/tavolo';
import type { RoomStatus } from '../shared/protocol';
import { addHistory, forgetGame, load, pastGames, savedGames, saveGame, store, token, type PastEntry, type SavedGame } from './prefs';
import { PushInvite } from './Notifiche';
import { buzz, sfx } from './sound';
import { Icon, Sheet } from './ui';

const n = (x: number) => x.toLocaleString('it-IT', { useGrouping: 'always' } as Intl.NumberFormatOptions);
const kind = (mode: string, secs?: number) => (secs ? `${mode}, ${secs} secondi` : mode);
export const typeLabel = (o: Options) => kind(modeLabel(o.mode), o.turnSecs);
const label = (s: RoomStatus) => s.table?.label ?? modeLabel(s.options.mode);
const path = (r: SavedGame) => `/${r.table ? 't' : 'p'}/${r.code}`;
/** Chi aspetta: a un tavolo da tre o da quattro possono essere più persone. */
const waiting = (r: Row) => list(r.s?.wait?.who ?? [r.rival!]);
const many = (r: Row) => (r.s?.wait?.who?.length ?? 1) > 1;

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
  rematch: ['Vuole la rivincita', 'Accetta e gioca', 'Rifiuta'], next: ['Vuole giocare la prossima mano', 'Entra e gioca', 'Non ora'],
  resume: ['Vuole riprendere la partita in pausa', 'Entra e riprendi', 'Non ora'], here: ['È al tavolo adesso', 'Entra e gioca', 'Nascondi'],
} as const;
const WHY_MANY = { rematch: 'Vogliono la rivincita', next: 'Vogliono giocare la prossima mano', resume: 'Vogliono riprendere la partita in pausa', here: 'Sono al tavolo adesso' } as const;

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
  const fetchAll = useRef(async () => {
    const games = savedGames();
    if (!games.length || document.hidden) return;
    const ask = async (url: string, some: SavedGame[]) => {
      if (!some.length) return {};
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, codes: some.map((g) => g.code) }) });
      return r.ok ? ((await r.json()) as Record<string, RoomStatus | null>) : null;
    };
    const [two, more] = await Promise.all([ask('/api/status', games.filter((g) => !g.table)), ask('/api/tavoli/status', games.filter((g) => g.table)).catch(() => null)]);
    if (!two) return;
    const all = { ...two, ...more };
    for (const g of games) {
      const s = all[g.code];
      if (s === null) forgetGame(g.code);
      if (!s) continue;
      const mode = label(s), secs = s.options.turnSecs;
      addHistory(s.past.map((p) => ({ ...p, id: `${g.code}-${p.at}`, rival: s.rival ?? 'Avversario', mode, secs })));
    }
    // Riscritte dalla meno recente, così l'elenco resta in ordine di attività.
    for (const g of [...savedGames()].sort((a, b) => a.at - b.at)) {
      const s = all[g.code];
      if (s) saveGame({ code: g.code, rival: s.rival, mode: label(s), secs: s.options.turnSecs, at: s.at, ...(g.table && { table: true }) });
    }
    setRows(savedGames().map((g) => ({ ...g, s: all[g.code] ?? undefined })));
  });
  useEffect(() => {
    const go = () => { tick((x) => x + 1); fetchAll.current().catch(() => { /* senza rete resta l'elenco salvato */ }); };
    go();
    const i = setInterval(go, 8000);
    document.addEventListener('visibilitychange', go);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', go); };
  }, []);
  return [rows, () => setRows(savedGames().map((g) => rows.find((r) => r.code === g.code) ?? g)), () => fetchAll.current()] as const;
}

function tableState(s: RoomStatus): string {
  const t = s.table!;
  if (s.status === 'waiting') return `Siete ${t.names.length + 1} su ${t.seats}. Invito creato ${stamp(s.created)}`;
  if (s.youReady) return s.status === 'over' ? 'Rivincita proposta' : 'Aspetti gli altri';
  if (s.refused) return s.status === 'over' ? 'Rivincita rifiutata' : 'Per ora qualcuno non può';
  if (s.paused) return t.missing.length ? `In pausa, ${t.missing.length > 1 ? 'mancano' : 'manca'} ${list(t.missing)}` : 'In pausa';
  if (s.status === 'playing') return s.yourTurn ? 'Tocca a te' : `Tocca a ${t.turn}`;
  if (s.status === 'handover') return 'Prossima mano';
  const last = s.past[s.past.length - 1];
  return !last ? 'Finita' : last.aborted ? 'Interrotta' : `Finita: ${last.table!.map(([x, p]) => `${x} ${n(p)}`).join(', ')}`;
}
function state(r: Row): string {
  const s = r.s;
  if (s?.table) return tableState(s);
  if (!r.rival) return s ? `Invito creato ${stamp(s.created)}` : 'Invito non ancora accettato';
  if (!s) return '';
  if (s.youReady) return s.status === 'over' ? 'Rivincita proposta' : `Aspetti ${r.rival}`;
  if (s.refused) return s.status === 'over' ? 'Rivincita rifiutata' : `Per ora ${r.rival} non può`;
  if (s.paused) return 'In pausa';
  if (s.status === 'playing') return s.yourTurn ? 'Tocca a te' : `Tocca a ${r.rival}`;
  if (s.status === 'handover') return 'Prossima mano';
  const last = s.past[s.past.length - 1];
  return last ? `Finita ${n(last.mine)} a ${n(last.theirs)}` : 'Finita';
}

export function useGames() {
  const [all, refresh, reload] = useStatuses();
  const [err, setErr] = useState('');
  // "È al tavolo" non è una richiesta: si nasconde solo qui, per mezz'ora.
  const hidden = load<Record<string, number>>('hidden', {});
  const rows = all.map((r) => (r.s?.wait?.kind === 'here' && hidden[r.code] > Date.now() ? { ...r, s: { ...r.s, wait: null } } : r));
  const answer = async (r: Row, action: 'withdraw' | 'decline') => {
    setErr('');
    if (action === 'decline' && r.s?.wait?.kind === 'here') {
      store('hidden', { ...Object.fromEntries(Object.entries(hidden).filter(([, t]) => t > Date.now())), [r.code]: Date.now() + 30 * 60_000 });
      return refresh();
    }
    try {
      const res = await fetch(r.table ? '/api/tavoli/answer' : '/api/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, code: r.code, action }) });
      if (!res.ok) throw new Error();
      await reload();
    } catch { setErr('Risposta non inviata. Controlla la connessione e riprova.'); }
  };
  const shown = pick(rows), calls = shown.filter((r) => r.s?.wait).sort((a, b) => b.s!.wait!.since - a.s!.wait!.since);
  const key = calls.map((r) => `${r.code}${r.s!.wait!.kind}`).join();
  const old = useRef('');
  useEffect(() => {
    // Solo quando arriva qualcuno di nuovo, non a ogni controllo.
    if (key.split(',').some((k) => k && !old.current.includes(k))) { sfx('turn'); buzz([40, 60, 40]); }
    old.current = key;
    document.title = calls.length ? `${waiting(calls[0])} ${many(calls[0]) ? 'ti aspettano' : 'ti aspetta'}! Burraco` : 'Burraco';
    return () => { document.title = 'Burraco'; };
  }, [key]);
  const remove = (r: Row) => {
    for (const x of savedGames()) if (x.code === r.code || (r.rival && group(x) === group(r))) forgetGame(x.code);
    refresh();
  };
  return { calls, rest: shown.filter((r) => !r.s?.wait), remove, answer, err };
}

type Answer = (r: Row, action: 'withdraw' | 'decline') => void;
/** Chi ti aspetta: in cima a tutto. Più richieste scorrono di lato: pallini sul telefono, frecce sul computer. */
export function Calls({ calls, answer, err, go }: { calls: Row[]; answer: Answer; err: string; go: (path: string) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ i: 0, prev: false, next: false });
  const step = () => { const c = strip.current!.children; return c.length > 1 ? (c[1] as HTMLElement).offsetLeft - (c[0] as HTMLElement).offsetLeft : 1; };
  const read = () => {
    const el = strip.current;
    if (!el) return;
    const v = { i: Math.round(el.scrollLeft / step()), prev: el.scrollLeft > 8, next: el.scrollLeft + el.clientWidth < el.scrollWidth - 8 };
    setAt((o) => (o.i === v.i && o.prev === v.prev && o.next === v.next ? o : v));
  };
  useEffect(() => {
    read();
    addEventListener('resize', read);
    return () => removeEventListener('resize', read);
  }, [calls.length]);
  const to = (i: number) => strip.current!.scrollTo({ left: i * step(), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const n = calls.length;
  return (
    <>
      {err && <p class="error" role="alert">{err}</p>}
      <p class="sr" role="status">{n > 0 && `Ti aspetta: ${calls.map(waiting).join(', ')}`}</p>
      {n > 0 && (
        <section class={`calls ${n > 1 ? 'many' : ''}`} aria-label="Chi ti aspetta" style={{ '--two': Math.min(n, 2), '--three': Math.min(n, 3) }}>
          <div class="strip" ref={strip} onScroll={read} tabIndex={n > 1 ? 0 : undefined}>
            {calls.map((r) => {
              const w = r.s!.wait!, when = ago(w.since);
              return (
                <article class="hot" key={r.code}>
                  <h2>{waiting(r)} {many(r) ? 'ti aspettano' : 'ti aspetta'}</h2>
                  <p>{many(r) ? WHY_MANY[w.kind] : WHY[w.kind][0]}{r.s!.yourTurn && ', tocca a te'}. {r.s!.table ? kind(r.s!.table.label, r.s!.options.turnSecs) : typeLabel(r.s!.options)}.</p>
                  <small>{w.kind === 'rematch' ? `Proposta ${when}` : cap(when)}</small>
                  <div class="row">
                    <button class="btn no" onClick={() => answer(r, 'decline')}>{WHY[w.kind][2]}</button>
                    <button class="btn yes" onClick={() => go(path(r))}>{WHY[w.kind][1]}</button>
                  </div>
                </article>
              );
            })}
          </div>
          {n > 1 && <div class="dots">{calls.map((r, i) => <button key={r.code} aria-label={`Vai a ${waiting(r)}, ${i + 1} di ${n}`} aria-current={i === at.i} onClick={() => to(i)}><i /></button>)}</div>}
          {at.prev && <button class="arrow prev" aria-label="Precedenti" onClick={() => to(at.i - 1)}><Icon n="back" /></button>}
          {at.next && <button class="arrow next" aria-label="Successive" onClick={() => to(at.i + 1)}><Icon n="back" /></button>}
        </section>
      )}
    </>
  );
}

export function GameList({ rest, remove, answer, go, any }: { rest: Row[]; answer: Answer; remove: (r: Row) => void; go: (path: string) => void; any: boolean }) {
  if (!any) return null;
  return (
    <section class="resume">
      {rest.length > 0 && <h2>Le tue partite</h2>}
      {rest.map((r) => (
        <div class="saved" key={r.code}>
          <button onClick={() => go(path(r))}><b>{r.rival ? `Con ${r.rival}` : r.table ? 'In attesa degli altri' : 'In attesa di un avversario'}</b>
            <span>{state(r) && <em class={r.s?.yourTurn ? 'you' : ''}>{state(r)}. </em>}{kind(r.mode, r.secs)}</span></button>
          {r.s?.youReady && <button class="undo" onClick={() => answer(r, 'withdraw')}>Annulla</button>}
          <button class="icon" aria-label={`Togli dall’elenco la partita ${r.rival ? `con ${r.rival}` : 'in attesa'}`} onClick={() => remove(r)}><Icon n="close" /></button>
        </div>
      ))}
      <PushInvite text="Ti avviso quando tocca a te o qualcuno ti aspetta, anche ad app chiusa?" />
    </section>
  );
}

export function History({ onClose }: { onClose: () => void }) {
  const all = pastGames(), count = (games: PastEntry[]) => {
    const rivals = new Map<string, { name: string; won: number; lost: number; even: number }>();
    for (const g of games) {
      const k = g.rival.toLowerCase(), r = rivals.get(k) ?? { name: g.rival, won: 0, lost: 0, even: 0 };
      if (g.won === null) r.even++; else if (g.won) r.won++; else r.lost++;
      rivals.set(k, r);
    }
    return [...rivals.values()];
  };
  const tally = (head: string, rows: ReturnType<typeof count>) => rows.length > 0 && (
    <table class="scores">
      <thead><tr><th>{head}</th><th>Vinte</th><th>Perse</th>{rows.some((r) => r.even) && <th>Pari</th>}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.won}</td><td>{r.lost}</td>{rows.some((x) => x.even) && <td>{r.even}</td>}</tr>)}</tbody>
    </table>
  );
  return (
    <Sheet title="Storico" onClose={onClose}>
      {!all.length && <p>Qui trovi le partite concluse. La prima comparirà appena ne finisci una.</p>}
      {tally('Avversario', count(all.filter((g) => !g.table)))}
      {tally('Al tavolo con', count(all.filter((g) => g.table && !g.aborted)))}
      <ul class="past">
        {all.map((g) => (
          <li key={g.id}>
            <div><b>{g.aborted ? 'Interrotta con' : g.won === null ? 'Pareggio con' : g.won ? 'Vinta con' : 'Persa con'} {g.rival}</b><span>{kind(g.mode, g.secs)}{g.resigned && ', per abbandono'}{g.table && `. ${g.table.map(([x, p]) => `${x} ${n(p)}`).join(', ')}`}</span><small>{cap(stamp(g.at))}</small></div>
            {!g.table && <strong>{n(g.mine)} a {n(g.theirs)}</strong>}
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
