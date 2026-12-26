import { describe, expect, it } from 'vitest';
import { type Card } from '../shared/cards';
import { arrange, autoMove, deal, extend, newMatch, play, RuleError, startMatch, type Move, type Seat } from '../shared/engine';
import { packAll, packPair } from '../src/tavolo/pack';
import { abortTable, alliance, autoTable, dealTable, half, isDraw, list, newTable, parseTableOptions, playTable, startTable, tableView, type Kind, type TableMatch, type TableOptions } from '../shared/tavolo';

const R = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'], S: Record<string, number> = { p: 0, c: 1, f: 2, q: 3 };
const k = (s: string): Card => {
  const d = s.endsWith("'") ? 54 : 0;
  s = s.replace("'", '');
  return s === '*' ? 52 + d : S[s.at(-1)!] * 13 + R.indexOf(s.slice(0, -1)) + d;
};
const ks = (s: string) => s.split(' ').map(k);
const meld = (s: string, id: number) => ({ ...arrange(ks(s))!, id });
const seeded = (s: number) => (n: number) => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
};
const opts = (kind: Kind, mode: TableOptions['mode'] = { type: 'points', target: 1005 }, finale = false): TableOptions => ({ kind, mode, turnSecs: 0, ...(finale && { finale }) });
const table = (kind: Kind, seed = 1, o = opts(kind)) => {
  const m = newTable(o, 'A');
  m.names = m.names.map((_, i) => 'ABCD'[i]);
  startTable(m, seeded(seed), 0);
  return m;
};
const all = (m: TableMatch) => {
  const h = m.hand!;
  return [...h.stock, ...h.pile, ...h.pozzetti.flat(), ...h.hands.flat(), ...h.melds.flat().flatMap((x) => x.cards)];
};
const attempt = (f: () => void) => { try { f(); return true; } catch (e) { if (e instanceof RuleError) return false; throw e; } };

/** Un turno ingordo, su qualunque motore: `go` esegue la mossa e dice se era ammessa. */
function turn(rng: (n: number) => number, st: () => { hand: Card[]; melds: ReturnType<typeof meld>[]; laid: Card[]; on: boolean }, go: (m: Move) => boolean, auto: () => Move) {
  go(rng(3) ? { t: 'draw' } : { t: 'take' });
  for (let again = true; again && st().on;) {
    again = false;
    const { hand, melds } = st();
    a: for (const c of [...hand]) for (const x of melds) if (extend(x, [c]) && go({ t: 'add', meld: x.id, cards: [c] })) { again = true; break a; }
    if (again) continue;
    b: for (let i = 0; i < hand.length; i++) for (let j = i + 1; j < hand.length; j++) for (let l = j + 1; l < hand.length; l++) {
      const cards = [hand[i], hand[j], hand[l]];
      if (arrange(cards) && go({ t: 'meld', cards })) { again = true; break b; }
    }
  }
  for (let undo = 2; undo-- && st().on && st().laid.length && !rng(3);) go({ t: 'back', card: st().laid[rng(st().laid.length)] });
  if (st().on) go(auto());
}
function bot(m: TableMatch, rng: (n: number) => number) {
  const s = m.hand!.turn, h = () => m.hand!;
  turn(rng, () => ({ hand: h().hands[s], melds: h().melds[h().side[s]] as any, laid: h().laid, on: m.status === 'playing' && h().turn === s }), (mv) => attempt(() => playTable(m, s, mv)), () => autoTable(m));
}

