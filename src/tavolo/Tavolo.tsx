import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { cardName, isWild, rank, RANKS, suit, type Card } from '../../shared/cards';
import { arrange, BONUS, discardProblem, extend, finishProblem, tablePoints, type Meld, type Move } from '../../shared/engine';
import { EXTRA_SECS, REACTIONS } from '../../shared/protocol';
import { list, tableLabel, type TableMsg, type TableView } from '../../shared/tavolo';
import { DeviceLink } from '../DeviceLink';
import { fly } from '../fly';
import { Hand } from '../Hand';
import { load, store } from '../prefs';
import { FLOAT_MS, ReactionPicker } from '../Reactions';
import { Rules, SettingsForm } from '../Settings';
import { byColor, byScale } from '../sort';
import { buzz, sfx } from '../sound';
import { CardFace, Icon, Sheet, Suit, useSize } from '../ui';
import { Result, ScoreHistory } from './Esito';
import { packAll, packPair } from './pack';
import { Melds, Middle } from './Terra';

type Sort = 'libero' | 'colore' | 'scala';
export interface Props {
  view: TableView; at: number; epoch: number; lost: boolean;
  error: { msg: string; n: number } | null; send: (m: TableMsg) => boolean; onExit: () => void;
  device: { url: string | null; linked: number }; onDevice: () => void;
}

