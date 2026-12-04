// Sand on a vibrating plate (a Chladni figure), drawn in grains.
//
// A square plate that vibrates stands still along some lines and moves
// everywhere else. Sand on it is thrown about where the plate moves and
// comes to rest where it does not, so the sand draws those lines.
//
//   the plate  For whole numbers m < n the plate has a pair of standing
//              waves of one pitch,
//                cos(nπx)·cos(mπy)   and   cos(mπx)·cos(nπy),
//              and any mix of the two (cos φ of one, sin φ of the other) is
//              a figure of that pitch. Pitch rises with m² + n². Several
//              pitches at once add up.
//   the sand   Each grain hops in a random direction, further the more the
//              plate moves under it, and slides toward stiller ground. It
//              keeps its place between frames: the figure is never drawn,
//              it gathers.
//   the sound  sandInput says what is playing. Silence is the plate's
//              simplest closed figure, at rest. A binaural beat is one
//              pitch, higher for a faster beat, its mix turning slowly. A
//              noise is three pitches from its part of the spectrum, coming
//              and going. A custom file is its own spectrum: its loudest
//              peaks, each at the pitch nearest to it. A bell scatters the
//              sand and adds its own figure while it rings.
//
// It is live: the field redraws it every frame. Every grain belongs to
// LIVE_GROUP and carries its own brightness (still grains are brighter).
//
// Units: plate units, the plate is the square from -1 to 1.

import { LIVE_GROUP } from './clock';
import { sandInput } from './sandInput';

const GRID = 96; // cells across the plate
const NODES = GRID + 1;
const MAX_N = 10;

// How quickly a pitch comes in and dies away, in seconds.
const ATTACK = 0.9;
const RELEASE = 2.6;
// Grains: slide (per second, at an average slope), hop and rest (in
// wavelengths per root second), and the longest step in one frame.
const SLIDE = 2.4;
const HOP = 0.42;
const REST = 0.028;
const MAX_STEP = 0.02;
// A bell: how far it throws the sand, and how long that and its figure last.
const KICK = 0.22;
const KICK_SECONDS = 0.45;
const BELL_SECONDS = 4.5;
const BELL_PITCHES = [[1, 4], [3, 4]];
// A custom file: the lowest pitch on the plate (λ = 1) in hertz, how often
// its spectrum is read, and how many peaks are drawn.
const BASE_HZ = 27.5;
const READ_SECONDS = 0.12;
const PEAKS = 4;
const PEAK_FLOOR = 70; // of 255

const SILENCE = [{ m: 0, n: 2, amp: 1, phi: Math.PI / 4, turn: 0 }];
// One pitch per beat, more lines for a faster beat.
const BEAT_PITCH = { 2: [1, 2], 6: [2, 3], 10: [3, 4], 16: [3, 5] };
// Three pitches per colour of noise, from where its energy is: high for
// white, lower and slower through pink and brown to dark.
const NOISE = {
  white: { pitches: [[5, 8], [6, 7], [4, 9]], pace: 0.6 },
  pink: { pitches: [[3, 6], [4, 5], [2, 7]], pace: 0.5 },
  brown: { pitches: [[2, 3], [1, 4], [2, 5]], pace: 0.4 },
  dark: { pitches: [[1, 2], [0, 3], [1, 3]], pace: 0.3 },
};

// cos(kπx) at every grid node, for k = 0..MAX_N.
const COS = Array.from({ length: MAX_N + 1 }, (_, k) => {
  const row = new Float32Array(NODES);
  for (let i = 0; i < NODES; i++) row[i] = Math.cos((k * Math.PI * i) / GRID);
  return row;
});

// Every pitch the plate has, by λ = m² + n².
const PITCHES = [];
for (let n = 2; n <= MAX_N; n++) for (let m = 0; m < n; m++) PITCHES.push({ m, n, lambda: m * m + n * n });
PITCHES.sort((a, b) => a.lambda - b.lambda);

function nearestPitch(hz) {
  const lambda = hz / BASE_HZ;
  let best = PITCHES[0];
  for (const p of PITCHES) if (Math.abs(p.lambda - lambda) < Math.abs(best.lambda - lambda)) best = p;
  return best;
}

