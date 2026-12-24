import type { Gfx, Mesh } from "./gl";
import { m4, mix, clamp, ss, TAU, v3, type M4, type V2, type V3 } from "./math";

/**
 * The modelling kit. Everything solid is built from rings of points.
 *
 * A vertex is position 3, normal 3, h, a, part, material. h is the coordinate
 * the engraving follows: lines run where h is constant, so it is measured
 * along the profile of the surface, in world units. a runs around the ring,
 * 0 to 1. part picks the bone matrix that moves the vertex, material the row
 * of the world's material table.
 */
export const LAYOUT = [3, 3, 4];

type Ring = V3[];
const pw = (x: number, e: number) => Math.sign(x) * Math.abs(x) ** e;

/**
 * The rings of the part being made, one after the other, as x, y, z, and the
 * normal of every point. There are tens of thousands to a world, so they are
 * plain numbers in two buffers that every part uses again.
 */
let xyz = new Float64Array(3 << 12);
let nor = new Float64Array(3 << 12);
/** Make room for n points. What was there is lost. */
function room(n: number) {
  if (xyz.length >= n * 3) return;
  xyz = new Float64Array(n * 6);
  nor = new Float64Array(n * 6);
}
/** Put (x, y, z), moved by M, at point k. */
function put(k: number, M: M4, x: number, y: number, z: number) {
  xyz[k * 3] = M[0] * x + M[4] * y + M[8] * z + M[12];
  xyz[k * 3 + 1] = M[1] * x + M[5] * y + M[9] * z + M[13];
  xyz[k * 3 + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
}
/** n points around the unit superellipse: 2 / e is 2 for a circle, more toward a box. `half` starts half a step on. */
function around(n: number, e: number, half: boolean) {
  const c = new Float64Array(n);
  const s = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const b = (TAU * (half ? j + 0.5 : j)) / n;
    c[j] = e === 1 ? Math.cos(b) : pw(Math.cos(b), e);
    s[j] = e === 1 ? Math.sin(b) : pw(Math.sin(b), e);
  }
  return { c, s };
}
/*
 * What happens to every point of a ring that begins at `at` and is `row`
 * numbers long. Small functions that run once per ring: a browser compiles
 * those after a few calls, but would crawl through one long loop.
 */

