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
    const last = rings.length - 1;
    const cuts = [0, ...crease, last];
    const N = rings[0].length;
    let c: V3 = [0, 0, 0];
    let q = 0;
    for (const r of rings)
      for (const p of r) {
        c = v3.add(c, p);
        q++;
      }
    const C = v3.mul(c, 1 / q);
    const L = [0];
    for (let i = 1; i < rings.length; i++) {
      let d = 0;
      for (let j = 0; j < N; j++) d += v3.len(v3.sub(rings[i][j], rings[i - 1][j]));
      L.push(L[i - 1] + d / N);
    }
    const nrm = (i: number, j: number, a: number, b: number): V3 => {
      const i0 = Math.max(a, i - 1);
      const i1 = Math.min(b, i + 1);
      const du = v3.sub(rings[i1][j], rings[i0][j]);
      const R = rings[i];
      let dv = v3.sub(R[(j + 1) % N], R[(j + N - 1) % N]);
      if (v3.len(dv) < 1e-7) {
        const o = i === a ? i1 : i0;
        dv = v3.sub(rings[o][(j + 1) % N], rings[o][(j + N - 1) % N]);
      }
      return v3.cross(dv, du);
    };
    // One outward sign for the whole part.
    let sg = 0;
    for (let i = 0; i <= last; i++) for (let j = 0; j < N; j++) sg += v3.dot(v3.norm(nrm(i, j, 0, last)), v3.sub(rings[i][j], C));
    sg = sg < 0 ? -1 : 1;
    for (let s = 0; s + 1 < cuts.length; s++) {
      const a = cuts[s];
      const b = cuts[s + 1];
      if (b <= a) continue;
      const base = this.n;
      for (let i = a; i <= b; i++) {
        let per = 0;
        for (let j = 0; j < N; j++) per += v3.len(v3.sub(rings[i][(j + 1) % N], rings[i][j]));
        let avg: V3 | null = null;
        if (per < 1e-5) {
          avg = [0, 0, 0];
          for (let j = 0; j < N; j++) avg = v3.add(avg, v3.norm(nrm(i, j, a, b)));
        }
        for (let j = 0; j <= N; j++) {
          const J = j % N;
          const n = v3.mul(v3.norm(avg ?? nrm(i, J, a, b)), sg);
          this.v.push(...rings[i][J], ...n, L[i], j / N, part, mat);
          this.n++;
        }
      }
      for (let i = 0; i < b - a; i++)
        for (let j = 0; j < N; j++) {
          const p = base + i * (N + 1) + j;
          const o = p + N + 1;
          if (sg > 0) this.i.push(p, o, p + 1, p + 1, o, o + 1);
          else this.i.push(p, p + 1, o, p + 1, o + 1, o);
        }
    }
    return this;
  }

  /** Superquadric: half sizes, squareness along x (m) and around it (n), 2 is round, 10 is a box. Then any deformation. Lines run around x. */
  sq(h: V3, m: number, n: number, part: number, mat: number, fn: (p: V3) => V3 = (p) => p, nu = 22, nv = 40) {
    const R: Ring[] = [];
    for (let i = 0; i <= nu; i++) {
      const a = (Math.PI * i) / nu;
      const X = h[0] * pw(Math.cos(a), 2 / m);
      const s = i === 0 || i === nu ? 0 : pw(Math.sin(a), 2 / m);
      const r: Ring = [];
      for (let j = 0; j < nv; j++) {
        const b = (TAU * (j + 0.5)) / nv;
        r.push(fn([X, h[1] * s * pw(Math.sin(b), 2 / n), h[2] * s * pw(Math.cos(b), 2 / n)]));
      }
      R.push(r);
    }
    return this.loft(R, part, mat);
  }

  /** Turn a profile of [z, r, crease?] around the z axis of M. Lines run around it. */
  lathe(prof: (readonly [number, number] | readonly [number, number, number])[], M: M4, part: number, mat: number, nv = 40) {
    const R = prof.map(([z, r]) => {
      const o: Ring = [];
      for (let j = 0; j < nv; j++) {
        const b = (TAU * j) / nv;
        o.push(m4.pt(M, [r * Math.cos(b), r * Math.sin(b), z]));
      }
      return o;
    });
    return this.loft(
      R,
      part,
      mat,
      prof.map((p, i) => (p[2] ? i : -1)).filter((i) => i > 0 && i < prof.length - 1),
    );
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
    const at = (t: number): V2 => {
      let k = 0;
      while (k < sec.length - 2 && sec[k + 1][0] < t) k++;
      const a = sec[k];
      const b = sec[k + 1];
      const q = ss(a[0], b[0], t);
      return [mix(a[1], b[1], q), mix(a[2], b[2], q)];
    };
    const K = 22;
    const R: Ring[] = [];
    for (let i = 0; i <= K; i++) {
      const t = sec[0][0] + ((sec[sec.length - 1][0] - sec[0][0]) * i) / K;
      const [hx, hz] = at(t);
      const o = bend(t);
      const e = Math.abs((i / K) * 2 - 1);
      const cap = e > 0.86 ? Math.sqrt(Math.max(0, 1 - ((e - 0.86) / 0.14) ** 2)) : 1;
      const r: Ring = [];
      for (let j = 0; j < nv; j++) {
        const b = (TAU * (j + 0.5)) / nv;
        r.push([o[0] + hx * cap * pw(Math.cos(b), 2 / sq), -l * t, o[1] + hz * cap * pw(Math.sin(b), 2 / sq)]);
      }
      R.push(r);
    }
    return this.loft(R, part, mat);
  }

  /** Round tube along points with round caps. Lines run around it. */
  tube(P: V3[], rad: (t: number) => number, part: number, mat: number, nv = 16) {
    const n = P.length;
    const R: Ring[] = [];
    const T = P.map((_, i) => v3.norm(v3.sub(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)])));
    let N = v3.norm(v3.cross(T[0], Math.abs(T[0][2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]));
    const ring = (p: V3, r: number, N: V3, B: V3) => {
      const o: Ring = [];
      for (let j = 0; j < nv; j++) {
        const a = (TAU * j) / nv;
        const c = Math.cos(a) * r;
        const s = Math.sin(a) * r;
        o.push([p[0] + N[0] * c + B[0] * s, p[1] + N[1] * c + B[1] * s, p[2] + N[2] * c + B[2] * s]);
      }
      return o;
    };
    for (let i = 0; i < n; i++) {
      N = v3.norm(v3.sub(N, v3.mul(T[i], v3.dot(N, T[i]))));
      const B = v3.cross(T[i], N);
      const r = rad(i / (n - 1));
      if (i === 0) for (const a of [1, 0.92, 0.7, 0.38]) R.push(ring(v3.sub(P[0], v3.mul(T[0], r * a)), r * Math.sqrt(Math.max(0, 1 - a * a)), N, B));
      R.push(ring(P[i], r, N, B));
      if (i === n - 1) for (const a of [0.38, 0.7, 0.92, 1]) R.push(ring(v3.add(P[i], v3.mul(T[i], r * a)), r * Math.sqrt(Math.max(0, 1 - a * a)), N, B));
    }
    return this.loft(R, part, mat);
  }

  /**
   * A flat ribbon along points: half width w(t), half thickness k(t). `up` is
   * the ribbon's normal at point i0 (carried along without twisting), or one
   * normal per point. Lines run across it, so it can flow. Its two faces can
   * be told apart in the shader by a: below 0.5 is the up side.
   */
  band(P: V3[], w: (t: number) => number, k: (t: number) => number, up: V3 | V3[], i0: number, part: number, mat: number, nv = 20) {
    const n = P.length;
    const T = P.map((_, i) => v3.norm(v3.sub(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)])));
    const flat = (u: V3, i: number) => v3.norm(v3.sub(u, v3.mul(T[i], v3.dot(u, T[i]))));
    let U: V3[] = [];
    if (Array.isArray(up[0])) U = (up as V3[]).map(flat);
    else {
      U[i0] = flat(up as V3, i0);
      for (const d of [1, -1]) for (let i = i0 + d; i >= 0 && i < n; i += d) U[i] = flat(U[i - d], i);
    }
    return this.loft(
      P.map((p, i) => {
        const t = i / (n - 1);
        const S = v3.cross(T[i], U[i]);
        const a = w(t);
        const b = k(t);
        const sq = mix(2, 7, clamp((a / b - 1) / 5));
        const o: Ring = [];
        for (let j = 0; j < nv; j++) {
          const q = (TAU * (j + 0.5)) / nv;
          const c = a * pw(Math.cos(q), 2 / sq);
          const s = b * pw(Math.sin(q), 2 / sq);
          o.push([p[0] + S[0] * c + U[i][0] * s, p[1] + S[1] * c + U[i][1] * s, p[2] + S[2] * c + U[i][2] * s]);
        }
        return o;
      }),
      part,
      mat,
    );
  }

  /**
   * An outline in x, z raised from y0 to y1, with a small bevel. The outline
   * must be seen whole from its middle (a box, a car body, a window frame
   * without its hole). Lines run level around the sides and as shrinking
   * copies of the outline on the caps.
   */
  prism(poly: V2[], y0: number, y1: number, part: number, mat: number, o: { bevel?: number; M?: M4; top?: number; steps?: number } = {}) {
    const b = o.bevel ?? 0;
    const M = o.M;
    let cx = 0;
    let cz = 0;
    for (const p of poly) {
      cx += p[0] / poly.length;
      cz += p[1] / poly.length;
    }
    // Inset toward the middle by a distance.
    const inset = (d: number, y: number): Ring =>
      poly.map(([x, z]) => {
        const dx = x - cx;
        const dz = z - cz;
        const l = Math.hypot(dx, dz) || 1;
        const k = Math.max(0, 1 - d / l);
        const p: V3 = [cx + dx * k, y, cz + dz * k];
        return M ? m4.pt(M, p) : p;
      });
    const mid = (y: number): Ring => poly.map(() => (M ? m4.pt(M, [cx, y, cz]) : [cx, y, cz]));
    const rings: Ring[] = [mid(y0), inset(b, y0)];
    const crease = [1];
    if (b > 0) {
      rings.push(inset(0, y0 + b));
      crease.push(2);
    }
    const S = o.steps ?? 1;
    for (let i = b > 0 ? 1 : 1; i <= S; i++) rings.push(inset(0, mix(y0 + b, y1 - b, i / S)));
    crease.push(rings.length - 1);
    if (b > 0) {
      rings.push(inset(b, y1));
      crease.push(rings.length - 1);
    }
    rings.push(mid(y1));
    const before = this.n;
    this.loft(rings, part, mat, crease);
    if (o.top !== undefined) for (let q = before; q < this.n; q++) if (Math.abs((M ? m4.dir(m4.rigidInv(M), this.nor(q)) : this.nor(q))[1]) > 0.9) this.v[q * 10 + 9] = o.top;
    return this;
  }

  private nor(q: number): V3 {
    return [this.v[q * 10 + 3], this.v[q * 10 + 4], this.v[q * 10 + 5]];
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
        const p = v3.add(o, v3.add(v3.mul(x, i / nx), v3.mul(y, j / ny)));
        this.v.push(...p, ...n, ((i / nx) * lx * dir[0] + (j / ny) * ly * dir[1]), i / nx, part, mat);
        this.n++;
      }
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const a = base + j * (nx + 1) + i;
        const b = a + nx + 1;
        this.i.push(a, a + 1, b, b, a + 1, b + 1);
      }
    return this;
  }

  /**
   * Letters and signs: closed outlines in x, y (holes included, any winding)
   * given a depth along -z, front face at z = 0. Lines on the faces run level
   * unless dir says otherwise; on the sides they follow the depth.
   */
  extrude(contours: V2[][], depth: number, part: number, mat: number, o: { M?: M4; side?: number; dir?: V2 } = {}) {
    const M = o.M ?? m4.id();
    const dir = o.dir ?? [0, 1];
    const { pts, tri } = triangulate(contours);
    for (const [z, s] of [
      [0, 1],
      [-depth, -1],
    ] as const) {
      const base = this.n;
      const nn = m4.dir(M, [0, 0, s]);
      for (const p of pts) {
        this.v.push(...m4.pt(M, [p[0], p[1], z]), ...nn, p[0] * dir[0] + p[1] * dir[1], 0, part, mat);
        this.n++;
      }
      for (let k = 0; k < tri.length; k += 3) this.i.push(base + tri[k], base + tri[s > 0 ? k + 1 : k + 2], base + tri[s > 0 ? k + 2 : k + 1]);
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
        const q = c[(i + 1) % N];
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (len < 1e-9) continue;
        const nn = m4.dir(M, [(sg * (q[1] - p[1])) / len, (-sg * (q[0] - p[0])) / len, 0]);
        const base = this.n;
        for (const [pt, z] of [
          [p, 0],
          [q, 0],
          [p, -depth],
          [q, -depth],
        ] as [V2, number][]) {
          this.v.push(...m4.pt(M, [pt[0], pt[1], z]), ...nn, -z, 0, part, o.side ?? mat);
          this.n++;
        }
        this.i.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
      }
    }
    return this;
  }

  /** Move everything added inside fn by a rigid matrix. */
  with(M: M4, fn: () => void) {
    const from = this.n;
    fn();
    for (let q = from; q < this.n; q++) {
      const k = q * 10;
      const p = m4.pt(M, [this.v[k], this.v[k + 1], this.v[k + 2]]);
      const n = v3.norm(m4.dir(M, [this.v[k + 3], this.v[k + 4], this.v[k + 5]]));
      for (let c = 0; c < 3; c++) {
        this.v[k + c] = p[c];
        this.v[k + 3 + c] = n[c];
      }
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
      const [xi, yi] = c[i];
      const [xj, yj] = c[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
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
    const R = ring;
    let guard = R.length * R.length;
    while (R.length > 3 && guard-- > 0) {
      let cut = false;
      for (let i = 0; i < R.length; i++) {
        const a = pts[R[(i + R.length - 1) % R.length]];
        const b = pts[R[i]];
        const c = pts[R[(i + 1) % R.length]];
        const z = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (z <= 1e-14) {
          if (Math.abs(z) <= 1e-14) {
            R.splice(i, 1);
            cut = true;
            break;
          }
          continue;
        }
        let clear = true;
        for (const q of R) {
          const p = pts[q];
          if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
          if (side(a, b, p) >= 0 && side(b, c, p) >= 0 && side(c, a, p) >= 0) {
            clear = false;
            break;
          }
        }
        if (!clear) continue;
        tri.push(R[(i + R.length - 1) % R.length], R[i], R[(i + 1) % R.length]);
        R.splice(i, 1);
        cut = true;
        break;
      }
      if (!cut) break;
    }
    if (R.length === 3) tri.push(R[0], R[1], R[2]);
  });
  return { pts, tri };
}
const side = (a: V2, b: V2, p: V2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const cross = (a: V2, b: V2, c: V2, d: V2) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
