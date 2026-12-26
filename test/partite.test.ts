import { beforeAll, expect, it, vi } from 'vitest';
import type { RoomStatus } from '../shared/protocol';

let P: typeof import('../src/Partite');
beforeAll(async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('Image', class {});
  vi.stubGlobal('addEventListener', () => {});
  P = await import('../src/Partite');
});
const s = (p: Partial<RoomStatus>) => ({ status: 'over', wait: null, yourTurn: false, ...p }) as RoomStatus;
const g = (code: string, at: number, st: Partial<RoomStatus>, o = {}) => ({ code, rival: 'Anna', mode: 'Ai 2005 punti', secs: 90, at, s: s(st), ...o });

it('una sola partita per avversario e tipo, senza nascondere chi aspetta', () => {
  const codes = (r: ReturnType<typeof g>[]) => P.pick(r as any).map((x) => x.code);
  expect(codes([g('VECCHIA', 1, {}), g('NUOVA', 2, {})])).toEqual(['NUOVA']);
  expect(codes([g('INCORSO', 1, { status: 'playing' }), g('FINITA', 2, {})])).toEqual(['INCORSO']);
  expect(codes([g('ASPETTA', 1, { wait: { kind: 'rematch', since: 1 } }), g('INCORSO', 2, { status: 'playing' })])).toEqual(['ASPETTA']);
  expect(codes([g('A', 1, {}), g('B', 2, {}, { mode: 'Ai 1005 punti', secs: 60 }), g('C', 3, {}, { rival: 'Marco' })])).toEqual(['C', 'B', 'A']);
  expect(codes([g('X', 1, { status: 'waiting' }, { rival: null }), g('Y', 2, { status: 'waiting' }, { rival: null })])).toEqual(['Y', 'X']);
});
it('minuti fino a un’ora, poi data e ora', () => {
  const now = new Date(2026, 11, 26, 15, 0).getTime(), min = 60_000;
  expect(P.ago(now - 20_000, now)).toBe('adesso');
  expect(P.ago(now - min, now)).toBe('un minuto fa');
  expect(P.ago(now - 59 * min, now)).toBe('59 minuti fa');
  expect(P.ago(new Date(2025, 0, 3, 9, 5).getTime(), now)).toMatch(/^3 gen 2025 alle 09:05$/);
});

it('l’invito dice che partita è e quando è stata creata', async () => {
  const { inviteText } = await import('../src/Home');
  const at = new Date(2026, 11, 26, 14, 5).getTime();
  expect(inviteText({ mode: { type: 'points', target: 2005 }, turnSecs: 90 }, at)).toBe('Giochiamo a burraco? Ai 2005 punti, 90 secondi per turno.\nPartita creata sabato 26 dicembre alle 14:05.');
  expect(inviteText({ mode: { type: 'single' }, turnSecs: 0 }, at)).toContain('Mano secca, senza limite di tempo.');
});
