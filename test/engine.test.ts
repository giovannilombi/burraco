import { describe, expect, it } from 'vitest';
import { type Card, isWild, sumPoints } from '../shared/cards';
import { byColor, byScale } from '../src/sort';
import { pack } from '../src/pack';
import { arrange, autoMove, deal, discardProblem, extend, finishProblem, grade, newMatch, play, RuleError, startMatch, viewFor, type Match, type Seat } from '../shared/engine';

const S: Record<string, number> = { p: 0, c: 1, f: 2, q: 3 };
const R = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
/** "7c" = 7 di cuori, "7c'" = secondo mazzo, "*" = jolly */
const k = (s: string): Card => {
  const d = s.endsWith("'") ? 54 : 0;
  s = s.replace("'", '');
  return s === '*' ? 52 + d : S[s.at(-1)!] * 13 + R.indexOf(s.slice(0, -1)) + d;
};
const ks = (s: string) => s.split(' ').map(k);
const g = (s: string) => { const a = arrange(ks(s)); return a && grade(a); };
const id = (s: string) => ({ ...arrange(ks(s))!, id: 1 });

describe('combinazioni', () => {
  it('valide e non valide', () => {
    for (const s of ['3c 4c 5c', 'Ac 2c 3c', 'Qc Kc Ac', '3c 4c *', '3c 5c 2p', '7c 7p 7q', '7c 7p *', 'Ac Kc 2f', '2c 3c *', '2c 2p 3c 4c'])
      expect(arrange(ks(s)), s).toBeTruthy();
    for (const s of ['3c 4c', '3c 4c 5p', 'Kc Ac 2c 3c', '3c 6c *', '3c * 2p', '7c 7p * 2f', "2c 2p 2q", "3c 3c' 4c", '3c 4c 5c * 2p', "* *' 3c"])
      expect(arrange(ks(s)), s).toBeNull();
  });
  it('gradi del burraco', () => {
    expect(g('3c 4c 5c 6c 7c 8c 9c')).toBe('puro');
    expect(g('Ac 2c 3c 4c 5c 6c 7c')).toBe('puro');
    expect(g('3c 4c 5c 6c 7c 8c *')).toBe('semipuro');
    expect(g('9c 10c Jc Qc Kc Ac *')).toBe('semipuro');
    expect(g('3c 4c 5c 7c 8c 9c *')).toBe('sporco');
    expect(g("Kc Kp Kf Kq Kc' Kp' *")).toBe('semipuro');
    expect(g("Kc Kp Kf Kq Kc' Kp' Kf'")).toBe('puro');
    expect(g('3c 4c 5c 6c 7c 8c')).toBeNull();
    expect(g('4c 5c 6c 7c 8c 9c 2c')).toBe('semipuro');
    expect(g('3c 4c 5c 6c 7c 8c 9c 10c Jc Qc Kc Ac Ac\' 2c')).toBe('puro');
  });
  it('la carta naturale libera la matta', () => {
    const m = id('3c 4c * 6c');
    expect(m.wild).toBe(2);
    expect(extend(m, [k('5c')])!.wild).toBe(4);
    expect(extend(m, [k('2p')])).toBeNull();
    expect(extend(id('7c 7p 7q'), [k('8c')])).toBeNull();
  });
});

describe('chiusura', () => {
  const bur = [id('3c 4c 5c 6c 7c 8c *')], small = [id('3c 4c 5c')];
  it('richiede un burraco e ammette la chiusura senza scarto', () => {
    expect(finishProblem([], bur, true, null)).toBeNull();
    expect(finishProblem([], small, true, null)).toBeTruthy();
    expect(finishProblem([], small, false, null)).toBeNull();
    expect(finishProblem([k('Kp')], small, true, null)).toBeTruthy();
    expect(finishProblem([k('Kp')], bur, true, null)).toBeNull();
    expect(finishProblem([k('2p')], bur, true, null)).toBeTruthy();
    expect(discardProblem(k('2p'), [k('2p')], bur, true, null)).toBeTruthy();
    expect(discardProblem(k('2p'), [k('2p')], small, false, null)).toBeNull();
  });
});

