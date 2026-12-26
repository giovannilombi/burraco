import type { Match, Move, Options, View } from './engine';

export interface PushSub { endpoint: string; p256dh: string; auth: string }

export type ClientMsg =
  | { t: 'hello'; token: string; name: string; link?: string; hidden?: boolean; push?: PushSub }
  /** L'app è in primo piano oppure no: da qui dipende se mandare una notifica. */
  | { t: 'seen'; on: boolean }
  /** Mette in pausa; dopo la prima volta diventa una richiesta all'altro. */
  | { t: 'pause' }
  | { t: 'pause-cancel' }
  | { t: 'pause-answer'; ok: boolean }
  | { t: 'resume' }
  /** Ritira la propria conferma (rivincita, prossima mano, ripresa) oppure rifiuta quella dell'altro. */
  | { t: 'withdraw' }
  | { t: 'decline' }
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

export interface RoomInfo { host: string; options: Options; full: boolean; created: number }

/** Una partita conclusa, vista da chi la chiede. In tre e in quattro: punti di ogni squadra e se è stata interrotta. */
export interface PastGame { at: number; mine: number; theirs: number; won: boolean | null; resigned: boolean; table?: [string, number][]; aborted?: boolean }
/** Situazione di una partita per l'elenco nella home. */
export interface RoomStatus {
  code: string;
  rival: string | null;
  options: Options;
  status: Match['status'];
  paused: boolean;
  yourTurn: boolean;
  /** Hai già confermato e aspetti l'altro. */
  youReady: boolean;
  /** L'altro ha rifiutato la tua ultima richiesta. */
  refused: boolean;
  /** L'altro giocatore ti aspetta, e da quando. */
  wait: { kind: 'rematch' | 'next' | 'resume' | 'here'; since: number; who?: string[] } | null;
  at: number;
  created: number;
  past: PastGame[];
  /** Solo in tre e in quattro: tipo di tavolo, posti occupati, a chi tocca. */
  table?: { label: string; names: string[]; seats: number; turn: string | null; missing: string[] };
}

export const REACTIONS_PER_TURN = 3;
export const REACTIONS = ['👏', '😂', '😱', '😤', '🍀', '⏳'];
/** Minuti di validità del link per cambiare dispositivo. */
export const LINK_MINUTES = 10;
/** Secondi per premere OK nell'avviso, e secondi extra concessi dopo l'OK. */
export const ALERT_SECS = 10;
export const EXTRA_SECS = 15;
/** Conto alla rovescia prima di riprendere dopo una pausa. */
export const RESUME_SECS = 3;
