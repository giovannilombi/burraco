import '@fontsource-variable/sofia-sans/index.css';
import '@fontsource/sofia-sans-extra-condensed/latin-700.css';
import '@fontsource/sofia-sans-extra-condensed/latin-900.css';
import './style.css';
import { render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { modeLabel, type View } from '../shared/engine';
import { LINK_MINUTES, type ClientMsg, type RoomInfo } from '../shared/protocol';
import { resetFly, snapshot } from './fly';
import { Game } from './Game';
import { Home, Join, Lobby, Notice } from './Home';
import { Connection, type NetStatus } from './net';
import { Countdown, Pause } from './Pause';
import { applyPrefs, forgetGame, prefs, saveGame, savedGames, setPrefs } from './prefs';
import { refreshPush } from './push';
import { TableRoom } from './tavolo/Stanza';

applyPrefs();

function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const f = () => setPath(location.pathname);
    addEventListener('popstate', f);
    return () => removeEventListener('popstate', f);
  }, []);
  const go = useCallback((p: string) => { history.pushState(null, '', p); setPath(location.pathname); scrollTo(0, 0); }, []);
  const code = path.match(/^\/p\/([a-z2-9]{6})\/?$/i)?.[1].toUpperCase();
  if (code) return <Room key={code} code={code} home={() => go('/')} />;
  const table = path.match(/^\/t\/([a-z2-9]{6})\/?$/i)?.[1].toUpperCase();
  if (table) return <TableRoom key={table} code={table} home={() => go('/')} />;
  return <Home go={go} />;
}

function Room({ code, home }: { code: string; home: () => void }) {
  const [link] = useState(() => location.hash.match(/^#dispositivo=([A-Z2-9]{4})$/)?.[1]);
  const [known, setKnown] = useState(() => !!link || savedGames().some((g) => g.code === code));
  useEffect(() => {
    // Link aperto in una scheda già su questa partita: cambia solo l'hash, quindi si ricarica.
    const f = () => { if (location.hash.startsWith('#dispositivo=')) location.reload(); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  const [info, setInfo] = useState<RoomInfo | 'gone' | 'offline' | null>(null);
  const [try_, setTry] = useState(0);
  useEffect(() => {
    if (known) return;
    setInfo(null);
    fetch(`/api/rooms/${code}`)
      .then(async (r) => setInfo(r.ok ? await r.json() : r.status === 404 ? 'gone' : 'offline'))
      .catch(() => setInfo('offline'));
  }, [known, try_]);
  if (known) return <Live code={code} link={link} home={home} />;
  if (!info) return <div class="loading" aria-label="Carico la partita" />;
  if (info === 'gone') return <Notice title="Partita non trovata" text="Il link è sbagliato oppure la partita è scaduta. Puoi crearne una nuova." onExit={home} />;
  if (info === 'offline') return <Notice title="Sei offline" text="Controlla la connessione e riprova." onExit={() => setTry(try_ + 1)} action="Riprova" />;
  if (info.full) return <Full home={home} />;
  return <Join info={info} onJoin={() => setKnown(true)} />;
}
const Full = ({ home }: { home: () => void }) => (
  <Notice title="Tavolo al completo" text="Questa partita ha già due giocatori. Se sei uno dei due, rientra dal dispositivo con cui giochi: da lì, nel menu, trovi “Cambia dispositivo”." onExit={home} />
);

function Live({ code, link, home }: { code: string; link?: string; home: () => void }) {
  const [state, setState] = useState<{ view: View; at: number } | null>(null);
  const [net, setNet] = useState<NetStatus>('connecting');
  const [end, setEnd] = useState<'full' | 'gone' | 'badlink' | null>(null);
  const [error, setError] = useState<{ msg: string; n: number } | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [device, setDevice] = useState<{ url: string | null; linked: number }>({ url: null, linked: 0 });
  const conn = useRef<Connection | null>(null);
  // Finita una pausa, un conto alla rovescia prima di scoprire le carte.
  const wasPaused = useRef(false);
  const [counting, setCounting] = useState(false);
  useEffect(() => {
    resetFly();
    const c = new Connection(code, link, (m) => {
      if (m.t === 'state') {
        snapshot();
        if (location.hash) history.replaceState(null, '', location.pathname);
        if (!prefs.name) setPrefs({ name: m.view.names[m.view.you]! });
        if (m.view.paused) setCounting(false);
        else if (wasPaused.current && m.view.status === 'playing') setCounting(true);
        wasPaused.current = !!m.view.paused;
        setState({ view: m.view, at: performance.now() });
        setEpoch((n) => n + 1);
        saveGame({ code, rival: m.view.names[m.view.you ? 0 : 1], mode: modeLabel(m.view.options.mode), secs: m.view.options.turnSecs, at: Date.now() });
      } else if (m.t === 'err') {
        setError((e) => ({ msg: m.msg, n: (e?.n ?? 0) + 1 }));
        setEpoch((n) => n + 1);
      } else if (m.t === 'link') {
        setDevice((d) => ({ ...d, url: `${location.origin}/p/${code}#dispositivo=${m.code}` }));
      } else if (m.t === 'linked') {
        setDevice((d) => ({ url: null, linked: d.linked + 1 }));
      } else {
        forgetGame(code);
        // Con un codice scritto a mano, una partita inesistente è quasi sempre un errore di battitura.
        setEnd(m.t === 'gone' && link ? 'badlink' : m.t);
      }
    }, setNet);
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

  const send = useCallback((m: ClientMsg) => conn.current?.send(m) ?? false, []);
  if (end === 'full') return <Full home={home} />;
  if (end === 'badlink') return <Notice title="Codice non valido" text={`Controlla di averlo scritto bene. Dura ${LINK_MINUTES} minuti e funziona una volta sola: se è scaduto, creane uno nuovo dal menu della partita, sull’altro dispositivo.`} onExit={home} />;
  if (end === 'gone') return <Notice title="Partita scaduta" text="Le partite restano aperte per due settimane dall’ultima mossa. Puoi crearne una nuova." onExit={home} />;
  if (!state) return <div class="loading">{net === 'lost' && <p>Connessione assente, riprovo…</p>}</div>;
  if (state.view.paused) return <Pause view={state.view} lost={net === 'lost'} send={send} onExit={home} />;
  if (counting) return <Countdown onEnd={() => setCounting(false)} />;
  if (state.view.status === 'waiting' || !state.view.hand) return <Lobby code={code} options={state.view.options} created={state.view.created} onExit={home} />;
  return <Game view={state.view} at={state.at} epoch={epoch} lost={net === 'lost'} error={error} send={send} onExit={home}
    device={device} onDevice={() => { setDevice((d) => ({ ...d, url: null })); send({ t: 'link' }); }} />;
}

render(<App />, document.getElementById('app')!);
try { sessionStorage.removeItem('burraco.boot'); } catch { /* memoria non disponibile */ }
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js');
  refreshPush().catch(() => { /* si riprova al prossimo avvio */ });
}