/** Add up its points. */
function add(sum: V3, at: number, row: number) {
  let [x, y, z] = sum;
  for (let q = at; q < at + row; q += 3) {
    x += xyz[q];
    y += xyz[q + 1];
    z += xyz[q + 2];
  }
  sum[0] = x;
  sum[1] = y;
  sum[2] = z;
}
/** How far the points of a ring are from those `back` numbers before them, all together. */
function apart(at: number, row: number, back: number) {
  let d = 0;
  for (let q = at; q < at + row; q += 3) {
    const x = xyz[q] - xyz[q - back];
    const y = xyz[q + 1] - xyz[q - back + 1];
    const z = xyz[q + 2] - xyz[q - back + 2];
    d += Math.sqrt(x * x + y * y + z * z);
  }
  return d;
}
/** The normals of ring i, on a surface that begins at ring a and ends at ring b. They may all point the wrong way: returns `out` and how much they point away from c. */
function normals(row: number, i: number, a: number, b: number, [cx, cy, cz]: V3, out = 0) {
  const at = i * row;
  const lo = Math.max(a, i - 1) * row;
  const hi = Math.min(b, i + 1) * row;
  // Where the ring is a single point, its neighbour says which way around is.
  const by = i === a ? hi : lo;
  for (let q = 0; q < row; q += 3) {
    const r = q + 3 === row ? 0 : q + 3;
    const l = q === 0 ? row - 3 : q - 3;
    const ux = xyz[hi + q] - xyz[lo + q];
    const uy = xyz[hi + q + 1] - xyz[lo + q + 1];
    const uz = xyz[hi + q + 2] - xyz[lo + q + 2];
    let vx = xyz[at + r] - xyz[at + l];
    let vy = xyz[at + r + 1] - xyz[at + l + 1];
    let vz = xyz[at + r + 2] - xyz[at + l + 2];
    if (vx * vx + vy * vy + vz * vz < 1e-14) {
      vx = xyz[by + r] - xyz[by + l];
      vy = xyz[by + r + 1] - xyz[by + l + 1];
      vz = xyz[by + r + 2] - xyz[by + l + 2];
    }
    let x = vy * uz - vz * uy;
    let y = vz * ux - vx * uz;
    let z = vx * uy - vy * ux;
    const d = Math.sqrt(x * x + y * y + z * z) || 1;
    nor[at + q] = x /= d;
    nor[at + q + 1] = y /= d;
    nor[at + q + 2] = z /= d;
    out += x * (xyz[at + q] - cx) + y * (xyz[at + q + 1] - cy) + z * (xyz[at + q + 2] - cz);
  }
  return out;
}
/** Is the ring next to nothing around? */
function closed(at: number, row: number) {
  return apart(at + 3, row - 3, 3) + Math.sqrt((xyz[at] - xyz[at + row - 3]) ** 2 + (xyz[at + 1] - xyz[at + row - 2]) ** 2 + (xyz[at + 2] - xyz[at + row - 1]) ** 2) < 1e-5;
}
/** Give a ring that is a single point a single normal. */
function one(at: number, row: number) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let q = at; q < at + row; q += 3) {
    x += nor[q];
    y += nor[q + 1];
    z += nor[q + 2];
  }
  const d = Math.sqrt(x * x + y * y + z * z) || 1;
  for (let q = at; q < at + row; q += 3) {
    nor[q] = x / d;
    nor[q + 1] = y / d;
    nor[q + 2] = z / d;
  }
}
/** Write the vertices of a ring, the first one again at its end. */
function corners(v: number[], at: number, row: number, sg: number, h: number, part: number, mat: number) {
  for (let q = 0; q <= row; q += 3) {
    const k = at + (q === row ? 0 : q);
    v.push(xyz[k], xyz[k + 1], xyz[k + 2], nor[k] * sg, nor[k + 1] * sg, nor[k + 2] * sg, h, q / row, part, mat);
  }
}
/** Join a ring of N points, whose first vertex is p, to the next. */
function faces(idx: number[], p: number, N: number, sg: number) {
  for (const end = p + N; p < end; p++) {
    const o = p + N + 1;
    if (sg > 0) idx.push(p, o, p + 1, p + 1, o, o + 1);
    else idx.push(p, p + 1, o, p + 1, o + 1, o);
  }
}

const ID = m4.id();
/** Where the rings of a tube's round end stand, in radii past the last point. */
const CAP = [1, 0.92, 0.7, 0.38];
/** Which way a run of points goes at point i. */
const along = (P: V3[], i: number) => v3.norm(v3.sub(P[Math.min(P.length - 1, i + 1)], P[Math.max(0, i - 1)]));
/** The unit vector nearest to u that is square to T. */
const square = (u: V3, T: V3): V3 => {
  const d = u[0] * T[0] + u[1] * T[1] + u[2] * T[2];
  return v3.norm([u[0] - T[0] * d, u[1] - T[1] * d, u[2] - T[2] * d]);
};

export class Geo {
  v: number[] = [];
  i: number[] = [];
  n = 0;

