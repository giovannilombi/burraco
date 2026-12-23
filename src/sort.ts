import { rank, suit, type Card } from '../shared/cards';

/**
 * Per seme, con l'asso dove serve: dopo il K se nel seme ci sono Q o K, prima del 2 se ci sono 2 o 3.
 * Se servirebbe da entrambi i lati vince quello con più carte vicine; due assi vanno uno per lato.
 */
export function byColor(cards: Card[]): Card[] {
  const lowAces = new Set<Card>();
  for (let s = 0; s < 4; s++) {
    const own = cards.filter((c) => suit(c) === s);
    const aces = own.filter((c) => rank(c) === 1).sort((a, b) => a - b);
    const near = (...rs: number[]) => rs.filter((r) => own.some((c) => rank(c) === r)).length;
    if (aces.length === 2 || (aces.length === 1 && near(2, 3) > near(12, 13))) lowAces.add(aces[0]);
  }
  const key = (c: Card) => (suit(c) < 0 ? 999 : suit(c) * 20 + (rank(c) === 1 && !lowAces.has(c) ? 14 : rank(c)));
  return [...cards].sort((a, b) => key(a) - key(b) || a - b);
}

/** Per valore, dal 2 all'asso; i jolly in fondo. */
export function byScale(cards: Card[]): Card[] {
  const key = (c: Card) => (rank(c) === 0 ? 99 : rank(c) === 1 ? 14 : rank(c));
  return [...cards].sort((a, b) => key(a) - key(b) || suit(a) - suit(b) || a - b);
}
