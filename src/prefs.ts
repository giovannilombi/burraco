import { useEffect, useState } from 'preact/hooks';
import type { PastGame } from '../shared/protocol';

export interface Prefs { theme: 'verde' | 'notte' | 'chiaro'; four: boolean; sound: boolean; haptic: boolean; name: string }
const DEFAULTS: Prefs = { theme: 'verde', four: false, sound: true, haptic: true, name: '' };
export const THEME_COLORS = { verde: '#113f30', notte: '#111a30', chiaro: '#f7faf8' };

export function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem('burraco.' + key);
    return v === null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}
export function store(key: string, v: unknown) {
  try { localStorage.setItem('burraco.' + key, JSON.stringify(v)); } catch { /* spazio esaurito o navigazione privata */ }
}

export let prefs: Prefs = { ...DEFAULTS, ...load<Partial<Prefs>>('prefs', {}) };
const subs = new Set<() => void>();
export function setPrefs(p: Partial<Prefs>) {
  prefs = { ...prefs, ...p };
  store('prefs', prefs);
  applyPrefs();
  subs.forEach((f) => f());
}
export function applyPrefs() {
  const r = document.documentElement;
  r.dataset.theme = prefs.theme;
  r.toggleAttribute('data-four', prefs.four);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', THEME_COLORS[prefs.theme]);
}
export function usePrefs() {
  const [, set] = useState(0);
  useEffect(() => {
    const f = () => set((n) => n + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  return prefs;
}

let token = load<string>('token', '');
if (!token) store('token', (token = crypto.randomUUID()));
export { token };

export interface SavedGame { code: string; rival: string | null; mode: string; secs?: number; at: number;
  /** Tavolo da tre o da quattro. */
  table?: boolean }
export const savedGames = () => load<SavedGame[]>('games', []).filter((g) => Date.now() - g.at < 14 * 864e5);
export function saveGame(g: SavedGame) {
  store('games', [g, ...savedGames().filter((x) => x.code !== g.code)].slice(0, 20));
}
export const forgetGame = (code: string) => store('games', savedGames().filter((g) => g.code !== code));

/** Storico delle partite concluse: resta sul dispositivo anche quando il tavolo scade. */
export interface PastEntry extends PastGame { id: string; rival: string; mode: string; secs: number }
export const pastGames = () => load<PastEntry[]>('history', []);
export function addHistory(list: PastEntry[]) {
  const old = pastGames(), known = new Set(old.map((x) => x.id));
  const add = list.filter((x) => !known.has(x.id));
  if (add.length) store('history', [...old, ...add].sort((a, b) => b.at - a.at).slice(0, 300));
}