const seeded = (s: number) => (n: number) => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
};
const all = (m: Match) => {
  const h = m.hand!;
  return [...h.stock, ...h.pile, ...h.pozzetti.flat(), ...h.hands.flat(), ...h.melds.flat().flatMap((x) => x.cards)];
};
const attempt = (m: Match, s: Seat, mv: any) => {
  try { play(m, s, mv); return true; } catch (e) { if (e instanceof RuleError) return false; throw e; }
};
/** Giocatore automatico ingordo: cala tutto quello che può. */
function botTurn(m: Match, rng: (n: number) => number) {
  const s = m.hand!.turn;
  play(m, s, rng(3) ? { t: 'draw' } : { t: 'take' });
  let again = true, undo = 2;
  while (again && m.status === 'playing' && m.hand!.turn === s) {
    again = false;
    const hand = [...m.hand!.hands[s]];
    outer: for (const c of hand) for (const x of m.hand!.melds[s])
      if (extend(x, [c]) && attempt(m, s, { t: 'add', meld: x.id, cards: [c] })) { again = true; break outer; }
    if (again) continue;
    outer2: for (let i = 0; i < hand.length; i++) for (let j = i + 1; j < hand.length; j++) for (let l = j + 1; l < hand.length; l++)
      if (arrange([hand[i], hand[j], hand[l]]) && attempt(m, s, { t: 'meld', cards: [hand[i], hand[j], hand[l]] })) { again = true; break outer2; }
  }
  // Ogni tanto si ripensa: riprende qualche carta e verifica di poter ancora concludere il turno.
  while (undo-- && m.status === 'playing' && m.hand!.turn === s && m.hand!.laid!.length && !rng(3)) {
    const l = m.hand!.laid!, n = m.hand!.hands[s].length;
    play(m, s, { t: 'back', card: l[rng(l.length)] });
    expect(m.hand!.hands[s].length).toBeGreaterThan(n);
    for (const x of m.hand!.melds[s]) expect(arrange(x.cards, x.type)).toBeTruthy();
  }
  if (m.status === 'playing' && m.hand!.turn === s) play(m, s, autoMove(m));
}

describe('riprendere le carte', () => {
  const setup = (hand: string) => {
    const m = newMatch({ mode: { type: 'single' }, turnSecs: 0 }, 'A');
    startMatch(m, seeded(3), 0);
    play(m, 0, { t: 'draw' });
    m.hand!.hands[0] = ks(hand);
    return m;
  };
  const lay = (m: Match, s: string) => play(m, 0, { t: 'meld', cards: ks(s) });
  it('una carta se la combinazione regge, altrimenti tutte', () => {
    const m = setup('3c 4c 5c 6c Kp Kf');
    lay(m, '3c 4c 5c 6c');
    play(m, 0, { t: 'back', card: k('6c') });
    expect(m.hand!.melds[0][0].cards).toEqual(ks('3c 4c 5c'));
    play(m, 0, { t: 'back', card: k('3c') });
    expect(m.hand!.melds[0]).toEqual([]);
    expect(m.hand!.hands[0].length).toBe(6);
  });
  it('solo quelle del turno, e la combinazione precedente resta com’era', () => {
    const m = setup('6c 7c Kp Kf');
    const old = id('3c 4c 5c');
    m.hand!.melds[0] = m.hand!.base = [old];
    play(m, 0, { t: 'add', meld: 1, cards: ks('6c 7c') });
    expect(attempt(m, 0, { t: 'back', card: k('4c') })).toBe(false);
    play(m, 0, { t: 'back', card: k('6c') });
    expect(m.hand!.melds[0]).toEqual([old]);
    expect(m.hand!.hands[0].sort()).toEqual(ks('Kp Kf 6c 7c').sort());
  });
  it('non dopo il pozzetto né dopo lo scarto', () => {
    const m = setup('3c 4c 5c');
    lay(m, '3c 4c 5c');
    expect(m.hand!.took[0]).toBe(true);
    expect(attempt(m, 0, { t: 'back', card: k('5c') })).toBe(false);
    const n = setup('3c 4c 5c Kp Kf');
    lay(n, '3c 4c 5c');
    play(n, 0, { t: 'discard', card: k('Kp') });
    expect(attempt(n, 0, { t: 'back', card: k('5c') })).toBe(false);
    expect(viewFor(n, 1).hand!.laid).toEqual([]);
  });
});

describe('ordinamento', () => {
  it('l’asso va dove serve', () => {
    const c = (s: string) => expect(byColor(ks(s).reverse())).toEqual(ks(s));
    c('9c Qc Kc Ac');
    c('Ac 2c 3c 9c');
    c('Ac 2c 3c Kc');
    c('3c Qc Kc Ac');
    c('5c 9c Ac');
    c("Ac 3c Kc Ac'");
    c('Ap 3p 4c Kc Ac *');
    expect(byScale(ks('* Ac Kc 2p 3c'))).toEqual(ks('2p 3c Kc Ac *'));
  });
});

