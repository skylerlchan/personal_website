import type { V2, V3 } from "./math";

/** What the script in the page has shown before the scene could (Pen.tsx). */
export type Opening = {
  /** The stop the page opens at. */
  at: string;
  /** When the pen has landed, if there is one. */
  done?: Promise<void>;
  /** Draws what it has written so far, k times as bright, over what is on the canvas. */
  ink?(k: number): void;
  /** The canvas belongs to the scene now. */
  off?: boolean;
};
/** Under this name the page remembers the stop it was left at. After a reload browsers bring a page back to where it was, but not what scrolls inside it. */
export const PLACE = "dot-place";

/** The strokes of "hi, I'm Skyler" in ems, in writing order: see worlds/data.ts. */
export type Letters = Record<"h" | "c" | "I" | "a" | "m" | "S" | "k", V2[]>;
/** What it borrows from math.ts. */
type Curve = <T extends number[]>(P: T[], n: number) => T[];
type Relax = (P: number[][], times: number, k?: number) => number[][];

/** Device pixels to a CSS pixel: as sharp as a good phone or laptop can draw sixty times a second. A 5K screen gets fewer than it has, and nobody can tell. */
export const density = (W: number, H: number, phone: boolean) => Math.max(1, Math.min(devicePixelRatio || 1, phone ? 2.4 : 2, Math.sqrt(7e6 / (W * H))));

/**
 * "hi, I'm Skyler" on a screen of W by H: how large, where, and which way the
 * pen goes. In CSS pixels around the dot of the i, y up. `low` is where the
 * words below it begin, f how far away the eye is.
 *
 * It is worked out twice. A few lines of script in the page itself write the
 * greeting with it before anything else has loaded (Pen.tsx), and the scene
 * then comes up behind them in the very same place (worlds/hello.ts). That
 * script gets this function and the one above as text, so they may only use
 * what they are handed.
 */
export function greeting(W: number, H: number, phone: boolean, low: number, f: number, P: Letters, inA: number, outA: number, spline: Curve, relax: Relax) {
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  // Two lines on a phone, one on a wide screen. x1, b1 and x2, b2 are where the em box of each line starts.
  let em: number;
  let x1: number;
  let b1: number;
  let x2: number;
  let b2: number;
  if (phone) {
    const top = 50;
    const foot = low - Math.max(20, H * 0.034);
    em = Math.max(8, Math.min(W * 0.335, (foot - top) / 2.86)); // a page that is zoomed in may have no room at all
    b1 = mix(top + 1.18 * em, foot - 1.68 * em, 0.42);
    x1 = (W - 2.44 * em) * 0.5 - 0.521 * em;
    x2 = x1 + 0.534 * em;
    b2 = b1 + 1.17 * em;
  } else {
    em = Math.min(W * 0.158, H * 0.29);
    b1 = b2 = Math.min(H * 0.53, low - 0.72 * em - 10); // where it comes in from the left, the line hangs that far below the name
    x1 = (W - 5.28 * em) / 2 - 0.521 * em;
    x2 = x1 + 2.97 * em;
  }
  /** The dot of the i, on the screen, and its radius. */
  const D: V2 = [x1 + 1.035 * em, b1 - 0.52 * em];
  const r = em * 0.185;
  const put = (k: keyof Letters, x: number, base: number): V2[] => P[k].map(([a, b]) => [x + a * em - D[0], D[1] - base + b * em]);
  const lines = { h: put("h", x1, b1), c: put("c", x1, b1), I: put("I", x1, b1), a: put("a", x1, b1), m: put("m", x1, b1), S: put("S", x2, b2), k: put("k", x2, b2) };

  // The window we came in by, and the line: it arrives from the page before, over our left shoulder, and runs straight into the h.
  const axis: V2 = [W / 2 - D[0], D[1] - (phone ? b1 + 0.2 * em : b1 - 0.2 * em)];
  const win = phone ? Math.max(W * 0.49, em * 1.36) : em * 2.72;
  const rim: V3 = [axis[0] + win * Math.cos(inA), axis[1] + win * Math.sin(inA), f * 1.25];
  const lift = 0.985;
  const [h0] = lines.h;
  const on = lines.h.find((q) => Math.hypot(q[0] - h0[0], q[1] - h0[1]) > 0.055 * em)!;
  const l = Math.hypot(on[0] - h0[0], on[1] - h0[1]);
  const start: V3 = [h0[0] * lift, h0[1] * lift, f * (1 - lift)];
  const left = -D[0];
  const knots: V3[] = [
    rim,
    [rim[0] * 0.98 - 20, rim[1] - win * 0.35, f * 0.9],
    [left * 1.25 - 90, -1.5 * em, f * 0.42],
    [left - 60, -1.25 * em, f * 0.16],
    [start[0] + Math.min(-0.3 * em, left * 0.55 + 0.1 * em), start[1] - 0.42 * em, start[2] + f * 0.03],
    [start[0] - ((on[0] - h0[0]) / l) * 0.2 * em, start[1] - ((on[1] - h0[1]) / l) * 0.2 * em, start[2]],
    start,
  ];
  const way = relax(spline(knots, 14), 60) as V3[];

  // The last stroke runs on from the r, sweeps back over the name and dots the i.
  const s = lines.k[lines.k.length - 1];
  const edge = W - D[0] - (phone ? W * 0.045 + 0.03 * em : 0.09 * em);
  /** Beside the dot, and on its rim, where the line of the next picture takes over. */
  const onto = (k: number): V2 => [k * r * Math.cos(outA), k * r * Math.sin(outA)];
  const knobs: V2[] = phone
    ? [s, [mix(s[0], edge, 0.62), s[1] + 0.22 * em], [edge, s[1] + 0.66 * em], [edge - 0.03 * em, s[1] + 1.12 * em], [edge - 0.24 * em, s[1] + 1.56 * em], [1.3 * em, 0.58 * em], [0.86 * em, 0.67 * em], [0.45 * em, 0.61 * em], onto(1.9), onto(0.86)]
    : [s, [s[0] + 0.13 * em, s[1] + 0.22 * em], [s[0] + 0.2 * em, s[1] + 0.52 * em], [s[0] + 0.08 * em, s[1] + 0.86 * em], [s[0] - 0.32 * em, s[1] + 1.12 * em], [2.9 * em, 0.86 * em], [1.8 * em, 0.84 * em], [em, 0.74 * em], [0.46 * em, 0.56 * em], onto(1.9), onto(0.86)];
  // Smoothed coarsely and then drawn finely: the same curve, for a tenth of the work.
  const sweep = spline(relax(spline(knobs, 8), 40) as V2[], 3);
  return { em, D, r, pen: Math.max(2.6, em * 0.031), lines, way, sweep, axis, win };
}
