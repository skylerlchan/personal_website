import { CREAM, ENG, flat, INK, line, MAT, ORANGE, type Kit, type Material, type Packed, type Shadow } from "../engrave";
import { Geo, roundRect } from "../geo";
import type { Gfx, Mesh, Prog } from "../gl";
import { back, clamp, m4, mix, ss, TAU, v3, type M4, type V2, type V3 } from "../math";
import { RIM, World, type Env, type Portal, type View } from "../world";
import { wind } from "./wind";

/**
 * The street, in metres. Traffic runs along +x. The road edge of the kerb is
 * z = 0; the pavement, where we stand, is at +z. The free space is centred on
 * x = 0.
 */
const GAP = 6.5;
/** Half width and half height of the kerb. */
const KERB: V2 = [0.6, 0.13];
/** How deep it is let into the road: its lower bevel would show the other ink. */
const SUNK = 0.04;
/** From where a car is parked to the lane it came from. */
const ASIDE = 2.55;
/** Between a parked car and the kerb. */
const NEAR = 0.24;
/** The two arms the kerb puts round a free space: how far from its middle, how long, how far they turn in, and their width along the street and across it. */
const BAY = { x: 2.6, z: 2.55, turn: 1.15, along: 0.3, across: 0.38 };
/** Radius of a signal lamp. */
const LAMP = 0.72;
/** The crossing at the corner: where along the street it begins, where each stripe does across it, and how wide they are. */
const CORNER = 9.4;
const ZEBRA = Array.from({ length: 7 }, (_, i) => -0.8 - 1.15 * i);
const STRIPE = 0.56;

const M = { dark: 0, pale: 1, deep: 2, ink: 3, light: 4, ground: 5, roof: 6, mark: 7, line: 8, air: 9, ring: 10 };
/** On paper the edges of dark things stay dark, and a shadow is black with a few light cuts. */
const paper = (bg: Material["light"]): Material[] => {
  const ground = (ink: Material["light"]): Material => ({ ...MAT.pale, from: 0, full: 0.4, lo: 0.3, hi: 1, rim: 0, cast: 1, pitch: 1.5, light: ink });
  return [
    { ...MAT.shell, from: 0.2, rim: 0 },
    { ...MAT.pale, rim: 0 },
    { ...MAT.mech, rim: 0 },
    flat(INK),
    flat(CREAM),
    ground(bg),
    { ...MAT.mech, from: 0.55, full: 1.7, rim: 0 },
    ground(ORANGE),
  ];
};

// ---- Cars.

/** A car, side on: x forward from its rear axle, y up. */
type Make = {
  /** Behind the rear axle, between the axles, in front; half width; wheel radius; height of the sill. */
  ro: number;
  wb: number;
  fo: number;
  hw: number;
  r: number;
  sill: number;
  /** The upper edge of the body, tail to nose. */
  deck: V2[];
  /** The cabin at the waist and at the roof: from where to where, heights, half widths. */
  waist: V2;
  roof: V2;
  y: V2;
  half: V2;
  /** Side windows, as shares of the cabin's length. */
  glass: V2[];
  /** Door edges. */
  doors: number[];
  body: number;
  top: number;
  /** A cab has a light on its roof and checkers on its doors. An open car has seats and a windscreen for a cabin. */
  cab?: boolean;
  open?: boolean;
};
const SEDAN: Make = {
  ro: 0.95, wb: 2.72, fo: 0.87, hw: 0.94, r: 0.38, sill: 0.25,
  deck: [[-0.95, 0.78], [-0.8, 0.96], [-0.2, 1.02], [0.8, 1.04], [2, 1.01], [2.7, 0.95], [3.3, 0.84], [3.59, 0.68]],
  waist: [-0.62, 2.16], roof: [0.12, 1.32], y: [0.96, 1.54], half: [0.84, 0.66],
  glass: [[0.2, 0.47], [0.52, 0.93]], doors: [0.36, 0.78, 1.92], body: M.dark, top: M.pale,
};
const HATCH: Make = {
  ro: 0.7, wb: 2.52, fo: 0.78, hw: 0.91, r: 0.37, sill: 0.25,
  deck: [[-0.7, 0.86], [-0.56, 1], [0.4, 1.05], [1.8, 1.02], [2.5, 0.95], [3, 0.84], [3.3, 0.69]],
  waist: [-0.6, 2.04], roof: [-0.24, 1.22], y: [0.98, 1.6], half: [0.81, 0.66],
  glass: [[0.13, 0.44], [0.5, 0.93]], doors: [0.62, 1.82], body: M.dark, top: M.pale,
};
const SUV: Make = {
  ro: 0.88, wb: 2.8, fo: 0.88, hw: 0.97, r: 0.43, sill: 0.36,
  deck: [[-0.88, 1], [-0.76, 1.13], [0.5, 1.18], [2.2, 1.16], [2.9, 1.1], [3.42, 1], [3.68, 0.82]],
  waist: [-0.78, 2.34], roof: [-0.6, 1.54], y: [1.1, 1.84], half: [0.88, 0.76],
  glass: [[0.06, 0.24], [0.29, 0.55], [0.6, 0.94]], doors: [0.28, 1, 2.1], body: M.dark, top: M.pale,
};
const VAN: Make = {
  ro: 1.05, wb: 3.2, fo: 0.88, hw: 0.99, r: 0.39, sill: 0.3,
  deck: [[-1.05, 1.1], [2.9, 1.12], [3.45, 1.06], [3.86, 0.92], [4.08, 0.72]],
  waist: [-1.02, 3.5], roof: [-0.98, 2.66], y: [1.04, 2.34], half: [0.96, 0.87],
  glass: [[0.8, 0.955]], doors: [1.3, 2.45, 3.3], body: M.pale, top: M.pale,
};
const TAXI: Make = {
  ro: 1.05, wb: 2.85, fo: 0.93, hw: 0.96, r: 0.39, sill: 0.26,
  deck: [[-1.05, 0.86], [-0.92, 1.04], [-0.2, 1.1], [0.8, 1.12], [2.1, 1.1], [2.8, 1.05], [3.42, 0.95], [3.78, 0.76]],
  waist: [-0.72, 2.24], roof: [-0.2, 1.5], y: [1.05, 1.72], half: [0.87, 0.74],
  glass: [[0.16, 0.47], [0.52, 0.93]], doors: [0.42, 0.92, 2.3], body: M.pale, top: M.roof, cab: true,
};
const ROADSTER: Make = {
  ro: 0.74, wb: 2.34, fo: 0.8, hw: 0.87, r: 0.35, sill: 0.22,
  deck: [[-0.74, 0.62], [-0.6, 0.8], [-0.1, 0.89], [0.7, 0.86], [1.6, 0.88], [2.3, 0.82], [2.85, 0.7], [3.14, 0.55]],
  waist: [0.12, 1.62], roof: [0.12, 1.2], y: [0.88, 1.26], half: [0.7, 0.58],
  glass: [], doors: [0.62, 1.56], body: M.pale, top: M.ink, open: true,
};
/** Up the side of a body: share of the height, half width, and how far its ends are drawn in. */
const SIDE: V3[] = [[0, 0.95, 0.09], [0.08, 0.99, 0.01], [0.17, 1, 0], [0.45, 1, 0], [0.78, 0.985, 0.03], [0.92, 0.955, 0.07], [1, 0.9, 0.14]];

/** Read a line through a few points at x. */
function graph(P: ArrayLike<number>[], x: number, c = 1) {
  let i = 0;
  while (i < P.length - 2 && P[i + 1][0] < x) i++;
  return mix(P[i][c], P[i + 1][c], clamp((x - P[i][0]) / (P[i + 1][0] - P[i][0])));
}
/** Half width of a rounded box at share a of its half length. */
const rounded = (a: number, n: number) => (1 - Math.min(1, Math.abs(a)) ** n) ** (1 / n);
/** The outline of a rounded box from above, in half sizes: points along both flanks at the shares given, and across both ends. */
function planOf(flank: number[], n: number): V2[] {
  const ends = [-0.93, -0.8, -0.5, 0, 0.5, 0.8, 0.93];
  const back = [...flank].reverse();
  return [...flank.map((a): V2 => [a, rounded(a, n)]), ...ends.map((b): V2 => [rounded(b, n), -b]), ...back.map((a): V2 => [a, -rounded(a, n)]), ...ends.map((b): V2 => [-rounded(b, n), b])];
}