describe('partite simulate', () => {
  it('300 partite finiscono, senza carte perse né blocchi', () => {
    let closed = 0, exhausted = 0;
    for (let seed = 0; seed < 300; seed++) {
      const rng = seeded(seed);
      const m = newMatch({ mode: { type: 'points', target: 1005 }, turnSecs: 0 }, 'A');
      m.names[1] = 'B';
      startMatch(m, rng, 0);
      for (let i = 0; m.status !== 'over'; i++) {
        expect(i).toBeLessThan(5000);
        if (m.status === 'handover') { deal(m, rng); continue; }
        botTurn(m, rng);
        const cs = all(m);
        expect(cs.length).toBe(108);
        expect(new Set(cs).size).toBe(108);
      }
      for (const h of m.history) h.closer === null ? exhausted++ : closed++;
      expect(m.history.reduce((a, h) => a + h.seats[0].total, 0)).toBe(m.scores[0]);
      expect(Math.max(...m.scores)).toBeGreaterThanOrEqual(1005);
    }
    expect(closed).toBeGreaterThan(50);
    expect(exhausted).toBeGreaterThan(0);
  });
  it('la vista non rivela le carte dell’avversario', () => {
    const m = newMatch({ mode: { type: 'single' }, turnSecs: 0 }, 'A');
    startMatch(m, seeded(1), 0);
    play(m, 0, { t: 'draw' });
    const v = viewFor(m, 1);
    expect(v.ev!.cards).toEqual([]);
    expect(v.hand!.drawn).toEqual([]);
    expect(v.hand!.theirs).toBe(12);
    expect(v.hand!.mine).toEqual(m.hand!.hands[1]);
  });
  it('raccolta di una sola carta: non riscartabile', () => {
    const m = newMatch({ mode: { type: 'single' }, turnSecs: 0 }, 'A');
    startMatch(m, seeded(2), 0);
    const c = m.hand!.pile[0];
    play(m, 0, { t: 'take' });
    expect(attempt(m, 0, { t: 'discard', card: c })).toBe(false);
    expect(attempt(m, 0, { t: 'discard', card: m.hand!.hands[0][0] })).toBe(true);
    expect(attempt(m, 0, { t: 'draw' })).toBe(false);
  });
  it('punteggio: 108 carte valgono 1080 più 40 di pinelle', () => {
    const d = Array.from({ length: 108 }, (_, i) => i);
    expect(d.filter(isWild).length).toBe(12);
    expect(sumPoints(d)).toBe(4 * 30 + 8 * 20 + 8 * 15 + 48 * 10 + 40 * 5);
  });
});

describe('disposizione a terra', () => {
  const run = (n: number, s: number, at: number) => ({ id: at, type: 'run' as const, wild: -1, cards: Array.from({ length: n }, (_, i) => s * 13 + 2 + i) });
  const tris = (r: number, at: number) => ({ id: at, type: 'set' as const, wild: -1, cards: [r, r + 13, r + 26] });
  const check = (p: ReturnType<typeof pack>, W: number, h: number) => {
    expect(p.width).toBeLessThanOrEqual(W);
    const box = p.placed.map((x) => ({ l: x.left, r: x.left + p.w, t: x.top, b: x.top + x.total + 18 }));
    for (const [i, a] of box.entries()) {
      expect(a.b).toBeLessThanOrEqual(h);
      for (const b of box.slice(i + 1)) expect(a.l >= b.r || b.l >= a.r || a.t >= b.b || b.t >= a.b).toBe(true);
    }
  };
  it('una serie lunga e tanti tris: niente scorrimento e carte grandi', () => {
    const ms = [run(11, 0, 1), ...Array.from({ length: 10 }, (_, i) => tris(i + 2, i + 2))];
    for (const [W, h] of [[360, 175], [360, 210], [412, 280], [1150, 300]]) {
      const p = pack(ms, W, h, W > 900);
      check(p, W, h);
      expect(p.w).toBeGreaterThanOrEqual(28);
    }
    expect(pack(ms, 412, 280, false).w).toBeGreaterThanOrEqual(38);
  });
  it('poche combinazioni restano una per colonna, in ordine', () => {
    const p = pack([tris(3, 1), tris(4, 2), tris(5, 3)], 412, 280, false);
    expect(p.placed.map((x) => x.top)).toEqual([8, 8, 8]);
    expect(p.placed[0].left).toBeLessThan(p.placed[1].left);
  });
  it('non si blocca né perde combinazioni in spazi minimi', () => {
    const ms = [run(11, 0, 1), run(11, 1, 2), run(11, 2, 3), ...Array.from({ length: 9 }, (_, i) => tris(i + 2, i + 4))];
    for (const W of [0, 40, 120, 360, 800]) for (const h of [0, 20, 60, 80, 90, 120, 400])
      for (let n = 0; n <= ms.length; n++) expect(pack(ms.slice(0, n), W, h, W > h).placed.length).toBe(n);
  });
  it('nelle partite simulate non si scorre mai sul telefono', () => {
    let min = 99, n = 0;
    for (let seed = 0; seed < 60; seed++) {
      const rng = seeded(seed), m = newMatch({ mode: { type: 'single' }, turnSecs: 0 }, 'A');
      startMatch(m, rng, 0);
      while (m.status === 'playing') {
        botTurn(m, rng);
        for (const ms of m.hand!.melds) {
          const p = pack(ms, 360, 190, false);
          check(p, 360, 190);
          if (ms.length) { min = Math.min(min, p.w); n++; }
        }
      }
    }
    console.log(`disposizioni ${n}, carta più stretta ${min}px`);
  });
});