describe('stesse regole dell’uno contro uno', () => {
  it('600 partite in due: stati e punti identici mossa per mossa', () => {
    let moves = 0;
    for (let seed = 0; seed < 600; seed++) {
      const options = { mode: { type: 'points' as const, target: 1005 }, turnSecs: 0 as const };
      const a = newMatch(options, 'A'), b = newTable({ ...options, kind: 'solo' }, 'A', 2), start = seed % 2;
      a.names[1] = b.names[1] = 'B';
      startMatch(a, seeded(seed), start as Seat);
      startTable(b, seeded(seed), start);
      const rng = seeded(seed + 5000);
      const same = () => {
        moves++;
        const { side, ...h } = b.hand!;
        const x = JSON.stringify([a.status, a.scores, a.starter, a.turns ?? 0, a.ev, { laid: [], base: [], ...a.hand }, a.winner === 'draw' ? [0, 1] : a.winner === null ? [] : [a.winner]].map(sort));
        const y = JSON.stringify([b.status, b.scores, b.starter, b.turns, b.ev, h, b.winners].map(sort));
        if (x !== y) expect(y).toBe(x);
      };
      same();
      for (let hand = 0; a.status !== 'over';) {
        if (a.status === 'handover') { hand++; deal(a, seeded(seed * 100 + hand)); dealTable(b, seeded(seed * 100 + hand)); same(); continue; }
        const s = a.hand!.turn, h = () => a.hand!;
        turn(rng, () => ({ hand: h().hands[s], melds: h().melds[s] as any, laid: h().laid ?? [], on: a.status === 'playing' && h().turn === s }), (mv) => {
          const x = attempt(() => play(a, s, mv)), y = attempt(() => playTable(b, s, mv));
          expect(y).toBe(x);
          same();
          return x;
        }, () => { const x = autoMove(a); expect(autoTable(b)).toEqual(x); return x; });
      }
      expect(b.history.map((r) => [r.closer, r.sides.map(({ seats, each, ...x }) => x)])).toEqual(a.history.map((r) => [r.closer, r.seats]));
    }
    console.log(`stati confrontati: ${moves}`);
  }, 120_000);
});
const sort = (v: any): any => (Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter((x) => v[x] !== undefined).map((x) => [x, sort(v[x])])) : v);

describe('distribuzione', () => {
  it('carte, pozzetti e tallone di ogni tavolo', () => {
    const d = (m: TableMatch) => [m.hand!.hands.map((x) => x.length), m.hand!.pozzetti.map((x) => x.length), m.hand!.stock.length, m.hand!.pile.length];
    expect(d(table('pairs'))).toEqual([[11, 11, 11, 11], [11, 11], 41, 1]);
    expect(d(table('solo'))).toEqual([[11, 11, 11], [11, 11, 11], 41, 1]);
    expect(d(table('ally'))).toEqual([[11, 11, 11], [11, 18], 45, 1]);
    expect(table('pairs').hand!.side).toEqual([0, 1, 0, 1]);
  });
  it('il finale tutti contro tutti comincia 505 punti prima del traguardo', () => {
    const o = opts('ally', { type: 'points', target: 2005 }, true), m = table('ally', 1, o);
    m.scores = [1495, 0, 0];
    expect(alliance(m)).toBe(true);
    m.scores = [0, 1500, 0];
    expect(alliance(m)).toBe(false);
    dealTable(m, seeded(4));
    expect(m.hand!.pozzetti.map((x) => x.length)).toEqual([11, 11, 11]);
    expect(m.hand!.alone).toBeUndefined();
    expect(alliance({ ...m, options: opts('ally', { type: 'points', target: 2005 }) })).toBe(true);
  });
});

describe('alleanza', () => {
  /** B cala tutto e prende il pozzetto da 18. */
  const allied = () => {
    const m = table('ally'), h = m.hand!;
    h.melds[0] = [meld('3c 4c 5c', 50)];
    h.melds[2] = [meld('7p 7q 7f', 51)];
    h.turn = 1; h.phase = 'play'; h.hands[1] = ks('8c 9c 10c');
    playTable(m, 1, { t: 'meld', cards: ks('8c 9c 10c') });
    return m;
  };
  it('chi finisce le carte prende il 18, gli altri due uniscono i tavoli', () => {
    const m = allied(), h = m.hand!;
    expect([h.alone, h.hands[1].length, h.pozzetti.map((x) => x.length), h.side, h.took]).toEqual([1, 18, [11], [0, 1, 0], [false, true, false]]);
    expect(h.melds.map((x) => x.map((y) => y.id))).toEqual([[50, 51], [1], []]);
    expect(m.ev!.ally).toBe(true);
    // Il compagno attacca alla combinazione dell'altro e prende l'11, che vale per tutti e due.
    h.turn = 2; h.phase = 'play'; h.hands[2] = ks('6c');
    playTable(m, 2, { t: 'add', meld: 50, cards: ks('6c') });
    expect([h.took[0], h.hands[2].length, h.pozzetti.length, m.ev!.ally]).toEqual([true, 11, 0, undefined]);
  });
  it('la coppia segna la metà, arrotondata per eccesso al multiplo di cinque', () => {
    expect([585, 590, 580, -100, -105, -95, 0, 5].map(half)).toEqual([295, 295, 290, -50, -50, -45, 0, 5]);
    const m = allied(), h = m.hand!;
    h.took[0] = true;
    h.hands = [ks('Kp'), ks('Kq Kf'), ks('5q')];
    h.turn = 0; h.phase = 'play'; h.melds[0] = [meld('3c 4c 5c 6c 7c 8c 9c', 50)];
    playTable(m, 0, { t: 'discard', card: k('Kp') });
    const [pair, solo] = m.history[0].sides;
    expect(pair).toMatchObject({ seats: [0, 2], puro: 1, close: 100, pozzetto: 0, left: -5, total: 45 + 200 + 100 - 5, each: 170 });
    expect(solo).toMatchObject({ seats: [1], close: 0, left: -20, total: 10, each: 10 });
    expect(m.scores).toEqual([170, 10, 170]);
  });
  it('nessuno prende il pozzetto: ognuno i suoi punti, con −100', () => {
    const m = table('ally'), h = m.hand!;
    h.stock.length = 3;
    playTable(m, 0, { t: 'draw' });
    playTable(m, 0, autoTable(m));
    expect(m.history[0].sides.map((x) => [x.seats, x.pozzetto])).toEqual([[[0], -100], [[1], -100], [[2], -100]]);
    expect(m.scores).toEqual(m.history[0].sides.map((x) => x.total));
  });
});

