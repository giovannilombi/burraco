import { useEffect, useState } from 'preact/hooks';
import { modeLabel, type Mode, type Options } from '../shared/engine';
import type { RoomInfo } from '../shared/protocol';
import { canFinale, FINALE_GAP, tableLabel, type Kind as TableKind, type TableOptions } from '../shared/tavolo';
import { PushInvite, PushStatus } from './Notifiche';
import { Calls, GameList, History, stamp, useGames } from './Partite';
import { prefs, saveGame, setPrefs, token } from './prefs';
import { Rules, SettingsForm } from './Settings';
import { CardFace, Icon, Seg, Sheet, Toggle } from './ui';

// L'evento di installazione può arrivare prima del montaggio della pagina.
let installEvent: any = null;
const installSubs = new Set<() => void>();
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; installSubs.forEach((f) => f()); });
addEventListener('appinstalled', () => { installEvent = null; installSubs.forEach((f) => f()); });

// Dal 6 alla Q. Il ritratto è solo qui: nel gioco la donna di cuori resta una carta come le altre.
const HERO = [5, 6, 7, 8, 9, 10, 11].map((i) => 13 + i);
const PORTRAIT = Object.values(import.meta.glob<string>('./assets/regina.webp', { eager: true, query: '?url', import: 'default' }))[0];
if (PORTRAIT) new Image().src = PORTRAIT;
export function Hero() {
  const [ok, setOk] = useState(false);
  return (
    <div class="hero" aria-hidden="true">
      {HERO.map((c, i) => (
        <div class="fan" key={c} style={{ '--i': i - 3 }}>
          <CardFace c={c} cls={`v ${i === 6 && ok ? 'portrait' : ''}`} />
          {i === 6 && PORTRAIT && <img src={PORTRAIT} alt="" onLoad={() => setOk(true)} style={{ visibility: ok ? 'visible' : 'hidden' }} />}
        </div>
      ))}
    </div>
  );
}
export const NameField = ({ value, set }: { value: string; set: (v: string) => void }) => (
  <label class="field"><span>Il tuo nome</span>
    <input value={value} maxLength={16} autocomplete="nickname" enterkeyhint="done" onInput={(e) => set(e.currentTarget.value)} />
  </label>
);