  /**
   * Skin a run of closed rings, all with the same number of points. `crease`
   * lists rings where the surface has a hard edge. A ring of one repeated
   * point closes the end.
   */
  loft(rings: Ring[], part: number, mat: number, crease: number[] = []) {
    const N = rings[0].length;
    room(rings.length * N);
    let k = 0;
    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      for (let j = 0; j < N; j++) {
        const p = r[j];
        xyz[k++] = p[0];
        xyz[k++] = p[1];
        xyz[k++] = p[2];
      }
    }
    return this.skin(rings.length, N, part, mat, crease);
  }

  /** The same for rings that are already in `xyz`: so many, of N points each. */
  private skin(rings: number, N: number, part: number, mat: number, crease: number[] = []) {
    const last = rings - 1;
    const row = N * 3;
    const sum: V3 = [0, 0, 0];
    for (let i = 0; i <= last; i++) add(sum, i * row, row);
    const C = v3.mul(sum, 1 / (rings * N));
    // Length along the profile, a mean over the ring.
    const L = [0];
    for (let i = 1; i <= last; i++) L.push(L[i - 1] + apart(i * row, row, row) / N);
    // One outward sign for the whole part.
    let out = 0;
    for (let i = 0; i <= last; i++) out = normals(row, i, 0, last, C, out);
    const sg = out < 0 ? -1 : 1;
    let a = 0;
    for (let s = 0; s <= crease.length; s++) {
      const b = s < crease.length ? crease[s] : last;
      if (b > a) {
        // At a crease the surface has two normals: only the near side counts.
        if (a > 0) normals(row, a, a, b, C);
        if (b < last) normals(row, b, a, b, C);
        for (let i = a; i <= b; i++) {
          if (closed(i * row, row)) one(i * row, row);
          corners(this.v, i * row, row, sg, L[i], part, mat);
          if (i < b) faces(this.i, this.n, N, sg);
          this.n += N + 1;
        }
      }
      a = b;
    }
    return this;
  }

  /** Superquadric: half sizes, squareness along x (m) and around it (n), 2 is round, 10 is a box. Then any deformation. Lines run around x. */
  sq(h: V3, m: number, n: number, part: number, mat: number, fn?: (p: V3) => V3, nu = 22, nv = 40) {
    room((nu + 1) * nv);
    const { c, s } = around(nv, 2 / n, true);
    let k = 0;
    for (let i = 0; i <= nu; i++) {
      const a = (Math.PI * i) / nu;
      const x = h[0] * pw(Math.cos(a), 2 / m);
      const r = i === 0 || i === nu ? 0 : pw(Math.sin(a), 2 / m);
      for (let j = 0; j < nv; j++) {
        const y = h[1] * r * s[j];
        const z = h[2] * r * c[j];
        if (fn) {
          const p = fn([x, y, z]);
          xyz[k++] = p[0];
          xyz[k++] = p[1];
          xyz[k++] = p[2];
        } else {
          xyz[k++] = x;
          xyz[k++] = y;
          xyz[k++] = z;
        }
      }
    }
    return this.skin(nu + 1, nv, part, mat);
  }

  /** Turn a profile of [z, r, crease?] around the z axis of M. Lines run around it. */
  lathe(prof: (readonly [number, number] | readonly [number, number, number])[], M: M4, part: number, mat: number, nv = 40) {
    room(prof.length * nv);
    const { c, s } = around(nv, 1, false);
    const crease: number[] = [];
    for (let i = 0; i < prof.length; i++) {
      const z = prof[i][0];
      const r = prof[i][1];
      if (prof[i][2] && i > 0 && i < prof.length - 1) crease.push(i);
      for (let j = 0; j < nv; j++) put(i * nv + j, M, r * c[j], r * s[j], z);
    }
    return this.skin(prof.length, nv, part, mat, crease);
  }

  /** A drum along the z axis of M: radius, half width, chamfer, optional hole. */
  drum(r: number, w: number, ch: number, M: M4, part: number, mat: number, nv = 40, hole = 0) {
    return this.lathe(
      [
        [-w, hole, 1],
        [-w, r - ch, 1],
        [-w + ch, r, 1],
        [w - ch, r, 1],
        [w, r - ch, 1],
        [w, hole, 1],
      ],
      M,
      part,
      mat,
      nv,
    );
  }

  /** A limb from the origin down to (0, -l, 0). Sections are [t, half width x, half width z]. */
  link(l: number, sec: [number, number, number][], part: number, mat: number, sq = 3, nv = 28, bend: (t: number) => V2 = () => [0, 0]) {
    const K = 22;
    room((K + 1) * nv);
    const { c, s } = around(nv, 2 / sq, true);
    let n = 0;
    for (let i = 0; i <= K; i++) {
      const t = sec[0][0] + ((sec[sec.length - 1][0] - sec[0][0]) * i) / K;
      let k = 0;
      while (k < sec.length - 2 && sec[k + 1][0] < t) k++;
      const a = sec[k];
      const b = sec[k + 1];
      const q = ss(a[0], b[0], t);
      const o = bend(t);
      const e = Math.abs((i / K) * 2 - 1);
      const cap = e > 0.86 ? Math.sqrt(Math.max(0, 1 - ((e - 0.86) / 0.14) ** 2)) : 1;
      const hx = mix(a[1], b[1], q) * cap;
      const hz = mix(a[2], b[2], q) * cap;
      for (let j = 0; j < nv; j++) {
        xyz[n++] = o[0] + hx * c[j];
        xyz[n++] = -l * t;
        xyz[n++] = o[1] + hz * s[j];
      }
    }
    return this.skin(K + 1, nv, part, mat);
  }

  /** Round tube along points with round caps. Lines run around it. */
  tube(P: V3[], rad: (t: number) => number, part: number, mat: number, nv = 16) {
    const n = P.length;
    room((n + 2 * CAP.length) * nv);
    const { c, s } = around(nv, 1, false);
    let k = 0;
    // One ring, moved by `on` along the tube.
    const ring = (p: V3, T: V3, on: number, r: number, N: V3, B: V3) => {
      const x = p[0] + T[0] * on;
      const y = p[1] + T[1] * on;
      const z = p[2] + T[2] * on;
      for (let j = 0; j < nv; j++) {
        const u = c[j] * r;
        const w = s[j] * r;
        xyz[k++] = x + N[0] * u + B[0] * w;
        xyz[k++] = y + N[1] * u + B[1] * w;
        xyz[k++] = z + N[2] * u + B[2] * w;
      }
    };
    let N: V3 | null = null;
    for (let i = 0; i < n; i++) {
      const T = along(P, i);
      N = square(N ?? v3.cross(T, Math.abs(T[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]), T);
      const B = v3.cross(T, N);
      const r = rad(i / (n - 1));
      if (i === 0) for (const a of CAP) ring(P[0], T, -r * a, r * Math.sqrt(Math.max(0, 1 - a * a)), N, B);
      ring(P[i], T, 0, r, N, B);
      if (i === n - 1) for (let q = CAP.length - 1; q >= 0; q--) ring(P[i], T, r * CAP[q], r * Math.sqrt(Math.max(0, 1 - CAP[q] * CAP[q])), N, B);
    }
    return this.skin(n + 2 * CAP.length, nv, part, mat);
  }

  /**
   * A flat ribbon along points: half width w(t), half thickness k(t). `up` is
   * the ribbon's normal at point i0 (carried along without twisting), or one
   * normal per point. Lines run across it, so it can flow. Its two faces can
   * be told apart in the shader by a: below 0.5 is the up side.
   */
  band(P: V3[], w: (t: number) => number, k: (t: number) => number, up: V3 | V3[], i0: number, part: number, mat: number, nv = 20) {
    const n = P.length;
    const T: V3[] = [];
    for (let i = 0; i < n; i++) T.push(along(P, i));
    let U: V3[] = [];
    if (Array.isArray(up[0])) U = (up as V3[]).map((u, i) => square(u, T[i]));
    else {
      U[i0] = square(up as V3, T[i0]);
      for (const d of [1, -1]) for (let i = i0 + d; i >= 0 && i < n; i += d) U[i] = square(U[i - d], T[i]);
    }
    room(n * nv);
    let o = 0;
    let was = 0;
    let round = around(0, 1, true);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const p = P[i];
      const u = U[i];
      const S = v3.cross(T[i], u);
      const a = w(t);
      const b = k(t);
      const sq = mix(2, 7, clamp((a / b - 1) / 5));
      if (sq !== was) round = around(nv, 2 / sq, true);
      was = sq;
      for (let j = 0; j < nv; j++) {
        const c = a * round.c[j];
        const s = b * round.s[j];
        xyz[o++] = p[0] + S[0] * c + u[0] * s;
        xyz[o++] = p[1] + S[1] * c + u[1] * s;
        xyz[o++] = p[2] + S[2] * c + u[2] * s;
      }
    }
    return this.skin(n, nv, part, mat);
  }

  /**
   * An outline in x, z raised from y0 to y1, with a small bevel. The outline
   * must be seen whole from its middle (a box, a car body, a window frame
   * without its hole). Lines run level around the sides and as shrinking
   * copies of the outline on the caps.
   */
  prism(poly: V2[], y0: number, y1: number, part: number, mat: number, o: { bevel?: number; M?: M4; top?: number; steps?: number } = {}) {
    const b = o.bevel ?? 0;
    const M = o.M ?? ID;
    const N = poly.length;
    const S = o.steps ?? 1;
    let cx = 0;
    let cz = 0;
    for (const p of poly) {
      cx += p[0] / N;
      cz += p[1] / N;
    }
    room((S + 6) * N);
    let k = 0;
    // The outline at height y, inset toward the middle by a distance.
    const ring = (d: number, y: number) => {
      for (let j = 0; j < N; j++) {
        const dx = poly[j][0] - cx;
        const dz = poly[j][1] - cz;
        const q = Math.max(0, 1 - d / (Math.sqrt(dx * dx + dz * dz) || 1));
        put(k++, M, cx + dx * q, y, cz + dz * q);
      }
    };
    ring(Infinity, y0);
    ring(b, y0);
    const crease = [1];
    if (b > 0) {
      ring(0, y0 + b);
      crease.push(2);
    }
    for (let i = 1; i <= S; i++) ring(0, mix(y0 + b, y1 - b, i / S));
    crease.push(k / N - 1);
    if (b > 0) {
      ring(b, y1);
      crease.push(k / N - 1);
    }
    ring(Infinity, y1);
    const before = this.n;
    this.skin(k / N, N, part, mat, crease);
    if (o.top !== undefined) {
      const { v } = this;
      const I = m4.rigidInv(M);
      for (let q = before * 10; q < this.n * 10; q += 10) if (Math.abs(I[1] * v[q + 3] + I[5] * v[q + 4] + I[9] * v[q + 5]) > 0.9) v[q + 9] = o.top;
    }
    return this;
  }

  /** A box with rounded upright corners. Size is full width, height, depth; it stands on y = 0 unless M moves it. */
  box(w: number, h: number, d: number, part: number, mat: number, o: { r?: number; bevel?: number; M?: M4; top?: number; seg?: number } = {}) {
    return this.prism(roundRect(w, d, o.r ?? 0, o.seg ?? 4), 0, h, part, mat, o);
  }

  /**
   * A flat sheet spanned by x and y through o, facing their cross product. Lines run
   * where `dir` (in the sheet's own s, t, 0 to 1 scaled to length) is constant.
   */
  sheet(o: V3, x: V3, y: V3, part: number, mat: number, dir: V2 = [0, 1], nx = 1, ny = 1) {
    const n = v3.norm(v3.cross(x, y));
    const lx = v3.len(x);
    const ly = v3.len(y);
    const base = this.n;
    for (let j = 0; j <= ny; j++)
      for (let i = 0; i <= nx; i++) {
        const s = i / nx;
        const t = j / ny;
        this.v.push(o[0] + x[0] * s + y[0] * t, o[1] + x[1] * s + y[1] * t, o[2] + x[2] * s + y[2] * t, n[0], n[1], n[2], s * lx * dir[0] + t * ly * dir[1], s, part, mat);
      }
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const a = base + j * (nx + 1) + i;
        const b = a + nx + 1;
        this.i.push(a, a + 1, b, b, a + 1, b + 1);
      }
    this.n += (nx + 1) * (ny + 1);
    return this;
  }

  /**
   * Letters and signs: closed outlines in x, y (holes included, any winding)
   * given a depth along -z, front face at z = 0. Lines on the faces run level
   * unless dir says otherwise; on the sides they follow the depth.
   */
  extrude(contours: V2[][], depth: number, part: number, mat: number, o: { M?: M4; side?: number; dir?: V2 } = {}) {
    const M = o.M ?? ID;
    const dx = o.dir ? o.dir[0] : 0;
    const dy = o.dir ? o.dir[1] : 1;
    const wall = o.side ?? mat;
    const { v, i: idx } = this;
    const { pts: P, tri } = triangulate(contours);
    const corner = (x: number, y: number, z: number, n: V3, h: number, m: number) =>
      v.push(M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14], n[0], n[1], n[2], h, 0, part, m);
    for (const s of [1, -1]) {
      const n = m4.dir(M, [0, 0, s]);
      const z = s > 0 ? 0 : -depth;
      for (let k = 0; k < P.length; k++) corner(P[k][0], P[k][1], z, n, P[k][0] * dx + P[k][1] * dy, mat);
      for (let k = 0; k < tri.length; k += 3) idx.push(this.n + tri[k], this.n + tri[s > 0 ? k + 1 : k + 2], this.n + tri[s > 0 ? k + 2 : k + 1]);
      this.n += P.length;
    }
    for (const c of contours) {
      const N = c.length;
      // Outward is away from the ink: found by asking which side of the first edge is inside.
      const a = c[0];
      const b = c[1];
      const m: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const e = 1e-3;
      const inside = pointIn(contours, [m[0] + ((b[1] - a[1]) / l) * e, m[1] - ((b[0] - a[0]) / l) * e]);
      const sg = inside ? -1 : 1;
      for (let i = 0; i < N; i++) {
        const p = c[i];
        const q = c[i + 1 < N ? i + 1 : 0];
        const x = q[0] - p[0];
        const y = q[1] - p[1];
        const len = Math.sqrt(x * x + y * y);
        if (len < 1e-9) continue;
        const n = m4.dir(M, [(sg * y) / len, (-sg * x) / len, 0]);
        corner(p[0], p[1], 0, n, 0, wall);
        corner(q[0], q[1], 0, n, 0, wall);
        corner(p[0], p[1], -depth, n, depth, wall);
        corner(q[0], q[1], -depth, n, depth, wall);
        idx.push(this.n, this.n + 1, this.n + 2, this.n + 2, this.n + 1, this.n + 3);
        this.n += 4;
      }
    }
    return this;
  }

  /** Everything since vertex `from` so many times more, each on the bones after the ones before. */
  again(from: number, times: number) {
    const { v, i: idx, n } = this;
    const first = idx.findIndex((q) => q >= from);
    const tri = idx.length;
    for (let t = 1; t <= times; t++) {
      for (let k = from * 10; k < n * 10; k += 10) v.push(v[k], v[k + 1], v[k + 2], v[k + 3], v[k + 4], v[k + 5], v[k + 6], v[k + 7], v[k + 8] + t, v[k + 9]);
      for (let k = first; k < tri; k++) idx.push(idx[k] + t * (n - from));
      this.n += n - from;
    }
    return this;
  }

  mesh(g: Gfx, moving = false): Mesh {
    return g.mesh(this.v, this.i, LAYOUT, moving);
  }
}