/** One car, its rear axle over the origin. Bones: body, rear axle, front left wheel, front right wheel. */
function* car(o: Geo, m: Make, b: number) {
  const x0 = -m.ro;
  const x1 = m.wb + m.fo;
  const xc = (x0 + x1) / 2;
  const hx = (x1 - x0) / 2;
  const arch = m.r + 0.075;
  const low = (x: number) => {
    const d = Math.min(Math.abs(x), Math.abs(x - m.wb)); // from the nearer axle
    return d < arch ? Math.max(m.sill, m.r + Math.sqrt(arch * arch - d * d)) : m.sill;
  };
  // The body: its outline from above, lifted from the sill to the edge of the bonnet, then drawn in over the top.
  const flank = [-0.95, -0.85, -0.72, 0, 0.12, 0.85, 0.95];
  for (const c of [0, m.wb]) for (let i = 0; i <= 12; i++) flank.push((c + arch * 1.001 * Math.cos((Math.PI * i) / 12) - xc) / hx);
  const plan = planOf(flank.filter((a) => Math.abs(a) < 0.965).sort((p, q) => p - q), 8);
  const level = ([v, wide, inset]: V3, up = 0): V3[] =>
    plan.map(([p, q]) => {
      const x = xc + (hx - inset) * p;
      return [x, mix(low(x), graph(m.deck, x), v) + up, m.hw * wide * q];
    });
  const skirt = m === SUV ? 4 : 3;
  o.loft(SIDE.slice(0, skirt).map((s) => level(s)), b, M.ink);
  o.loft([...SIDE.slice(skirt - 1).map((s) => level(s)), level([1, 0.72, 0.4], 0.02), level([1, 0.36, 1], 0.035), level([1, 0, hx], 0.035)], b, m.body);
  yield;
  // What shows through the wheel arches.
  o.box(x1 - x0 - 0.3, 0.5, m.hw * 1.6, b, M.ink, { M: m4.T(xc, m.sill - 0.02, 0) });

  /** A patch laid on a surface f(s, t), a finger proud of it. */
  const patch = (f: (s: number, t: number) => V3, mat: number, nx = 4, ny = 2) => {
    const at = o.n;
    const e = 0.02;
    for (let j = 0; j <= ny; j++)
      for (let i = 0; i <= nx; i++) {
        const s = i / nx;
        const t = j / ny;
        const p = f(s, t);
        const [x, y, z] = v3.norm(v3.cross(v3.sub(f(s + e, t), f(s - e, t)), v3.sub(f(s, t + e), f(s, t - e))));
        const k = x * (p[0] - xc) + y * (p[1] - 0.6) + z * p[2] < 0 ? -1 : 1;
        o.v.push(p[0] + x * k * 0.014, p[1] + y * k * 0.014, p[2] + z * k * 0.014, x * k, y * k, z * k, p[1], s, b, mat);
        o.n++;
      }
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const q = at + j * (nx + 1) + i;
        o.i.push(q, q + 1, q + nx + 1, q + nx + 1, q + 1, q + nx + 2);
      }
  };
  /** On the flank at x, and on the nose at share q of the half width; v is the share of the height. */
  const onSide = (x: number, v: number): V3 => [x, mix(low(x), graph(m.deck, x), v), m.hw * graph(SIDE, v) * rounded((x - xc) / (hx - graph(SIDE, v, 2)), 8)];
  const onNose = (q: number, v: number): V3 => {
    const x = xc + (hx - graph(SIDE, v, 2)) * rounded(q, 8);
    return [x, mix(low(x), graph(m.deck, x), v), m.hw * graph(SIDE, v) * q];
  };
  const seam = m.body === M.pale ? M.ink : M.light;
  for (const x of m.doors) patch((s, t) => onSide(x + mix(-0.013, 0.013, s), mix(0.17, 0.97, t)), seam, 1, 4);
  for (const x of m.doors.slice(0, -1)) patch((s, t) => onSide(x + mix(0.1, 0.28, s), mix(0.8, 0.85, t)), seam, 1, 1);
  for (const e of [1, -1]) patch((s, t) => onNose(e * mix(0.5, 0.985, s), mix(0.6, 0.88, t)), M.light, 6, 2);
  for (const v of [0.52, 0.66]) patch((s, t) => onNose(mix(-0.4, 0.4, s), v + 0.05 * t), M.light, 4, 1);
  yield;

  // The cabin: how far back and forward it reaches, how high and how wide it is, at share v of its height.
  const cab = (v: number) => {
    const k = 1 - (1 - v) ** 1.25;
    return { a: mix(m.waist[0], m.roof[0], k), b: mix(m.waist[1], m.roof[1], k), y: mix(m.y[0], m.y[1], v), h: mix(m.half[0], m.half[1], v ** 1.3) };
  };
  if (m.open) {
    // The well, the folded roof, two seats and a wheel.
    const [from, to, y] = [m.waist[0] + 0.06, m.waist[1] - 0.12, m.y[0]];
    o.prism(roundRect(to - from, 1.24, 0.24, 5), 0.5, y + 0.03, b, M.ink, { M: m4.T((from + to) / 2, 0, 0) });
    o.sq([0.2, 0.11, 0.66], 4, 5, b, M.ink, (p) => [p[0] + from - 0.06, p[1] + y + 0.05, p[2]], 10, 20);
    for (const s of [1, -1]) o.sq([0.09, 0.3, 0.23], 5, 4, b, M.pale, (p) => [p[0] + from + 0.42 - 0.3 * p[1], p[1] + y + 0.03, p[2] + s * 0.31], 10, 24);
    o.lathe([[0, 0.14], [0.02, 0.16], [0, 0.18], [-0.02, 0.16], [0, 0.14]], m4.all(m4.T(to - 0.3, y + 0.12, -0.31), m4.Y(Math.PI / 2), m4.X(0.5)), b, M.light, 20);
    // The windscreen: a light frame, and glass a little smaller in front of it.
    for (const [e, mat] of [[0, M.light], [0.12, M.ink]])
      patch((s, t) => {
        const c = cab(mix(e, 1 - e, t));
        const q = mix(-1, 1, s) * (1 - 0.6 * e);
        return [c.b + 0.1 * (1 - q * q) + 0.1 * e, c.y, q * c.h];
      }, mat, 8, 2);
  } else {
    const plan = planOf([-0.9, -0.7, -0.45, -0.15, 0.15, 0.45, 0.7, 0.9], 7);
    const ring = (v: number, shrink = 1, up = 0): V3[] => {
      const c = cab(v);
      return plan.map(([p, q]) => [(c.a + c.b) / 2 + ((c.b - c.a) / 2) * p * shrink, c.y + up, c.h * q * shrink]);
    };
    o.loft([ring(0), ring(0.35), ring(0.7), ring(0.93), ring(1, 0.965), ring(1, 0.88, 0.035), ring(1, 0.5, 0.06), ring(1, 0, 0.065)], b, m.top);
    yield;
    const V = (t: number) => mix(0.13, 0.88, t);
    for (const side of [1, -1])
      for (const [g0, g1] of m.glass)
        patch((s, t) => {
          const c = cab(V(t));
          const p = mix(g0, g1, s);
          return [mix(c.a, c.b, p), c.y, side * c.h * rounded(p * 2 - 1, 7)];
        }, M.ink, 4, 3);
    for (const end of [1, -1])
      patch((s, t) => {
        const c = cab(V(t));
        const q = mix(-0.87, 0.87, s);
        return [(c.a + c.b) / 2 + ((end * (c.b - c.a)) / 2) * rounded(q, 7), c.y, c.h * q];
      }, M.ink, 6, 3);
  }
  for (const s of [1, -1]) o.sq([0.06, 0.075, 0.1], 3, 3, b, m.body === M.pale ? M.ink : m.body, (p) => [p[0] + mix(m.waist[1], m.roof[1], 0.24), p[1] + m.y[0] + 0.12, p[2] + s * (m.half[0] + 0.12)], 6, 10);
  if (m.cab) {
    // Both large enough to be read from the other side of the street.
    const [x, y] = [(m.roof[0] + m.roof[1]) / 2, m.y[1] + 0.06];
    o.box(0.42, 0.06, 0.8, b, M.ink, { M: m4.T(x, y - 0.03, 0) });
    o.box(0.34, 0.27, 1.06, b, M.light, { r: 0.1, bevel: 0.05, M: m4.T(x, y, 0) });
    const [n, u] = [10, 0.19];
    for (let i = 0; i < 2 * n; i++) {
      const [c, r] = [i % n, Math.floor(i / n)];
      if ((c + r) % 2) patch((s, t) => onSide(m.wb / 2 + (c + s - n / 2) * u, mix(0.32, 0.8, (r + t) / 2)), M.ink, 1, 1);
    }
  }

  yield;
  // Wheels: the tyre, and a bright rim with five holes where we can see it.
  const wheel = (z: number, part: number, face: boolean) => {
    const w = 0.12;
    const T = m4.T(0, 0, z);
    o.lathe([[-w, m.r * 0.6], [-w, m.r - 0.05, 1], [-w + 0.05, m.r], [w - 0.05, m.r], [w, m.r - 0.05, 1], [w, m.r * 0.6]], T, part, M.ink, 22);
    if (!face) return;
    o.lathe([[w, m.r * 0.7], [w + 0.012, m.r * 0.66, 1], [w - 0.02, m.r * 0.52, 1], [w - 0.02, 0]], T, part, M.light, 22);
    for (let i = 0; i < 5; i++) {
      const [c, s] = [Math.cos((i / 5) * TAU), Math.sin((i / 5) * TAU)];
      const at = (p: number, q: number): V3 => [m.r * (p * c - q * s), m.r * (p * s + q * c), z + w];
      const [p, q, r] = [at(0.2, -0.07), at(0.2, 0.07), at(0.52, -0.16)];
      o.sheet(p, v3.sub(r, p), v3.sub(q, p), part, M.ink);
      o.sheet(q, v3.sub(r, q), v3.sub(at(0.52, 0.16), q), part, M.ink);
    }
  };
  const track = m.hw - 0.13;
  wheel(-track, b + 1, false);
  wheel(track, b + 1, true);
  yield;
  wheel(0, b + 2, false);
  wheel(0, b + 3, true);
}

