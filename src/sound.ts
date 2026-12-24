import { prefs } from './prefs';

let ctx: AudioContext | null = null;
addEventListener('pointerdown', () => {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
}, { passive: true });

function tone(freq: number, at: number, dur: number, vol = 0.12, type: OscillatorType = 'triangle') {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
/** Fruscio di carta: rumore filtrato molto breve. */
function swish(at = 0, freq = 2600, dur = 0.09, vol = 0.22) {
  if (!ctx) return;
  const n = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = buf;
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = 0.8;
  g.gain.value = vol;
  s.connect(f).connect(g).connect(ctx.destination);
  s.start(ctx.currentTime + at);
}
const SOUNDS = {
  draw: () => swish(),
  discard: () => { swish(0, 1500, 0.07, 0.3); tone(150, 0.02, 0.07, 0.12, 'sine'); },
  take: () => [0, 0.05, 0.1].forEach((t) => swish(t)),
  meld: () => [0, 0.06, 0.12].forEach((t) => swish(t, 1700, 0.07, 0.28)),
  deal: () => Array.from({ length: 9 }, (_, i) => swish(i * 0.055, 2300)),
  turn: () => { tone(587, 0, 0.16); tone(880, 0.1, 0.24); },
  burraco: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.35)),
  pozzetto: () => [440, 554, 659].forEach((f, i) => tone(f, i * 0.08, 0.25)),
  react: () => { tone(660, 0, 0.12); tone(990, 0.09, 0.2); },
  tick: () => tone(980, 0, 0.05, 0.07, 'square'),
  alarm: () => [0, 0.18, 0.36].forEach((t) => tone(700, t, 0.14, 0.14, 'square')),
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.13, 0.4)),
  lose: () => [440, 392, 330].forEach((f, i) => tone(f, i * 0.2, 0.4)),
};
export function sfx(name: keyof typeof SOUNDS) {
  if (prefs.sound && ctx?.state === 'running') SOUNDS[name]();
}
export function buzz(p: number | number[]) {
  if (prefs.haptic) navigator.vibrate?.(p);
}
