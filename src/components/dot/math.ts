/** Small vector and matrix kit. Matrices are column-major 4x4, plain arrays. */
export type V2 = [number, number];
export type V3 = [number, number, number];
export type M4 = number[];
export type RGB = [number, number, number];

export const TAU = Math.PI * 2;
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** Smoothstep from a to b. */
export const ss = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Rotate (x, y) by a. */
export const rot = (a: number, x: number, y: number): V2 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c * x - s * y, s * x + c * y];
};
/** A small deterministic random source, so every visit builds the same scene. */
export const rng = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

export const v3 = {
  add: (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a: V3) => Math.hypot(a[0], a[1], a[2]),
  norm: (a: V3): V3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  mix: (a: V3, b: V3, t: number): V3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)],
};

export const m4 = {
  id: (): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  mul(a: M4, b: M4): M4 {
    const o = new Array<number>(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    return o;
  },
  all: (...m: M4[]): M4 => m.reduce(m4.mul),
  T: (x: number, y: number, z: number): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
  S: (x: number, y = x, z = x): M4 => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1],
  X: (a: number): M4 => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  },
  Y: (a: number): M4 => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  },
  Z: (a: number): M4 => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  },
  /** Columns x, y, z and origin p. */
  basis: (x: V3, y: V3, z: V3, p: V3): M4 => [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, p[0], p[1], p[2], 1],
  pt: (m: M4, p: V3): V3 => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]],
  dir: (m: M4, p: V3): V3 => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]],
  /** Inverse of a rotation plus translation. */
  rigidInv(m: M4): M4 {
    const [x, y, z] = [m[12], m[13], m[14]];
    return [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, -(m[0] * x + m[1] * y + m[2] * z), -(m[4] * x + m[5] * y + m[6] * z), -(m[8] * x + m[9] * y + m[10] * z), 1];
  },
};

/** Catmull-Rom through the points, n steps per span. */
export function spline<T extends number[]>(P: T[], n: number): T[] {
  const o: T[] = [];
  const dims = P[0].length;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[Math.max(0, i - 1)];
    const b = P[i];
    const c = P[i + 1];
    const d = P[Math.min(P.length - 1, i + 2)];
    for (let j = 0; j < n; j++) {
      const t = j / n;
      const u = t * t;
      const v = u * t;
      const w = [(-v + 2 * u - t) / 2, (3 * v - 5 * u + 2) / 2, (-3 * v + 4 * u + t) / 2, (v - u) / 2];
      const p = new Array(dims) as T;
      for (let q = 0; q < dims; q++) p[q] = a[q] * w[0] + b[q] * w[1] + c[q] * w[2] + d[q] * w[3];
      o.push(p);
    }
  }
  o.push([...P[P.length - 1]] as T);
  return o;
}
/** Smooth a polyline in place, ends held. */
export function relax(P: number[][], times: number, k = 0.3) {
  for (let q = 0; q < times; q++) for (let i = 1; i < P.length - 1; i++) for (let c = 0; c < P[i].length; c++) P[i][c] += (P[i - 1][c] + P[i + 1][c] - 2 * P[i][c]) * k;
  return P;
}
