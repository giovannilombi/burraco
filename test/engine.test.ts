import { describe, expect, it } from 'vitest';
import { type Card, isWild, sumPoints } from '../shared/cards';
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
  let again = true;
  while (again && m.status === 'playing' && m.hand!.turn === s) {
    again = false;
    const hand = [...m.hand!.hands[s]];
    outer: for (const c of hand) for (const x of m.hand!.melds[s])
      if (extend(x, [c]) && attempt(m, s, { t: 'add', meld: x.id, cards: [c] })) { again = true; break outer; }
    if (again) continue;
    outer2: for (let i = 0; i < hand.length; i++) for (let j = i + 1; j < hand.length; j++) for (let l = j + 1; l < hand.length; l++)
      if (arrange([hand[i], hand[j], hand[l]]) && attempt(m, s, { t: 'meld', cards: [hand[i], hand[j], hand[l]] })) { again = true; break outer2; }
  }
  if (m.status === 'playing' && m.hand!.turn === s) play(m, s, autoMove(m));
}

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
