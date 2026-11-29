/**
 * Sounds: soft, round pops made on the fly (Web Audio, no files). One per tactile moment, the
 * same kinds as haptics, so a tick sounds like a tick everywhere. The device pref `sounds`
 * (default on) gates them; the phone's silent switch still wins on iPhone.
 *
 * Every sound is built from two things:
 *   - a pop: a pure sine that glides in pitch (like a bubble), with a 2-3 ms attack and a short
 *     natural tail, through a gentle low-pass, so it's round, never bright;
 *   - a touch: a whisper of filtered noise, a few ms long, under the pop: the feel of a
 *     fingertip on glass.
 *
 *   select   the faintest tap (a chip, a pen, a choice)
 *   tick     a round bubble pop, rising (ticked off, put in the cart)
 *   lift     a soft lift-off (picked something up to move it)
 *   drop     a lower pop, settling (dropped into place)
 *   add      two little pops, up (added something)
 *   success  three bubbles rising (paid, kept a moment, all done)
 *   warn     a low, soft double bump ("not there")
 *
 * Something arriving has a voice of its own, a small soft bell (a sine and its octave, ringing
 * out), and each kind its own few notes, so I know what it is without looking. All in D:
 *   notify   two bells up a fifth, D then A: our doorbell (a reminder came due)
 *   urgent   the doorbell and its octave on top, quicker (an urgent one)
 *   ask      two round pops that rise like a question (my person asks me something)
 *   did      a pop, then a warm major third ringing together: resolved (they did it)
 *   back     two pops stepping down (sent back: not yet)
 *   note     a flick of paper and one bell (a note left for me)
 *   onit     two low soft steps (my person is on a folder now)
 */
import { getPrefs } from '../prefs';

export type SoundKind = 'select' | 'tick' | 'lift' | 'drop' | 'success' | 'warn' | 'add' | 'notify' | 'urgent' | 'ask' | 'did' | 'back' | 'note' | 'onit' | 'added';

let ctx: AudioContext | null = null;
let out: AudioNode | null = null;
let noise: AudioBuffer | null = null;

function audio(): AudioContext | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

// A phone only lets sound start from a touch: the first one wakes the audio, so what arrives
// later (a reminder, with no finger near) can be heard.
if (typeof window !== 'undefined') {
  const wake = () => {
    try {
      if (getPrefs().sounds) audio();
    } catch {
      /* no sound here */
    }
  };
  window.addEventListener('pointerdown', wake, { capture: true, passive: true });
  window.addEventListener('keydown', wake, { capture: true, passive: true });
}

/** Everything goes through one warm low-pass and a soft limiter, so nothing is ever sharp or loud. */
function master(a: AudioContext): AudioNode {
  if (out) return out;
  const lp = a.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 3200;
  lp.Q.value = 0.5;
  const comp = a.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 12;
  comp.ratio.value = 4;
  comp.attack.value = 0.002;
  comp.release.value = 0.12;
  lp.connect(comp).connect(a.destination);
  out = lp;
  return out;
}

/** A pop: a sine gliding from `from` to `to` Hz, quick to start, quick to fade. */
function pop(a: AudioContext, at: number, from: number, to: number, len: number, vol: number) {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(from, at);
  // Most of the glide happens up front: the "bloop".
  o.frequency.exponentialRampToValueAtTime(to, at + len * 0.45);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.0025);
  g.gain.exponentialRampToValueAtTime(vol * 0.35, at + len * 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(master(a));
  o.start(at);
  o.stop(at + len + 0.02);
}