function useCountdown(t: TableView['timer'], at: number) {
  const [, tick] = useState(0);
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
  const h = view.hand!, you = view.you, n = view.names.length, side = h.side[you], pairs = view.options.kind === 'pairs';
  const name = (i: number) => view.names[i] ?? 'Avversario';
  // In senso orario a partire da chi gioca dopo di te.
  const others = Array.from({ length: n - 1 }, (_, i) => (you + 1 + i) % n);
  const rivals = [...new Set(others.map((i) => h.side[i]).filter((s) => s !== side))];
  const allied = rivals.length === 1;
  const mates = others.filter((i) => h.side[i] === side);
  const team = (s: number) => [you, ...others].filter((i) => h.side[i] === s);

  const slot = `table.${view.code}`;
  const saved = useMemo(() => load(slot, { order: [] as Card[], marked: [] as Card[], sort: 'colore' as Sort, sep: false }), [slot]);
  const [order, setOrder] = useState<Card[]>(saved.order);
  const [sort, setSort] = useState<Sort>(saved.sort);
  const [sep, setSep] = useState<boolean>(saved.sep);
  const [marked, setMarked] = useState<Set<Card>>(new Set(saved.marked));
  const [selected, setSelected] = useState<Set<Card>>(new Set());
  const [hover, setHover] = useState<{ t: string | null; cards: Card[] }>({ t: null, cards: [] });
  const [toast, setToast] = useState<{ msg: string; kind: string; n: number } | null>(null);
  const [panel, setPanel] = useState<'menu' | 'pile' | 'rules' | 'quit' | 'react' | 'device' | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [news, setNews] = useState<number | null>(null);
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

  const playing = view.status === 'playing', myTurn = playing && h.turn === you;
  const time = useCountdown(view.timer, at);
  const low = !!time && (time.stage !== 'turn' || time.secs <= 10);
  const frozen = time?.stage === 'alert';
  const canDraw = myTurn && h.phase === 'draw' && !frozen;
  const canPlay = myTurn && h.phase === 'play' && !frozen;
  const melds = h.melds[side];

  const say = useCallback((msg: string, kind = 'info') => setToast((t) => ({ msg, kind, n: (t?.n ?? 0) + 1 })), []);
  const offline = () => say('Connessione assente: sto riprovando', 'err');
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

  // Emoticon: arrivano con lo stato e le vedono tutti, compagno compreso.
  const [floats, setFloats] = useState<{ seat: number; n: number; i: number }[]>([]);
  const reactKey = view.reacts.map((r) => `${r.seat}:${r.n}`).join();
  useEffect(() => {
    const k = `treact.${view.code}`, old = load<Record<string, number>>(k, {});
    const fresh = view.reacts.filter((r) => r.n !== old[r.seat]);
    if (!fresh.length) return;
    store(k, { ...old, ...Object.fromEntries(fresh.map((r) => [r.seat, r.n])) });
    const show = fresh.filter((r) => r.age < 120_000).map(({ seat, n, i }) => ({ seat, n, i }));
    if (!show.length) return;
    setFloats((f) => [...f.filter((x) => !show.some((y) => y.seat === x.seat)), ...show]);
    sfx('react');
    buzz([40, 60, 40]);
    setTimeout(() => setFloats((f) => f.filter((x) => !show.includes(x))), FLOAT_MS);
  }, [reactKey]);
  const react = (i: number) => {
    if (!send({ t: 'react', i })) { offline(); return false; }
    setPanel((p) => (p === 'react' ? null : p));
    say(`${REACTIONS[i]} mandata a tutti`);
    return true;
  };

  // Reazioni agli eventi di gioco: animazioni, suoni, messaggi.
  const lastEv = useRef(view.ev?.n ?? 0);
  useLayoutEffect(() => {
    const ev = view.ev;
    if (!ev || ev.n === lastEv.current) return;
    lastEv.current = ev.n;
    fly(ev, you, `.cell[data-p="${ev.seat}"] .count`);
    const mine = ev.seat === you, who = name(ev.seat), some = (k: number) => (k === 1 ? 'una carta' : `${k} carte`);
    if (ev.type === 'deal') {
      setPeek(false);
      setNews(null);
      setZoom(null);
      setMarked(new Set());
      setSelected(new Set());
      sfx('deal');
      const free = view.options.kind === 'ally' && h.alone === undefined && view.history.length > 0;
      say(`${free ? 'Finale: ognuno per sé. ' : ''}${mine ? 'Cominci tu' : `Comincia ${who}`}`);
      return;
    }
    if (ev.ally) setNews(ev.seat);
    if (ev.burraco) {
      sfx('burraco');
      buzz([30, 40, 30]);
      say(`Burraco ${ev.burraco}${mine ? '!' : ` di ${who}`}  +${BONUS[ev.burraco]}`, ev.burraco);
    } else if (ev.pozzetto) {
      sfx('pozzetto');
      buzz(40);
      if (!ev.ally) say(mine ? 'Hai preso il pozzetto' : `${who} ha preso il pozzetto`);
    } else {
      sfx(ev.type === 'add' ? 'meld' : ev.type === 'back' ? 'draw' : ev.type === 'resign' ? 'discard' : ev.type);
      if (!mine && ev.type === 'back') say(`${who} ha ripreso ${some(ev.cards.length)}`);
      // Il suggerimento compare solo le prime volte.
      const tips = load('tipBack', 0);
      if (mine && !ev.auto && tips < 3 && (ev.type === 'meld' || ev.type === 'add')) {
        store('tipBack', tips + 1);
        say('Per riprendere una carta appena calata, toccala');
      }
      if (!mine && ev.type === 'take') say(`${who} ha raccolto ${some(ev.cards.length)}`);
      if (mine && ev.auto && ev.type === 'discard') say(`Tempo scaduto: scartato ${cardName(ev.cards[0])}`, 'err');
    }
  }, [view]);
  useEffect(() => {
    if (news === null) return;
    const t = setTimeout(() => setNews(null), 7000);
    return () => clearTimeout(t);
  }, [news]);
  useEffect(() => {
    document.title = myTurn ? 'Tocca a te! Burraco' : 'Burraco';
    if (!myTurn) return;
    setZoom(null);
    const t = setTimeout(() => { sfx('turn'); buzz(35); }, 350);
    return () => clearTimeout(t);
  }, [myTurn]);
  useEffect(() => () => { document.title = 'Burraco'; }, []);
  useEffect(() => { if (myTurn && time && time.stage !== 'alert' && time.secs <= 10 && time.secs > 0) sfx('tick'); }, [time?.secs]);
  useEffect(() => { if (myTurn && frozen) { sfx('alarm'); buzz([120, 80, 120]); setPanel(null); } }, [frozen]);
  useEffect(() => {
    if (view.status === 'over' && !view.aborted) sfx(view.winners.includes(you) ? 'win' : 'lose');
    if (view.status !== 'playing') { setPanel(null); setZoom(null); setNews(null); }
  }, [view.status]);

  const move = (m: Move) => {
    if (send({ t: 'move', move: m })) return true;
    offline();
    return false;
  };
  const refuse = (msg: string, strong = false) => { say(msg, 'err'); if (strong) buzz(60); return false; };
  const notNow = () => refuse(!playing ? 'La mano è finita' : myTurn ? 'Prima pesca o raccogli gli scarti' : `Tocca a ${name(h.turn)}`);
  const check = (rest: Card[], next: Meld[]) => {
    const p = finishProblem(rest, next, h.took[side], h.forbidden);
    return p ? refuse(p, true) : true;
  };
  const without = (cs: Card[]) => h.mine.filter((c) => !cs.includes(c));
  const doMeld = (cs: Card[]) => {
    if (!canPlay) return notNow();
    const s = arrange(cs);
    if (!s) return refuse(cs.length < 3 ? 'Servono almeno tre carte' : 'Queste carte non formano una combinazione valida');
    return check(without(cs), [...melds, { ...s, id: -1 }]) && move({ t: 'meld', cards: cs });
  };
  const doAdd = (id: number, cs: Card[]) => {
    if (!cs.length) return false;
    if (!canPlay) return notNow();
    const m = melds.find((x) => x.id === id), x = m && extend(m, cs);
    if (!x) return refuse('Queste carte non si possono attaccare qui');
    return check(without(cs), melds.map((o) => (o.id === id ? x : o))) && move({ t: 'add', meld: id, cards: cs });
  };
  const doDiscard = (c: Card) => {
    if (!canPlay) return notNow();
    const p = discardProblem(c, h.mine, melds, h.took[side], h.forbidden);
    return p ? refuse(p) : move({ t: 'discard', card: c });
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

  // Richiesta di pausa: la decide la maggioranza degli altri.
  const asking = view.ask?.by === you, asked = !!view.ask && !asking && view.ask.votes[you] === null;
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !asking && playing) say('Gli altri preferiscono continuare');
    wasAsking.current = asking;
  }, [asking]);
  useEffect(() => { if (asked) { sfx('turn'); buzz([40, 60, 40]); } }, [asked]);
  const pause = () => {
    if (asking) wasAsking.current = false;
    if (!send({ t: asking ? 'pause-cancel' : 'pause' })) offline();
    else if (!asking && !view.freePause) say('Pausa chiesta agli altri');
    setPanel(null);
  };
  // Aperto quando le emoticon sono finite, il pannello si chiude da solo.
  useEffect(() => {
    if (panel !== 'react' || view.reactLeft) return;
    const t = setTimeout(() => setPanel((p) => (p === 'react' ? null : p)), 1800);
    return () => clearTimeout(t);
  }, [panel, view.reactLeft]);
  // Qualcuno ha premuto "Prossima mano" (o "Rivincita") e ti aspetta.
  const ready = others.filter((i) => view.ready[i]), waits = !playing && ready.length > 0 && !view.ready[you];
  const calling = `${list(ready.map(name))} ${ready.length > 1 ? 'ti aspettano' : 'ti aspetta'}`;
  useEffect(() => {
    if (!waits) return;
    sfx('turn');
    buzz([40, 60, 40]);
    document.title = `${calling}! Burraco`;
    if (peek) say(calling);
    return () => { document.title = 'Burraco'; };
  }, [waits, ready.length]);
  const setSorting = (s: Sort) => { setOrder(cards); setSort(s === sort ? 'libero' : s); };

  // Quanto spazio c'è e come disporvi le combinazioni.
  const [topRef, top] = useSize<HTMLDivElement>(), [myRef, my] = useSize<HTMLDivElement>();
  const wide = innerWidth >= innerHeight;
  const up = useMemo(() => (rivals.length > 1
    ? packPair(h.melds[rivals[0]], h.melds[rivals[1]], top.w, top.h, wide)
    : { left: 0.5, packs: packAll([{ melds: h.melds[rivals[0]], W: top.w, h: top.h }], wide) }), [h.melds, rivals.join(), top.w, top.h, wide]);
  const down = useMemo(() => packAll([{ melds, W: my.w, h: my.h }], wide)[0], [melds, my.w, my.h, wide]);

  const clock = (i: number) => playing && h.turn === i && time && <span class={`clock-line ${low ? 'low' : ''}`} style={{ transform: `scaleX(${time.frac})` }} />;
  const secs = (i: number) => playing && h.turn === i && time && <span class={`clock ${low ? 'low' : ''}`} role="timer">{time.secs}</span>;
  const ground = (s: number) => tablePoints(h.melds[s]);
  const cell = (i: number) => {
    const turn = playing && h.turn === i, mate = h.side[i] === side, here = view.away[i] === null;
    const body = (
      <>
        {clock(i)}
        <span class="who">
          <span class="name"><i class={`dot ${here ? 'on' : ''}`} title={here ? 'Al tavolo' : 'Non è al tavolo'} />{name(i)}{allied && mate && !pairs && <em>con te</em>}</span>
          {!pairs && <span class="pts"><b>{view.scores[i]}</b>{playing && !allied && ground(h.side[i]) > 0 && <span title="Punti a terra in questa mano">+{ground(h.side[i])}</span>}</span>}
        </span>
        <span class="count" aria-label={`${h.counts[i]} carte in mano`}><i class="mini" /><i class="mini" /><b>{h.counts[i]}</b></span>
        {pairs && mate && !(turn && time) && <em class="with">con te</em>}
        {secs(i)}
      </>
    );
    const cls = `cell ${turn ? 'turn' : ''} ${allied ? (mate ? 'ally' : 'vs') : ''}`;
    return allied
      ? <div key={i} class={cls} data-p={i}>{body}</div>
      : <button key={i} class={cls} data-p={i} title="Ingrandisci le sue carte" onClick={() => setZoom(zoom === i ? null : i)}>{body}</button>;
  };
  const foes = allied ? team(rivals[0]) : [];

  return (
    <div class={`game tavolo m-${view.options.kind} ${allied ? 'allied' : ''}`} style={{ '--l': `${up.left}fr`, '--r': `${1 - up.left}fr` }}>
      <div class="cells">{others.map(cell)}</div>
      <div class={`tops ${allied ? 'vs' : ''}`}>
        {allied && <p class="head"><b>{pairs ? 'Loro' : list(foes.map(name))}</b>{pairs && <strong>{view.scores[foes[0]]}</strong>}{ground(rivals[0]) > 0 && <span>+{ground(rivals[0])} a terra</span>}</p>}
        <div class="zones" ref={topRef}>
          {top.w > 0 && rivals.map((s, i) => (
            <Melds key={s} P={up.packs[i]} melds={h.melds[s]} side={s} laid={laid} empty={allied ? 'Ancora niente a terra' : 'Niente a terra'} onTable={allied || !h.melds[s].length ? undefined : () => setZoom(others.find((x) => h.side[x] === s)!)} />
          ))}
        </div>
        <div class="toasts" role="status" aria-live="polite">
          {lost && <div class="toast err">Connessione persa, mi ricollego…</div>}
          {toast && <div key={toast.n} class={`toast ${toast.kind}`}>{toast.msg}</div>}
        </div>
      </div>
      <Middle h={h} view={view} canDraw={canDraw} canDiscard={canPlay && active.length === 1} hover={hover.t} onStock={() => { if (canDraw) move({ t: 'draw' }); }} onPile={onPile} onLook={() => setPanel('pile')} />
      <div class="own" ref={myRef}>
        {my.w > 0 && (
          <Melds P={down} melds={melds} side={side} mine hot={hot} canMeld={canMeld} hover={hover.t} laid={laid} canTake={canPlay}
            empty={canPlay ? 'Scegli tre o più carte e calale qui' : mates.length ? 'Le vostre combinazioni' : 'Le tue combinazioni'}
            onMeld={(id, c) => { if (sel.length) doAdd(id, sel); else if (c !== null && canPlay) move({ t: 'back', card: c }); }} onTable={() => { if (canMeld) doMeld(sel); }} />
        )}
      </div>
      <div class={`bar me ${myTurn ? 'turn' : ''}`}>
        {clock(you)}
        <div class="who">
          <span class="name">{mates.length ? `Tu${pairs ? ' e' : ', con'} ${list(mates.map(name))}` : name(you)}</span>
          <span class="pts"><b>{view.scores[you]}</b>{playing && ground(side) > 0 && <span title="Punti a terra in questa mano">+{ground(side)}</span>}</span>
        </div>
        {secs(you)}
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
          ) : <span class="wait">{playing ? `Tocca a ${name(h.turn)}` : 'Mano finita'}</span>}
        </div>
      </div>
      <Hand
        cards={cards} drawn={h.drawn} selected={selected} marked={marked} separate={sep} epoch={epoch}
        onTap={(c) => setSelected((s) => { const x = new Set(s); if (!x.delete(c)) x.add(c); return x; })}
        onMark={(c) => { buzz(25); setMarked((s) => { const x = new Set(s); if (!x.delete(c)) x.add(c); return x; }); }}
        onReorder={(o) => { setOrder(o); setSort('libero'); }}
        onHover={(t, cs) => setHover((p) => (p.t === t && p.cards.join() === cs.join() ? p : { t, cards: cs }))}
        onDrop={(t, cs) => {
          if (t === 'pile') return cs.length === 1 ? doDiscard(cs[0]) : refuse('Si scarta una carta alla volta');
          if (t === 'table') return cs.length === 1 && hot.size === 1 ? doAdd([...hot][0], cs) : doMeld(cs);
          return doAdd(Number(t.slice(5)), cs);
        }}
      />
      <div class="sorter" role="toolbar" aria-label="Ordina le carte">
        <button aria-pressed={sort === 'colore'} onClick={() => setSorting('colore')}><span class="suits"><Suit s={0} /><Suit s={1} /></span>Colore</button>
        <button aria-pressed={sort === 'scala'} onClick={() => setSorting('scala')}><b>2–A</b>Scala</button>
        <button aria-pressed={sep} aria-label="Pinelle a parte" onClick={() => { setOrder(cards); setSep(!sep); }}><b>2★</b>Pinelle</button>
        <button class="ic" aria-label="Manda una reazione" onClick={() => setPanel(panel === 'react' ? null : 'react')}><Icon n="smile" /></button>
        <button class="ic" aria-label="Menu" onClick={() => setPanel('menu')}><Icon n="menu" /></button>
      </div>
      {panel === 'react' && <div class="reacts"><ReactionPicker left={view.reactLeft} onPick={react} /></div>}

      {zoom !== null && !allied && <Zoom view={view} seat={zoom} laid={laid} onClose={() => setZoom(null)} />}
      <div class="fly" aria-hidden="true" />
      {floats.map((r) => <Floating key={`${r.seat}-${r.n}`} i={r.i} seat={r.seat} from={name(r.seat)} />)}

      {news !== null && (
        <button class="news" onClick={() => setNews(null)}><span role="alert">
          <b>{news === you ? 'Prendi il pozzetto da 18' : `${name(news)} prende il pozzetto da 18`}</b>
          {news === you ? `Da adesso hai contro ${list(others.map(name))}, in coppia.` : `Adesso giochi in coppia con ${name(others.find((i) => i !== news)!)}: i vostri tavoli si uniscono.`}
        </span></button>
      )}
      {asked && playing && (
        <div class="ask" role="alertdialog" aria-label="Richiesta di pausa">
          <p>{name(view.ask!.by)} chiede una pausa</p>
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
        <Sheet title={tableLabel(view.options)} cls="long" onClose={() => setPanel(null)}>
          <ScoreHistory view={view} />
          {playing && (
            <div class="pause-row">
              <button class="btn main" onClick={pause}>{asking ? 'Annulla la richiesta di pausa' : view.freePause ? 'Metti in pausa' : 'Chiedi una pausa'}</button>
              <p class="dim">{asking ? 'Aspetto la risposta degli altri. Intanto il gioco continua.' : view.freePause ? 'Carte coperte e tempo fermo per tutti. Si riprende insieme.' : `La prima pausa è libera, dalla seconda ${n === 4 ? 'servono due sì su tre' : 'serve almeno un sì'}.`}</p>
            </div>
          )}
          <SettingsForm />
          <div class="row">
            <button class="btn" onClick={() => setPanel('rules')}>Regole</button>
            <button class="btn" onClick={onExit}>Torna alla home</button>
          </div>
          <button class="btn" onClick={() => { onDevice(); setPanel('device'); }}>Cambia dispositivo</button>
          {view.status !== 'over' && <button class="btn danger" onClick={() => setPanel('quit')}>Abbandona la partita</button>}
        </Sheet>
      )}
      {panel === 'device' && <Sheet title="Cambia dispositivo" onClose={() => setPanel(null)}><DeviceLink url={device.url} lost={lost} /></Sheet>}
      {panel === 'rules' && <Sheet title="Regole" onClose={() => setPanel(null)}><Rules /></Sheet>}
      {panel === 'quit' && (
        <Sheet title="Abbandonare la partita?" onClose={() => setPanel(null)}>
          <p>Il tavolo si ferma e gli altri lo sanno subito. Se ci ripensi puoi rientrare e si riprende da qui; altrimenti possono chiuderla, senza vincitore. Per fermarti solo un po’ usa la pausa nel menu.</p>
          <div class="row">
            <button class="btn" onClick={() => setPanel(null)}>Continua a giocare</button>
            <button class="btn danger" onClick={() => { if (send({ t: 'quit' })) onExit(); else offline(); }}>Abbandona</button>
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
      {!playing && settled && !peek && <Result view={view} at={at} send={send} onReact={react} onPeek={() => setPeek(true)} onExit={onExit} />}
      {!playing && peek && <button class="btn main peek" onClick={() => setPeek(false)}>{waits ? `${calling}: vedi il risultato` : 'Vedi il risultato'}</button>}
    </div>
  );
}