/** A rectangle outline centred on the origin, corners rounded by r. */
export function roundRect(w: number, d: number, r = 0, seg = 4): V2[] {
  const o: V2[] = [];
  const x = w / 2;
  const z = d / 2;
  const R = Math.min(r, x, z);
  // A few points along each side keep the caps' lines square instead of pinched.
  const side = 3;
  const C: [number, number, number][] = [
    [x - R, z - R, 0],
    [-x + R, z - R, 1],
    [-x + R, -z + R, 2],
    [x - R, -z + R, 3],
  ];
  C.forEach(([cx, cz, q], i) => {
    const from = q * (Math.PI / 2);
    const n = R > 0 ? seg : 0;
    for (let k = 0; k <= n; k++) {
      const a = from + (n ? (k / n) * (Math.PI / 2) : Math.PI / 4);
      o.push(R > 0 ? [cx + R * Math.cos(a), cz + R * Math.sin(a)] : [cx, cz]);
    }
    const a = o[o.length - 1];
    const next = C[(i + 1) % 4];
    const b: V2 = R > 0 ? [next[0] + R * Math.cos((next[2] * Math.PI) / 2), next[1] + R * Math.sin((next[2] * Math.PI) / 2)] : [next[0], next[1]];
    for (let k = 1; k < side; k++) o.push([mix(a[0], b[0], k / side), mix(a[1], b[1], k / side)]);
  });
  return o;
}

