import { CREAM, ENG, flat, INK, line, MAT, SHADOW, type Kit, type Material, type Packed, type Shadow } from "../engrave";
import { Geo, LAYOUT } from "../geo";
import type { Gfx, Mesh, Prog } from "../gl";
import { clamp, m4, mix, spline, ss, TAU, v3, type M4, type V2, type V3 } from "../math";
import { RIM, World, type Env, type Knot, type Portal, type View } from "../world";

/**
 * Racket space: one unit is the length of the head. y runs from the throat (0)
 * to the tip (1), z points to the side the ball comes from.
 */
/** Half width of the head, and how much it narrows toward the throat. */
const HEAD = 0.31;
const EGG = 0.5;
/** Half width and half depth of the frame. */
const RAIL: V2 = [0.024, 0.038];
/** Height of the sweet spot. */
const SWEET = 0.58;
/** Where the shaft becomes the grip, and where the grip ends. */
const GRIP = -0.4;
const BUTT = -1.02;
/** Strings: how many, how far apart, half their thickness, and how far one rises where it goes over another. */
const MAINS = 11;
const MIDDLE = (MAINS - 1) / 2;
const CROSSES = 15;
const GAP: V2 = [0.048, 0.055];
const GUT = 0.0068;
const LIFT = GUT * 1.02;
/** The ball, and the two dots on it, as angles. One is paint. The other is a bore into the rubber: its mouth, the black lip around that, how deep it goes in radii of the ball, and how much of its width is left down there. */
const BALL = 0.078;
const DOT = Math.asin(0.26);
const MOUTH = Math.asin(0.34);
const LIP = 0.04;
const DEEP = 0.24;
const NECK = 0.76;

/** The light, the one that catches the far edges, and where the ball's shadow falls from: closer to us than the light, so that it lands on the strings. */
const KEY = v3.norm([-0.45, 0.62, 0.8]);
const RIM_LIGHT = v3.norm([0.6, -0.62, -0.35]);
const SUN = v3.norm([-0.3, 0.45, 1]);
/** Radius of the ball of space the shadow is drawn for. */
const REACH = 0.75;

const B = { racket: 0, scene: 1, ball: 2 };
const M = { frame: 0, guard: 1, shaft: 2, tape: 3, line: 4, trace: 5, ball: 6, bore: 7, dot: 8, black: 9 };

// ---- The head.

const scale = (() => {
  let k = 0;
  for (let a = 0; a < Math.PI; a += 0.01) k = Math.max(k, Math.sin(a) * (1 - EGG * Math.cos(a)));
  return HEAD / k;
})();
/** The middle of the frame at angle a, 0 at the throat and PI at the tip, moved out by o. */
function hoop(a: number, o = 0): V2 {
  const dx = scale * (Math.cos(a) - EGG * Math.cos(2 * a));
  const dy = Math.sin(a) / 2;
  const l = Math.hypot(dx, dy);
  return [scale * (Math.sin(a) - (EGG / 2) * Math.sin(2 * a)) + (o * dy) / l, (1 - Math.cos(a)) / 2 - (o * dx) / l];
}
/** The angle at which the head is widest. */
const WIDEST = Math.acos((1 - Math.sqrt(1 + 8 * EGG * EGG)) / (4 * EGG));
/** The angle where side c of the hoop, 0 for across and 1 for up, passes the value x: it grows from a to b without turning back, so halving finds it. */
function pass(c: 0 | 1, x: number, o: number, a: number, b: number) {
  for (let i = 0; i < 22; i++) {
    const m = (a + b) / 2;
    if (hoop(m, o)[c] < x) a = m;
    else b = m;
  }
  return a;
}
/** Half width of the head at height y, moved out by o. */
const half = (y: number, o = 0) => hoop(pass(1, y, o, 0.02, Math.PI - 0.02), o)[0];

// ---- The impact.

/** The string bed as a grid: 48 cells to the length of the head, the middle column, and the row of the sweet spot. */
const CELL = 1 / 48;
const NX = 33;
const NY = 49;
const MID = 16;
const ROW = Math.round(SWEET / CELL);
/** How far the ball flies between the strings and the wall it comes back from. */
const FLY = 0.8;

type Hit = {
  /** String bed over time: NX by NY by frames. */
  net: Float32Array;
  frames: number;
  /** One round trip in physical time, and the moments that matter in it: off the strings, and flat against the wall. */
  round: number;
  off: number;
  wall: number;
  /** Per frame: height of the ball over the strings, and how hard strings and wall press on it. */
  run: Float32Array;
};
/** One over the area of a cell. */
const FINE = 1 / (CELL * CELL);
/** One step of the string bed, `wide` nodes in each row: every string is pulled straight by the ones around it, pushed by the ball, and slowed. */
function ripple(z: Float32Array, v: Float32Array, push: Float32Array, wide: Int32Array, h: number, damp: number) {
  for (let j = 1; j < NY - 1; j++) {
    const from = j * NX + MID;
    const to = from + wide[j];
    for (let q = from; q < to; q++) v[q] += h * ((z[q - 1] + z[q + 1] + z[q - NX] + z[q + NX] - 4 * z[q]) * FINE - push[q] - damp * v[q]);
  }
  for (let j = 1; j < NY - 1; j++) {
    const from = j * NX + MID;
    const to = from + wide[j];
    for (let q = from; q < to; q++) z[q] += h * v[q];
    z[from - 1] = z[from + 1];
  }
}
/** Write the right half of the bed and its mirror image into the block of all frames, from place `at` on. */
function keep(net: Float32Array, at: number, z: Float32Array) {
  for (let m = at + MID; m < at + NX * NY; m += NX) for (let i = 0; i <= MID; i++) net[m + i] = net[m - i] = z[m - at + i];
}
/**
 * One round trip of the ball, worked out once: a membrane with a fixed edge, a
 * soft heavy ball that falls into it, and a wall that sends the ball back.
 * Everything that moves in this world is read from here.
 */
function* strike(): Generator<void, Hit> {
  const n = NX * NY;
  // Left and right are the same, so it is worked out for the right half and mirrored: from the middle on, so many nodes in each row.
  const wide = new Int32Array(NY);
  // The ball lands as a wide, flat cushion: how far below its middle it touches, node by node.
  const under: number[] = [];
  const low: number[] = [];
  for (let j = 1; j < NY - 1; j++) {
    const w = half(j * CELL, -RAIL[0]);
    while (wide[j] < NX - 1 - MID && wide[j] * CELL < w) wide[j]++;
    for (let i = 0; i < wide[j]; i++) {
      const r = Math.hypot(i * CELL, j * CELL - SWEET) / (BALL * 1.45);
      if (r >= 1) continue;
      under.push(j * NX + MID + i);
      low.push(BALL * (0.5 + 0.5 * Math.sqrt(1 - r * r)));
    }
  }
  const h = 0.008;
  const speed = 1.55;
  const mass = 0.17;
  const most = 200;
  const net = new Float32Array(n * most);
  const run = new Float32Array(3 * most);
  const z = new Float32Array(n);
  const v = new Float32Array(n);
  const push = new Float32Array(n);
  let c = BALL;
  let u = -speed;
  let press = 0;
  let felt = 0;
  let off = 0;
  let wall = 0;
  let fast = 0;
  let step = 0;
  const next = () => {
    const t = step * h;
    // Rubber on strings: stiff, and it sticks, so they move as one until the ball lifts off.
    let F = 0;
    for (let k = 0; k < under.length; k++) {
      const q = under[k];
      const p = z[q] - c + low[k];
      push[q] = p > 0 ? Math.max(0, p * 1500 + (v[q] - u) * 45) : 0;
      F += push[q] * CELL * CELL * (q % NX === MID ? 1 : 2);
    }
    if (!off && !F && u > 0) off = t;
    // It rings freely after the hit and is calm again by the next.
    const damp = off ? 0.7 + 5 * ss(off + 0.4, off + 1.1, t) : 0.7;
    ripple(z, v, push, wide, h, damp);
    const deep = Math.max(0, c - BALL - FLY);
    if (deep && !fast) fast = u;
    if (deep && u > 0) wall = t;
    const W = deep && deep * 900 * (u < 0 ? (speed / fast) ** 2 : 1);
    u += h * (F / mass - W);
    c += h * u;
    press += (F - press) * 0.09;
    felt += (press - felt) * 0.09; // rubber takes a moment to give
    if (step % 2) return;
    keep(net, (step / 2) * n, z);
    run.set([c, felt, deep], (step / 2) * 3);
  };
  for (; step < most * 2 && !(wall && c <= BALL); step++) {
    if (step % 60 === 0) yield;
    next();
  }
  const frames = Math.ceil(step / 2);
  return { net: net.subarray(0, frames * n), frames, round: frames * 2 * h, off, wall, run };
}