describe('a coppie', () => {
  it('combinazioni e pozzetto in comune, chiude uno solo e si sottraggono le due mani', () => {
    const m = table('pairs'), h = m.hand!;
    h.melds[0] = [meld('3c 4c 5c 6c 7c 8c', 50)]; h.took = [true, false];
    h.hands = [ks('9c Kp'), ks('Ap'), ks('* 2p'), ks('3p')];
    h.phase = 'play'; h.base = h.melds[0];
    playTable(m, 0, { t: 'add', meld: 50, cards: ks('9c') });
    playTable(m, 0, { t: 'discard', card: k('Kp') });
    expect(m.history[0]).toMatchObject({ closer: 0, sides: [{ seats: [0, 2], left: -50, close: 100, pozzetto: 0 }, { seats: [1, 3], left: -20, close: 0, pozzetto: -100 }] });
    expect(m.scores).toEqual([295, -120, 295, -120]);
  });
  it('pareggio solo tra le coppie', () => {
    expect([isDraw([0, 2], 4), isDraw([0, 1, 2, 3], 4), isDraw([1], 3), isDraw([0, 2], 3)]).toEqual([false, true, false, true]);
  });
});

describe('partite intere', () => {
  for (const [kind, finale] of [['solo'], ['ally'], ['ally', true], ['pairs']] as [Kind, boolean?][]) it(`${kind}${finale ? ' con finale' : ''}: 108 carte, nessun blocco, niente carte altrui nelle viste`, () => {
    let hands = 0, closed = 0, allied = 0;
    for (let seed = 0; seed < 120; seed++) {
      const m = table(kind, seed, opts(kind, { type: 'points', target: 1005 }, finale)), rng = seeded(seed + 900);
      for (let i = 0; m.status !== 'over'; i++) {
        expect(i).toBeLessThan(9000);
        if (m.status === 'handover') {
          const three = finale && Math.max(...m.scores) >= 500;
          dealTable(m, rng);
          if (kind === 'ally') expect(m.hand!.pozzetti.length).toBe(three ? 3 : 2);
          continue;
        }
        const s = m.hand!.turn;
        bot(m, rng);
        const cs = all(m), h = m.hand!;
        expect([cs.length, new Set(cs).size]).toEqual([108, 108]);
        if (m.status === 'playing') expect(h.turn).toBe((s + 1) % m.names.length);
        for (let you = 0; you < m.names.length; you++) {
          const v = tableView(m, you), seen = new Set<Card>();
          JSON.stringify([v.hand, v.ev?.cards], (key, x) => { if (Array.isArray(x) && ['mine', 'pile', 'cards', 'drawn', 'laid'].includes(key)) x.forEach((c) => seen.add(c)); return x; });
          for (const c of v.ev?.cards ?? []) seen.add(c);
          if (typeof v.hand!.forbidden === 'number') seen.add(v.hand!.forbidden);
          const hidden = [...h.stock, ...h.pozzetti.flat(), ...h.hands.flatMap((x, i) => (i === you ? [] : x))];
          // Le carte raccolte dagli scarti o riprese da terra le hanno viste tutti.
          const open = m.ev && ['take', 'back'].includes(m.ev.type) ? m.ev.cards : [];
          expect(hidden.filter((c) => seen.has(c) && !open.includes(c))).toEqual([]);
          expect(v.hand!.mine).toEqual(h.hands[you]);
        }
      }
      for (const r of m.history) { hands++; if (r.closer !== null) closed++; if (r.sides.some((x) => x.seats.length === 2)) allied++; }
      expect(m.scores).toEqual(m.scores.map((_, i) => m.history.reduce((a, r) => a + r.sides.find((x) => x.seats.includes(i))!.each, 0)));
      expect(isDraw(m.winners, m.names.length)).toBe(false);
      if (kind === 'pairs') expect([m.scores[0], m.scores[1]]).toEqual([m.scores[2], m.scores[3]]);
    }
    console.log(`${kind}: ${hands} mani, ${closed} chiuse, ${allied} con una squadra di due`);
    if (kind === 'solo') expect(allied).toBe(0);
  }, 120_000);
  it('chiusa di comune accordo: nessun vincitore', () => {
    const m = table('solo');
    abortTable(m);
    expect([m.status, m.winners, m.aborted]).toEqual(['over', [], true]);
  });
});

