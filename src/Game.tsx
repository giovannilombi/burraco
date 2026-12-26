import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { cardName, isWild, rank, RANKS, suit, type Card } from '../shared/cards';
import { arrange, BONUS, discardProblem, extend, finishProblem, modeLabel, other, tablePoints, type Meld, type Move, type Seat, type SeatResult, type View } from '../shared/engine';
import { EXTRA_SECS, REACTIONS, type ClientMsg } from '../shared/protocol';
import { fly } from './fly';
import { Hand } from './Hand';
import { load, store } from './prefs';
import { DeviceLink } from './DeviceLink';
import { Ready } from './Pause';
import { FLOAT_MS, FloatingReaction, ReactionPicker } from './Reactions';
import { Rules, SettingsForm } from './Settings';
import { byColor, byScale } from './sort';
import { buzz, sfx } from './sound';
import { Center, GRADE_LABEL, Zone } from './Table';
import { CardFace, Icon, Sheet, Suit } from './ui';

type Sort = 'libero' | 'colore' | 'scala';

export interface Props {
  view: View; at: number; epoch: number; lost: boolean;
  error: { msg: string; n: number } | null; send: (m: ClientMsg) => boolean; onExit: () => void;
  device: { url: string | null; linked: number }; onDevice: () => void;
}

function useCountdown(view: View, at: number) {
  const [, tick] = useState(0);
  const t = view.timer;
  useEffect(() => {
    if (!t) return;
    const i = setInterval(() => tick((n) => n + 1), 200);
    return () => clearInterval(i);
  }, [!!t]);
  if (!t) return null;
  const left = Math.min(t.total, Math.max(0, t.left - (performance.now() - at)));
  return { stage: t.stage, secs: Math.ceil(left / 1000), frac: left / t.total };
}