// ---- The model.

const pw = (x: number, e: number) => Math.sign(x) * Math.abs(x) ** e;
/** Height, half width and half depth of the shaft, from inside the throat down to the grip. */
const SHAFT: V3[] = [
  [0.012, 0.03, 0.02],
  [0, 0.05, 0.034],
  [-0.02, 0.049, 0.037],
  [-0.055, 0.037, 0.034],
  [-0.1, 0.027, 0.03],
  [-0.16, 0.0215, 0.026],
  [-0.24, 0.02, 0.024],
  [-0.32, 0.02, 0.024],
  [GRIP, 0.021, 0.025],
];

/** The racket without its strings. Returns how much of the mesh that is: the rest is a black sheet that fills the head. */
function* racket(o: Geo) {
  // Lines run along the frame, so its rings are whole hoops, one for each point of the frame's section. Those are close together, or a sliver of false light runs along every edge that turns away from us.
  const mid = Array.from({ length: 120 }, (_, j) => hoop((TAU * j) / 120));
  const outer = Array.from({ length: 120 }, (_, j) => hoop((TAU * j) / 120, RAIL[0]));
  o.loft(
    Array.from({ length: 41 }, (_, i) => {
      const q = Math.PI + (TAU * i) / 40;
      const w = pw(Math.cos(q), 0.62);
      const d = RAIL[1] * pw(Math.sin(q), 0.62);
      return mid.map(([x, y], j): V3 => [x + (outer[j][0] - x) * w, y + (outer[j][1] - y) * w, d]);
    }),
    B.racket,
    M.frame,
  );
  yield;
  // The black strip the strings go through, all around the inside, its ends one over the other.
  const P: V3[] = [];
  const U: V3[] = [];
  for (let i = 0; i <= 100; i++) {
    const a = mix(-0.03, TAU + 0.03, i / 100);
    const p = hoop(a, -RAIL[0]);
    const q = hoop(a, 0);
    P.push([p[0], p[1], -0.012]);
    U.push([(q[0] - p[0]) / RAIL[0], (q[1] - p[1]) / RAIL[0], 0]);
  }
  o.band(P, () => 0.0285, () => 0.003, U, 0, B.racket, M.black, 8);
  yield;
  // The bumper: a rubber shell over the tip that sinks into the frame on the way down. Most of its points are where it can be seen.
  const shell: V2[] = [[-1, 0.8], [0.1, 0.92], [0.75, 0.82], [1, 0.55], [1, 0], [1, -0.55], [0.75, -0.82], [0.1, -0.92], [-1, -0.8]];
  o.loft(
    shell.map(([w, d]) =>
      Array.from({ length: 140 }, (_, j): V3 => {
        const a = j < 124 ? mix(1.9, TAU - 1.9, j / 124) : mix(TAU - 1.9, TAU + 1.9, (j - 124) / 16) % TAU;
        const on = ss(1.95, 2.2, a) * ss(TAU - 1.95, TAU - 2.2, a);
        const [x, y] = hoop(a, RAIL[0] + mix(-0.012, 0.0125 * w, on));
        return [x, y, RAIL[1] * d * mix(0.7, 1.04, on)];
      }),
    ),
    B.racket,
    M.guard,
    [1, 7],
  );
  yield;
  // Throat and shaft, in one flowing piece.
  const ring = (y: number, x: number, z: number, e = 0.7): V3[] => Array.from({ length: 28 }, (_, j) => [x * pw(Math.cos((TAU * (j + 0.5)) / 28), e), y, z * pw(Math.sin((TAU * (j + 0.5)) / 28), e)]);
  const from = o.n;
  o.loft(spline(SHAFT, 3).map(([y, x, z]) => ring(y, x, z)), B.racket, M.shaft);
  // Lines run along it, as they do along the frame.
  for (let i = from; i < o.n; i++) o.v[i * 10 + 6] = o.v[i * 10 + 7] * 0.17;
  // Collar, grip and butt.
  const oval = (y: number, x: number) => ring(y, x, x * 1.08, 1);
  o.loft([oval(GRIP + 0.014, 0.02), oval(GRIP + 0.014, 0.036), oval(GRIP + 0.004, 0.046), oval(GRIP - 0.03, 0.052), oval(GRIP - 0.03, 0.02)], B.racket, M.frame, [1, 2, 3]);
  o.loft([oval(GRIP - 0.02, 0.044), oval(BUTT + 0.05, 0.044), oval(BUTT + 0.035, 0.054), oval(BUTT + 0.005, 0.056), oval(BUTT, 0.05), oval(BUTT, 0)], B.racket, M.frame, [1, 2, 3, 4]);
  const body = o.i.length;
  // The sheet: from the middle of the frame to the sweet spot.
  const around = (k: number) =>
    Array.from({ length: 80 }, (_, j): V3 => {
      const [x, y] = hoop((TAU * j) / 80);
      return [x * k, mix(SWEET, y, k), 0];
    });
  o.loft([around(1), around(0)], B.racket, M.black);
  return body;
}

/** Where the tape starts on the grip, and how far apart its turns are there and up the shaft. */
const TAPE = BUTT + 0.075;
const PITCH: V2 = [0.066, 0.086];
/** A point on the tape at height y: it starts on the side a0, comes over the handle and goes away behind it. */
function wrap(y: number, a0: number): { p: V3; up: V3; w: number } {
  const a = a0 - TAU * ((Math.min(y, GRIP) - TAPE) / PITCH[0] + Math.max(0, y - GRIP) / PITCH[1]);
  const on = ss(GRIP - 0.02, GRIP + 0.02, y);
  let i = SHAFT.length - 2;
  while (i > 0 && SHAFT[i][0] < y) i--;
  const k = clamp((y - SHAFT[i + 1][0]) / (SHAFT[i][0] - SHAFT[i + 1][0]));
  // At the end it dives into the throat.
  const lie = 0.003 - 0.04 * ss(-0.035, 0, y);
  const x = mix(0.0475, mix(SHAFT[i + 1][1], SHAFT[i][1], k) + lie, on);
  const z = mix(0.0512, mix(SHAFT[i + 1][2], SHAFT[i][2], k) + lie, on);
  const e = mix(1, 0.7, on);
  // On the grip each turn leans on the one before it, so the edges show.
  return { p: [x * pw(Math.cos(a), e), y, z * pw(Math.sin(a), e)], up: v3.norm([Math.cos(a) / x, (-0.12 * (1 - on)) / x, Math.sin(a) / z]), w: mix(0.036, 0.0135, on) };
}