it('opzioni', () => {
  const p = (x: any) => parseTableOptions({ mode: { type: 'points', target: 2005 }, turnSecs: 60, ...x });
  expect(p({ kind: 'pairs', finale: true })).toEqual({ kind: 'pairs', mode: { type: 'points', target: 2005 }, turnSecs: 60 });
  expect(p({ kind: 'ally', finale: true })!.finale).toBe(true);
  expect(p({ kind: 'ally', finale: true, mode: { type: 'single' } })!.finale).toBeUndefined();
  expect([p({ kind: 'toString' }), p({}), p({ kind: 'solo', turnSecs: 5 })]).toEqual([null, null, null]);
  expect([list(['Anna']), list(['Anna', 'Marco']), list(['Anna', 'Marco', 'Lucia'])]).toEqual(['Anna', 'Anna e Marco', 'Anna, Marco e Lucia']);
});

describe('disposizione sugli schermi', () => {
  it('in partite simulate tutto sta nello spazio, e il riassunto non serve quasi mai', () => {
    const seen = { full: 0, narrow: 0, list: 0, fold: 0, cut: 0 };
    let smallest = 99;
    // Altezze di avversari e di chi gioca, misurate nel browser (in quattro, il caso più stretto): 5 pollici, 6,5 pollici, computer.
    const where: Record<string, number> = {};
    for (const [W, up, down, wide] of [[360, 151, 122, false], [412, 292, 220, false], [1150, 275, 242, true]] as const)
      for (const kind of ['solo', 'ally', 'pairs'] as Kind[]) for (let seed = 0; seed < 40; seed++) {
        const m = table(kind, seed, opts(kind, { type: 'single' })), rng = seeded(seed + 77);
        while (m.status === 'playing') {
          bot(m, rng);
          const h = m.hand!, mine = h.side[0], foes = [...new Set(h.side)].filter((s) => s !== mine);
          const duo = foes.length > 1 ? packPair(h.melds[foes[0]], h.melds[foes[1]], W, up, wide) : null;
          const zones = duo ? [[duo.packs[0], W * duo.left, up], [duo.packs[1], W * (1 - duo.left), up]] as const : [[packAll([{ melds: h.melds[foes[0]], W, h: up }], wide)[0], W, up]] as const;
          for (const [P, w, H] of [...zones, [packAll([{ melds: h.melds[mine], W, h: down }], wide)[0], W, down] as const]) {
            seen[P.mode]++;
            if (P.mode === 'list') where[`${W} ${kind} ${H}`] = (where[`${W} ${kind} ${H}`] ?? 0) + 1;
            if (P.mode === 'narrow') smallest = Math.min(smallest, P.f);
            if (P.mode === 'narrow') for (const p of P.placed) {
              if (p.fold) seen.fold++;
              if (p.tops.some((t, i) => i && i !== p.fold && t - p.tops[i - 1] < P.f * 0.7)) seen.cut++;
            }
            for (const p of P.placed) if (p.left + P.w * (p.fold ? 2 : 1) > w + 0.5 || p.top + p.total > H) throw new Error(`fuori: ${kind} ${seed} ${P.mode}`);
          }
        }
      }
    console.log(`carte intere ${seen.full}, strette ${seen.narrow}, riassunto ${seen.list}, carattere minimo ${smallest}, combinazioni piegate ${seen.fold}, con numeri tagliati ${seen.cut}`, where);
    expect(seen.list).toBeLessThan((seen.full + seen.narrow) * 0.005);
    expect(smallest).toBeGreaterThanOrEqual(13);
  }, 120_000);
});
