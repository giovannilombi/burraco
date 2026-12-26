import type { GameEvent } from '../shared/engine';

/** Fa volare le carte tra mano, tavolo e monte clonandole in un livello sopra tutto. */
interface Spot { r: DOMRect; zone: string; el: HTMLElement }
let prev: Map<string, Spot> | null = null;
let prevMelds = new Map<string, DOMRect>();
const meldSpots = () => new Map([...document.querySelectorAll<HTMLElement>('.game [data-m]')].map((el) => [`${el.closest<HTMLElement>('[data-zone]')?.dataset.zone}${el.dataset.m}`, { el, r: el.getBoundingClientRect() }]));

function scan() {
  const m = new Map<string, Spot>();
  for (const el of document.querySelectorAll<HTMLElement>('.game [data-c]')) {
    const zone = el.closest<HTMLElement>('[data-zone]')?.dataset.zone;
    if (zone) m.set(el.dataset.c!, { el, zone, r: el.getBoundingClientRect() });
  }
  return m;
}
export const snapshot = () => {
  prev = scan();
  prevMelds = new Map([...meldSpots()].map(([k, v]) => [k, v.r]));
};
export const resetFly = () => { prev = null; };

/** `rival`: da dove partono e dove arrivano le carte di chi ha mosso. */
export function fly(ev: Omit<GameEvent, 'seat'> & { seat: number }, you: number, rival = '.bar.opp .count') {
  const before = prev;
  prev = null;
  if (!before || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const at = (sel: string) => document.querySelector(`.game ${sel}`)?.getBoundingClientRect();
  const layer = document.querySelector('.fly');
  if (!layer) return;
  let i = 0;
  const go = (el: HTMLElement, from: DOMRect, to: DOMRect, delay: number) => {
    const k = el.cloneNode(true) as HTMLElement;
    k.removeAttribute('data-c');
    const w = getComputedStyle(el).width;
    k.style.cssText = `position:fixed;left:${to.left}px;top:${to.top}px;transform:none;margin:0;z-index:${i};--w:${w}`;
    layer.appendChild(k);
    const opt = { duration: 300, delay, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'backwards' as const };
    el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 300 + delay });
    const s = from.width / to.width;
    k.style.transformOrigin = '0 0';
    k.animate([{ transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${s})` }, { transform: 'none' }], opt).finished
      .catch(() => {}).finally(() => k.remove());
  };
  const deal = ev.type === 'deal';
  for (const [id, now] of scan()) {
    const was = before.get(id);
    if (!deal && was && was.zone === now.zone) continue;
    let from = deal ? undefined : was?.r;
    if (!from) {
      if (deal) from = at('.stock .card');
      else if (now.zone === 'hand') from = ev.pozzetto ? at('.pozzetti') : at('.stock .card');
      else if (ev.seat !== you) from = at(rival);
    }
    if (!from || !from.width || !now.r.width) continue;
    go(now.el, from, now.r, deal ? i * 45 : Math.min(i * 25, 250));
    i++;
  }
  // Le combinazioni riordinate per fare spazio scivolano al nuovo posto (dopo aver misurato le carte).
  if (!deal) for (const [k, { el, r }] of meldSpots()) {
    const o = prevMelds.get(k);
    if (!o || !r.width || (Math.abs(o.left - r.left) < 1 && Math.abs(o.top - r.top) < 1 && Math.abs(o.width - r.width) < 1)) continue;
    el.style.transformOrigin = '0 0';
    el.animate([{ transform: `translate(${o.left - r.left}px,${o.top - r.top}px) scale(${o.width / r.width})` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.2,.75,.25,1)' });
  }
  if (ev.type === 'back' && ev.seat !== you) {
    const b = at(rival);
    for (const c of ev.cards) {
      const was = before.get(String(c));
      if (!b || !was) continue;
      const k = was.el.cloneNode(true) as HTMLElement;
      k.removeAttribute('data-c');
      k.style.cssText = `position:fixed;left:${was.r.left}px;top:${was.r.top}px;margin:0;--w:${was.r.width}px;transform-origin:0 0`;
      layer.appendChild(k);
      k.animate([{ transform: 'none' }, { transform: `translate(${b.left - was.r.left}px,${b.top - was.r.top}px) scale(.45)`, opacity: 0.4 }], { duration: 380, easing: 'ease-in-out' })
        .finished.catch(() => {}).finally(() => k.remove());
    }
  }
  if (ev.type === 'draw' && ev.seat !== you) {
    const a = document.querySelector<HTMLElement>('.game .stock .card'), b = at(rival);
    if (a && b) {
      const r = a.getBoundingClientRect(), k = a.cloneNode(true) as HTMLElement;
      k.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;margin:0;--w:${r.width}px;transform-origin:0 0`;
      layer.appendChild(k);
      k.animate([{ transform: 'none' }, { transform: `translate(${b.left - r.left}px,${b.top - r.top}px) scale(.45)`, opacity: 0.4 }], { duration: 380, easing: 'ease-in-out' })
        .finished.catch(() => {}).finally(() => k.remove());
    }
  }
}