/** Longer by a along n, wider by b across it. */
const stretch = ([x, y, z]: V3, a: number, b: number): M4 => {
  const d = a - b;
  return [b + d * x * x, d * x * y, d * x * z, 0, d * x * y, b + d * y * y, d * y * z, 0, d * x * z, d * y * z, b + d * z * z, 0, 0, 0, 0, 1];
};
/** A direction on the ball: `a` away from the middle of the way out, at the angle w around it. */
const on = (a: number, w: number): V3 => [Math.sin(a) * Math.cos(w), Math.sin(a) * Math.sin(w), Math.cos(a)];
const TWIN = v3.norm([0.62, -0.62, 0.72]);
/** The ball, its way out facing z. Every line engraved on it is a ring around that. Returns how much of the mesh is plain skin: what throws a shadow and gets an outline. */
function rubber(o: Geo) {
  const SIDES = 144; // the mouth fills the screen before we are through it
  const arc = (a: number, b: number, n: number, r = BALL) => Array.from({ length: n + 1 }, (_, i): V2 => [r * Math.cos(mix(a, b, i / n)), r * Math.sin(mix(a, b, i / n))]);
  o.lathe(arc(MOUTH + LIP, Math.PI, 22), m4.id(), B.ball, M.ball, SIDES);
  const skin = o.i.length;
  o.lathe(arc(MOUTH, MOUTH + LIP, 1), m4.id(), B.ball, M.black, SIDES);
  const [z, r] = [BALL * Math.cos(MOUTH), BALL * Math.sin(MOUTH)];
  // Its wall, and black at the bottom, so that the light on the wall never runs into the next world. That one lies on a black floor: the edge between them is the window's own.
  const wall = (k: number): V2 => [z - DEEP * BALL * k, mix(r, r * NECK, k)];
  const [low, neck] = wall(1);
  const inside = o.i.length;
  o.lathe([wall(0.65), wall(0)], m4.id(), B.ball, M.bore, SIDES);
  o.lathe([[low - 0.01 * BALL, neck * 0.96], [low, neck * 1.003], wall(0.65)], m4.id(), B.ball, M.black, SIDES);
  // We look into it, so its inner side is the one to draw.
  for (let t = inside; t < o.i.length; t += 3) [o.i[t], o.i[t + 1]] = [o.i[t + 1], o.i[t]];
  const x = v3.norm(v3.cross([0, 1, 0], TWIN));
  o.lathe(arc(0, DOT, 3, BALL * 1.006), m4.basis(x, v3.cross(TWIN, x), TWIN, [0, 0, 0]), B.ball, M.dot, 56);
  return skin;
}

type Gut = {
  m: Mesh;
  /** How many of its indices are the string itself. The rest is its outline. */
  tube: number;
  /** Length so far, step by step. */
  S: number[];
  /** Lengths of string: all of it, the mains, up to where the last one begins, and up to where the ball will hit. */
  end: number;
  mains: number;
  last: number;
  leap: number;
  /** Where it first goes into the frame. */
  door: V2;
};
/**
 * One string in one piece, over and under and back through every hole in the
 * frame: the mains but for the middle one, the crosses from the throat to the
 * tip, and then the middle one, down through them all. That is the one the
 * ball takes with it.
 */
function* string(g: Gfx): Generator<void, Gut> {
  type Pt = { x: number; y: number; lift: number; pin: number; at: number; no: number };
  const path: Pt[] = [];
  /** Where on the frame a string goes through it. */
  const hole = (x: number, y: number) => {
    const a = Math.acos(clamp(1 - 2 * y, -1, 1));
    return x < 0 ? TAU - a : a;
  };
  /** Through the frame from one hole to the next. */
  const turn = (to: V2) => {
    const l = path[path.length - 1];
    if (!l) return;
    let a = hole(l.x, l.y);
    let b = hole(...to);
    if (Math.abs(b - a) > Math.PI) {
      if (a < b) a += TAU;
      else b += TAU;
    }
    for (let i = 0; i <= 5; i++) {
      const p = hoop(mix(a, b, i / 5));
      path.push({ x: p[0], y: p[1], lift: 0, pin: 0, at: 0, no: -1 });
    }
  };
  const run = (a: V2, b: V2, n: number, no: number, lift: (x: number, y: number) => number) => {
    turn(a);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      const x = mix(a[0], b[0], k);
      const y = mix(a[1], b[1], k);
      path.push({ x, y, lift: lift(x, y), pin: Math.min(1, (Math.min(k, 1 - k) * l) / 0.05), at: k, no });
    }
  };
  // At a crossing the two lie on each other, as strings do.
  const over = (x: number, y: number) => LIFT * Math.cos(Math.PI * (x / GAP[0])) * Math.cos(Math.PI * ((y - SWEET) / GAP[1]));
  const inner = -RAIL[0] * 0.6;
  const main = (i: number, up: boolean) => {
    const x = (i - MIDDLE) * GAP[0];
    // Its two ends: where the head is as wide as the main is far out. The middle one goes all the way, and in a hair beside the very top.
    const [low, top] = x ? [0, Math.PI].map((end) => hoop(pass(0, Math.abs(x), inner, end, WIDEST), inner)[1]) : [0, 1 - 3.15e-7];
    run([x, up ? low : top], [x, up ? top : low], 60, i, over);
  };
  // It begins with the third main: there a phone sees the line go in, clear of everything else.
  [2, 1, 0, 3, 4, 6, 7, 8, 9, 10].forEach((i, k) => main(i, k % 2 === 0));
  const mains = path.length;
  for (let j = CROSSES - 1; j >= 0; j--) {
    const y = SWEET + (6 - j) * GAP[1];
    const w = half(y, inner) * (j % 2 ? -1 : 1);
    run([w, y], [-w, y], 44, MAINS + j, (x) => -over(x, y));
  }
  const crosses = path.length;
  main(MIDDLE, false);
  yield;
  // Length so far; when each string is begun and done; when a main gets its cross.
  const S = [0];
  for (let i = 1; i < path.length; i++) S.push(S[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  const from: number[] = [];
  const done: number[] = [];
  path.forEach((p, i) => {
    if (p.no < 0) return;
    from[p.no] ??= S[i];
    done[p.no] = S[i];
  });
  const nv = 8;
  const round = Array.from({ length: nv }, (_, q): V2 => [Math.cos((TAU * q) / nv), Math.sin((TAU * q) / nv)]);
  const v = new Float32Array(path.length * nv * 12);
  const f = new Uint32Array((path.length - 1) * (nv - 1) * 6);
  let nf = 0;
  const tri = (a: number, b: number, c: number) => {
    f[nf++] = a;
    f[nf++] = b;
    f[nf++] = c;
  };
  const step = (p: Pt, i: number) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const cross = MAINS + clamp(Math.round(6 - (p.y - SWEET) / GAP[1]), 0, CROSSES - 1);
    const woven = i < mains ? (from[cross] + done[cross]) / 2 : i < crosses ? S[i] : 0;
    const one = [p.x, p.y, p.lift, S[i], (b.x - a.x) / l, (b.y - a.y) / l, 0, 0, p.pin, woven, p.no < 0 ? 1e3 : done[p.no], p.at];
    for (let q = 0; q < nv; q++) {
      [one[6], one[7]] = round[q];
      v.set(one, (i * nv + q) * 12);
      if (i + 1 === path.length || q === 5 || q === 6) continue; // two sides of the eight always face away
      const c = i * nv + q;
      const d = i * nv + ((q + 1) % nv);
      tri(d, c, c + nv);
      tri(d, c + nv, d + nv);
    }
  };
  for (let i = 0; i < path.length; i++) {
    if (i % 400 === 0) yield;
    step(path[i], i);
  }
  yield;
  // Its outline is flat: two of the corners are enough.
  const tube = nf;
  for (let c = 0; c + nv < path.length * nv; c += nv) {
    tri(c, c + nv / 2, c + nv);
    tri(c + nv, c + nv / 2, c + nv + nv / 2);
  }
  const start = path.findIndex((p) => p.no === MIDDLE);
  return { m: g.mesh(v, f, [4, 4, 4]), tube, S, end: done[MIDDLE], mains: S[mains], last: S[start], leap: S[start] + path[start].y - SWEET, door: [path[0].x, path[0].y] };
}

/**
 * The string bed. aP: place on the racket, height in the weave, length of
 * string so far. aD: direction of the string, corner around it. aS: how free
 * of the frame it is, the length at which its cross goes in, the length at
 * which this string is done, and where along it we are. Its height over the
 * racket comes out of the block of physics, uZ.
 */
