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
  // Not Math.hypot: it is several times slower, and these run for every point of every shape.
  len: (a: V3) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]),
  norm: (a: V3): V3 => {
    const l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  mix: (a: V3, b: V3, t: number): V3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)],
};

export const m4 = {
  id: (): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  mul(a: M4, b: M4): M4 {
    const o: M4 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let c = 0; c < 16; c += 4) {
      const x = b[c];
      const y = b[c + 1];
      const z = b[c + 2];
      const w = b[c + 3];
      o[c] = a[0] * x + a[4] * y + a[8] * z + a[12] * w;
      o[c + 1] = a[1] * x + a[5] * y + a[9] * z + a[13] * w;
      o[c + 2] = a[2] * x + a[6] * y + a[10] * z + a[14] * w;
      o[c + 3] = a[3] * x + a[7] * y + a[11] * z + a[15] * w;
    }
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
      const wa = (-v + 2 * u - t) / 2;
      const wb = (3 * v - 5 * u + 2) / 2;
      const wc = (-3 * v + 4 * u + t) / 2;
      const wd = (v - u) / 2;
      const p: number[] = [];
      for (let q = 0; q < dims; q++) p.push(a[q] * wa + b[q] * wb + c[q] * wc + d[q] * wd);
      o.push(p as T);
    }
  }
  o.push([...P[P.length - 1]] as T);
  return o;
}
/** Smooth a polyline in place, ends held. In one flat buffer meanwhile: it goes over every point hundreds of times. */
export function relax(P: number[][], times: number, k = 0.3) {
  const d = P[0].length;
  const v = new Float64Array(P.length * d);
  P.forEach((p, i) => v.set(p, i * d));
  for (let q = 0; q < times; q++) for (let i = d; i < v.length - d; i++) v[i] += (v[i - d] + v[i + d] - 2 * v[i]) * k;
  P.forEach((p, i) => p.forEach((_, c) => (p[c] = v[i * d + c])));
  return P;
}

/** The same view with everything a little farther away in depth, but not on the screen. */
export const back = (vp: M4, d: number): M4 => vp.map((x, i) => (i % 4 === 2 ? x + d * vp[i + 1] : x));