/** A touch: a few ms of soft, band-limited noise: the tactile part. */
function touch(a: AudioContext, at: number, vol: number, center = 2400) {
  if (!noise) {
    noise = a.createBuffer(1, Math.ceil(a.sampleRate * 0.02), a.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = a.createBufferSource();
  src.buffer = noise;
  const bp = a.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = center;
  bp.Q.value = 0.9;
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.0008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.012);
  src.connect(bp).connect(g).connect(master(a));
  src.start(at);
  src.stop(at + 0.02);
}

/** A small soft bell: a sine and a quieter octave over it, struck and left to ring out. */
function bell(a: AudioContext, at: number, hz: number, len: number, vol: number) {
  for (const [mult, part, tail] of [
    [1, 1, 1],
    [2, 0.28, 0.55],
    [3.01, 0.07, 0.3],
  ] as const) {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(hz * mult, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol * part, at + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len * tail);
    o.connect(g).connect(master(a));
    o.start(at);
    o.stop(at + len * tail + 0.02);
  }
}

/** A flick of paper: a breath of noise swept upward. */
function flick(a: AudioContext, at: number, vol: number) {
  const len = 0.09;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * len), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buf;
  const bp = a.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(1400, at);
  bp.frequency.exponentialRampToValueAtTime(3800, at + len);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  src.connect(bp).connect(g).connect(master(a));
  src.start(at);
  src.stop(at + len + 0.02);
}

// The doorbell's two notes, and the ones around them (D major).
const D5 = 587.33;
const FS5 = 739.99;
const A5 = 880;
const D6 = 1174.66;

export function playSound(kind: SoundKind): void {
  try {
    if (!getPrefs().sounds) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime + 0.004;
    switch (kind) {
      case 'select':
        touch(a, t, 0.06, 3000);
        pop(a, t, 1100, 1300, 0.035, 0.1);
        break;
      case 'tick':
        touch(a, t, 0.1);
        pop(a, t, 480, 920, 0.11, 0.42);
        break;
      case 'lift':
        pop(a, t, 380, 620, 0.09, 0.24);
        break;
      case 'drop':
        touch(a, t, 0.09, 1800);
        pop(a, t, 420, 260, 0.1, 0.4);
        break;
      case 'add':
        touch(a, t, 0.06);
        pop(a, t, 560, 860, 0.08, 0.16);
        pop(a, t + 0.065, 760, 1180, 0.11, 0.15);
        break;
      case 'success':
        touch(a, t, 0.07);
        pop(a, t, 523, 784, 0.1, 0.16);
        pop(a, t + 0.075, 659, 988, 0.1, 0.15);
        pop(a, t + 0.15, 784, 1175, 0.22, 0.16);
        break;
      case 'warn':
        pop(a, t, 240, 170, 0.1, 0.18);
        pop(a, t + 0.11, 220, 150, 0.12, 0.15);
        break;
      case 'notify':
        touch(a, t, 0.05);
        bell(a, t, D5, 0.5, 0.2);
        bell(a, t + 0.15, A5, 0.9, 0.17);
        break;
      case 'urgent':
        touch(a, t, 0.06);
        bell(a, t, D5, 0.35, 0.2);
        bell(a, t + 0.1, A5, 0.4, 0.18);
        bell(a, t + 0.2, D6, 0.9, 0.14);
        break;
      case 'ask':
        touch(a, t, 0.05);
        pop(a, t, 440, 620, 0.13, 0.2);
        pop(a, t + 0.14, 560, 990, 0.24, 0.19);
        break;
      case 'did':
        pop(a, t, A5 / 2, A5, 0.09, 0.16);
        bell(a, t + 0.1, D5, 0.9, 0.12);
        bell(a, t + 0.1, FS5, 0.9, 0.08);
        break;
      case 'back':
        pop(a, t, 620, 520, 0.12, 0.18);
        pop(a, t + 0.14, 500, 390, 0.18, 0.17);
        break;
      case 'note':
        flick(a, t, 0.1);
        bell(a, t + 0.07, FS5, 0.7, 0.15);
        break;
      case 'onit':
        pop(a, t, 300, 380, 0.1, 0.2);
        pop(a, t + 0.16, 340, 450, 0.14, 0.18);
        break;
      // My person added something: the two rising pops of my own Add, and a small bell after.
      case 'added':
        pop(a, t, 560, 860, 0.08, 0.15);
        pop(a, t + 0.065, 760, 1180, 0.11, 0.14);
        bell(a, t + 0.16, A5, 0.6, 0.09);
        break;
    }
  } catch {
    /* no sound here */
  }
}
