/** Una carta è un intero 0..107: due mazzi da 54 (52 carte + 2 jolly). */
export type Card = number;

export const isJolly = (c: Card) => c % 54 >= 52;
/** 1 = asso … 13 = K, 0 = jolly */
export const rank = (c: Card) => (isJolly(c) ? 0 : ((c % 54) % 13) + 1);
/** 0 picche, 1 cuori, 2 fiori, 3 quadri, -1 jolly */
export const suit = (c: Card) => (isJolly(c) ? -1 : Math.floor((c % 54) / 13));
/** Jolly o pinella */
export const isWild = (c: Card) => isJolly(c) || rank(c) === 2;

export const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const RANK_NAMES = ['jolly', 'asso', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUIT_NAMES = ['picche', 'cuori', 'fiori', 'quadri'];
export const cardName = (c: Card) => (isJolly(c) ? 'jolly' : `${RANK_NAMES[rank(c)]} di ${SUIT_NAMES[suit(c)]}`);

export function points(c: Card): number {
  const r = rank(c);
  if (r === 0) return 30;
  if (r === 2) return 20;
  if (r === 1) return 15;
  return r >= 8 ? 10 : 5;
}
export const sumPoints = (cs: Card[]) => cs.reduce((a, c) => a + points(c), 0);
