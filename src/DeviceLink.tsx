import { useEffect, useState } from 'preact/hooks';
import { LINK_MINUTES } from '../shared/protocol';
import { Icon } from './ui';

export function DeviceLink({ url, lost }: { url: string | null; lost: boolean }) {
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setQr('');
    let off = false;
    if (url) void import('uqr').then(({ renderSVG }) => { if (!off) setQr(renderSVG(url, { border: 0 })); }).catch(() => {});
    return () => { off = true; };
  }, [url]);
  if (!url) return <p>{lost ? 'Connessione assente. Riapri questa finestra quando torni online.' : 'Preparo il codice…'}</p>;
  const [, room, pin] = url.match(/\/p\/(\w+)#dispositivo=(\w+)$/)!;
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* resta il codice da scrivere */ }
  };
  return (
    <>
      <div class="ways">
        <section>
          <h3>Passa al telefono</h3>
          <p>Inquadra il codice con la fotocamera.</p>
          <div class="qr" role="img" aria-label="Codice QR del link" dangerouslySetInnerHTML={{ __html: qr }} />
        </section>
        <section class="to-pc">
          <h3>Passa al computer</h3>
          <p>Apri <b>{location.host}</b>, scegli “Continua da un altro dispositivo” e scrivi:</p>
          <output class="code-big" data-url={url}>{room}-{pin}</output>
        </section>
      </div>
      <div class="row">
        {'share' in navigator && <button class="btn" onClick={() => navigator.share({ title: 'Burraco', url }).catch(() => {})}><Icon n="share" />Manda il link</button>}
        <button class="btn" onClick={copy}><Icon n="copy" />{copied ? 'Copiato' : 'Copia il link'}</button>
      </div>
      <p class="dim">Vale {LINK_MINUTES} minuti e una volta sola. È personale: chi lo usa vede le tue carte. Poi puoi giocare da entrambi.</p>
    </>
  );
}