// ---- Driving.

/** A car at one moment: rear axle, heading (toward the kerb is positive), front wheels, how far it has rolled, how its body leans. */
const STATE = 7;
type State = [x: number, z: number, yaw: number, steer: number, gone: number, pitch: number, roll: number];
/** The same without the springs, and with the path's curvature for the front wheels. */
type Drive = (t: number) => [x: number, z: number, yaw: number, curve: number, gone: number];

/**
 * The way out of a parking space, found by driving it: a bicycle model with
 * the wheel held over to the left until it is time to straighten up in the
 * lane. Read backwards it is the way in. Rows of x, z, heading and curvature,
 * one every centimetre. k1 and k2 are the two curvatures.
 */
function pullOut(k1: number, k2: number) {
  const ease = 0.7;
  const ds = 0.01;
  /** Drive it, turning the wheel from s1 on: how far to the side that leads. Rows are kept only if there is somewhere to put them. */
  const run = (s1: number, R?: [number, number, number, number][]) => {
    let [x, z, th, s, end] = [0, 0, 0, 0, -1];
    for (let i = 0; i < 3000; i++) {
      if (end < 0 && s > s1 + ease && th > (-k2 * ease) / 2) end = s;
      const k = end < 0 ? Math.min(k2, -k1 + ((k1 + k2) * Math.max(0, s - s1)) / ease) : k2 * (1 - (s - end) / ease);
      if (end >= 0 && k <= 0) break;
      R?.push([x, z, th, k]);
      const h = th + (k * ds) / 2;
      x += Math.cos(h) * ds;
      z += Math.sin(h) * ds;
      th += k * ds;
      s += ds;
    }
    R?.push([x, z, 0, 0]);
    return -z;
  };
  let [a, b] = [0, 6];
  for (let i = 0; i < 9; i++) {
    const s = (a + b) / 2;
    if (run(s) < ASIDE) a = s;
    else b = s;
  }
  const rows: [number, number, number, number][] = [];
  run(a, rows);
  return rows;
}
/** Distance covered, 0 to 1, at time p, 0 to 1: pull away evenly over the first r of the time, brake evenly over the last. */
const glide = (p: number, r: number) => {
  const q = clamp(p);
  return (q < r ? (q * q) / (2 * r) : q > 1 - r ? 1 - r - (1 - q) ** 2 / (2 * r) : q - r / 2) / (1 - r);
};
/** From 0 to 1, a little over the top and back: how a tower shoots up. */
const spring = (p: number) => {
  const q = clamp(p) - 1;
  return 1 + q * q * (2.9 * q + 1.9);
};
/** How far there is still to go t seconds before a stop, braking at a from speed v. */
const toStop = (t: number, v: number, a: number) => (t <= 0 ? 0 : t < v / a ? (a * t * t) / 2 : (v * v) / (2 * a) + v * (t - v / a));

/** Seconds for the space to change hands; a visitor's whole stay is two of them. */
const TURN = 12;
/** Seconds between two looks of the camera. */
const BEAT = 2;
const RATE = 60;

/** Sample a drive and let the body ride on its springs. */
function record(life: number, wb: number, at: Drive) {
  const n = life * RATE;
  const D = new Float32Array((n + 1) * STATE);
  for (let i = 0; i <= n; i++) {
    const [x, z, yaw, k, gone] = at(i / RATE);
    D.set([x, z, yaw, Math.atan(k * wb), gone], i * STATE);
  }
  const g = (i: number) => D[clamp(i, 0, n) * STATE + 4];
  const w = TAU * 1.5;
  let [p, vp, r, vr] = [0, 0, 0, 0];
  for (let i = 0; i <= n; i++) {
    const v = (g(i + 1) - g(i - 1)) * (RATE / 2);
    const a = (g(i + 1) - 2 * g(i) + g(i - 1)) * RATE * RATE;
    const side = v * v * (Math.tan(D[i * STATE + 3]) / wb);
    vp += (w * w * (0.0085 * clamp(a, -5, 5) - p) - 0.4 * w * vp) / RATE;
    p += vp / RATE;
    vr += (w * w * (0.009 * clamp(side, -6, 6) - r) - 0.48 * w * vr) / RATE;
    r += vr / RATE;
    D.set([p, r], i * STATE + 5);
  }
  return D;
}
/** Read a drive at time t. */
function play(D: Float32Array, t: number): State {
  const f = clamp(t * RATE, 0, D.length / STATE - 1.001);
  const i = Math.floor(f);
  return Array.from({ length: STATE }, (_, c) => mix(D[i * STATE + c], D[(i + 1) * STATE + c], f - i)) as State;
}

/**
 * When a visitor does what. The second turn of its stay begins at 12: by then
 * it is pulling out. It sets off well before 0, and stops only once the car
 * before it is out of its way. As we fall in we see a long way down the road,
 * so every trip begins some 90 m before the space and ends 35 m or more beyond it.
 */
const VISIT = { from: -6, stop: 4.2, back: 4.45, in: 8.05, creep: 8.5, home: 9.3, stir: 11, out: 11.8 };
/** A visitor: down the lane, past the space, back into it, a rest, and out again. */
function* visit(m: Make) {
  const T = VISIT;
  const k = Math.tan(0.66) / m.wb;
  const into = pullOut(k, k);
  yield;
  const out = pullOut(k, k * 0.5);
  yield;
  const S = (into.length - 1) / 100;
  // Backed right up, and in the middle of the space.
  const x0 = -GAP / 2 + 0.28 + m.ro;
  const mid = (m.ro - m.wb - m.fo) / 2;
  const z0 = -(NEAR + m.hw);
  const follow = (R: typeof into, s: number): [number, number, number, number] => {
    const i = Math.min(R.length - 2, Math.floor(s * 100));
    const q = (c: number) => mix(R[i][c], R[i + 1][c], Math.min(1, s * 100 - i));
    return [x0 + q(0), z0 + q(1), q(2), q(3)];
  };
  return record(2 * TURN, m.wb, (since) => {
    const t = since + T.from;
    if (t < T.back) {
      const d = toStop(T.stop - t, 11, 3.8);
      const [x, z] = follow(into, S);
      return [x - d, z, 0, 0, -d];
    }
    if (t < T.creep) {
      const s = S * (1 - glide((t - T.back) / (T.in - T.back), 0.22));
      const [x, z, yaw, c] = follow(into, s);
      return [x, z, yaw, c * (1 - ss(T.in, T.creep + 0.25, t)), s - S];
    }
    if (t < T.out) {
      const q = glide((t - T.creep) / (T.home - T.creep), 0.4) - glide((t - T.stir) / (T.out - T.stir - 0.1), 0.4);
      return [mix(x0, mid, q), z0, 0, -k * ss(T.out - 0.4, T.out, t), (mid - x0) * q - S];
    }
    const s = 1.15 * (t - T.out) ** 2;
    const [x, z, yaw, c] = follow(out, s);
    return [x + Math.max(0, s - (out.length - 1) / 100), z, yaw, c, s - S];
  });
}
/** The cab: its place in the fleet, how far behind the space it waits, and how far into its trip it is when a turn begins. */
const CAB = 2;
const QUEUE = 5.2;
const LATE = 11.2;
/** It waits behind the space until the lane is clear, and is in a hurry. */
function wait(m: Make) {
  const T = { stop: 5.4, go: 7 };
  return record(TURN, m.wb, (t) => {
    const q = Math.max(0, t - T.go);
    const d = 1.3 * q * q * (1 + (q / 7) ** 2) - toStop(T.stop - t, 18, 6);
    return [-GAP / 2 - QUEUE - m.wb - m.fo + d, -(NEAR + m.hw) - ASIDE, 0, 0, d];
  });
}
/** The four bones of a car. */
function bones(m: Make, [x, z, yaw, steer, gone, pitch, roll]: State): M4[] {
  const at = m4.mul(m4.T(x, 0, z), m4.Y(-yaw));
  const mid = m.wb / 2;
  const spin = m4.Z(-gone / m.r);
  const front = (side: number) => m4.all(at, m4.T(m.wb, m.r, side * (m.hw - 0.13)), m4.Y(-steer), spin);
  return [m4.all(at, m4.T(mid, 0.35, 0), m4.Z(pitch), m4.X(roll), m4.T(-mid, -0.35, 0)), m4.all(at, m4.T(0, m.r, 0), spin), front(-1), front(1)];
}