type Kind = '1005' | '2005' | '3005' | 'custom' | 'hands' | 'single';
export function Home({ go }: { go: (path: string) => void }) {
  const [name, setName] = useState(prefs.name);
  const [kind, setKind] = useState<Kind>('2005');
  const [target, setTarget] = useState('1500');
  const [hands, setHands] = useState(4);
  const [secs, setSecs] = useState<0 | 60 | 90>(0);
  const [people, setPeople] = useState<2 | 3 | 4>(2);
  const [ally, setAlly] = useState<'solo' | 'ally'>('solo');
  const [finale, setFinale] = useState(false);
  const [panel, setPanel] = useState<'new' | 'rules' | 'settings' | 'device' | 'history' | null>(null);
  const [deviceCode, setDeviceCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const { calls, rest, remove, answer, err: answerErr } = useGames();
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    installSubs.add(f);
    return () => void installSubs.delete(f);
  }, []);

  const mode: Mode = kind === 'hands' ? { type: 'hands', count: hands } : kind === 'single' ? { type: 'single' } : { type: 'points', target: Number(kind === 'custom' ? target : kind) };
  const table: TableKind | null = people === 4 ? 'pairs' : people === 3 ? ally : null;
  const create = async (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return setErr('Scrivi il tuo nome');
    if (mode.type === 'points' && !(Number.isInteger(mode.target) && mode.target >= 100 && mode.target <= 20000)) return setErr('Scegli un traguardo tra 100 e 20000 punti');
    setBusy(true);
    setErr('');
    setPrefs({ name: name.trim() });
    try {
      const options: Options | TableOptions = { mode, turnSecs: secs, ...(table && { kind: table, ...(finale && canFinale(table, mode) && { finale }) }) };
      const r = await fetch(table ? '/api/tavoli' : '/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: name.trim(), options, token }) });
      const b = (await r.json()) as { code?: string; error?: string };
      if (!b.code) throw new Error(b.error);
      saveGame({ code: b.code, rival: null, mode: table ? tableLabel(options as TableOptions) : modeLabel(mode), secs, at: Date.now(), ...(table && { table: true }) });
      go(`/${table ? 't' : 'p'}/${b.code}`);
    } catch (x) {
      setErr((x instanceof TypeError ? '' : (x as Error).message) || 'Connessione assente. Controlla la rete e riprova');
      setBusy(false);
    }
  };

  return (
    <main class="home">
      <Hero />
      <h1>Burraco</h1>
      <p class="lead">In due, in tre o in quattro, con chi vuoi tu.</p>
      <Calls calls={calls} answer={answer} err={answerErr} go={go} />
      <button class={`btn xl ${calls.length ? '' : 'main'}`} onClick={() => setPanel('new')}>Crea una partita</button>
      <GameList rest={rest} answer={answer} remove={remove} go={go} any={calls.length + rest.length > 0} />
      <nav class="links">
        <button onClick={() => setPanel('device')}>Continua da un altro dispositivo</button>
        <button onClick={() => setPanel('history')}>Storico</button>
        <button onClick={() => setPanel('rules')}>Regole</button>
        <button onClick={() => setPanel('settings')}>Impostazioni</button>
        {installEvent && <button onClick={() => installEvent.prompt()}>Installa l’app</button>}
      </nav>
      <PushStatus />
      {panel === 'device' && (
        <Sheet title="Continua da un altro dispositivo" onClose={() => setPanel(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            if (deviceCode.length !== 10) return;
            // Il codice non dice quanti si è al tavolo: lo si chiede al server. Senza risposta vale il gioco a due.
            const r = await fetch(`/api/tavoli/${deviceCode.slice(0, 6)}?esiste`).then((x) => x.json() as Promise<{ table?: boolean }>).catch(() => null);
            go(`/${r?.table ? 't' : 'p'}/${deviceCode.slice(0, 6)}#dispositivo=${deviceCode.slice(6)}`);
          }}>
            <p>Sul dispositivo con cui stai giocando apri il menu della partita, scegli “Cambia dispositivo” e scrivi qui il codice.</p>
            <label class="field code"><span>Codice</span>
              <input value={deviceCode.length > 6 ? `${deviceCode.slice(0, 6)}-${deviceCode.slice(6)}` : deviceCode} placeholder="ABC234-EFGH" autocapitalize="characters" autocomplete="off" spellcheck={false} autofocus
                onInput={(e) => { const v = e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10); setDeviceCode(v); e.currentTarget.value = v.length > 6 ? `${v.slice(0, 6)}-${v.slice(6)}` : v; }} />
            </label>
            <button class="btn main xl" disabled={deviceCode.length !== 10}>Riprendi la partita</button>
          </form>
        </Sheet>
      )}
      {panel === 'history' && <History onClose={() => setPanel(null)} />}
      {panel === 'rules' && <Sheet title="Regole" onClose={() => setPanel(null)}><Rules /></Sheet>}
      {panel === 'settings' && <Sheet title="Impostazioni" onClose={() => setPanel(null)}><SettingsForm /></Sheet>}
      {panel === 'new' && (
        <Sheet title="Nuova partita" onClose={() => setPanel(null)}>
          <form onSubmit={create} noValidate>
            <NameField value={name} set={setName} />
            <fieldset>
              <legend>Quanti siete</legend>
              <Seg label="Quanti siete" value={people} onChange={setPeople} options={[[2, '2'], [3, '3'], [4, '4']]} />
              {people === 3 && <Seg label="In tre" value={ally} onChange={setAlly} options={[['solo', 'Ognuno per sé'], ['ally', 'Con alleanza']]} />}
              {people > 2 && <p class="dim">{people === 4 ? 'Due coppie. Ognuno sceglie il posto: il compagno è chi siede di fronte.' : ally === 'solo' ? 'Tre pozzetti da undici, uno a testa.' : 'Chi finisce per primo le carte prende il pozzetto da diciotto e gioca contro gli altri due.'}</p>}
            </fieldset>
            <fieldset>
              <legend>Come si vince</legend>
              <div class="modes">
                {([['1005', '1005', 'punti'], ['2005', '2005', 'punti'], ['3005', '3005', 'punti'], ['custom', 'Custom', 'punti a scelta'], ['hands', 'Chiusure', 'mani fisse'], ['single', 'Libero', 'mano secca']] as [Kind, string, string][]).map(([k, a, b]) => (
                  <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}><b>{a}</b><span>{b}</span></button>
                ))}
              </div>
              {kind === 'custom' && <label class="field"><span>Punti da raggiungere</span><input type="number" inputMode="numeric" min={100} max={20000} value={target} onInput={(e) => setTarget(e.currentTarget.value)} /></label>}
              {kind === 'hands' && (
                <div class="stepper"><span>Numero di mani</span>
                  <button type="button" aria-label="Una in meno" disabled={hands <= 1} onClick={() => setHands(hands - 1)}>−</button><b>{hands}</b>
                  <button type="button" aria-label="Una in più" disabled={hands >= 30} onClick={() => setHands(hands + 1)}>+</button>
                </div>
              )}
              <p class="dim">{mode.type === 'points' ? 'Vince chi supera il traguardo a fine mano. ' + (people === 2 ? 'Se lo superate entrambi, chi ha più punti.' : 'Se lo superate in più di uno, chi ha più punti.') : mode.type === 'hands' ? 'Alla fine delle mani vince chi ha più punti.' : 'Una sola mano: vince chi fa più punti.'}</p>
              {table && canFinale(table, mode) && mode.type === 'points' && (
                <>
                  <Toggle on={finale} set={setFinale}>Finale tutti contro tutti</Toggle>
                  {finale && <p class="dim">Quando qualcuno arriva a {mode.target - FINALE_GAP} punti si gioca ognuno per sé, con tre pozzetti da undici.</p>}
                </>
              )}
            </fieldset>
            <fieldset>
              <legend>Tempo per turno</legend>
              <Seg label="Tempo per turno" value={secs} onChange={setSecs} options={[[0, 'Senza limite'], [60, '60 secondi'], [90, '90 secondi']]} />
            </fieldset>
            {err && <p class="error" role="alert">{err}</p>}
            <button class="btn main xl" disabled={busy}>{busy ? 'Creo la partita…' : 'Crea e invita'}</button>
          </form>
        </Sheet>
      )}
    </main>
  );
}

