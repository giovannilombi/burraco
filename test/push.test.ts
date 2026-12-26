import { describe, expect, it, vi } from 'vitest';
import { b64, encrypt, parseSub, sendPush, unb64 } from '../worker/push';

// Esempio ufficiale dell'appendice A di RFC 8291.
const sub = { endpoint: 'https://fcm.googleapis.com/x', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
describe('notifiche', () => {
  it('cifra come nell’esempio di RFC 8291', async () => {
    const pub = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
    const raw = unb64(pub), jwk = { kty: 'EC', crv: 'P-256', x: b64(raw.slice(1, 33)), y: b64(raw.slice(33)), ext: true };
    const alg = { name: 'ECDH', namedCurve: 'P-256' };
    const pair = {
      publicKey: await crypto.subtle.importKey('jwk', jwk, alg, true, []),
      privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, alg, true, ['deriveBits']),
    } as CryptoKeyPair;
    const out = await encrypt('When I grow up, I want to be a watermelon', sub, pair, unb64('DGv6ra1nlYgDCS1FRnbzlw'));
    expect(b64(out)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
  it('accetta solo i servizi di notifica dei browser', () => {
    expect(parseSub(sub)).toEqual(sub);
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.it/x', 'https://127.0.0.1/x', 'https://evil.it/push.apple.com', 'boh']) expect(parseSub({ ...sub, endpoint })).toBeNull();
    expect(parseSub({ ...sub, endpoint: 'https://web.push.apple.com/abc' })).not.toBeNull();
  });
  it('riprova se un’iscrizione appena creata risulta inesistente', async () => {
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const secret = JSON.stringify(await crypto.subtle.exportKey('jwk', k.privateKey));
    vi.stubGlobal('setTimeout', (f: () => void) => queueMicrotask(f));
    const run = async (...codes: number[]) => {
      let n = 0;
      vi.stubGlobal('fetch', async () => new Response(null, { status: codes[Math.min(n++, codes.length - 1)] }));
      return [await sendPush(sub, {}, 'x', secret, 'https://example.com'), n];
    };
    expect(await run(410, 410, 201)).toEqual([201, 3]);
    expect(await run(410)).toEqual([410, 4]);
    expect(await run(403)).toEqual([403, 1]);
    vi.unstubAllGlobals();
  });
});