const NET_VS = `
layout(location=0) in vec4 aP;layout(location=1) in vec4 aD;layout(location=2) in vec4 aS;
uniform mat4 uR,uVP,uL;uniform highp sampler3D uZ;uniform vec3 uEye,uKey;uniform float uT,uAmp,uHead,uGut,uGrow,uPx;
out vec3 vP;out vec4 vS;out vec3 vH;
float D(vec2 p){return texture(uZ,vec3((p.x*48.+${MID}.5)/${NX}.,(p.y*48.+.5)/${NY}.,uT)).r*uAmp;}
void main(){
 float past=max(0.,aP.w-uHead);vec2 d=aD.xy,p=aP.xy-d*past;const float e=.014; // the last step ends where the string has got to
 float z=D(p);vec2 q=vec2(D(p+vec2(e,0.))-D(p-vec2(e,0.)),D(p+vec2(0.,e))-D(p-vec2(0.,e)))/(2.*e)*aS.x;z*=aS.x;
 float age=uHead-aS.z; // a string twangs when it is pulled tight, but hardly once it is woven in
 float pluck=age>0.?(aS.y>aS.z?.03:.003)*exp(-age*.9)*sin(age*7.)*sin(3.1416*aS.w):0.;
 vec3 T=normalize(vec3(d,dot(q,d))),S=vec3(-d.y,d.x,0.),U=cross(T,S),N=aD.z*S+aD.w*U;
 vec4 w=uR*vec4(p+.22*z*q,z+aP.z*smoothstep(0.,.3,uHead-aS.y)+pluck,1.);
 N=mat3(uR)*N;T=mat3(uR)*T;vP=w.xyz+N*uGut;
 // Light as it falls across the string, whichever way that runs, and never so far from the eye that only a sliver of the string is lit.
 vec3 E=normalize(uEye-w.xyz),L=normalize(E-T*dot(E,T)*.999)+.6*normalize(uKey-T*dot(uKey,T)*.999);vH=vec3(aP.w-past,dot(q,q),dot(N,normalize(L)));
 // Its outline is a ribbon inside it that faces us: behind the front of this string, before any string it crosses. It is as wide as the eight corners are from there.
 if(uGrow>0.){vec3 s=cross(T,E);s/=max(length(s),.01);float c=dot(N,s),a=min(abs(c),1.),b=sqrt(1.-a*a);vP=w.xyz+s*sign(c)*max(max(a,b),(a+b)*.7071)*(uGut+uGrow*distance(uEye,vP)/uPx)+E*uGut*.35;}
 vS=uL*vec4(vP,1.);gl_Position=uVP*vec4(vP,1.);
}`;
const NET_FS =
  ENG +
  SHADOW +
  `
in vec3 vP,vH;in vec4 vS;uniform vec3 uEye,uA,uB,uC;uniform float uHead,uTip,uLast,uLeap,uLoad,uP,uPx,uFlat;uniform vec4 uBall;out vec4 o;
void main(){
 if(uFlat>.5){o=vec4(uA,1.);return;}
 // Too thin for engraved lines: a clean lit side and a clean dark one, and in the shadow of the ball a thinner lit side.
 float lit=clamp((vH.z-mix(.72,-.1,distance(vS.xy,uBall.xy)<uBall.w?shadow(vS,1.):1.))/fwidth(vH.z)+.5,0.,1.);
 float g=mix(distance(uEye,vP)/uPx,gr(vH.x),.8);
 // The colour it leaves in: where the ball stretches it, where it is being pulled through, and all along the last one, which leaves with the ball.
 float hot=max(uLoad*smoothstep(.2,.5,vH.y),max(uTip*smoothstep(1.4,.3,uHead-vH.x),step(vH.x,uLeap)*step(uLast,vH.x)));
 o=vec4(mix(uA,mix(uB,uC,hot>0.?eng(vH.x+.5,g,hot,uP*1.4):0.),lit),1.);
}`;

/** Links of the trace in all, and up to where it is clear of its string, where it lands on the ball, and where the opening begins. */
const LINKS = 88;
const CLEAR = 3;
const LAND = 40;
const EDGE = 56;
const SIDES = 18;
const ROUND = Array.from({ length: SIDES + 1 }, (_, j) => [Math.cos((TAU * j) / SIDES), Math.sin((TAU * j) / SIDES)]);
/** The orange trace: a round cord through points that move, written straight into its mesh. */
class Cord {
  readonly mesh: Mesh;
  private v: Float32Array;
  /** Place and radius of every link. */
  private p = new Float32Array((LINKS + 1) * 4);

  constructor(private g: Gfx) {
    const row = SIDES + 1;
    const v = (this.v = new Float32Array((LINKS + 1) * row * 10));
    for (let q = 0; q < v.length; q += 10) {
      v[q + 8] = B.scene;
      v[q + 9] = M.trace;
    }
    const f: number[] = [];
    for (let i = 0; i < LINKS; i++)
      for (let j = 0; j < SIDES; j++) {
        const q = i * row + j;
        f.push(q + 1, q, q + row, q + row + 1, q + 1, q + row);
      }
    this.mesh = g.mesh(this.v, f, LAYOUT, true);
  }

  set(i: number, at: V3, r: number) {
    this.p.set(at, i * 4);
    this.p[i * 4 + 3] = r;
  }

  fill() {
    const { v, p } = this;
    let nx = 0.3;
    let ny = 0.9;
    let nz = 0.3;
    let len = 0;
    for (let i = 0; i <= LINKS; i++) {
      const q = i * 4;
      const a = Math.max(0, i - 1) * 4;
      const b = Math.min(LINKS, i + 1) * 4;
      let tx = p[b] - p[a];
      let ty = p[b + 1] - p[a + 1];
      let tz = p[b + 2] - p[a + 2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      // Carry the frame along without twisting.
      const d = nx * tx + ny * ty + nz * tz;
      nx -= tx * d;
      ny -= ty * d;
      nz -= tz * d;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const bx = ty * nz - tz * ny;
      const by = tz * nx - tx * nz;
      const bz = tx * ny - ty * nx;
      if (i) len += Math.hypot(p[q] - p[q - 4], p[q + 1] - p[q - 3], p[q + 2] - p[q - 2]);
      for (let j = 0; j <= SIDES; j++) {
        const [c, s] = ROUND[j];
        const o = (i * (SIDES + 1) + j) * 10;
        v[o + 3] = nx * c + bx * s;
        v[o + 4] = ny * c + by * s;
        v[o + 5] = nz * c + bz * s;
        v[o] = p[q] + v[o + 3] * p[q + 3];
        v[o + 1] = p[q + 1] + v[o + 4] * p[q + 3];
        v[o + 2] = p[q + 2] + v[o + 5] * p[q + 3];
        v[o + 6] = len;
      }
    }
    this.g.refill(this.mesh, v);
  }
  /** How many indices the first so many links have. */
  upto(links: number) {
    return Math.round(links) * SIDES * 6;
  }
}

/** Where a vertex keeps its place and its normal, and whether that one moves when the whole thing is shifted. */
const PARTS = [[0, 1], [3, 0]];
/** A place for the racket: its sweet spot, which way its face looks, which way its head points. */
type Pose = { p: V3; n: V3; y: V3 };
/** A pose as it is seen from `eye`: the handle climbs to the right by `rise`, the face turns away from us by `tilt`, and `down` below the right. */
function pose(p: V3, eye: V3, rise: number, tilt: number, down: number): Pose {
  const z = v3.norm(v3.sub(eye, p));
  const x = v3.norm(v3.cross([0, 1, 0], z));
  const y = v3.cross(z, x);
  const seen = (a: V3): V3 => v3.norm(v3.add(v3.add(v3.mul(x, a[0]), v3.mul(y, a[1])), v3.mul(z, a[2])));
  const n: V3 = [Math.sin(tilt) * Math.cos(down), -Math.sin(tilt) * Math.sin(down), Math.cos(tilt)];
  return { p, n: seen(n), y: seen([-Math.cos(rise), -Math.sin(rise), (n[0] * Math.cos(rise) + n[1] * Math.sin(rise)) / n[2]]) };
}
/** Points all around the frame, on its rounded outer corners front and back, to see how much room it takes. */
const OUTLINE = Array.from({ length: 80 }, (_, i): V3 => [...hoop((TAU * i) / 80, RAIL[0] * 0.8), (i % 2 ? 0.8 : -0.8) * RAIL[1]]);
const between = (a: Pose, b: Pose, k: number): Pose => ({ p: v3.mix(a.p, b.p, k), n: v3.mix(a.n, b.n, k), y: v3.mix(a.y, b.y, k) });
/** Racket to scene. */
function stand({ p, n, y }: Pose): M4 {
  const z = v3.norm(n);
  const x = v3.norm(v3.cross(y, z));
  return m4.mul(m4.basis(x, v3.cross(z, x), z, p), m4.T(0, -SWEET, 0));
}

/**
 * Squash. The line is the string: it goes into the frame and strings the whole
 * racket in one piece. The ball falls into it in slow motion, is thrown back at
 * us, and hangs before our eyes. One of its two dots is the way on.
 */
export class Squash extends World {
  /** The racket, and how much of that mesh is the racket itself. */
  private solid!: Mesh;
  private body = 0;
  /** The ball, and how much of that mesh is its plain skin. */
  private ball!: Mesh;
  private skin = 0;
  private gut!: Gut;
  private trace: Cord;
  private tape: Mesh | null = null;
  /** The line from the window to the racket: its mesh; how it is laid while we fall, at rest, and as a part of the racket; and how much each point is a part of the racket. */
  private lead: { m: Mesh; v: Float32Array; far: Float32Array; home: Float32Array; own: Float32Array; k: Float32Array } | null = null;
  private hit!: Hit;
  private bed!: WebGLTexture;
  private net: Prog;
  private mats!: Packed;
  private bones = new Float32Array(3 * 16);