export const timeLabel = (o: Options) => (o.turnSecs ? `${o.turnSecs} secondi per turno` : 'Senza limite di tempo');

export function Join({ info, onJoin }: { info: RoomInfo; onJoin: () => void }) {
  const [name, setName] = useState(prefs.name);
  return (
    <main class="home">
      <Hero />
      <h1>{info.host} ti sfida</h1>
      <p class="lead">{modeLabel(info.options.mode)}. {timeLabel(info.options)}. Invito creato {stamp(info.created)}.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) { setPrefs({ name: name.trim() }); onJoin(); } }}>
        <NameField value={name} set={setName} />
        <button class="btn main xl" disabled={!name.trim()}>Entra e gioca</button>
      </form>
    </main>
  );
}

/** Testo dell'invito: con l'ora di creazione, sempre uguale per lo stesso link, si distingue dagli altri nella chat. */
export function inviteText(o: Options, created: number) {
  const d = new Date(created);
  const day = d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }), hour = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return `Giochiamo a burraco? ${modeLabel(o.mode)}, ${timeLabel(o).toLowerCase()}.\nPartita creata ${day} alle ${hour}.`;
}

export function Lobby({ code, options, created, onExit }: { code: string; options: Options; created: number; onExit: () => void }) {
  const link = `${location.origin}/p/${code}`, text = inviteText(options, created);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(`${text}\n${link}`); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* il link resta selezionabile */ }
  };
  return (
    <main class="home lobby">
      <Hero />
      <h1>Invita chi vuoi battere</h1>
      <p class="lead">Si parte appena entra il secondo giocatore, poi il link si blocca.</p>
      <p class="invite-text">{text}</p>
      <output class="link">{link.replace(/^https?:\/\//, '')}</output>
      <div class="row">
        {'share' in navigator && <button class="btn main xl" onClick={() => navigator.share({ title: 'Burraco', text, url: link }).catch(() => {})}><Icon n="share" />Manda il link</button>}
        <button class={`btn xl ${'share' in navigator ? '' : 'main'}`} onClick={copy}><Icon n="copy" />{copied ? 'Copiato' : 'Copia l’invito'}</button>
      </div>
      <p class="waiting"><i />Aspetto l’avversario</p>
      <PushInvite text="Ti avviso quando l’avversario entra, anche ad app chiusa?" />
      <nav class="links"><button onClick={onExit}>Torna alla home</button></nav>
      <PushStatus />
    </main>
  );
}

export const Notice = ({ title, text, onExit, action = 'Torna alla home' }: { title: string; text: string; onExit: () => void; action?: string }) => (
  <main class="home"><Hero /><h1>{title}</h1><p class="lead">{text}</p><button class="btn main xl" onClick={onExit}>{action}</button></main>
);
