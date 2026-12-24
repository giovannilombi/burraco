import type { Move, Options, View } from './engine';

export type ClientMsg =
  | { t: 'hello'; token: string; name: string; link?: string }
  /** Chiede un link per continuare su un altro dispositivo. */
  | { t: 'link' }
  | { t: 'move'; move: Move }
  | { t: 'ack' }
  | { t: 'next' }
  | { t: 'rematch' }
  | { t: 'resign' }
  | { t: 'react'; i: number };

export type ServerMsg =
  | { t: 'state'; view: View }
  | { t: 'err'; msg: string }
  | { t: 'link'; code: string }
  /** Un altro dispositivo si è collegato al tuo posto a tavola. */
  | { t: 'linked' }
  | { t: 'badlink' }
  | { t: 'full' }
  | { t: 'gone' };

export interface RoomInfo { host: string; options: Options; full: boolean }

export const REACTIONS_PER_TURN = 3;
export const REACTIONS = ['👏', '😂', '😱', '😤', '🍀', '⏳'];
/** Minuti di validità del link per cambiare dispositivo. */
export const LINK_MINUTES = 10;
/** Secondi per premere OK nell'avviso, e secondi extra concessi dopo l'OK. */
export const ALERT_SECS = 10;
export const EXTRA_SECS = 15;