// mulberry32, so the sand at rest is the same on every load.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (m, n) => {
  const x = Math.sin(m * 12.9898 + n * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export function createSand(body, random = Math.random) {
  const xy = new Float32Array(body * 2);
  for (let i = 0; i < body * 2; i++) xy[i] = random();
  return {
    body,
    xy, // each grain's place on the plate, 0..1
    u: new Float32Array(NODES * NODES), // how far the plate moves, at each node
    pitches: new Map(), // 'm,n' -> { m, n, amp, target, phi, turn }
    lambda: 4,
    time: 0,
    kick: 0,
    bell: 0,
    bells: sandInput.bells,
    read: 0,
    heard: [],
    random,
  };
}

// The pitches the sound asks for now: [{ m, n, amp, phi?, turn }].
function wanted(sim, input) {
  const { sound } = input;
  const type = sound?.type || 'silence';
  let list;
  if (type === 'binaural') {
    const beat = sound.frequency || 6;
    const [m, n] = BEAT_PITCH[beat] || BEAT_PITCH[6];
    list = [{ m, n, amp: 1, turn: 0.02 + beat * 0.004 }];
  } else if (NOISE[type]) {
    const { pitches, pace } = NOISE[type];
    list = pitches.map(([m, n], k) => ({
      m,
      n,
      amp: 0.5 + 0.5 * Math.sin(sim.time * pace * (0.11 + k * 0.037) + k * 2.1),
      turn: 0.05 * pace,
    }));
  } else if (type === 'custom') {
    list = sim.heard;
  } else {
    list = SILENCE;
  }
  if (sim.bell > 0.02) {
    list = [...list, ...BELL_PITCHES.map(([m, n]) => ({ m, n, amp: 1.6 * sim.bell, turn: 0.1 }))];
  }
  return list;
}

// A custom file's loudest peaks, each at the pitch nearest to it.
function listen(sim, input) {
  const data = input.spectrum ? input.spectrum() : null;
  if (!data) {
    sim.heard = [];
    return;
  }
  const { bins, hzPerBin } = data;
  const top = PITCHES[PITCHES.length - 1].lambda * BASE_HZ;
  const from = Math.max(2, Math.floor((BASE_HZ * 2) / hzPerBin));
  const to = Math.min(bins.length - 2, Math.ceil(top / hzPerBin));
  const peaks = [];
  for (let i = from; i <= to; i++) {
    const v = bins[i];
    if (v < PEAK_FLOOR || v < bins[i - 1] || v <= bins[i + 1]) continue;
    peaks.push({ hz: i * hzPerBin, v });
  }
  peaks.sort((a, b) => b.v - a.v);
  const byPitch = new Map();
  for (const peak of peaks) {
    const p = nearestPitch(peak.hz);
    const key = `${p.m},${p.n}`;
    if (byPitch.has(key)) continue;
    const loud = peak.v / 255;
    byPitch.set(key, { m: p.m, n: p.n, amp: loud * loud, turn: 0.04 });
    if (byPitch.size >= PEAKS) break;
  }
  sim.heard = [...byPitch.values()];
}

// Ease each pitch toward what the sound asks, then add them up on the grid.
function vibrate(sim, input, dt) {
  const list = wanted(sim, input);
  sim.pitches.forEach((p) => {
    p.target = 0;
  });
  for (const w of list) {
    const key = `${w.m},${w.n}`;
    let p = sim.pitches.get(key);
    if (!p) {
      p = { m: w.m, n: w.n, amp: 0, target: 0, phi: w.phi ?? hash(w.m, w.n) * Math.PI, turn: 0 };
      sim.pitches.set(key, p);
    }
    p.target = Math.max(p.target, w.amp);
    p.turn = w.turn;
    if (w.phi != null && p.amp < 0.01) p.phi = w.phi;
  }

  const { u } = sim;
  u.fill(0);
  let power = 0;
  let weighted = 0;
  sim.pitches.forEach((p, key) => {
    const tau = p.target > p.amp ? ATTACK : RELEASE;
    p.amp += (p.target - p.amp) * (1 - Math.exp(-dt / tau));
    p.phi += p.turn * dt;
    if (p.target === 0 && p.amp < 0.003) {
      sim.pitches.delete(key);
      return;
    }
    const a = p.amp * Math.cos(p.phi);
    const b = p.amp * Math.sin(p.phi);
    const cm = COS[p.m];
    const cn = COS[p.n];
    for (let j = 0; j < NODES; j++) {
      const am = a * cm[j];
      const bn = b * cn[j];
      const row = j * NODES;
      for (let i = 0; i < NODES; i++) u[row + i] += cn[i] * am + cm[i] * bn;
    }
    power += p.amp * p.amp;
    weighted += p.amp * p.amp * (p.m * p.m + p.n * p.n);
  });
  if (power > 1e-6) {
    const k = 1 / Math.sqrt(power);
    for (let i = 0; i < u.length; i++) u[i] *= k;
    sim.lambda = weighted / power;
  }
  return Math.min(1, Math.sqrt(power) * 1.5); // a plate that barely sounds barely moves
}

// One step of `dt` seconds: the plate, then every grain.
export function stepSand(sim, dt, input = sandInput) {
  if (dt <= 0) return;
  sim.time += dt;
  if (input.bells !== sim.bells) {
    sim.bells = input.bells;
    sim.kick = 1;
    sim.bell = 1;
  }
  sim.kick *= Math.exp(-dt / KICK_SECONDS);
  sim.bell *= Math.exp(-dt / BELL_SECONDS);
  if (input.sound?.type === 'custom' && sim.time - sim.read >= READ_SECONDS) {
    sim.read = sim.time;
    listen(sim, input);
  }

  const sounding = vibrate(sim, input, dt);
  const drive = input.level * sounding;
  const wavelength = 1 / Math.sqrt(sim.lambda);
  const root = Math.sqrt(dt);
  const hop = HOP * wavelength * root * drive;
  const rest = REST * wavelength * root * drive + KICK * sim.kick * root;
  const slide = (SLIDE * dt * sounding) / (Math.PI * Math.PI * sim.lambda);
  const { xy, u, body, random } = sim;

  for (let g = 0; g < body; g++) {
    let x = xy[g * 2];
    let y = xy[g * 2 + 1];
    const fx = x * GRID;
    const fy = y * GRID;
    const i = Math.min(GRID - 1, fx | 0);
    const j = Math.min(GRID - 1, fy | 0);
    const tx = fx - i;
    const ty = fy - j;
    const at = j * NODES + i;
    const u00 = u[at];
    const u10 = u[at + 1];
    const u01 = u[at + NODES];
    const u11 = u[at + NODES + 1];
    const here = (u00 * (1 - tx) + u10 * tx) * (1 - ty) + (u01 * (1 - tx) + u11 * tx) * ty;
    const dx = ((u10 - u00) * (1 - ty) + (u11 - u01) * ty) * GRID;
    const dy = ((u01 - u00) * (1 - tx) + (u11 - u10) * tx) * GRID;

    // Downhill on u², and a hop in any direction.
    let sx = -slide * here * dx;
    let sy = -slide * here * dy;
    const far = Math.hypot(sx, sy);
    if (far > MAX_STEP) {
      sx *= MAX_STEP / far;
      sy *= MAX_STEP / far;
    }
    const angle = random() * Math.PI * 2;
    const reach = (hop * Math.abs(here) + rest) * (0.4 + random() * 1.2);
    x += sx + Math.cos(angle) * reach;
    y += sy + Math.sin(angle) * reach;

    // The plate's edge sends a grain back.
    if (x < 0) x = -x;
    if (x > 1) x = 2 - x;
    if (y < 0) y = -y;
    if (y > 1) y = 2 - y;
    xy[g * 2] = Math.min(1, Math.max(0, x));
    xy[g * 2 + 1] = Math.min(1, Math.max(0, y));
  }
}

// Write the grains where they are; a grain on still ground is brighter.
export function writeSand(pos, meta, sim) {
  const { xy, u, body } = sim;
  for (let g = 0; g < body; g++) {
    const x = xy[g * 2];
    const y = xy[g * 2 + 1];
    const here = u[Math.min(GRID, Math.round(y * GRID)) * NODES + Math.min(GRID, Math.round(x * GRID))];
    pos[g * 3] = x * 2 - 1;
    pos[g * 3 + 1] = y * 2 - 1;
    pos[g * 3 + 2] = 0;
    meta[g * 2] = LIVE_GROUP;
    meta[g * 2 + 1] = 0.3 + 0.7 * Math.exp(-here * here * 14);
  }
}

// The sand at rest in silence: what the figure is before it moves, and all
// it is with reduced motion.
export function writeSandAtRest(pos, meta, body) {
  const sim = createSand(body, rng(2718));
  const quiet = { sound: { type: 'silence' }, level: 1, spectrum: null, bells: sim.bells };
  for (let k = 0; k < 220; k++) stepSand(sim, 1 / 30, quiet);
  writeSand(pos, meta, sim);
}