/** Il tavolo di un avversario ingrandito, sopra il centro. */
function Zoom({ view, seat, laid, onClose }: { view: TableView; seat: number; laid: Set<Card>; onClose: () => void }) {
  const [ref, { w, h: H }] = useSize<HTMLDivElement>();
  const h = view.hand!, side = h.side[seat], melds = h.melds[side], points = tablePoints(melds);
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, []);
  return (
    <div class="zoom" role="dialog" aria-label={`Carte a terra di ${view.names[seat]}`} onClick={onClose}>
      <p class="head"><b>{view.names[seat]}</b><span>{points ? `+${points} a terra` : 'Niente a terra'}</span><button autofocus onClick={onClose}>Chiudi</button></p>
      <div class="zones" ref={ref}>{w > 0 && <Melds P={packAll([{ melds, W: w, h: H }], w >= H * 1.5)[0]} melds={melds} side={side} laid={laid} empty="" />}</div>
    </div>
  );
}

/** Emoticon ricevuta: sale sotto il nome di chi l'ha mandata, senza mai coprire le tue carte. */
function Floating({ i, seat, from }: { i: number; seat: number; from: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!, c = document.querySelector(`.cell[data-p="${seat}"]`)?.getBoundingClientRect(), z = document.querySelector('.tavolo .tops')?.getBoundingClientRect();
    if (c && z) Object.assign(el.style, { left: `${c.left}px`, width: `${c.width}px`, top: `${z.top}px`, height: `${z.height}px` });
    const h = z?.height ?? 200;
    el.style.setProperty('--h', `${h}px`);
    el.style.setProperty('--size', `${Math.round(Math.min(84, h * 0.5, (c?.width ?? 200) * 0.6))}px`);
    // Nel livello più alto si vede anche sopra il riepilogo di fine mano.
    el.showPopover?.();
  }, []);
  return <div class="floats named" popover="manual" ref={ref} role="status" aria-label={`${from}: ${REACTIONS[i]}`}><span aria-hidden="true">{REACTIONS[i]}<small>{from}</small></span></div>;
}
