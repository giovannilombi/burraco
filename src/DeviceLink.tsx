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
  if (!url) return <p>{lost ? 'Connessione assente. Riapri questa finestra quando torni online.' : 'Preparo il link…'}</p>;
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* il link resta selezionabile */ }
  };
  return (
    <>
      <p>Inquadra il codice con l’altro dispositivo, oppure mandati il link. Riprendi da questa stessa mano, e puoi tornare qui quando vuoi.</p>
      <div class="qr" role="img" aria-label="Codice QR del link" dangerouslySetInnerHTML={{ __html: qr }} />
      <output class="link" data-url={url}>{url.replace(/^https?:\/\//, '')}</output>
      <div class="row">
        {'share' in navigator && <button class="btn main" onClick={() => navigator.share({ title: 'Burraco', url }).catch(() => {})}><Icon n="share" />Manda il link</button>}
        <button class={`btn ${'share' in navigator ? '' : 'main'}`} onClick={copy}><Icon n="copy" />{copied ? 'Copiato' : 'Copia'}</button>
      </div>
      <p class="dim">Vale {LINK_MINUTES} minuti e una volta sola. È personale: chi lo apre vede le tue carte.</p>
    </>
  );
}
