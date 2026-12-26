import { useState } from 'preact/hooks';
import { modeLabel } from '../../shared/engine';
import { facing, KIND_LABEL, list, type TableInfo, type TableMsg, type TableOptions, type TableView } from '../../shared/tavolo';
import { Hero, NameField, timeLabel } from '../Home';
import { PushInvite, PushStatus } from '../Notifiche';
import { stamp } from '../Partite';
import { prefs, setPrefs } from '../prefs';
import { Icon } from '../ui';

const goal = (o: TableOptions) => `${modeLabel(o.mode)}, ${timeLabel(o).toLowerCase()}${o.finale ? ', finale tutti contro tutti' : ''}`;
/** Testo dell'invito: con l'ora di creazione si distingue dagli altri nella chat. */
export function tableInvite(o: TableOptions, created: number) {
  const d = new Date(created);
  const day = d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }), hour = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return `Giochiamo a burraco? ${KIND_LABEL[o.kind]}. ${goal(o)}.\nPartita creata ${day} alle ${hour}.`;
}

export function JoinTable({ info, onJoin }: { info: TableInfo; onJoin: () => void }) {
  const [name, setName] = useState(prefs.name);
  const at = info.names.filter((n) => n !== info.host);
  return (
    <main class="home">
      <Hero />
      <h1>{info.host} ti invita</h1>
      <p class="lead">{KIND_LABEL[info.options.kind]}. {goal(info.options)}. Invito creato {stamp(info.created)}.{at.length > 0 && ` Al tavolo c’è già ${list(at)}.`}</p>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) { setPrefs({ name: name.trim() }); onJoin(); } }}>
        <NameField value={name} set={setName} />
        <button class="btn main xl" disabled={!name.trim()}>Siediti al tavolo</button>
      </form>
    </main>
  );
}

/** I quattro posti: ognuno si siede dove vuole, chi ha creato la partita può anche spostare gli altri. */
function Seats({ view, send }: { view: TableView; send: (m: TableMsg) => boolean }) {
  const { you, names } = view, host = you === view.host;
  const [pick, setPick] = useState<number | null>(null);
  const tap = (i: number) => {
    if (pick !== null) {
      if (pick !== i) send({ t: 'swap', a: pick, b: i });
      return setPick(null);
    }
    if (names[i] === null) return void send({ t: 'sit', seat: i });
    if (host) setPick(i);
  };
  return (
    <>
      <div class="felt">
        <div class="oval">Il compagno<br />siede di fronte</div>
        {names.map((n, i) => {
          const us = i % 2 === you % 2, free = n === null;
          return (
            <button key={i} type="button" class={`seat p${i} ${us ? 'us' : ''} ${free ? 'free' : ''} ${pick === i ? 'pick' : ''}`} disabled={!free && !host} aria-pressed={pick === i} onClick={() => tap(i)}>
              {n ?? 'Libero'}<small>{free ? (pick !== null ? 'sposta qui' : 'tocca per sederti') : i === you ? 'sei qui' : us ? 'con te' : 'contro'}</small>
            </button>
          );
        })}
      </div>
      <p role="status">{pick !== null ? `Tocca il posto dove spostare ${pick === you ? 'te' : names[pick]}.`
        : `${names[facing(you)] ? `Giochi in coppia con ${names[facing(you)]}.` : 'Di fronte a te non c’è ancora nessuno.'}${host && names.filter(Boolean).length > 1 ? ' Tocca un nome per spostarlo.' : ''}`}</p>
    </>
  );
}

export function Lobby({ view, send, onExit, onLeave, error }: { view: TableView; send: (m: TableMsg) => boolean; onExit: () => void; onLeave: () => void; error: string | null }) {
  const { names, options: o, code } = view, n = names.length, here = names.filter((x) => x !== null).length, full = here === n, host = view.you === view.host;
  const link = `${location.origin}/t/${code}`, text = tableInvite(o, view.created);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(`${text}\n${link}`); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* il link resta selezionabile */ }
  };
  const left = n - here, share = 'share' in navigator;
  return (
    <main class="home lobby">
      <h1>{full ? 'Siete al completo' : n === 4 ? 'Scegli il posto' : 'Invita gli altri'}</h1>
      <p class="lead">{KIND_LABEL[o.kind]}. {goal(o)}.</p>
      {n === 4 ? <Seats view={view} send={send} /> : (
        <ul class="roll">{names.map((x, i) => <li key={i} class={x ? 'yes' : ''}><i aria-hidden="true">{x ? '✓' : ''}</i>{x ?? 'Posto libero'}<span>{i === view.you ? 'sei qui' : x ? 'c’è' : 'in attesa'}</span></li>)}</ul>
      )}
      {error && <p class="error" role="alert">{error}</p>}
      {full && host && <button class="btn main xl" onClick={() => send({ t: 'start' })}>Inizia la partita</button>}
      {full && !host && <p class="waiting" role="status"><i />Quando i posti vanno bene, {names[view.host]} dà il via</p>}
      {!full && (
        <>
          <p>{left === 1 ? 'Manca una persona' : `Mancano ${left} persone`}. Lo stesso link vale per tutti{n === 3 && ' e si parte appena siete in tre'}.</p>
          <p class="invite-text">{text}</p>
          <output class="link">{link.replace(/^https?:\/\//, '')}</output>
          <div class="row">
            {share && <button class="btn main xl" onClick={() => navigator.share({ title: 'Burraco', text, url: link }).catch(() => {})}><Icon n="share" />Manda il link</button>}
            <button class={`btn xl ${share ? '' : 'main'}`} onClick={copy}><Icon n="copy" />{copied ? 'Copiato' : 'Copia l’invito'}</button>
          </div>
          <PushInvite text="Ti avviso quando il tavolo è al completo, anche ad app chiusa?" />
        </>
      )}
      <nav class="links">
        <button onClick={onExit}>Torna alla home</button>
        {!host && <button onClick={onLeave}>Lascia il posto</button>}
      </nav>
      <PushStatus />
    </main>
  );
}
