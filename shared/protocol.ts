import type { Move, Options, View } from './engine';

export type ClientMsg =
  | { t: 'hello'; token: string; name: string }
  | { t: 'move'; move: Move }
  | { t: 'ack' }
  | { t: 'next' }
  | { t: 'rematch' }
  | { t: 'resign' }
  | { t: 'react'; i: number };

export type ServerMsg =
  | { t: 'state'; view: View }
  | { t: 'err'; msg: string }
  | { t: 'react'; i: number }
  | { t: 'full' }
  | { t: 'gone' };

export interface RoomInfo { host: string; options: Options; full: boolean }

export const REACTIONS = ['👏', '😂', '😱', '😤', '🍀', '⏳'];
/** Secondi per premere OK nell'avviso, e secondi extra concessi dopo l'OK. */
export const ALERT_SECS = 10;
export const EXTRA_SECS = 15;
