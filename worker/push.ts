// Notifiche Web Push: cifratura del messaggio (RFC 8291) e firma del server (VAPID, RFC 8292), solo con WebCrypto.
import type { PushSub } from '../shared/protocol';

const enc = new TextEncoder();
export const b64 = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const cat = (...p: Uint8Array<ArrayBufferLike>[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of p) { out.set(x, o); o += x.length; }
  return out;
};
const EC = { name: 'ECDH', namedCurve: 'P-256' };
async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

/** Coppia di chiavi e sale si passano solo nei test. */
export async function encrypt(text: string, sub: PushSub, pair?: CryptoKeyPair, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const ua = unb64(sub.p256dh);
  const mine = pair ?? ((await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair);
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', mine.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey('raw', ua, EC, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as any, mine.privateKey, 256));
  const one = new Uint8Array([1]);
  const ikm = await hmac(await hmac(unb64(sub.auth), shared), cat(enc.encode('WebPush: info\0'), ua, pub, one));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode('Content-Encoding: aes128gcm\0'), one))).slice(0, 16);
  const iv = (await hmac(prk, cat(enc.encode('Content-Encoding: nonce\0'), one))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, pub.length]), pub, body);
}

/** Chiave pubblica che il browser usa per iscriversi, ricavata da quella privata (JWK). */
export function publicKey(secret: string): string {
  const k = JSON.parse(secret) as JsonWebKey;
  return b64(cat(new Uint8Array([4]), unb64(k.x!), unb64(k.y!)));
}

async function authorization(endpoint: string, secret: string, site: string) {
  const part = (v: unknown) => b64(enc.encode(JSON.stringify(v)));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: site })}`;
  const { kty, crv, x, y, d } = JSON.parse(secret) as JsonWebKey;
  const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body));
  return `vapid t=${body}.${b64(sig)}, k=${publicKey(secret)}`;
}

/** Solo i servizi di notifica dei browser: il server non deve chiamare indirizzi qualsiasi. */
const HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/;
export function parseSub(x: any, testHost?: string): PushSub | null {
  try {
    const u = new URL(x.endpoint);
    if (String(x.endpoint).length > 1000) return null;
    if (!(u.protocol === 'https:' && !u.port && HOSTS.test(u.hostname)) && !(testHost && u.host === testHost)) return null;
    if (unb64(x.p256dh).length !== 65 || unb64(x.auth).length !== 16) return null;
    return { endpoint: x.endpoint, p256dh: x.p256dh, auth: x.auth };
  } catch { return null; }
}

/** Risponde con lo stato HTTP del servizio: 404 e 410 dicono che l'iscrizione non esiste più. */
async function send(sub: PushSub, data: unknown, topic: string, secret: string, site: string): Promise<number> {
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      authorization: await authorization(sub.endpoint, secret, site),
      'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream',
      ttl: '86400', urgency: 'high', topic,
    },
    body: await encrypt(JSON.stringify(data), sub),
  });
  if (!r.ok) console.warn('Notifica non accettata', r.status, new URL(sub.endpoint).hostname);
  return r.status;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * Un'iscrizione appena creata può risultare inesistente (404 o 410) per alcuni secondi, poi funziona:
 * si riprova prima di darla per persa. Lo stesso per i guasti momentanei del servizio.
 */
export async function sendPush(...args: Parameters<typeof send>): Promise<number> {
  let status = 0;
  for (const wait of [0, 2500, 4000, 6000]) {
    if (wait) await pause(wait);
    status = await send(...args).catch(() => 0);
    if (status >= 200 && status < 300) return status;
    if (status && status !== 404 && status !== 410 && status !== 429 && status < 500) break;
  }
  return status;
}