export function Game({ view, at, epoch, lost, error, send, onExit, device, onDevice }: Props) {
  const h = view.hand!;
  const you = view.you, opp = other(you);
  const rival = view.names[opp] ?? 'Avversario';
  const slot = `room.${view.code}`;
  const saved = useMemo(() => load(slot, { order: [] as Card[], marked: [] as Card[], sort: 'colore' as Sort, sep: false }), [slot]);
  const [order, setOrder] = useState<Card[]>(saved.order);
  const [sort, setSort] = useState<Sort>(saved.sort);
  const [sep, setSep] = useState<boolean>(saved.sep);
  const [marked, setMarked] = useState<Set<Card>>(new Set(saved.marked));
  const [selected, setSelected] = useState<Set<Card>>(new Set());
  const [hover, setHover] = useState<{ t: string | null; cards: Card[] }>({ t: null, cards: [] });
  const [toast, setToast] = useState<{ msg: string; kind: string; n: number } | null>(null);
  const [panel, setPanel] = useState<'menu' | 'pile' | 'rules' | 'resign' | 'react' | 'device' | null>(null);
  const [peek, setPeek] = useState(false);
  // L'ultima mossa resta visibile un attimo prima del riepilogo.
  const [settled, setSettled] = useState(view.status !== 'playing');
  useEffect(() => {
    if (view.status === 'playing') return setSettled(false);
    const t = setTimeout(() => setSettled(true), 1100);
    return () => clearTimeout(t);
  }, [view.status === 'playing']);

  // Ordine effettivo: quello scelto dal giocatore, riconciliato con le carte reali.
  const cards = useMemo(() => {
    const inHand = new Set(h.mine);
    const kept = order.filter((c) => inHand.has(c));
    const seen = new Set(kept);
    const out = [...kept, ...h.mine.filter((c) => !seen.has(c))];
    const arrangeBy = (cs: Card[]) => (sort === 'colore' ? byColor(cs) : sort === 'scala' ? byScale(cs) : cs);
    if (!sep) return arrangeBy(out);
    return [...arrangeBy(out.filter((c) => !isWild(c))), ...arrangeBy(out.filter(isWild))];
  }, [h.mine, order, sort, sep]);
  const mineKey = h.mine.join();
  useEffect(() => {
    const has = (c: Card) => h.mine.includes(c);
    setSelected((s) => new Set([...s].filter(has)));
    setMarked((s) => new Set([...s].filter(has)));
  }, [mineKey]);
  useEffect(() => store(slot, { order: cards, marked: [...marked], sort, sep }), [cards, marked, sort, sep]);

  const playing = view.status === 'playing';
  const myTurn = playing && h.turn === you;
  const time = useCountdown(view, at);
  const frozen = time?.stage === 'alert';
  const canDraw = myTurn && h.phase === 'draw' && !frozen;
  const canPlay = myTurn && h.phase === 'play' && !frozen;
  const melds = h.melds[you];

  const say = useCallback((msg: string, kind = 'info') => setToast((t) => ({ msg, kind, n: (t?.n ?? 0) + 1 })), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === 'err' ? 3200 : 2400);
    return () => clearTimeout(t);
  }, [toast?.n]);
  useEffect(() => { if (error) { say(error.msg, 'err'); buzz(60); } }, [error?.n]);

  useEffect(() => {
    if (!device.linked) return;
    setPanel((p) => (p === 'device' ? null : p));
    say('Nuovo dispositivo collegato: puoi giocare da lì');
  }, [device.linked]);

  // Emoticon dell'avversario: arrivano con lo stato, quindi anche dopo essere rientrati nell'app.
  const [reaction, setReaction] = useState<{ n: number; i: number } | null>(null);
  useEffect(() => {
    const r = view.react, k = `react.${view.code}`;
    if (!r || r.n === load(k, 0)) return;
    store(k, r.n);
    if (r.age > 120_000) return;
    setReaction({ n: r.n, i: r.i });
    sfx('react');
    buzz([40, 60, 40]);
  }, [view.react?.n]);
  useEffect(() => {
    if (!reaction) return;
    const t = setTimeout(() => setReaction(null), FLOAT_MS);
    return () => clearTimeout(t);
  }, [reaction?.n]);
  const react = (i: number) => {
    if (send({ t: 'react', i })) {
      // Mandata: la barra si toglie da sola.
      setPanel((p) => (p === 'react' ? null : p));
      say(`${REACTIONS[i]} mandata`);
      return true;
    }
    say('Connessione assente: sto riprovando', 'err');
    return false;
  };

  // Reazioni agli eventi di gioco: animazioni, suoni, messaggi.
  const lastEv = useRef(view.ev?.n ?? 0);
  useLayoutEffect(() => {
    const ev = view.ev;
    if (!ev || ev.n === lastEv.current) return;
    lastEv.current = ev.n;
    fly(ev, you);
    const mine = ev.seat === you;
    if (ev.type === 'deal') {
      setPeek(false);
      setMarked(new Set());
      setSelected(new Set());
      sfx('deal');
      say(mine ? 'Cominci tu' : `Comincia ${rival}`);
      return;
    }
    if (ev.type === 'resign') return;
    if (ev.burraco) {
      sfx('burraco');
      buzz([30, 40, 30]);
      say(`Burraco ${ev.burraco}${mine ? '!' : ` di ${rival}`}  +${BONUS[ev.burraco]}`, ev.burraco);
    } else if (ev.pozzetto) {
      sfx('pozzetto');
      buzz(40);
      say(mine ? 'Hai preso il pozzetto' : `${rival} ha preso il pozzetto`);
    } else {
      sfx(ev.type === 'add' ? 'meld' : ev.type === 'back' ? 'draw' : ev.type);
      if (!mine && ev.type === 'back') say(`${rival} ha ripreso ${ev.cards.length === 1 ? 'una carta' : `${ev.cards.length} carte`}`);
      // Il suggerimento compare solo le prime volte.
      const tips = load('tipBack', 0);
      if (mine && !ev.auto && tips < 3 && (ev.type === 'meld' || ev.type === 'add')) {
        store('tipBack', tips + 1);
        say('Per riprendere una carta appena calata, toccala');
      }
      if (!mine && ev.type === 'take') say(`${rival} ha raccolto ${ev.cards.length === 1 ? 'una carta' : `${ev.cards.length} carte`}`);
      if (mine && ev.auto && ev.type === 'discard') say(`Tempo scaduto: scartato ${cardName(ev.cards[0])}`, 'err');
    }
  }, [view]);
  useEffect(() => {
    document.title = myTurn ? 'Tocca a te! Burraco' : 'Burraco';
    if (!myTurn) return;
    const t = setTimeout(() => { sfx('turn'); buzz(35); }, 350);
    return () => clearTimeout(t);
  }, [myTurn]);
  useEffect(() => () => { document.title = 'Burraco'; }, []);
  useEffect(() => {
    if (myTurn && time && time.stage !== 'alert' && time.secs <= 10 && time.secs > 0) sfx('tick');
  }, [time?.secs]);
  useEffect(() => { if (myTurn && frozen) { sfx('alarm'); buzz([120, 80, 120]); setPanel(null); } }, [frozen]);
  useEffect(() => {
    if (view.status === 'over') sfx(view.winner === you ? 'win' : 'lose');
    if (view.status !== 'playing') setPanel(null);
  }, [view.status]);

  const move = (m: Move) => {
    if (!send({ t: 'move', move: m })) { say('Connessione assente: sto riprovando', 'err'); return false; }
    return true;
  };
  const check = (rest: Card[], next: Meld[]) => {
    const p = finishProblem(rest, next, h.took[you], h.forbidden);
    if (p) { say(p, 'err'); buzz(60); }
    return !p;
  };
  const without = (cs: Card[]) => h.mine.filter((c) => !cs.includes(c));
  const doMeld = (cs: Card[]) => {
    if (!canPlay) { say(myTurn ? 'Prima pesca o raccogli gli scarti' : `Tocca a ${rival}`, 'err'); return false; }
    const s = arrange(cs);
    if (!s) { say(cs.length < 3 ? 'Servono almeno tre carte' : 'Queste carte non formano una combinazione valida', 'err'); return false; }
    return check(without(cs), [...melds, { ...s, id: -1 }]) && move({ t: 'meld', cards: cs });
  };
  const doAdd = (id: number, cs: Card[]) => {
    if (!cs.length) return false;
    if (!canPlay) { say(myTurn ? 'Prima pesca o raccogli gli scarti' : `Tocca a ${rival}`, 'err'); return false; }
    const m = melds.find((x) => x.id === id), x = m && extend(m, cs);
    if (!x) { say('Queste carte non si possono attaccare qui', 'err'); return false; }
    return check(without(cs), melds.map((o) => (o.id === id ? x : o))) && move({ t: 'add', meld: id, cards: cs });
  };
  const doDiscard = (c: Card) => {
    if (!canPlay) { say(myTurn ? 'Prima pesca o raccogli gli scarti' : `Tocca a ${rival}`, 'err'); return false; }
    const p = discardProblem(c, h.mine, melds, h.took[you], h.forbidden);
    if (p) { say(p, 'err'); return false; }
    return move({ t: 'discard', card: c });
  };

  const laid = useMemo(() => new Set(h.laid), [h.laid]);
  const sel = cards.filter((c) => selected.has(c));
  const active = hover.cards.length ? hover.cards : sel;
  const canMeld = canPlay && active.length >= 3 && !!arrange(active);
  const hot = new Set(canPlay && active.length ? melds.filter((m) => extend(m, active)).map((m) => m.id) : []);
  const toDiscard = sel.length === 1 ? sel[0] : sel.length === 0 && marked.size ? cards.find((c) => marked.has(c)) : undefined;

  const onPile = () => {
    if (canDraw && h.pile.length) return void move({ t: 'take' });
    if (canPlay && sel.length === 1) return void doDiscard(sel[0]);
    if (h.pile.length) setPanel('pile');
  };
  // Richiesta di pausa: chi l'ha fatta deve sapere se è stata rifiutata.
  const asking = view.ask?.by === you, asked = view.ask?.by === opp;
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !asking && playing) say(`${rival} preferisce continuare`);
    wasAsking.current = asking;
  }, [asking]);
  useEffect(() => { if (asked) { sfx('turn'); buzz([40, 60, 40]); } }, [asked]);
  const pause = () => {
    if (asking) wasAsking.current = false;
    if (!send({ t: asking ? 'pause-cancel' : 'pause' })) say('Connessione assente: sto riprovando', 'err');
    else if (!asking && !view.freePause) say(`Pausa chiesta a ${rival}`);
    setPanel(null);
  };
  // Aperto quando le emoticon sono finite, il pannello si chiude da solo.
  useEffect(() => {
    if (panel !== 'react' || view.reactLeft) return;
    const t = setTimeout(() => setPanel((p) => (p === 'react' ? null : p)), 1800);
    return () => clearTimeout(t);
  }, [panel, view.reactLeft]);
  // L'altro ha premuto "Prossima mano" (o "Rivincita") e sta aspettando.
  const rivalWaits = !playing && view.ready[opp] && !view.ready[you];
  useEffect(() => {
    if (!rivalWaits) return;
    sfx('turn');
    buzz([40, 60, 40]);
    document.title = `${rival} ti aspetta! Burraco`;
    if (peek) say(`${rival} ti aspetta`);
    return () => { document.title = 'Burraco'; };
  }, [rivalWaits]);
  const setSorting = (s: Sort) => { setOrder(cards); setSort(s === sort ? 'libero' : s); };

  const seatBar = (s: Seat) => {
    const isYou = s === you, turn = playing && h.turn === s;
    const ground = tablePoints(h.melds[s]);
    return (
      <div class={`bar ${isYou ? 'me' : 'opp'} ${turn ? 'turn' : ''}`}>
        {turn && time && <span class={`clock-line ${time.stage !== 'turn' || time.secs <= 10 ? 'low' : ''}`} style={{ transform: `scaleX(${time.frac})` }} />}
        <div class="who">
          <span class="name">{!isYou && <i class={`dot ${view.online[s] ? 'on' : ''}`} title={view.online[s] ? 'Collegato' : 'Non collegato'} />}{view.names[s]}</span>
          <span class="pts"><b>{view.scores[s]}</b>{playing && ground > 0 && <span title="Punti a terra in questa mano">+{ground}</span>}</span>
        </div>
        {!isYou && (
          <span class="count" aria-label={`${h.theirs} carte in mano`}><i class="mini" /><i class="mini" /><b>{h.theirs}</b></span>
        )}
        {turn && time && <span class={`clock ${time.stage !== 'turn' || time.secs <= 10 ? 'low' : ''}`} role="timer">{time.secs}</span>}
        {isYou ? (
          <div class="acts">
            {canDraw ? (
              <>
                <button class="act main" onClick={() => move({ t: 'draw' })}>Pesca</button>
                <button class="act main" disabled={!h.pile.length} onClick={() => move({ t: 'take' })}>Raccogli {h.pile.length}</button>
              </>
            ) : canPlay ? (
              <>
                {hot.size === 1 && !canMeld
                  ? <button class="act main" onClick={() => doAdd([...hot][0], sel)}>Attacca</button>
                  : <button class={`act ${canMeld ? 'main' : ''}`} disabled={!canMeld} onClick={() => doMeld(sel)}>Cala</button>}
                <button class={`act ${toDiscard !== undefined ? 'main' : ''}`} disabled={toDiscard === undefined} onClick={() => doDiscard(toDiscard!)}>
                  Scarta{toDiscard !== undefined && <span class={`chip s${suit(toDiscard)}`}>{suit(toDiscard) < 0 ? 'Jolly' : <>{RANKS[rank(toDiscard)]}<Suit s={suit(toDiscard)} /></>}</span>}
                </button>
              </>
            ) : <span class="wait">{playing ? `Tocca a ${rival}` : 'Mano finita'}</span>}
          </div>
        ) : (
          <div class="tools">
            <button class="icon" aria-label="Manda una reazione" onClick={() => setPanel(panel === 'react' ? null : 'react')}><Icon n="smile" /></button>
            <button class="icon" aria-label="Menu" onClick={() => setPanel('menu')}><Icon n="menu" /></button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div class="game">
      {seatBar(opp)}
      {panel === 'react' && (
        <div class="reacts">
          <ReactionPicker left={view.reactLeft} onPick={react} />
        </div>
      )}
      <Zone melds={h.melds[opp]} mine={false} hot={new Set()} laid={laid} canMeld={false} hover={null} empty={`${rival} non ha ancora calato`} />
      <Center h={h} you={you} names={view.names} canDraw={canDraw} canDiscard={canPlay && active.length === 1} hover={hover.t} onStock={() => { if (canDraw) move({ t: 'draw' }); }} onPile={onPile} onLook={() => setPanel('pile')} />
      <Zone
        melds={melds} mine hot={hot} canMeld={canMeld} hover={hover.t}
        empty={canPlay ? 'Scegli tre o più carte e calale qui' : 'Le tue combinazioni'}
        laid={laid} canTake={canPlay}
        onMeld={(id, c) => { if (sel.length) doAdd(id, sel); else if (c !== null && canPlay) move({ t: 'back', card: c }); }} onTable={() => { if (canMeld) doMeld(sel); }}
      />
      {seatBar(you)}
      <Hand
        cards={cards} drawn={h.drawn} selected={selected} marked={marked} separate={sep} epoch={epoch}
        onTap={(c) => setSelected((s) => { const n = new Set(s); if (!n.delete(c)) n.add(c); return n; })}
        onMark={(c) => { buzz(25); setMarked((s) => { const n = new Set(s); if (!n.delete(c)) n.add(c); return n; }); }}
        onReorder={(o) => { setOrder(o); setSort('libero'); }}
        onHover={(t, cs) => setHover((p) => (p.t === t && p.cards.join() === cs.join() ? p : { t, cards: cs }))}
        onDrop={(t, cs) => {
          if (t === 'pile') {
            if (cs.length !== 1) { say('Si scarta una carta alla volta', 'err'); return false; }
            return doDiscard(cs[0]);
          }
          if (t === 'table') return cs.length === 1 && hot.size === 1 ? doAdd([...hot][0], cs) : doMeld(cs);
          return doAdd(Number(t.slice(5)), cs);
        }}
      />
      <div class="sorter" role="toolbar" aria-label="Ordina le carte">
        <button aria-pressed={sort === 'colore'} onClick={() => setSorting('colore')}><span class="suits"><Suit s={0} /><Suit s={1} /></span>Colore</button>
        <button aria-pressed={sort === 'scala'} onClick={() => setSorting('scala')}><b>2–A</b>Scala</button>
        <button aria-pressed={sep} onClick={() => { setOrder(cards); setSep(!sep); }}><b>2★</b>Pinelle a parte</button>
      </div>

      <div class="fly" aria-hidden="true" />
      {reaction && <FloatingReaction key={reaction.n} i={reaction.i} from={rival} />}
      <div class="toasts" role="status" aria-live="polite">
        {lost && <div class="toast err">Connessione persa, mi ricollego…</div>}
        {toast && <div key={toast.n} class={`toast ${toast.kind}`}>{toast.msg}</div>}
      </div>

      {asked && playing && (
        <div class="ask" role="alertdialog" aria-label="Richiesta di pausa">
          <p>{rival} chiede una pausa</p>
          <div class="row">
            <button class="btn" onClick={() => send({ t: 'pause-answer', ok: false })}>Continua a giocare</button>
            <button class="btn main" onClick={() => send({ t: 'pause-answer', ok: true })}>Accetta</button>
          </div>
        </div>
      )}
      {panel === 'pile' && (
        <Sheet title={`Scarti: ${h.pile.length} carte`} onClose={() => setPanel(null)}>
          <div class="spread">{byColor(h.pile).map((c) => <CardFace key={c} c={c} cls="v" />)}</div>
        </Sheet>
      )}
      {panel === 'menu' && (
        <Sheet title={modeLabel(view.options.mode)} onClose={() => setPanel(null)}>
          <ScoreHistory view={view} />
          {playing && (
            <div class="pause-row">
              <button class="btn main" onClick={pause}>{asking ? 'Annulla la richiesta di pausa' : view.freePause ? 'Metti in pausa' : 'Chiedi una pausa'}</button>
              <p class="dim">{asking ? `Aspetto la risposta di ${rival}. Intanto il gioco continua.` : view.freePause ? 'Carte coperte e tempo fermo per entrambi. Si riprende insieme.' : `La prima pausa è libera, dalla seconda serve l’accordo di ${rival}.`}</p>
            </div>
          )}
          <SettingsForm />
          <div class="row">
            <button class="btn" onClick={() => setPanel('rules')}>Regole</button>
            <button class="btn" onClick={onExit}>Torna alla home</button>
          </div>
          <button class="btn" onClick={() => { onDevice(); setPanel('device'); }}>Cambia dispositivo</button>
          <button class="btn danger" onClick={() => setPanel('resign')}>Abbandona la partita</button>
        </Sheet>
      )}
      {panel === 'device' && <Sheet title="Cambia dispositivo" onClose={() => setPanel(null)}><DeviceLink url={device.url} lost={lost} /></Sheet>}
      {panel === 'rules' && <Sheet title="Regole" onClose={() => setPanel(null)}><Rules /></Sheet>}
      {panel === 'resign' && (
        <Sheet title="Abbandonare la partita?" onClose={() => setPanel(null)}>
          <p>La vittoria andrà a {rival}. Se vuoi solo fermarti un po’, usa la pausa nel menu: potrai riprendere da qui.</p>
          <div class="row">
            <button class="btn" onClick={() => setPanel(null)}>Continua a giocare</button>
            <button class="btn danger" onClick={() => send({ t: 'resign' })}>Abbandona</button>
          </div>
        </Sheet>
      )}
      {myTurn && frozen && (
        <Sheet title="Tempo scaduto!" cls="alert">
          <div class="big-clock">{time!.secs}</div>
          <p>Premi OK per avere altri {EXTRA_SECS} secondi, poi il sistema pescherà e scarterà una carta al posto tuo.</p>
          <button class="btn main" autofocus onClick={() => send({ t: 'ack' })}>OK</button>
        </Sheet>
      )}
      {!playing && settled && !peek && <Result view={view} send={send} onReact={react} onPeek={() => setPeek(true)} onExit={onExit} />}
      {!playing && peek && <button class="btn main peek" onClick={() => setPeek(false)}>{rivalWaits ? `${rival} ti aspetta: vedi il risultato` : 'Vedi il risultato'}</button>}
    </div>
  );
}

function ScoreHistory({ view }: { view: View }) {
  if (!view.history.length) return null;
  const s = [view.you, other(view.you)];
  return (
    <table class="scores">
      <thead><tr><th>Mano</th>{s.map((x) => <th key={x}>{view.names[x]}</th>)}</tr></thead>
      <tbody>{view.history.map((r, i) => <tr key={i}><td>{i + 1}</td>{s.map((x) => <td key={x}>{r.seats[x].total}</td>)}</tr>)}</tbody>
      <tfoot><tr><th>Totale</th>{s.map((x) => <td key={x}>{view.scores[x]}</td>)}</tr></tfoot>
    </table>
  );
}

function Result({ view, send, onReact, onPeek, onExit }: { view: View; send: Props['send']; onReact: (i: number) => boolean; onPeek: () => void; onExit: () => void }) {
  const you = view.you, opp = other(you), rival = view.names[opp];
  const over = view.status === 'over';
  const last = view.resigned ? undefined : view.history[view.history.length - 1];
  const title = over
    ? view.winner === 'draw' ? 'Pareggio' : view.winner === you ? 'Hai vinto!' : `Ha vinto ${rival}`
    : last?.closer === you ? 'Hai chiuso!' : last?.closer === opp ? `Ha chiuso ${rival}` : 'Tallone finito';
  const rows: [string, (r: SeatResult) => string | number | null][] = [
    ['Carte a terra', (r) => r.cards],
    ...(['puro', 'semipuro', 'sporco'] as const).map((g): [string, (r: SeatResult) => string | number | null] =>
      [`Burraco ${GRADE_LABEL[g].toLowerCase()}`, (r) => (r[g] ? `${r[g] > 1 ? `${r[g]} × ` : ''}${BONUS[g]}` : null)]),
    ['Chiusura', (r) => r.close || null],
    ['Pozzetto non preso', (r) => r.pozzetto || null],
    ['Carte in mano', (r) => r.left || null],
  ];
  return (
    <Sheet title={title} cls="result">
      {view.resigned && <p>{view.winner === you ? `${rival} ha abbandonato la partita.` : 'Hai abbandonato la partita.'}</p>}
      <table class="scores">
        <thead><tr><th /><th>{view.names[you]}</th><th>{rival}</th></tr></thead>
        {last && (
          <tbody>
            {rows.map(([l, f]) => {
              const a = f(last.seats[you]), b = f(last.seats[opp]);
              return a === null && b === null ? null : <tr key={l}><td>{l}</td><td>{a ?? '–'}</td><td>{b ?? '–'}</td></tr>;
            })}
            <tr class="sum"><td>Questa mano</td><td>{last.seats[you].total}</td><td>{last.seats[opp].total}</td></tr>
          </tbody>
        )}
        <tfoot><tr><th>Totale</th><td>{view.scores[you]}</td><td>{view.scores[opp]}</td></tr></tfoot>
      </table>
      {!over && <p class="dim">{view.options.mode.type === 'hands' ? `Mano ${view.history.length} di ${view.options.mode.count}` : view.options.mode.type === 'points' ? `Si arriva a ${view.options.mode.target}` : ''}</p>}
      <Ready names={['Tu', rival!]} ready={[view.ready[you], view.ready[opp]]} call={view.ready[opp] && !view.ready[you]}>
        {view.ready[opp] && !view.ready[you]
          ? over ? `${rival} vuole la rivincita` : `${rival} ti aspetta per la prossima mano`
          : view.ready[you]
            ? view.online[opp] ? `Fatto. Ora tocca a ${rival} confermare` : `Fatto. ${rival} non è in linea: si riparte quando rientra e conferma`
            : view.refused ? (over ? `${rival} per ora non vuole la rivincita. Puoi riproporla quando vuoi` : `${rival} per ora non può. Puoi riprovare quando vuoi`)
              : over ? 'La rivincita parte quando la volete entrambi' : 'Si riparte quando confermate entrambi'}
      </Ready>
      <button class="btn main" disabled={view.ready[you]} onClick={() => send({ t: over ? 'rematch' : 'next' })}>
        {view.ready[you] ? `Aspetto ${rival}…` : over ? (view.ready[opp] ? 'Accetta la rivincita' : 'Rivincita') : 'Prossima mano'}
      </button>
      {view.ready[you] && <button class="btn" onClick={() => send({ t: 'withdraw' })}>{over ? 'Annulla la proposta' : 'Annulla'}</button>}
      {over && view.ready[opp] && !view.ready[you] && <button class="btn" onClick={() => send({ t: 'decline' })}>Rifiuta</button>}
      <ReactionPicker left={view.reactLeft} onPick={onReact} />
      <div class="row">
        <button class="btn" onClick={onPeek}>Vedi il tavolo</button>
        {over && <button class="btn" onClick={onExit}>Torna alla home</button>}
      </div>
    </Sheet>
  );
}
