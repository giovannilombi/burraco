// Ciò che serve sia al gioco a due sia ai tavoli da tre e da quattro.
import type { Room } from './index';
import type { Table } from './tavolo';
import { rng } from './random';

export interface Env {
  ROOMS: DurableObjectNamespace<Room>; TABLES: DurableObjectNamespace<Table>; ASSETS: Fetcher;
  /** Chiave privata per le notifiche (JWK, segreto del Worker). Senza, le notifiche sono spente. */
  VAPID_KEY?: string;
  /** Solo nelle prove locali: host di un finto servizio di notifica. */
  PUSH_TEST_HOST?: string;
}

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const IDLE_MS = 14 * 24 * 3600_000;
/** Tra un avviso "è al tavolo" e il successivo. */
export const HERE_MS = 10 * 60_000;
export const SITE = 'https://burraco.giovanni-lombi.workers.dev';
export const CODE = /^[A-Z2-9]{6}$/;

export const randomCode = (n: number) => Array.from({ length: n }, () => ALPHABET[rng(ALPHABET.length)]).join('');
export const cleanName = (x: unknown) =>
  typeof x === 'string' ? [...x.replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, 16).join('') : '';
export const validToken = (x: unknown): x is string => typeof x === 'string' && x.length >= 20 && x.length <= 64;
export const json = (v: unknown, status = 200) => Response.json(v, { status, headers: { 'cache-control': 'no-store' } });