  /** The racket as we fall toward it, at rest, and when it meets the ball. Where the ball waits meanwhile, and where it hangs. */
  private pose!: Record<"far" | "home" | "hit", Pose>;
  private wait: V3 = [0, 0, 1];
  private hang: V3 = [0, 0, 1];
  /** Half thickness of a string, in the scene. The trace: half its width on screen, and how round its arc is where it leaves and where it lands. */
  private gauge = GUT;
  private thick = 10;
  private arch: V2 = [1, 1];

  /** Seconds of the loop for each moment of the physics, how long the loop is, and when the ball hangs before us. */
  private when!: Float32Array;
  private loop = 0;
  private rest0 = 0;
  /** When it comes free of the strings and of the wall, and starts to wobble. */
  private freed: V2 = [0, 0];
  private clock = 0;
  private now = 0;
  private flow = 0;
  /** From the place where the racket waits for us, 0, to where it rests, 1. */
  private settled = 0;
  /** How far the string has got on its way in: its length on the racket, then its share of the way from there to the dot. */
  private head = 0;
  private reach = 0;
  private swing: M4 = m4.id();
  /** Ball to scene, and how it is turned. */
  private place: M4 = m4.id();
  private turn: M4 = m4.id();
  private roll = 0;

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.trace = new Cord(g);
    this.net = g.program(NET_VS, NET_FS);
    this.pan = [0.04, 0.62];
  }

