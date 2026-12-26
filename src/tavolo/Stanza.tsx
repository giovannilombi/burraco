import './tavolo.css';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { LINK_MINUTES } from '../../shared/protocol';
import { list, tableLabel, type TableInfo, type TableMsg, type TableReply, type TableView } from '../../shared/tavolo';
import { resetFly, snapshot } from '../fly';
import { Notice } from '../Home';
import { Connection, type NetStatus } from '../net';
import { Countdown } from '../Pause';
import { forgetGame, prefs, saveGame, savedGames, setPrefs } from '../prefs';
import { JoinTable, Lobby } from './Attesa';
import { Pause } from './Pausa';
import { Game } from './Tavolo';

/** Un tavolo da tre o da quattro, aperto dal suo link. */
export function TableRoom({ code, home }: { code: string; home: () => void }) {
  const [link] = useState(() => location.hash.match(/^#dispositivo=([A-Z2-9]{4})$/)?.[1]);
  const [known, setKnown] = useState(() => !!link || savedGames().some((g) => g.code === code));
  useEffect(() => {
    // Link aperto in una scheda già su questa partita: cambia solo l'hash, quindi si ricarica.
    const f = () => { if (location.hash.startsWith('#dispositivo=')) location.reload(); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  const [info, setInfo] = useState<TableInfo | 'gone' | 'offline' | null>(null);
  const [try_, setTry] = useState(0);
  useEffect(() => {
    if (known) return;
    setInfo(null);
    fetch(`/api/tavoli/${code}`)
      .then(async (r) => setInfo(r.ok ? await r.json() : r.status === 404 ? 'gone' : 'offline'))
      .catch(() => setInfo('offline'));
  }, [known, try_]);
  if (known) return <Live code={code} link={link} home={home} />;
  if (!info) return <div class="loading" aria-label="Carico la partita" />;
  if (info === 'gone') return <Notice title="Partita non trovata" text="Il link è sbagliato oppure la partita è scaduta. Puoi crearne una nuova." onExit={home} />;
  if (info === 'offline') return <Notice title="Sei offline" text="Controlla la connessione e riprova." onExit={() => setTry(try_ + 1)} action="Riprova" />;
  if (info.full) return <Full home={home} />;
  return <JoinTable info={info} onJoin={() => setKnown(true)} />;
}
const Full = ({ home }: { home: () => void }) => (
  <Notice title="Tavolo al completo" text="I posti sono già tutti occupati. Se uno è il tuo, rientra dal dispositivo con cui giochi: da lì, nel menu, trovi “Cambia dispositivo”." onExit={home} />
);

function Live({ code, link, home }: { code: string; link?: string; home: () => void }) {
  const [state, setState] = useState<{ view: TableView; at: number } | null>(null);
  const [net, setNet] = useState<NetStatus>('connecting');
  const [end, setEnd] = useState<'full' | 'gone' | 'badlink' | null>(null);
  const [error, setError] = useState<{ msg: string; n: number } | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [device, setDevice] = useState<{ url: string | null; linked: number }>({ url: null, linked: 0 });
  const conn = useRef<Connection<TableReply, TableMsg> | null>(null);
  const leaving = useRef(false);
  // Finita una pausa, un conto alla rovescia prima di scoprire le carte.
  const wasPaused = useRef(false);
  const [counting, setCounting] = useState(false);
  useEffect(() => {
    resetFly();
    const c = new Connection<TableReply, TableMsg>(code, link, (m) => {
      if (m.t === 'state') {
        const v = m.view;
        snapshot();
        if (location.hash) history.replaceState(null, '', location.pathname);
        if (!prefs.name) setPrefs({ name: v.names[v.you]! });
        if (v.paused) setCounting(false);
        else if (wasPaused.current && v.status === 'playing') setCounting(true);
        wasPaused.current = !!v.paused;
        setState({ view: v, at: performance.now() });
        setEpoch((n) => n + 1);
        const rival = v.status === 'waiting' ? null : list(v.names.filter((_, i) => i !== v.you) as string[]);
        saveGame({ code, rival, mode: tableLabel(v.options), secs: v.options.turnSecs, at: Date.now(), table: true });
      } else if (m.t === 'err') {
        setError((e) => ({ msg: m.msg, n: (e?.n ?? 0) + 1 }));
        setEpoch((n) => n + 1);
      } else if (m.t === 'link') {
        setDevice((d) => ({ ...d, url: `${location.origin}/t/${code}#dispositivo=${m.code}` }));
      } else if (m.t === 'linked') {
        setDevice((d) => ({ url: null, linked: d.linked + 1 }));
      } else {
        forgetGame(code);
        if (leaving.current) return home();
        // Con un codice scritto a mano, una partita inesistente è quasi sempre un errore di battitura.
        setEnd(m.t === 'gone' && link ? 'badlink' : m.t);
      }
    }, setNet, 'tavoli');
    conn.current = c;
    return () => c.close();
  }, [code]);

  // Schermo sempre acceso durante la partita.
  const live = state?.view.status === 'playing';
  useEffect(() => {
    if (!live) return;
    let lock: WakeLockSentinel | undefined, off = false;
    const get = () => {
      if (!document.hidden) navigator.wakeLock?.request('screen').then((l) => { if (off) void l.release(); else lock = l; }).catch(() => {});
    };
    get();
    document.addEventListener('visibilitychange', get);
    return () => { off = true; document.removeEventListener('visibilitychange', get); void lock?.release(); };
  }, [live]);

  const send = useCallback((m: TableMsg) => conn.current?.send(m) ?? false, []);
  if (end === 'full') return <Full home={home} />;
  if (end === 'badlink') return <Notice title="Codice non valido" text={`Controlla di averlo scritto bene. Dura ${LINK_MINUTES} minuti e funziona una volta sola: se è scaduto, creane uno nuovo dal menu della partita, sull’altro dispositivo.`} onExit={home} />;
  if (end === 'gone') return <Notice title="Partita scaduta" text="Le partite restano aperte per due settimane dall’ultima mossa. Puoi crearne una nuova." onExit={home} />;
  if (!state) return <div class="loading">{net === 'lost' && <p>Connessione assente, riprovo…</p>}</div>;
  const { view, at } = state, lost = net === 'lost';
  if (view.paused) return <Pause view={view} at={at} lost={lost} send={send} onExit={home} />;
  if (counting) return <Countdown onEnd={() => setCounting(false)} />;
  if (view.status === 'waiting') return <Lobby view={view} send={send} onExit={home} onLeave={() => { leaving.current = send({ t: 'quit' }); }} error={lost ? 'Connessione persa, mi ricollego…' : error?.msg ?? null} />;
  if (!view.hand) return <div class="loading" />;
  return <Game view={view} at={at} epoch={epoch} lost={lost} error={error} send={send} onExit={home}
    device={device} onDevice={() => { setDevice((d) => ({ ...d, url: null })); send({ t: 'link' }); }} />;
}
