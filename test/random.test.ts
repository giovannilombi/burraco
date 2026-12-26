import { expect, it } from 'vitest';
import { newMatch, startMatch } from '../shared/engine';
import { rng } from '../worker/random';

/** Distribuzioni vere, con il generatore usato dal server. Soglie larghe: un mazzo equo le supera praticamente sempre. */
it('ogni carta ha la stessa probabilità di finire in ogni posto', () => {
  const N = 60_000, hand = Array(108).fill(0), top = Array(108).fill(0), hands = new Set<string>();
  let first = 0, near = 0, broken = 0;
  for (let k = 0; k < N; k++) {
    const m = newMatch({ mode: { type: 'single' }, turnSecs: 0 }, 'A');
    startMatch(m, rng, rng(2) as 0 | 1);
    const h = m.hand!;
    if (new Set([...h.hands.flat(), ...h.pozzetti.flat(), ...h.stock, ...h.pile]).size !== 108) broken++;
    for (const c of h.hands[0]) hand[c]++;
    top[h.stock[h.stock.length - 1]]++;
    first += h.turn;
    const s = [...h.hands[0]].sort((a, b) => a - b);
    for (let i = 1; i < s.length; i++) if (s[i] === s[i - 1] + 1) near++;
    hands.add(s.join());
  }
  const chi = (o: number[], e: number, v = 1) => o.reduce((a, x) => a + (x - e) ** 2 / (e * v), 0);
  const r = { chiMano: chi(hand, (N * 11) / 108, 97 / 107), chiTallone: chi(top, N / 108), comincia: first / N, vicine: near / N, attese: 110 / 108, doppie: N - hands.size, broken };
  if (process.env.CASO) process.stderr.write(JSON.stringify(r) + '\n');
  expect(r.broken).toBe(0);
  expect(r.doppie).toBe(0);
  expect(r.chiMano).toBeLessThan(200);
  expect(r.chiTallone).toBeLessThan(200);
  expect(Math.abs(r.comincia - 0.5)).toBeLessThan(0.015);
  expect(Math.abs(r.vicine - r.attese)).toBeLessThan(0.03);
}, 60_000);