  /** The hit, as the card and the clock need it. */
  private film(hit: Hit) {
    this.hit = hit;
    // The string bed over time is one block of numbers the card can look into anywhere, smoothly.
    const { gl } = this.g;
    this.bed = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.bed);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R16F, NX, NY, hit.frames, 0, gl.RED, gl.FLOAT, hit.net);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    // One clock with three speeds: slow through the hit, all but still while the ball hangs before our eyes, quick in between.
    const n = hit.frames;
    const speed = (t: number) => {
      const strings = Math.max(1 - ss(hit.off - 0.05, hit.off + 0.15, t), ss(hit.round - 0.14, hit.round - 0.01, t));
      const air = ss(hit.wall - 0.38, hit.wall - 0.05, t) * (1 - ss(hit.wall + 0.07, hit.wall + 0.4, t));
      return mix(mix(1.9, 0.68, strings), 0.044, air);
    };
    this.when = new Float32Array(n + 1);
    for (let i = 0; i < n; i++) this.when[i + 1] = this.when[i] + hit.round / n / speed(((i + 0.5) / n) * hit.round);
    this.loop = this.when[n];
    const at = (t: number) => this.when[Math.round((t / hit.round) * n)];
    this.rest0 = at(hit.wall - 0.07);
    this.freed = [at(hit.off), at(hit.wall + 0.03)];
    this.clock = this.rest0;
  }

  *layout(env: Env) {
    if (!this.solid) {
      const o = new Geo();
      this.body = yield* racket(o);
      yield;
      this.solid = o.mesh(this.g);
      yield;
    }
    if (!this.ball) {
      const o = new Geo();
      this.skin = rubber(o);
      this.ball = o.mesh(this.g);
      yield;
    }
    this.gut ??= yield* string(this.g);
    if (!this.hit) {
      const hit = yield* strike();
      yield;
      this.film(hit);
      yield;
    }
    const { W, H, phone, free, words, lines, ask } = env;
    // On the picture: the sweet spot and the scale there, and the ball with its radius.
    const r = phone ? W * 0.205 : H * 0.17;
    const at: V2 = phone ? [W * 0.435, mix(free.y0, free.y1, 0.48)] : [W * 0.45, H * 0.41];
    const ball: V2 = phone ? [W - r * 1.42, words.y0 - 14 - r * 1.12] : [W * 0.748, Math.min(H * 0.645, ask.y0 - 12 - r * 1.12)];
    // The handle leaves a phone by the top right corner, just under the bar: the taller the screen, the steeper the racket.
    const rise = phone ? Math.atan2(at[1] - free.y0 - 44, W - at[0]) : 0.33;
    const px = phone ? W * mix(0.87, 0.94, ss(0.6, 0.85, rise)) : Math.min(H * 0.82, W * 0.52);
    const f = phone ? W * 1.1 : H * 0.92;
    // The eye is low and looks past the racket, so that the way out is seen from the side from which the dot on the next page shows in it.
    const aim: V2 = phone ? [ball[0] - f * 0.2, ball[1] + f * 0.14] : [ball[0] - f * 0.15, ball[1] + f * 0.03];
    this.rest(env, { focus: [0, 0, 0], at: aim, px, f, win: (phone ? W * 0.68 : H * 0.53) / px });
    this.detail = [this.seen(mix(at[0], ball[0], 0.6), mix(at[1], ball[1], 0.6)), (1.9 * r) / px];
    const door: V3 = [this.axis[0], this.axis[1], this.X[2] + this.e];
    const by = (x: number, y: number, z: number): V3 => [door[0] + x, door[1] + y, z];
    /** Held with the sweet spot at (x, y) on the picture, k times as far away as the middle of the scene. Or as much lower as it takes to have the whole frame on the screen, and on a small wide one as much to the right as the words beside it need. */
    const held = (x: number, y: number, k: number, rise: number, tilt: number, down: number) => {
      const frame = () => {
        const at = stand(pose(this.seen(x, y, k), this.X, rise, tilt, down));
        return OUTLINE.map((q) => this.mark(m4.pt(at, q)));
      };
      y += Math.max(0, free.y0 - Math.min(H, ...frame().filter((q) => q[0] < W).map((q) => q[1])));
      if (!phone) x += Math.max(0, ...frame().flatMap(([a, b]) => lines.filter((l) => b > l.y0 - 8 && b < l.y1 + 8).map((l) => l.x1 + 14 - a)));
      return pose(this.seen(x, y, k), this.X, rise, tilt, down);
    };
    this.pose = {
      far: phone ? pose(by(-0.28, -0.38, 0.1), door, 0.95, 0.5, 0.73) : pose(by(-0.34, -0.32, 0), door, 0.8, 0.6, 0.63),
      home: phone ? held(...at, 1, rise, 0.645, 0.73) : held(...at, 1, rise, 0.68, 0.63),
      hit: phone ? held(W * 0.49, at[1] + 14, 0.69, rise * 0.8, 0.45, 0.73) : held(W * 0.49, H * 0.42, 0.9, rise * 0.8, 0.55, 0.63),
    };
    this.wait = phone ? by(0.2, -0.42, 0.5) : by(0.25, -0.3, 0.4);
    // From afar racket and ball stand in the middle of the window.
    this.centre(phone ? by(-0.1, -0.27, 0.1) : by(-0.12, -0.22, 0.05));
    this.hang = this.seen(...ball, (BALL * px) / r);
    this.gauge = GUT * (phone ? 1.2 : 1);
    this.thick = phone ? W * 0.0145 : H * 0.0125;
    this.arch = phone ? [2.1, 1.2] : [1.3, 1];
    this.hole = BALL * Math.sin(MOUTH) * NECK;

    // Tones run a little past black and past bare light: an engraved line then ends before it is too thin to print.
    const crisp = (m: Material, by = 0.16): Material => ({ ...m, lo: m.lo - by, hi: m.hi + by });
    const rows: Record<keyof typeof M, Material> = {
      frame: crisp({ ...MAT.pale, from: -0.55, full: 0.55, rim: 0, cast: 0 }),
      guard: crisp({ ...MAT.mech, from: 0.1, full: 1.3, rim: 1, cast: 0 }),
      shaft: crisp(phone ? { ...MAT.shell, from: 0.25, full: 1.15, rim: 1 } : { ...MAT.rubber, rim: 1 }),
      tape: crisp({ ...line(this.lineIn), from: -0.45, full: 0.45, lo: 0.1, hi: 1, cast: 0 }),
      line: { ...line(this.lineIn), from: -1, full: 0.4, lo: 0.67, hi: 0.87, cast: 0 },
      trace: crisp({ ...line(this.lineOut), from: -0.95, full: -0.35, lo: 0.7, hi: 1, cast: 0 }),
      ball: crisp({ ...MAT.shell, from: 0.4, full: 1.1, rim: 1, cast: 0, pitch: 1.8 }, 0.3),
      bore: crisp({ ...MAT.shell, from: 0.2, full: 1.2, rim: 0, cast: 0, pitch: 1.8 }),
      dot: flat(CREAM),
      black: flat(INK),
    };
    this.mats = this.k.pack((Object.keys(M) as (keyof typeof M)[]).map((name) => rows[name]));
    yield;
    yield* this.wind(env);
  }

  /**
   * The line on its way in. On a wide screen it winds onto the grip as its tape
   * and runs on up the shaft into the frame. A phone does not see the grip, so
   * there it goes straight into the frame in plain sight, as the first string,
   * and the grip has a tape of its own.
   */
  private *wind(env: Env) {
    const { g, gauge, gut } = this;
    const { W, H, phone } = env;
    const home = stand(this.pose.home);
    const o = new Geo();
    // It lands on the side of the handle that faces us.
    const look = m4.dir(m4.rigidInv(home), [0, 0, 1]);
    const a0 = Math.atan2(look[2], look[0]);
    const T: ReturnType<typeof wrap>[] = [];
    for (let y = TAPE; y < (phone ? GRIP : 0); y += 0.0026) T.push(wrap(y, a0));
    o.band(
      T.map((q) => q.p),
      (t) => T[Math.round(t * (T.length - 1))].w,
      () => 0.0022,
      T.map((q) => q.up),
      0,
      B.racket,
      M.tape,
      10,
    );
    g.free(this.tape);
    this.tape = o.mesh(g);
    yield;

    /** The line as it hangs for one place of the racket: from the window through three points, turning its face to us, and into it. */
    const lane = (at: M4, by: [p: V3, w: number][]) => {
      const ups: V3[] = [[-0.8, 0.3, 0.6], [-0.35, 0.35, 0.9], [-0.1, 0.3, 1]];
      const K = by.map(([p, w], i): Knot => ({ p, w, up: ups[i] }));
      const { p, up, w } = T[0];
      const end = (q: V3, w: number, up: V3): Knot => ({ p: m4.pt(at, q), w, up: m4.dir(at, up) });
      const [x, y] = gut.door;
      const face: V3 = [-0.2, 0.2, 1];
      K.push(...(phone ? [end([x - 0.004, y - 0.05, 0.004], 0.011, face), end([x, y, 0], gauge, face)] : [end([p[0] - 0.17 * Math.sin(a0), p[1] + 0.06, p[2] + 0.17 * Math.cos(a0)], w, up), end(p, w, up)]));
      const { P, W: half, U } = this.lay(new Geo(), K, B.scene, M.line, { to: false, smooth: 10, nv: 3 });
      const n = P.length - 1;
      // Flat like a tape, and on a phone as round as a string by the time it goes in.
      return new Geo().band(P, (t) => half[Math.round(t * n)], (t) => half[Math.round(t * n)] * (phone ? mix(0.06, 1, ss(0.8, 1, t)) : 0.05), U, 0, B.scene, M.line, 10);
    };
    /** A point `d` inside the window, seen from its middle in the direction (x, y). */
    const through = (x: number, y: number, d: number, w: number): [V3, number] => [[this.axis[0] + x * d, this.axis[1] + y * d, this.X[2] + this.e - d], w];
    const shown = (x: number, y: number, k: number, w: number): [V3, number] => [this.seen(x, y, k), w];
    const [hx, hy, hk] = this.mark(m4.pt(home, [...gut.door, 0]));
    const far = lane(stand(this.pose.far), phone ? [through(1.2, 0.04, 0.5, 0.036), through(0.47, -0.22, 0.9, 0.034), through(0.21, -0.21, 1.2, 0.028)] : [through(1.33, 0.13, 0.45, 0.036), through(0.55, 0.055, 0.9, 0.034), through(0.43, 0.21, 1.35, 0.034)]);
    const near = lane(home, phone ? [shown(W * 1.25, hy - W * 0.03, 0.8, 0.032), shown(W, hy + W * 0.03, 0.9, 0.036), shown(mix(hx, W, 0.4), hy + W * 0.045, mix(hk, 0.9, 0.4), 0.028)] : [shown(W * 1.1, H * 0.33, 1.25, 0.034), shown(W * 1.01, H * 0.39, 1.4, 0.036), shown(W * 0.935, H * 0.35, 1.52, 0.036)]);
    yield;
    const own = new Float32Array(near.v);
    const inv = m4.rigidInv(home);
    for (let q = 0; q < own.length; q += 10) {
      own.set(m4.pt(inv, [own[q], own[q + 1], own[q + 2]]), q);
      own.set(m4.dir(inv, [own[q + 3], own[q + 4], own[q + 5]]), q + 3);
    }
    g.free(this.lead?.m);
    this.lead = { m: near.mesh(g, true), v: new Float32Array(near.v), far: new Float32Array(far.v), home: new Float32Array(near.v), own, k: Float32Array.from({ length: near.n }, (_, i) => ss(0.4, 0.92, Math.floor(i / 11) / (near.n / 11 - 1))) };
  }
  /** Hang the line between the window and the racket: its end goes wherever the racket goes. */
  private follow() {
    const { v, far, home, own, k, m } = this.lead!;
    const S = this.swing;
    for (let i = 0; i < k.length; i++) {
      const q = i * 10;
      // Places, then normals.
      for (const [o, move] of PARTS)
        for (let c = 0; c < 3; c++) v[q + o + c] = mix(mix(far[q + o + c], home[q + o + c], this.settled), S[c] * own[q + o] + S[4 + c] * own[q + o + 1] + S[8 + c] * own[q + o + 2] + S[12 + c] * move, k[i]);
    }
    this.g.refill(m, v);
  }

  /** A row of the physics at a moment of it, between two frames. */
  private read(t: number, c: number) {
    const { run, frames, round } = this.hit;
    const x = clamp((t / round) * frames, 0, frames - 1.001);
    const i = Math.floor(x);
    return mix(run[i * 3 + c], run[i * 3 + 3 + c], x - i);
  }
  /** Where the racket is at a second of the loop: it draws back, comes out to meet the ball, gives way to it right before our eyes, and goes home while the ball flies. */
  private swung(sec: number): M4 {
    const { pose, settled, loop, rest0 } = this;
    const [lift] = this.freed;
    const t = sec > rest0 ? sec - loop : sec; // from the moment they touch
    const out = ss(-0.5, 0.25, t) * (1 - ss(lift - 0.15, lift + 0.95, t));
    const back = Math.exp(-(((t + 0.68) / 0.2) ** 2));
    return stand(between(between(pose.far, pose.home, settled), pose.hit, out - 0.13 * back));
  }
  /** Loop seconds to physical time. */
  private phys(t: number) {
    const { when } = this;
    let a = 0;
    let b = when.length - 1;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (when[m] <= t) a = m;
      else b = m;
    }
    return ((a + (t - when[a]) / (when[b] - when[a])) / (when.length - 1)) * this.hit.round;
  }
  /** The flight from height z over the strings, the way the racket aims it, to where the ball hangs: 0 to 1, and a little beyond. */
  private fly(q: number, aim: M4, z: number): V3 {
    const a = m4.pt(aim, [0, SWEET, z]);
    const b = m4.pt(aim, [0, SWEET, z + 0.26]);
    const d = v3.mix(this.wait, this.hang, this.settled);
    const c = v3.add(d, [0, 0, -0.16]);
    const u = 1 - q;
    const w = [u * u * u, 3 * u * u * q, 3 * u * q * q, q * q * q];
    return [0, 1, 2].map((i) => a[i] * w[0] + b[i] * w[1] + c[i] * w[2] + d[i] * w[3]) as V3;
  }

  update(t: number, dt: number) {
    const { leave, arrive, ajar, hit, loop, gut } = this;
    // Leaving winds the ball to where it hangs before us, wherever it was. So does wanting to look into it.
    const held = Math.max(ss(0.02, 0.32, leave), 1 - ss(0.9, 0.98, arrive), ss(0, 1, ajar));
    // Time runs while we rest here, a little before or after the stop too, and stands still once the ball is being wound: or the loop would show its seam.
    if (arrive < 0.9 && dt) this.clock = this.rest0;
    this.clock = (this.clock + dt * (1 - ss(0.0005, 0.002, held))) % loop;
    const sec = mix(this.clock, this.rest0, held);
    const now = (this.now = this.phys(sec));
    this.flow -= dt * 0.05;
    // Seen in its window it is being strung. As we arrive the scroll takes over: mains, then crosses, then off the strings and onto the ball.
    const idle = 0.62 + 0.3 * Math.sin(t * 0.7);
    const mains = mix(mix(0.4, 1, ss(0, 0.48, arrive)), idle, 1 - ss(0.05, 0.4, arrive)) * gut.mains;
    const crosses = mix(gut.mains, gut.leap, clamp((arrive - 0.48) / 0.41));
    this.head = arrive < 0.48 ? mains : arrive < 0.89 ? crosses : gut.leap + ((arrive - 0.89) / 0.03) * (gut.end - gut.leap);
    this.reach = ss(0.885, 0.985, arrive);

    this.settled = ss(0.62, 0.96, arrive);
    this.swing = this.swung(sec);
    this.follow();

    // The ball: pushed along by the strings and sinking into them, free in between, pressed against the glass that is your screen.
    const c = this.read(now, 0);
    const q = (c - BALL) / FLY;
    const n = v3.norm(m4.dir(this.swing, [0, 0, 1]));
    // In the air it keeps the aim the racket gave it, or the one it will be met with.
    const aim = now < hit.off ? this.swing : this.swung(now < hit.wall ? this.freed[0] : 0);
    const free = (this.read(hit.off, 0) - BALL) / FLY;
    const way = q <= free || now < hit.off ? m4.pt(aim, [0, SWEET, c]) : this.fly((q - free) / (1 - free), aim, BALL + free * FLY);
    const press = clamp(this.read(now, 1), 0, 0.5) * 0.7;
    const glass = clamp(this.read(now, 2) / BALL, 0, 0.5) * 0.3;
    // Set free it wobbles, long and flat by turns, until it is round again.
    const wobble = (from: number, size: number) => (sec > from ? size * Math.exp((from - sec) * 2.2) * Math.sin((sec - from) * 10) : 0);
    const long = Math.exp(wobble(this.freed[0], 0.24) + wobble(this.freed[1], 0.1));
    // One dot looks at us, a little past our left ear, so that we see into it. In flight the ball rolls, never so far that we lose it.
    const calm = 1 - ss(0.02, 0.3, leave);
    const far = 1 - ss(0, 1, q);
    this.roll = calm * 0.3 * Math.sin(t * 0.41);
    this.turn = m4.all(m4.Y(calm * (-0.3 + far * 0.08 + 0.08 * Math.sin(t * 0.8))), m4.X(calm * (-0.27 + far * 0.05 + 0.07 * Math.sin(t * 0.63 + 1))), m4.Z(this.roll));
    this.place = m4.all(
      m4.T(...v3.sub(way, v3.mul(n, BALL * press))),
      stretch(n, (1 - press) * long, (1 + press * 0.4) / Math.sqrt(long)),
      stretch([0, 0, 1], 1 - glass, 1 + glass * 0.4),
      this.turn,
    );
    [this.swing, m4.id(), this.place].forEach((m, i) => this.bones.set(m, i * 16));
    this.tow(now, q);
  }

  /**
   * The trace: the last string does not stop at the sweet spot, the ball takes
   * it along. It leaves the way the string runs, arcs through the air, lands on
   * the ball's shoulder, and goes in over the edge of the opening. `air` is how
   * far the ball is on its flight, 0 to 1.
   */
  private tow(now: number, air: number) {
    const { trace, hit, place, turn } = this;
    // From the top of its string, just where that comes over a cross.
    const root = m4.pt(this.swing, [0, SWEET, this.netAt(now) + LIFT * 1.5]);
    const ball: V3 = [place[12], place[13], place[14]];
    // Over the ball it runs to the side of the opening where the next world takes over. It lands on the shoulder of the ball, a little past the point where that comes into sight: right above the opening, and when the ball is close to the strings, on the side the string comes from.
    const inv = m4.rigidInv(turn);
    const rim = this.outA - this.roll;
    const tail = m4.dir(inv, v3.add(v3.sub(root, ball), m4.dir(this.swing, [0, BALL, 0])));
    const side = Math.atan2(tail[1], tail[0]) - rim;
    const flying = ss(0.02, 0.5, air);
    const bend = Math.atan2(Math.sin(side), Math.cos(side)) * (1 - flying);
    // As we fall the eye goes straight to the opening. The line is drawn for where it is by now, or its arc would break over the edge of the ball.
    const floor = m4.pt(place, [0, 0, BALL * (Math.cos(MOUTH) - DEEP)]);
    const eye = v3.mix(floor, this.X, Math.max(0.2, Math.exp(-5.5 * this.leave)));
    const look = m4.dir(inv, v3.sub(eye, ball));
    const across = look[0] * Math.cos(rim + bend) + look[1] * Math.sin(rim + bend);
    const from = Math.atan2(across, look[2]) + Math.acos(clamp(BALL / Math.hypot(across, look[2]), 0, 1)) * (1 - 0.27 * flying);
    /** `up` proud of the ball, k of the way from there to the edge. */
    const over = (k: number, up: number) => m4.pt(place, v3.mul(on(mix(from, MOUTH, k), rim + bend * (1 - k) ** 2 * (1 + 2 * k)), BALL + up));
    /** Where a point is on the picture, and one over how far away: what is straight in the scene is straight in these. */
    const seen = (p: V3): V3 => {
      const k = 1 / (eye[2] - p[2]);
      return [(p[0] - eye[0]) * k, (p[1] - eye[1]) * k, k];
    };
    // The arc through the air is drawn on the picture: at both ends it goes the way the string and the ball want, and how round it is depends on the screen.
    const A = seen(root);
    // Like a stroke of a brush: as thin as the string it is, full in the middle of the air, slim again where it lands.
    const full = this.thick / this.f; // half its width, per unit of distance from the eye
    const fat = 0.55 * full * v3.len(v3.sub(eye, ball));
    const D = seen(over(0, fat));
    const chord = Math.hypot(D[0] - A[0], D[1] - A[1]);
    // It hums a little after the hit, hangs looser while the ball comes back, and is taut while the two are close.
    const since = Math.max(0, now - hit.off);
    const loose = chord * ss(0.04, 0.3, air) * (1 + 0.2 * ss(hit.wall, hit.round, now) + 0.4 * Math.exp(-2.5 * since) * Math.cos(since * 14));
    const pull = (q: V3, m: V3, k: number): V3 => {
      const d = v3.sub(seen(q), m);
      return v3.mul(d, (k * loose) / Math.max(1e-6, Math.hypot(d[0], d[1])));
    };
    const a = pull(v3.add(root, v3.mul(m4.dir(this.swing, [0, -1, 0.35]), 0.01)), A, this.arch[0]);
    const b = pull(over(0.12, fat), D, this.arch[1]);
    const slim = this.hole * RIM;
    const wall = EDGE + 12;
    /** A point of the ball by its distance from the middle of the opening and its height, on the side where the line goes in. */
    const at = (r: number, z: number) => m4.pt(place, [r * Math.cos(rim), r * Math.sin(rim), z]);
    const [R, Z] = [BALL * Math.sin(MOUTH), BALL * Math.cos(MOUTH)];
    for (let i = 0; i < LINKS; i++) {
      if (i <= LAND) {
        const t = i / LAND;
        const u = 1 - t;
        const [h0, h1, h2, h3] = [(1 + 2 * t) * u * u, t * u * u, t * t * (3 - 2 * t), -t * t * u];
        const [x, y, k] = [0, 1, 2].map((q) => h0 * A[q] + h1 * a[q] + h2 * D[q] + h3 * b[q]);
        trace.set(i, [eye[0] + x / k, eye[1] + y / k, eye[2] - 1 / k], mix(this.gauge, mix(full / k, fat, ss(0.45, 1, t)), ss(0, 0.5, t)));
      } else if (i <= EDGE) {
        const t = (i - LAND) / (EDGE - LAND);
        const w = mix(fat, slim * 1.5, ss(0, 1, t));
        trace.set(i, over(t, w), w);
      } else if (i <= wall) {
        // Round the edge,
        const t = (i - EDGE) / (wall - EDGE);
        const w = slim * 1.5;
        const c = mix(Math.PI / 2 - MOUTH, Math.PI, t);
        trace.set(i, at(R + w * Math.cos(c), Z + w * Math.sin(c)), w);
      } else {
        // and down the wall, onto the rim of the next world.
        const t = (i - wall) / (LINKS - 1 - wall);
        const w = slim * mix(1.5, 1, t);
        trace.set(i, at(R * mix(1, NECK, t) - w * (1 - ss(0, 1, t)), Z - BALL * DEEP * t), w);
      }
    }
    // The last link closes the end.
    trace.set(LINKS, at(this.hole, Z - BALL * DEEP), 0);
    trace.fill();
  }

  /** Where a scene point is on the resting picture: CSS pixels, and how many times as far away as the racket. The way back from seen(). */
  private mark(p: V3): V3 {
    const z = this.X[2] - p[2];
    return [this.c[0] + ((p[0] - this.X[0]) * this.f) / z, this.c[1] - ((p[1] - this.X[1]) * this.f) / z, z / this.dt];
  }

  /** How far the strings are out at the sweet spot. */
  private netAt(now: number) {
    const { net, frames, round } = this.hit;
    const x = clamp((now / round) * frames, 0, frames - 1.001);
    const i = Math.floor(x);
    const at = (f: number) => net[(f * NY + ROW) * NX + MID];
    return mix(at(i), at(i + 1), x - i) * ss(0.9, 1, this.arrive);
  }

  /** Only the ball throws a shadow: it runs across the strings to meet the ball where it lands. */
  shade(s: Shadow) {
    this.k.shade(s, [{ m: this.ball, bones: this.bones, count: this.skin }], SUN, m4.pt(this.swing, [0, SWEET, 0.1]), REACH);
  }

  portal(): Portal {
    const M = m4.all(this.place, m4.T(0, 0, BALL * (Math.cos(MOUTH) - DEEP)), m4.S(this.hole));
    // Pressed against the glass it is wider than it is at rest.
    return { p: [M[12], M[13], M[14]], r: Math.max(Math.hypot(M[0], M[1], M[2]), Math.hypot(M[4], M[5], M[6])), M };
  }

  draw(v: View) {
    const { g, k, gut, hit, arrive } = this;
    const { gl } = g;
    const o = { ...this.scene(v), bones: this.bones, key: KEY, rim: RIM_LIGHT, mats: this.mats, pitch: g.pitch(3.4), shadow: v.shadow, flow: this.flow };
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    // Black on black: a thin lit edge all around the racket, and only around it, not in the head.
    this.behind(() => {
      k.halo(this.solid, { ...o, count: this.body }, 1.1 * g.dpr, CREAM);
      gl.disable(gl.CULL_FACE);
      k.halo(this.solid, { ...o, first: this.body, count: this.solid.n - this.body }, 0, INK);
      gl.enable(gl.CULL_FACE);
    });
    k.solid(this.solid, { ...o, count: this.body });
    for (const m of [this.tape!, this.lead!.m]) {
      k.halo(m, o, 1.5 * g.dpr, INK, 4);
      k.solid(m, o);
      gl.disable(gl.CULL_FACE); // from outside the window we look into the line's open end
    }
    gl.enable(gl.CULL_FACE);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.bed);
    g.tex(0, v.shadow.tex);
    g.use(this.net, {
      uR: this.swing,
      uVP: o.vp,
      uL: v.shadow.L,
      uZ: 1,
      uSh: 0,
      uEye: o.eye,
      uT: this.now / hit.round + 0.5 / hit.frames,
      uAmp: ss(0.9, 1, arrive),
      uHead: this.head,
      uTip: 1 - ss(0.95, 1, arrive),
      uLast: gut.last,
      uLeap: gut.leap,
      uLoad: 1 - ss(hit.off - 0.12, hit.off + 0.04, this.now),
      uGut: this.gauge,
      uPx: o.px,
      uKey: KEY,
      uA: INK,
      uB: this.lineIn,
      uC: this.lineOut,
      uP: o.pitch,
      uTx: 1 / v.shadow.size,
      // Where the ball's shadow is in the map: only there does a string have to look for it. Twice the ball leaves room for how flat it can get.
      uBall: [...m4.pt(v.shadow.L, [this.place[12], this.place[13], this.place[14]]), (BALL * 2) / REACH],
      uGrow: 0,
      uFlat: 0,
    });
    // Only as far as it has got.
    const all = gut.S.length - 1;
    const now = gut.S.findIndex((s) => s >= this.head);
    const steps = now < 0 ? all : now;
    g.draw(gut.m, 0, (gut.tube / all) * steps);
    gl.disable(gl.CULL_FACE);
    g.set(this.net, { uGrow: (g.phone ? 1.1 : 1.4) * g.dpr, uFlat: 1 });
    g.draw(gut.m, gut.tube, ((gut.m.n - gut.tube) / all) * steps);
    gl.enable(gl.CULL_FACE);

    // The ball is on our side of the strings, however deep it sinks: wipe out what is there, a little wider than the ball. Then a lit edge, black on black, and the ball.
    const skin = { ...o, count: this.skin };
    // With its far side, or the strings would show in the opening.
    gl.disable(gl.CULL_FACE);
    this.behind(() => k.halo(this.ball, skin, 3.4 * g.dpr, INK));
    gl.enable(gl.CULL_FACE);
    k.halo(this.ball, skin, 1.3 * g.dpr, CREAM, 4);
    k.solid(this.ball, o);
    gl.disable(gl.CULL_FACE); // the trace is open where it has got to
    const { trace } = this;
    const links = this.reach * LINKS;
    if (!links) return;
    // Its dark rim ends where the opening begins: beyond that is the next world. It is as deep as the trace and leaves no depth, so it is even on both sides.
    gl.depthMask(false);
    k.halo(trace.mesh, { ...o, first: trace.upto(CLEAR), count: trace.upto(clamp(links, CLEAR, EDGE) - CLEAR) }, 1.6 * g.dpr, INK, 0);
    gl.depthMask(true);
    k.solid(trace.mesh, { ...o, count: trace.upto(links) });
  }

  /** Print something over all that is there, and leave it behind all that comes. */
  private behind(print: () => void) {
    const { gl } = this.g;
    gl.depthFunc(gl.ALWAYS);
    gl.depthRange(1, 1);
    print();
    gl.depthRange(0, 1);
    gl.depthFunc(gl.LEQUAL);
  }
}
