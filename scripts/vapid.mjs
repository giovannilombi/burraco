// Genera la chiave privata per le notifiche: node scripts/vapid.mjs | npx wrangler secret put VAPID_KEY
const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', k.privateKey);
process.stdout.write(JSON.stringify({ kty, crv, x, y, d }));