// ---- The town behind.

/** Towers are plain walls with a ruler on them; their shader cuts the windows. */
class Town {
  v: number[] = [];
  i: number[] = [];
  n = 0;
  /** A wall from corner o along x and up y, its upper edge `top` times as long as its foot. bay is the width of a window bay, 0 for none, below 0 for ironwork. */
  wall(o: V3, x: V3, y: V3, bay: number, bone: number, top = 1) {
    const n = v3.norm(v3.cross(x, y));
    const [w, h] = [v3.len(x), v3.len(y)];
    for (let b = 0; b < 2; b++)
      for (let a = 0; a < 2; a++) {
        const k = b ? 0.5 + (a - 0.5) * top : a;
        this.v.push(o[0] + x[0] * k + y[0] * b, o[1] + x[1] * k + y[1] * b, o[2] + x[2] * k + y[2] * b, n[0], n[1], n[2], a * w, b * h, w, h, bay, bone);
      }
    this.i.push(this.n, this.n + 1, this.n + 2, this.n + 2, this.n + 1, this.n + 3);
    this.n += 4;
  }
  /** A block: the three sides we ever see. Centre x and z, width, depth, foot, top. */
  block(x: number, z: number, w: number, d: number, y0: number, y1: number, bay: number, b: number) {
    const [l, r, f, h] = [x - w / 2, x + w / 2, z + d / 2, y1 - y0];
    this.wall([l, y0, f], [w, 0, 0], [0, h, 0], bay, b);
    this.wall([r, y0, f], [0, 0, -d], [0, h, 0], bay, b);
    this.wall([l, y1, f], [w, 0, 0], [0, 0, -d], 0, b);
  }
  /** A water tank on its legs. */
  tank(x: number, z: number, y: number, s: number, b: number) {
    for (const [i, j] of [[-1, 1], [1, 1], [1, -1]]) this.block(x + i * s * 0.62, z + j * s * 0.62, s * 0.18, s * 0.18, y, y + s * 1.1, -1, b);
    const N = 14;
    for (let q = 0; q < N; q++) {
      const [a, c] = [(q / N) * TAU, ((q + 1) / N) * TAU];
      const p = (r: number, t: number, h: number): V3 => [x + r * s * Math.cos(t), y + h * s, z - r * s * Math.sin(t)];
      this.wall(p(1, a, 1), v3.sub(p(1, c, 1), p(1, a, 1)), [0, s * 1.75, 0], -1, b);
      const [e0, e1] = [p(1.12, a, 2.72), p(1.12, c, 2.72)];
      this.wall(e0, v3.sub(e1, e0), v3.sub([x, y + 3.6 * s, z], v3.mix(e0, e1, 0.5)), -1, b, 0);
    }
  }
}
/**
 * The skyline as it is composed for a phone: where each roof stands, in CSS
 * pixels from the left edge and below the tallest tip, how many times as far
 * away as the street, and the building, measured from its roof down. From
 * right to left: a narrow screen does without the last ones.
 */
type Tower = { x: number; y: number; k: number; make(t: Town, b: number): void };
const DOWN = -460;
const loftBlock = (w: number, d: number, bay: number, tank: number) => (t: Town, b: number) => {
  // The walls end inside the cornice: two roofs at one height would flicker.
  t.block(0, 0, w, d, DOWN, -2.5, bay, b);
  t.block(0, 0, w + 5, d + 5, -5, 0, 0, b);
  t.tank(tank, -3, 0, 8.6, b);
};
const stepped = (steps: [w: number, d: number, top: number][], bay: number, mast = 0) => (t: Town, b: number) => {
  steps.forEach(([w, d, top], i) => t.block(0, 0, w, d, i ? steps[i - 1][2] : DOWN, top, w < 20 ? 0 : bay, b));
  if (mast) t.block(0, 0, 3.6, 3.6, 0, mast, -1, b);
};
const SKYLINE: Tower[] = [
  { x: 236, y: 46, k: 1.95, make: stepped([[30, 28, -14], [20, 20, 0]], 6.4) },
  { x: 187, y: 74, k: 1.5, make: loftBlock(48, 38, 9.4, 8) },
  { x: 131, y: 30, k: 1.7, make: stepped([[52, 44, -60], [40, 34, -26], [27, 24, -8], [15, 14, 0]], 7.4, 30) },
  { x: 70, y: 36, k: 1.9, make: stepped([[40, 34, -42], [28, 26, 0]], 7) },
  { x: 24, y: 66, k: 1.5, make: loftBlock(45, 36, 9.4, -7) },
  { x: -46, y: 58, k: 1.6, make: stepped([[36, 34, 0]], 7.4) },
  { x: -104, y: 44, k: 1.8, make: stepped([[40, 34, -92], [34, 30, -22], [22, 20, -6], [12, 12, 0]], 7, 22) },
  { x: -152, y: 86, k: 1.5, make: loftBlock(52, 40, 9.4, -8) },
  { x: -204, y: 66, k: 1.9, make: stepped([[34, 30, -20], [24, 22, 0]], 6.6) },
];

// ---- The signal.

/** A New York signal head at the end of its mast arm, facing +z, the mouth of its lowest lamp round the origin. */
function* signalHead(g: Gfx) {
  const o = new Geo();
  const R = LAMP;
  const depth = 1.7 * R;
  const face = -0.85 * R;
  // The arm comes from the right, from beyond the edge of any screen: black, with one light cut along it.
  const [y, z, a, l] = [7.95 * R, face - depth / 2, 0.17 * R, 70 * R];
  o.lathe([[-0.62 * R, 0], [-0.62 * R, a * 0.75, 1], [-0.55 * R, a, 1], [l, a]], m4.mul(m4.T(0, y, z), m4.Y(Math.PI / 2)), 0, M.ink, 24);
  o.sheet([-0.5 * R, y + a * 0.05, z + a * 1.01], [l, 0, 0], [0, a * 0.28, -a * 0.05], 0, M.light);
  o.box(0.9 * R, 0.62 * R, 0.8 * R, 0, M.ink, { r: 0.12 * R, bevel: 0.05 * R, M: m4.T(0, y - 0.55 * R, z) });
  for (let i = 0; i < 3; i++) {
    yield;
    const y = i * 3.02 * R;
    o.prism(roundRect(2.95 * R, 2.95 * R, 0.42 * R, 6), 0, depth, 0, M.deep, { bevel: 0.13 * R, M: m4.mul(m4.T(0, y, face - depth), m4.X(Math.PI / 2)) });
    const T = m4.T(0, y, face);
    if (i === 0) {
      o.lathe([[0, 1.3 * R], [0.78 * R, 1.3 * R, 1], [0.85 * R, 1.24 * R, 1], [0.85 * R, R, 1], [0.5 * R, R]], T, 0, M.light, 64);
      continue;
    }
    // Lens, and a visor cut back below.
    o.lathe([[0.06 * R, 1.12 * R], [0.18 * R, 0.95 * R], [0.29 * R, 0.62 * R], [0.34 * R, 0.3 * R], [0.35 * R, 0]], T, 0, M.deep, 48);
    const N = 56;
    const lip = (s: number) => mix(0.3, 1, (1 + s) / 2);
    const ring = (r: number, z: (s: number) => number): V3[] =>
      Array.from({ length: N }, (_, j) => {
        const [c, s] = [Math.cos((j / N) * TAU), Math.sin((j / N) * TAU)];
        return [r * R * c, y + r * R * s, face + z(s) * R];
      });
    o.loft([ring(1.3, () => 0), ring(1.3, lip), ring(1.25, lip)], 0, M.ink, [1]);
    o.loft([ring(1.25, lip), ring(1.16, lip)], 0, M.light);
    o.loft([ring(1.16, lip), ring(1.16, () => 0.02)], 0, M.deep);
  }
  return o.mesh(g);
}

