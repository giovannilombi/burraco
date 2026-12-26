/** Intero uniforme in [0, n) da sorgente crittografica. */
export function rng(n: number): number {
  const lim = Math.floor(0x1_0000_0000 / n) * n;
  const b = new Uint32Array(1);
  do crypto.getRandomValues(b); while (b[0] >= lim);
  return b[0] % n;
}