const area = (c: V2[]) => {
  let a = 0;
  for (let i = 0; i < c.length; i++) {
    const p = c[i];
    const q = c[(i + 1) % c.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
};
/** Even-odd test against a set of outlines. */
export function pointIn(cs: V2[][], [x, y]: V2) {
  let inside = false;
  for (const c of cs)
    for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
      const p = c[i];
      const q = c[j];
      if (p[1] > y !== q[1] > y && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) inside = !inside;
    }
  return inside;
}

/** Ear clipping, holes joined to their outline by a bridge. */
export function triangulate(contours: V2[][]): { pts: V2[]; tri: number[] } {
  const pts: V2[] = [];
  const tri: number[] = [];
  const depth = contours.map((c, i) => contours.filter((d, j) => j !== i && pointIn([d], c[0])).length);
  contours.forEach((outer, oi) => {
    if (depth[oi] % 2) return;
    const holes = contours.filter((h, j) => depth[j] === depth[oi] + 1 && pointIn([outer], h[0]));
    const push = (c: V2[]) => c.map((p) => pts.push(p) - 1);
    let ring = push(area(outer) > 0 ? outer : [...outer].reverse());
    // Rightmost hole first, bridged to the nearest point that sees it.
    const right = (c: V2[]) => Math.max(...c.map((p) => p[0]));
    const rings = [...holes].sort((p, q) => right(q) - right(p)).map((h) => push(area(h) < 0 ? h : [...h].reverse()));
    rings.forEach((hr, hi) => {
      let s = 0;
      hr.forEach((q, k) => {
        if (pts[q][0] > pts[hr[s]][0]) s = k;
      });
      const H = pts[hr[s]];
      const walls = [ring, ...rings.slice(hi)];
      let best = 0;
      let bd = Infinity;
      ring.forEach((q, k) => {
        const P = pts[q];
        const d = (P[0] - H[0]) ** 2 + (P[1] - H[1]) ** 2;
        if (d >= bd) return;
        // The bridge must leave this corner on the inside. A corner that already carries a bridge is there twice, and only one of the two will do.
        const was = pts[ring[(k + ring.length - 1) % ring.length]];
        const next = pts[ring[(k + 1) % ring.length]];
        const l = side(was, P, H) > 0;
        const r = side(P, next, H) > 0;
        if (side(was, P, next) >= 0 ? !(l && r) : !(l || r)) return;
        // And it may not cross any edge, of this hole or of one still to come.
        for (const R of walls)
          for (let e = 0; e < R.length; e++) {
            const a = R[e];
            const b = R[(e + 1) % R.length];
            if (a === q || b === q || a === hr[s] || b === hr[s]) continue;
            if (cross(P, H, pts[a], pts[b])) return;
          }
        bd = d;
        best = k;
      });
      ring = [...ring.slice(0, best + 1), ...hr.slice(s), ...hr.slice(0, s + 1), ...ring.slice(best)];
    });
    ears(pts, ring, tri);
  });
  return { pts, tri };
}
/** Cut the triangles off a ring of points, one ear after the other, always the first there is. */
function ears(pts: V2[], R: number[], tri: number[]) {
  // What keeps a corner from being an ear: a point that lies in it, or its own shape. It stays so until that point goes or a neighbour does.
  const [OPEN, HOLLOW] = [-1, -2];
  const why = R.map(() => OPEN);
  for (let i = 0; R.length > 3 && i < R.length; i++) {
    if (why[i] !== OPEN) continue;
    const l = i ? i - 1 : R.length - 1;
    const r = i + 1 < R.length ? i + 1 : 0;
    const [a, b, c] = [pts[R[l]], pts[R[i]], pts[R[r]]];
    const z = side(a, b, c);
    const flat = Math.abs(z) <= 1e-14;
    if (!flat) {
      why[i] = z < 0 ? HOLLOW : within(pts, R, a, b, c);
      if (why[i] !== OPEN) continue;
      tri.push(R[l], R[i], R[r]);
    }
    const gone = R[i];
    why[l] = why[r] = OPEN;
    R.splice(i, 1);
    why.splice(i, 1);
    for (let k = 0; k < why.length; k++) if (why[k] === gone) why[k] = OPEN;
    i = -1;
  }
  if (R.length === 3) tri.push(R[0], R[1], R[2]);
}
/** The first point of the ring that lies in the triangle a, b, c and is none of its corners, or -1. */
function within(pts: V2[], R: number[], a: V2, b: V2, c: V2) {
  for (let k = 0; k < R.length; k++) {
    const p = pts[R[k]];
    if (side(a, b, p) >= 0 && side(b, c, p) >= 0 && side(c, a, p) >= 0 && !same(p, a) && !same(p, b) && !same(p, c)) return R[k];
  }
  return -1;
}
const same = (a: V2, b: V2) => a[0] === b[0] && a[1] === b[1];
const side = (a: V2, b: V2, p: V2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const cross = (a: V2, b: V2, c: V2, d: V2) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