/** The line's section: a flat bar. The first half of its points is one ink, the second half the other. */
const BAR: V2[] = [[1, -0.7], [1, 0.7], [0.96, 1], [0.6, 1], [0, 1], [-0.6, 1], [-0.96, 1], [-1, 0.7], [-1, -0.7], [-0.96, -1], [-0.6, -1], [0, -1], [0.6, -1], [0.96, -1]];
/** Indices it takes to join one step of it to the next. */
const FACETS = BAR.length * 6;
/** The points where its edge nearest us, on either face, is a light cut. */
const EDGES = [1, 8];

/**
 * A Manhattan kerb, watched by a traffic camera that looks every two seconds.
 * The line is the kerb: ink where it is taken. Where a space comes free it
 * rolls over to orange and puts two arms round it, until the next car is in.
 * Past the space it leaves the ground and closes round the green lamp of the
 * signal, which is the way on.
 */
export class Curb extends World {
  private cars!: Mesh;
  private street!: Mesh;
  private signal!: Mesh;
  private town: Mesh;
  private townP: Prog;
  /** The line, but for the piece along the free space, which can turn over. */
  private kerb: Mesh | null = null;
  private twist: Mesh | null = null;
  private mats!: Packed;
  private key: V3 = v3.norm([-0.45, 0.85, 0.5]);
  private flow = 0;
  private time = 0;
  /** Everyone on the street, x being where it stands. The first two take turns in the space, the third is the cab, the rest are parked. */
  private fleet: { m: Make; x: number; drive?: Float32Array }[];
  /** Where each car, and each tower, ends in its mesh; and how much of both this screen is wide enough for. */
  private carEnds: number[] = [];
  private townEnds: number[] = [];
  private carCount = 0;
  private townCount = 0;
  // One matrix for each part, and no more: every one of them goes to the card with every draw call.
  private carBones = new Float32Array(0);
  private signalBones = new Float32Array(16);
  private streetBones = new Float32Array(16 * 6);
  private still = new Float32Array(m4.id());
  private townBones = new Float32Array(16 * SKYLINE.length);
  private towers: { at: V3; size: number; foot: number }[] = [];
  /** Where the line runs: points, normals, half widths, half heights, length so far. It lands at step `land`, can turn over from a to b, and from `lap` on it lies on its own ring. */
  private way!: { P: V3[]; U: V3[]; W: number[]; T: number[]; S: number[]; land: number; a: number; b: number; lap: number };
  private bend = new Float32Array(0);
  private turned = NaN;
  /** How many steps of the line have been laid. */
  private laid = 0;
  private lamp: V3 = [0, 0, 0];
  /** Radius of the ball that catches shadows. */
  private reach = 13;
  /** How much farther back each car stands, so that this screen cuts none in half. */
  private slack: number[] = [];

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    const behind = (m: Make, front: number) => ({ m, x: front - m.wb - m.fo });
    const g2 = GAP / 2;
    // Dark and pale take turns along the row, so every car stands out from the next; both visitors are dark.
    this.fleet = [
      { m: SEDAN, x: 0 },
      { m: SUV, x: 0 },
      behind(TAXI, -g2 - QUEUE),
      { m: ROADSTER, x: g2 + ROADSTER.ro },
      behind({ ...SEDAN, body: M.pale, top: M.roof }, -g2),
      behind(HATCH, -g2 - 5.4),
      behind(VAN, -g2 - 10.2),
      behind(SUV, -g2 - 16.2),
    ];
    const t = new Town();
    SKYLINE.forEach((w, i) => {
      w.make(t, i);
      this.townEnds.push(t.i.length);
    });
    this.town = g.mesh(t.v, t.i, [3, 3, 4, 2]);
    const n = SKYLINE.length;
    this.townP = g.program(
      `
layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec4 aF;layout(location=3) in vec2 aS;
uniform mat4 uB[${n}],uVP;uniform vec2 uG[${n}];uniform vec3 uKey;uniform float uT;out vec4 vF;out float vBay,vL,vUp,vM;
void main(){int i=int(aS.y+.5);vec4 p=uB[i]*vec4(aP,1.);vF=aF;vBay=aS.x;vUp=aN.y;vL=dot(aN,uKey);vM=(p.y-uG[i].x)/uG[i].y+.045*sin(p.x*.21-uT*.5)+.03*sin(p.x*.47+uT*.31);gl_Position=uVP*p;}`,
      ENG +
        `
in vec4 vF;in float vBay,vL,vUp,vM;out vec4 o;uniform float uP,uE,uN;uniform vec3 uInk,uPaper;
void main(){
 if(vM<0.)discard;
 vec2 w=fwidth(vF.xy)+1e-6;float t,lit=step(0.,vL),m=smoothstep(.04,.62,vM);
 if(vBay<-.5)t=smoothstep(.15,.9,vL)*.75;
 else if(vBay<.5)t=lit;
 else{
  // Windows: rows are the engraving itself, broken by the piers between the bays. uN narrows the bays on a big screen.
  float n=max(1.,floor(vF.z/(vBay*uN)-.35)),c=vF.z/(n+.35),q=abs(fract(vF.x/c-.175)-.5)*c,pier=smoothstep(c*.31-w.x,c*.31+w.x,q);
  t=mix(mix(.36,0.,pier),mix(.4,1.,pier),lit);
 }
 // The foot of every tower is lost in the haze: there its lines thin out to nothing.
 t=mix(1.02,t,m);
 float e=eng(vF.y,w.y,t,uP);
 // Its edges are single cuts that taper the same way.
 if(vBay>-.5){vec2 a=min(vF.xy,vF.zw-vF.xy)/w;float d=min(a.x,vUp>.5?a.y:(vF.w-vF.y)/w.y);e=min(e,clamp(d-(uE+1.)*m+1.,0.,1.));}
 o=vec4(mix(uInk,uPaper,e),1.);
}`,
    );
  }

  /** The road, its markings and the two arms. */
  private paint() {
    const s = new Geo();
    // The ground, up to the kerb: in front of that nothing throws a shadow, and it is not seen without one.
    s.sheet([-34, 0, 11 / 7], [52, 0, 0], [0, 0, -6.5 - 11 / 7], 0, M.ground, [1, 1.4]);
    for (let x = -32.5; x < 5; x += 4.6) s.sheet([x, 0.01, -5.75], [2.3, 0, 0], [0, 0, -0.26], 0, M.ink);
    for (const z of ZEBRA) s.sheet([CORNER, 0.01, z], [2.9, 0, 0], [0, 0, -STRIPE], 1, M.ink);
    // The two arms, each a stem across the lane and a hook at its end that turns toward the other.
    [1, -1].forEach((e, i) => {
      const { z, turn, along, across } = BAY;
      s.sheet([-along / 2, 0.02, 0], [along, 0, 0], [0, 0, -z], 2 + 2 * i, M.mark, [1, 1.4]);
      s.sheet([e > 0 ? along / 2 - turn : -along / 2, 0.02, across], [turn, 0, 0], [0, 0, -across], 3 + 2 * i, M.mark, [1, 1.4]);
    });
    return s.mesh(this.g);
  }

  *layout(env: Env) {
    for (const [i, c] of this.fleet.slice(0, CAB + 1).entries()) {
      c.drive ??= i < CAB ? yield* visit(c.m) : wait(c.m);
      yield;
    }
    this.street ??= this.paint();
    this.signal ??= yield* signalHead(this.g);
    yield* this.model(env.phone ? 6 : 8);
    yield;
    const { W, H, phone, free, ask } = env;
    const top = phone ? 52 : 64;
    const h = free.y1 - top;
    const px = phone ? Math.min(W * 0.06, h * 0.07) : Math.min(H * 0.051, W * 0.032);
    // The signal, square to us in the upper right and a fifth nearer than the space: radius of a lamp, and where the lowest one sits.
    const r = phone ? Math.max(17, Math.min(W * 0.065, h * 0.058)) : Math.min(H * 0.046, (ask.y0 - 98) / 9.6);
    const sky = top + (phone ? 4 + Math.max(0, h - 0.9 * W) * 0.25 : 12);
    const lamp: V2 = [W - (phone ? 3.25 : 4.4) * r, sky + 7.6 * r];
    const k = 0.8;
    this.hole = (r * k) / px;
    // The street lies as low as the words, or the button on a wide screen, let the line go.
    const low = phone ? free.y1 - 0.3 * px : ask.y0 - 16;
    // On a screen much wider than high it all stays together on the right, and the street runs on to the left.
    const wide = Math.min(W, 2.4 * H);
    const at: V2 = [phone ? W * 0.405 : W - 0.47 * wide, H * (phone ? 0.5 : 0.665)];
    // The higher we stand, the better we see the lane over the parked cars, but the steeper the street climbs across
    // the picture. Where the screen is low and wide (a phone held sideways) that would take it up behind the bar.
    const yaw = -0.6;
    const pitch = phone ? clamp(0.25 + (0.3 * h) / W, 0.5, 0.66) : Math.min(0.52, Math.asin(Math.min(1, (low - top - 2 * px) / (wide * Math.tan(-yaw)))));
    for (let i = 0; i < 4; i++) {
      this.rest(env, { focus: [0, 0, -1.1], at, px, yaw, pitch, f: (phone ? 31 : 36) * px, win: (phone ? W * 0.485 : H * 0.414) / px });
      const under = lamp[1] + this.takeOff(lamp).d + 0.4 * px - low;
      if (phone || under > 0) at[1] -= under;
    }
    // The window we come in by is centred on the street rather than on the screen, and not far behind us.
    this.axis[0] += phone ? -0.6 : 3;
    this.axis[1] += 1.5;
    this.e = this.dt * 0.1;
    this.h0 = this.dt * 0.045;
    this.reach = phone ? 13 : 19;
    this.mats = this.k.pack([...paper(this.bg), { ...line(this.lineOut, this.lineIn), lo: 0.82 }, line(this.lineIn), { ...line(this.lineOut), lo: 0.82 }]);
    this.lamp = m4.pt(this.St, this.seen(lamp[0], lamp[1], k));
    this.signalBones.set(m4.all(this.Si, m4.T(...this.lamp), m4.S(this.hole / LAMP)));

    // The skyline is composed on the screen, clear of the signal, and stands far behind the street with its
    // feet along the far side of the road. Where the road leaves a tower no room, it and those beyond it go.
    const right = lamp[0] - 1.6 * r - (phone ? 12 : wide * 0.07);
    const [e0, e1] = [this.shot([-20, 0, -7.2]), this.shot([4, 0, -7.2])];
    /** The first n are in sight, each at least `least` high. The edge of the screen must not cut the next one: from there on they stand clear of it, and we pass them on the way in. */
    const raise = (size: number, n: number, least: number) => {
      const T: typeof this.towers = [];
      for (const [i, w] of SKYLINE.entries()) {
        const [x, y] = [right + (w.x - 257 - (i < n ? 0 : 85)) * size, sky + 3 + w.y * size];
        const foot = mix(e0[1], e1[1], (x - e0[0]) / (e1[0] - e0[0]));
        if (foot - y < least * size || x < -200 * size) break;
        const p = this.seen(x, y, w.k);
        T.push({ at: p, size: (size * w.k) / px, foot: p[1] - ((foot - y) * w.k) / px / this.St[5] });
      }
      return T;
    };
    const size = Math.min(W * 0.00148, H * 0.0024);
    this.towers = raise(size, SKYLINE.filter((w) => right + (w.x - 257) * size > 36 * size).length, 36);
    // A phone shows as few of them, and as large, as the road leaves room for: how many, how wide they are together, how high the lowest must be.
    if (phone)
      for (const [n, wide, least] of [[7, 389, 20], [5, 265, 56], [4, 212, 120]]) {
        const T = raise((right - 8) / wide, n, least);
        if (T.length >= n) this.towers = T;
      }
    // For the bar: the house with the spire, or the first if there is no room for that one, down to the cars, and clear of the signal.
    const house = this.towers[2] ?? this.towers[0];
    if (house) {
      const [x, y] = this.shot(house.at);
      const [c0, c1] = [this.shot([-20, 0.5, -2]), this.shot([4, 0.5, -2])];
      const tip = y - 15 * house.size * px;
      const R = Math.min(0.53 * (mix(c0[1], c1[1], (x - c0[0]) / (c1[0] - c0[0])) - tip), right / 2);
      this.detail = [this.seen(Math.min(x, lamp[0] - 1.6 * r - R), tip + 0.95 * R), R / px];
    }
    this.townCount = this.townEnds[this.towers.length - 1] ?? 0;
    // A parked car the edge of the screen would cut in half stands back until it is out of sight, with all behind it, and so does the cab where it waits.
    let row = 0;
    this.slack = this.fleet.map(({ m, x }, i) => {
      if (i < CAB) return 0;
      const z = -(NEAR + (i === CAB ? ASIDE : 0));
      let d = i > CAB ? row : 0;
      if (this.shot([x - m.ro - d, 0, z])[0] < 0) while (this.shot([x + m.wb + m.fo + 0.7 - d, 0, z - 2 * m.hw])[0] > 0) d += 0.1;
      if (i > CAB) row = d;
      return d;
    });
    yield;
    yield* this.pave(lamp, r, k);
  }

  /** Show the first n cars, modelling them if that has not been done: a phone has no room for the last two, and need not wait for them. */
  private *model(n: number) {
    if (this.carEnds.length < n) {
      const o = new Geo();
      const ends: number[] = [];
      for (const [i, { m }] of this.fleet.slice(0, n).entries()) {
        const first = o.i.length;
        yield* car(o, m, i * 4);
        wind(o, first);
        ends.push(o.i.length);
        yield;
      }
      this.g.free(this.cars);
      this.cars = o.mesh(this.g);
      this.carEnds = ends;
    }
    this.carCount = this.carEnds[n - 1];
    this.carBones = new Float32Array(16 * 4 * n);
  }

  /** The middle of the kerb at x, seen at rest. */
  private edge(x: number) {
    return this.shot([x, KERB[1] - SUNK, KERB[0]]);
  }

  /**
   * Where the kerb leaves the ground: where it is seen closest to the lamp,
   * so the turn can begin without a kink, but not before the end of the row.
   * How far along the street, how far from the lamp on the screen, and how
   * fast that distance and the depth are growing by then.
   */
  private takeOff(lamp: V2) {
    const d = (x: number) => {
      const [sx, sy] = this.edge(x);
      return Math.hypot(sx - lamp[0], sy - lamp[1]);
    };
    let x = GAP / 2 + 4.6;
    while (x < 20 && d(x + 0.1) < d(x)) x += 0.1;
    const [p, q] = [this.edge(x), this.edge(x + 0.1)];
    const turn = Math.atan2(lamp[1] - q[1], q[0] - lamp[0]) - Math.atan2(lamp[1] - p[1], p[0] - lamp[0]);
    return { x, d: d(x), grow: Math.log(d(x + 0.1) / d(x)) / turn, sink: Math.log(q[2] / p[2]) / turn };
  }

  /** The line: over our shoulder, down to the street, along the kerb, and up in a spiral into the green lamp. */
  private *pave(lamp: V2, r: number, kl: number) {
    const px = this.f / this.dt;
    const P: V3[] = [];
    const U: V3[] = [];
    const W: number[] = [];
    const T: number[] = [];
    const add = (p: V3, u: V3, w: number, t: number) => (P.push(p), U.push(v3.norm(u)), W.push(w), T.push(t));
    const out = (v: V3) => v3.norm(m4.dir(this.Si, v));
    const [kw, kt] = KERB;
    const y = kt - SUNK;
    const up: V3 = [0, 1, 0];

    // In: over the rim behind us, round a wide bend left of the picture, and flat onto the street. In the
    // air it banks like a car on a wall, broad side to whoever looks in through the window.
    let far = -8;
    while (far > -90 && this.edge(far)[0] > -0.07 * this.g.W) far -= 0.5; // on a very low screen the road never gets there
    const rim = this.entry();
    const from = v3.add(this.entry(0.98).p, v3.mul(rim.dir, this.e * 0.5));
    const to: V3 = [far, y, kw];
    const h1 = v3.add(from, v3.add(v3.mul(rim.dir, this.dt * 0.75), out([-this.dt * 0.05, 0, 0])));
    const h2 = v3.add(to, [-this.dt * 0.52, this.dt * 0.1, -this.dt * 0.04]);
    const bend = (q: number): V3 => v3.mix(v3.mix(v3.mix(from, h1, q), v3.mix(h1, h2, q), q), v3.mix(v3.mix(h1, h2, q), v3.mix(h2, to, q), q), q);
    const eye = m4.pt(this.Si, [...this.axis, this.X[2] + this.e + this.dt]);
    add(rim.p, out([-Math.cos(this.inA), -Math.sin(this.inA), 0.25]), rim.w, rim.w * 0.2);
    for (let i = 0; i < 90; i++) {
      const q = i / 90;
      const p = bend(q);
      const t = v3.norm(v3.sub(bend(q + 0.01), bend(q - 0.01)));
      const at = v3.sub(eye, p);
      const w = mix(rim.w, kw, ss(0, 0.8, q));
      add(p, v3.mix(v3.norm(v3.sub(at, v3.mul(t, v3.dot(at, t)))), up, ss(0.6, 1, q)), w, w * mix(0.2, kt / kw, q));
    }

    const land = P.length;
    // Along the row of cars, dead straight; close steps where it can turn over.
    const g = GAP / 2 + 3.4;
    for (let x = far; x < -g - 0.5; x += 1) add([x, y, kw], up, kw, kt);
    const a = P.length;
    for (let i = 0; i <= 120; i++) add([mix(-g, g, i / 120), y, kw], up, kw, kt);
    const b = P.length - 1;

    yield;

    // On to where it leaves the ground. From there it is drawn on the screen, with a depth: a spiral about the
    // lamp that starts in the direction of the kerb, closes in, and becomes the lamp's ring.
    const { x: end, d: away, grow, sink } = this.takeOff(lamp);
    for (let x = g + 0.6; x < end; x += 0.6) add([x, y, kw], up, kw, kt);
    const e = this.edge(end);
    const ph0 = Math.atan2(lamp[1] - e[1], e[0] - lamp[0]);
    const dive = 0.34;
    const ph1 = TAU + this.outA - dive;
    const [ring, thin] = [1.21, 0.155];
    let shut = 0.8;
    const spiral = (ph: number) => {
      const q = clamp((ph - ph0) / (shut - ph0));
      const half = mix(mix((kw * px) / r / e[2], 0.27, ss(0, 0.3, q)), thin, ss(0.35, 1, q));
      const close = mix(Math.log(away / r), Math.log(ring), ss(0, 1, q)) + grow * (shut - ph0) * q * (1 - q) ** 2;
      return { q, half: half * r, ro: r * Math.exp(close) };
    };
    // On a tall screen it has to close in sooner, or it would run off the side.
    const widest = () => Math.max(...Array.from({ length: 40 }, (_, i) => mix(ph0, 0, i / 39)).map((ph) => lamp[0] + spiral(ph).ro * Math.cos(ph) + spiral(ph).half));
    while (shut > -0.7 && widest() > this.g.W - 7) shut -= 0.05;
    // A phone has no room for the crossing: it waits beyond the edge and is only seen from farther off, on the way in.
    let on = 0;
    while (this.g.phone && on < 9 && this.shot([CORNER + on, 0, ZEBRA[0]])[0] < this.g.W + 6) on += 0.2;
    this.streetBones.set(m4.id());
    this.streetBones.set(m4.T(on, 0, 0), 16);

    const put = (ph: number, ro: number, half: number, k: number, face: (p: V3) => V3, thick: number) => {
      const w = (half * k) / px;
      const p = this.seen(lamp[0] + ro * Math.cos(ph), lamp[1] - ro * Math.sin(ph), k);
      add(p, face(p), w, Math.min(kt, w * thick));
    };
    // On its way up it turns its face to us, and a little to the light: its other ink must not show at the edge.
    const eye0 = m4.pt(this.Si, this.X);
    const rise = (q: number) => (p: V3) => v3.mix(up, v3.mix(v3.norm(v3.add(v3.norm(v3.sub(eye0, p)), v3.mul(this.key, 0.45))), out([0, 0, 1]), ss(0.7, 1, q)), ss(0, 0.3, q));
    // The ring hangs a little in front of the lamp, and nearer the farther it has come: so it lies over its own beginning.
    const front = (ph: number) => 0.01 + 0.0004 * Math.max(0, ph - shut);
    // From step `round` on it is the ring, one ink all round; from `lap` on it lies over itself.
    let [round, lap] = [P.length, P.length];
    for (let i = 0; i <= 220; i++) {
      const ph = mix(ph0, ph1, (i / 220) ** 1.5); // close together where it bends most: at the start
      if (ph < shut - 0.5) round = P.length;
      if (ph < TAU + shut - 0.7) lap = P.length;
      const { q, half, ro } = spiral(ph);
      const depth = Math.exp(mix(Math.log(e[2]), Math.log(kl), ss(0, 0.9, q)) + sink * (shut - ph0) * q * (1 - q) ** 2);
      put(ph, ro, half, depth * (1 - front(ph) * ss(0.6, 0.9, q)), rise(q), mix(0.22, 0.07, ss(0.5, 1, q)));
    }
    yield;
    // It ends by turning in, a quarter of an ellipse, and over the lip of the lamp: straight in is how the next world's line begins.
    for (let i = 1; i <= 24; i++) {
      const th = ((i / 24) * Math.PI) / 2;
      const [c, s] = [Math.cos(th), Math.sin(th)];
      const ph = ph1 + dive * s;
      put(ph, r * (1 + (ring - 1) * c), r * mix(thin, RIM, ss(0, 1, i / 24)), kl * (1 - front(ph1) * c), () => out([-s * Math.cos(ph), -s * Math.sin(ph), 1 - 0.75 * s]), 0.22);
    }

    const S = [0];
    for (let i = 1; i < P.length; i++) S.push(S[i - 1] + v3.len(v3.sub(P[i], P[i - 1])));
    this.way = { P, U, W, T, S, land, a, b, lap };
    yield;
    const o = new Geo();
    this.skin(o, 0, land, Math.PI, M.air);
    this.skin(o, land, a, Math.PI);
    yield;
    this.skin(o, b, round, 0);
    yield;
    this.skin(o, round, P.length - 1, 0, M.ring);
    yield;
    this.g.free(this.kerb);
    this.kerb = o.mesh(this.g);
    const t = new Geo();
    this.skin(t, a, b, 0);
    this.bend = new Float32Array(t.v);
    this.g.free(this.twist);
    this.twist = t.mesh(this.g, true);
    this.turned = NaN;
  }

  /** Skin the line from step i to step j, turned over by `turn`. */
  private skin(o: Geo, i: number, j: number, turn: number, mat = M.line) {
    const { P, U, W, T, S } = this.way;
    const from = o.n;
    const co = Math.cos(turn);
    const si = Math.sin(turn);
    const rings: V3[][] = [];
    for (let q = i; q <= j; q++) {
      const t = v3.norm(v3.sub(P[Math.min(P.length - 1, q + 1)], P[Math.max(0, q - 1)]));
      const u = v3.norm(v3.sub(U[q], v3.mul(t, v3.dot(U[q], t))));
      const s = v3.cross(t, u);
      const p = P[q];
      rings.push(
        BAR.map((c): V3 => {
          const a = c[0] * W[q];
          const b = c[1] * T[q];
          const x = a * co - b * si;
          const y = a * si + b * co;
          return [p[0] + s[0] * x + u[0] * y, p[1] + s[1] * x + u[1] * y, p[2] + s[2] * x + u[2] * y];
        }),
      );
    }
    const tri = o.i.length;
    o.loft(rings, 0, mat);
    // A triangle takes its ink from its last corner, so one column of points inks one facet along the whole line.
    const flip = o.i[tri + 1] === o.i[tri] + 1 ? 0 : 1;
    for (let q = from; q < o.n; q++) o.v[q * 10 + 6] += S[i];
    if (mat !== M.ring) for (const e of EDGES) for (let q = from + e + flip; q < o.n; q += BAR.length + 1) o.v[q * 10 + 9] = M.light;
  }

  /**
   * Turn the kerb over from x on. A strip with one ink on each face can only
   * change colour where it is twisted by half a turn; that twist cannot
   * vanish, only travel, and it has the shape of a soliton. On its way it
   * swells (0 to 1): it grows longer and lifts off the ground.
   */
  private flip(x: number, swell: number) {
    if (x === this.turned) return;
    this.turned = x;
    const { P, a, b } = this.way;
    const [kw, kt] = KERB;
    const N = BAR.length;
    const V = this.bend;
    const long = mix(0.42, 1.2, swell);
    for (let q = a; q <= b; q++) {
      const tight = 5 - 4 * clamp(Math.min(q - a, b - q) / 12); // dead flat where it meets the rest of the kerb
      const th = 2 * Math.atan(Math.exp(clamp(((x - P[q][0]) / long) * tight, -20, 20)));
      const [co, si] = [Math.cos(th), -Math.sin(th)];
      const w = kw * (1 - 0.35 * (1 - swell) * si * si);
      const y = w * Math.abs(si) + kt * Math.abs(co) - SUNK + 0.5 * swell * si * si;
      for (let j = 0; j <= N; j++) {
        const [p, s] = BAR[j % N];
        const k = ((q - a) * (N + 1) + j) * 10;
        V[k + 1] = y + p * w * si + s * kt * co;
        V[k + 2] = kw + p * w * co - s * kt * si;
        const side = Math.abs(p) > 0.98 ? Math.sign(p) : 0;
        const face = side ? 0 : Math.sign(s);
        V[k + 4] = side * si + face * co;
        V[k + 5] = side * co - face * si;
      }
    }
    this.g.refill(this.twist!, V);
  }

  /** The state of car i at clock time c. */
  private state(i: number, c: number): State {
    const { m, x, drive } = this.fleet[i];
    const n = Math.floor(c / TURN);
    const u = c - n * TURN;
    if (i < CAB) return play(drive!, (u + ((n + i) % 2) * TURN - VISIT.from) % (2 * TURN));
    const s: State = drive ? play(drive, (u + LATE) % TURN) : [x, -(NEAR + m.hw), 0, 0, 0, 0, 0];
    s[0] -= this.slack[i];
    return s;
  }

  update(t: number, dt: number) {
    const { arrive } = this;
    this.flow -= dt * 0.5;
    this.time = t;
    const c = t + 4.4;
    const u = c % TURN;
    // As we arrive the line runs in first, all the way to the lamp. The parked cars roll in behind its tip.
    const { S, P, a } = this.way;
    const tip = mix(S[a] - 2, S[S.length - 1], 1 - (1 - clamp((arrive - 0.36) / 0.58)) ** 1.6);
    this.laid = arrive >= 0.94 ? P.length : S.findIndex((s) => s >= tip);
    const late = Math.max(0, S[a] + 1 - tip);
    const roll = (-late * late) / (late + 1.5);
    this.fleet.slice(0, this.carBones.length / 64).forEach(({ m }, i) => {
      const s = this.state(i, c);
      if (i > CAB + 1) {
        s[0] += roll;
        s[4] = roll;
      }
      bones(m, s).forEach((b, j) => this.carBones.set(b, (i * 4 + j) * 16));
    });
    // The space is seen to be free at the first look after a car has gone, and taken at the first after the next has
    // come. Until the look after that the kerb rolls over along it, and as the roll goes by an arm comes out or goes home.
    const free = ss(BEAT, 2 * BEAT, u) - ss(5 * BEAT, 6 * BEAT, u);
    const w = GAP / 2 + 0.2;
    const now = mix(w, -w, free);
    this.flip(now, Math.sin(Math.PI * free) ** 0.7);
    const { z, turn } = BAY;
    [BAY.x, -BAY.x].forEach((x, i) => {
      const out = clamp((x - now) / 0.85) * clamp((tip - S[a] - x + P[a][0]) / 1.2);
      const q = (1 - (1 - out) ** 3) * (z + turn);
      const stem = Math.min(1, q / z);
      const hook = Math.max(0, q - z) / turn;
      this.streetBones.set(m4.mul(m4.T(x, 0, 0), m4.S(1, 1, stem)), 32 + 32 * i);
      this.streetBones.set(m4.mul(m4.T(x, 0, -z), m4.S(hook, 1, Math.sign(hook))), 48 + 32 * i);
    });
    // The town shoots up along it, from the left toward the signal.
    const n = this.towers.length;
    this.towers.forEach(({ at, size, foot }, i) => {
      const y = mix(foot, at[1], mix(0.66, 1, spring((arrive - 0.5 + (0.18 * i) / n) / 0.32)));
      this.townBones.set([size, 0, 0, 0, 0, size, 0, 0, 0, 0, size, 0, at[0], y, at[2], 1], i * 16);
    });
  }

  shade(s: Shadow) {
    const { a, b } = this.way;
    const cars = { m: this.cars, bones: this.carBones, count: this.carCount };
    const kerb = { m: this.twist!, bones: this.still, count: clamp(this.laid - a, 0, b - a) * FACETS };
    const { gl } = this.g;
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    this.k.shade(s, [cars, kerb], this.key, [this.g.phone ? -1 : -7, 0, -2], this.reach);
    gl.disable(gl.CULL_FACE);
  }
  portal(): Portal {
    return { p: this.lamp, r: this.hole };
  }

  draw(v: View) {
    const { g, k } = this;
    const { gl } = g;
    const o = { ...this.scene(v), bones: this.still, key: this.key, mats: this.mats, pitch: g.pitch(3.4), shadow: v.shadow, flow: this.flow };
    const D = v3.len(v3.sub(o.eye, [0, 0, -2]));
    const metres = (m: number) => back(o.vp, (2 * m * this.near) / (D * D));

    // From front to back: what is hidden is then never shaded. So everything comes before the clean gap around it.
    const h = { ...o, bones: this.signalBones, shadow: null };
    k.solid(this.signal, h);
    k.halo(this.signal, { ...h, vp: metres(2) }, 3.5 * g.dpr, CREAM);

    // The line, as far as it has been laid: in the air, up to the space, along it, and on to the lamp. It is
    // kept clear of the cars, but not of itself where it closes its ring.
    const { land, a, b, lap, P } = this.way;
    const pieces = [
      [this.kerb!, 0, 0, land],
      [this.kerb!, land, land, a],
      [this.twist!, 0, a, b],
      [this.kerb!, a, b, P.length - 1],
    ] as const;
    const run = (first: number, from: number, to: number) => ({ first: first * FACETS, count: Math.max(0, Math.min(this.laid, to) - from) * FACETS });
    const gap = { ...o, vp: metres(0.15) };
    gl.cullFace(gl.FRONT);
    for (const [m, first, from, to] of pieces) {
      k.solid(m, { ...o, ...run(first, from, to) });
      gl.enable(gl.CULL_FACE); // but for the first piece: from outside the window we look into its open end
    }
    for (const [m, first, from, to] of pieces.slice(1)) k.halo(m, { ...gap, ...run(first, from, Math.min(to, lap)) }, 2.2 * g.dpr, CREAM);

    // An outline only where a car ends: a grown copy of it in ink, set back behind the whole of it. Behind
    // that a larger one in the colour of the paper keeps it clear of everything else.
    const c = { ...o, bones: this.carBones, count: this.carCount };
    k.solid(this.cars, c);
    k.halo(this.cars, { ...c, vp: metres(1.2) }, 1.3 * g.dpr, INK);
    k.halo(this.cars, { ...c, vp: metres(2) }, 3.2 * g.dpr, CREAM);
    gl.disable(gl.CULL_FACE);

    k.solid(this.street, { ...o, bones: this.streetBones });
    if (!this.townCount) return; // a very low window has no room for a single tower
    g.use(this.townP, {
      uB: this.townBones,
      uG: ([] as number[]).concat(...this.towers.map((w) => [w.foot, w.at[1] - w.foot])),
      uVP: o.vp, uKey: this.key, uT: this.time, uP: g.pitch(4.2), uE: 1.2 * g.dpr, uN: g.phone ? 1 : 0.62, uInk: INK, uPaper: CREAM,
    });
    g.draw(this.town, 0, this.townCount);
  }
}

