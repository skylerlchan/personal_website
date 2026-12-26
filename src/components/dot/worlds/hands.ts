import { line, MAT, type Kit, type Packed, type Shadow } from "../engrave";
import { Geo } from "../geo";
import type { Gfx, Mesh } from "../gl";
import { clamp, m4, mix, ss, TAU, v3, type M4, type V2, type V3 } from "../math";
import { World, type Env, type Portal, type View } from "../world";

/**
 * Hand space: the wrist at the origin, fingers along x, the back of the hand
 * up, the thumb toward us. One unit is a hand's length. Both hands have the
 * same bones and joints, which is the whole idea of the thing: what the one
 * does the other does.
 */
type Digit = { at: V3; seg: V3; r: V3; /** Where its knuckles point. */ out: V3; /** Where it touches the ball: a direction from the middle. */ on: V3; /** How it moves when it lets go. */ off: V3 };
/** The ball as the hand holds it. */
const C: V3 = [0.635, -0.285, 0.05];
const R = 0.15;
const EYE = 0.1;
const EYE_Z = 0.113;
const D: Digit[] = [
  { at: [0.5, 0, 0.14], seg: [0.215, 0.135, 0.09], r: [0.046, 0.041, 0.036], out: [0, 1, 0.1], on: [0.72, 0.66, 0.2], off: [0.07, 0.13, 0.01] },
  { at: [0.525, 0.012, 0.046], seg: [0.235, 0.15, 0.095], r: [0.047, 0.042, 0.037], out: [0, 1, 0], on: [0.86, 0.42, -0.28], off: [0.08, 0.14, 0] },
  { at: [0.505, 0.004, -0.048], seg: [0.215, 0.14, 0.092], r: [0.044, 0.04, 0.035], out: [0, 1, 0], on: [0.8, 0.12, -0.72], off: [0.09, 0.15, 0] },
  { at: [0.465, -0.012, -0.135], seg: [0.17, 0.11, 0.08], r: [0.039, 0.035, 0.031], out: [0, 1, -0.1], on: [1.15, 1.05, -1.1], off: [0.06, 0.1, -0.02] },
  { at: [0.15, -0.045, 0.125], seg: [0.24, 0.19, 0.135], r: [0.058, 0.049, 0.042], out: [-0.62, -0.7, 0.3], on: [-0.52, -0.82, 0.2], off: [-0.03, -0.12, 0.03] },
];
const part = (d: number, s: number) => 1 + d * 3 + s;
const M = { pale: 0, mech: 1, shell: 2, rubber: 3, line: 4 };
const X = m4.Y(Math.PI / 2);

/** What both forearms have in common: they reach out of the picture. */
const ARM = 2.6;

/** A hand in a glove, with the exoskeleton on its back. */
function* glove(g: Gfx) {
  const o = new Geo();
  // Palm, the ball of the thumb, wrist and arm.
  o.sq([0.285, 0.066, 0.192], 4.2, 2.7, 0, M.pale, (p) => {
    const k = clamp((p[0] + 0.285) / 0.57);
    return [p[0] + 0.262, p[1] * mix(1.05, 0.86, k) - 0.004 - 0.02 * Math.sin(Math.PI * k), p[2] * mix(0.66, 1, ss(0, 0.55, k))];
  }, 26, 44);
  yield;
  o.sq([0.16, 0.062, 0.075], 2.2, 2.2, 0, M.pale, (p) => m4.pt(m4.all(m4.T(0.185, -0.04, 0.095), m4.Y(-0.45), m4.Z(-0.35)), p), 18, 28);
  const arm: V3[] = Array.from({ length: 24 }, (_, i) => [0.06 - (i / 23) * ARM, -0.004, 0]);
  o.tube(arm, (t) => mix(0.088, 0.17, ss(0, 0.5, t)), 0, M.pale, 36);
  yield;
  // Fingers: smooth where they bend, so the glove looks like one piece.
  for (const [d, { seg, r }] of D.entries()) {
    for (let s = 0; s < 3; s++) {
      const next = s < 2 ? r[s + 1] : r[s] * 0.86;
      o.tube(Array.from({ length: 7 }, (_, i): V3 => [(seg[s] * i) / 6, 0, 0]), (t) => mix(r[s], next, t) * (1 - 0.07 * Math.sin(Math.PI * t)), part(d, s), M.pale, 22);
    }
    yield;
  }
  // The skeleton outside: a hinge over every joint, a bar over every bone, a ring round every fingertip.
  for (const [d, { seg, r }] of D.entries()) {
    if (d === 2 || d === 3) continue; // two fingers and the thumb do the holding
    for (let s = 0; s < 3; s++) {
      const y = r[s] + 0.022;
      const p = part(d, s);
      o.drum(0.027, 0.024, 0.005, m4.T(0, y, 0), p, M.mech, 26);
      o.drum(0.011, 0.028, 0.003, m4.T(0, y, 0), p, M.pale, 16);
      o.sq([seg[s] * 0.5 - 0.014, 0.0125, 0.017], 10, 5, p, M.mech, (q) => [q[0] + seg[s] / 2, q[1] + mix(y, (s < 2 ? r[s + 1] : r[s]) + 0.022, q[0] / seg[s] + 0.5), q[2]], 8, 16);
    }
    const e = part(d, 2);
    const q = r[2] * 1.12;
    o.lathe([[-0.013, q - 0.006, 1], [-0.013, q + 0.006, 1], [0.013, q + 0.006, 1], [0.013, q - 0.006, 1]], m4.mul(m4.T(seg[2] * 0.72, 0, 0), X), e, M.mech, 28);
    yield;
  }
  // Plate on the back of the hand, cuffs on the arm, and the rods between them.
  o.sq([0.15, 0.02, 0.125], 8, 6, 0, M.mech, (p) => [p[0] + 0.29, p[1] + 0.084, p[2] * mix(0.75, 1.1, p[0] / 0.3 + 0.5)], 14, 32);
  o.drum(0.045, 0.018, 0.006, m4.mul(m4.T(0.27, 0.106, 0), m4.X(Math.PI / 2)), 0, M.pale, 30);
  for (const [x, a] of [[-0.3, 0.122], [-0.98, 0.158]] as const) o.lathe([[-0.055, a - 0.02, 1], [-0.055, a + 0.012, 1], [-0.045, a + 0.022, 1], [0.045, a + 0.022, 1], [0.055, a + 0.012, 1], [0.055, a - 0.02, 1]], m4.mul(m4.T(x, 0, 0), X), 0, M.mech, 44);
  for (const z of [-0.055, 0.055]) o.tube([[0.18, 0.1, z], [-0.05, 0.132, z], [-0.3, 0.138, z], [-0.98, 0.17, z]], () => 0.0135, 0, M.mech, 12);
  yield;
  return o.mesh(g);
}

/** The robot's: the same hand, as a machine. */
function* robot(g: Gfx) {
  const o = new Geo();
  o.sq([0.215, 0.068, 0.185], 9, 6, 0, M.shell, (p) => [p[0] + 0.285, p[1] - 0.006, p[2] * mix(0.8, 1, ss(-0.2, 0.1, p[0]))], 22, 44);
  o.sq([0.12, 0.016, 0.1], 10, 8, 0, M.pale, (p) => [p[0] + 0.29, p[1] + 0.066, p[2]], 10, 28);
  yield;
  o.sq([0.1, 0.05, 0.06], 5, 4, 0, M.mech, (p) => m4.pt(m4.all(m4.T(0.17, -0.04, 0.115), m4.Y(-0.45), m4.Z(-0.35)), p), 14, 24);
  // Wrist: a hinge between two cheeks, then a turned arm.
  o.drum(0.078, 0.1, 0.012, m4.T(0.02, -0.004, 0), 0, M.mech, 44);
  o.drum(0.036, 0.108, 0.006, m4.T(0.02, -0.004, 0), 0, M.pale, 32);
  const a = (z: number, r: number, c = 0) => [-z, r, c] as const;
  o.lathe([a(0.06, 0), a(0.06, 0.08, 1), a(0.1, 0.1, 1), a(0.2, 0.104, 1), a(0.21, 0.088, 1), a(0.245, 0.088, 1), a(0.255, 0.118, 1), a(0.62, 0.142, 1), a(0.635, 0.12, 1), a(0.68, 0.12, 1), a(0.695, 0.148, 1), a(1.3, 0.166, 1), a(1.32, 0.14, 1), a(1.37, 0.14, 1), a(1.39, 0.17, 1), a(ARM, 0.18), a(ARM, 0)], m4.mul(m4.T(0, -0.004, 0), X), 0, M.shell, 52);
  yield;
  for (const [d, { at, seg, r }] of D.entries()) {
    if (d < 4) o.drum(r[0] * 1.12, r[0] * 0.92, 0.006, m4.T(...at), 0, M.mech, 30);
    for (let s = 0; s < 3; s++) {
      const p = part(d, s);
      const w = r[s];
      if (s) {
        o.drum(w * 1.08, w * 0.98, 0.005, m4.id(), p, M.mech, 28);
        o.drum(w * 0.48, w * 1.06, 0.003, m4.id(), p, M.pale, 20);
      }
      const x0 = w * 0.62;
      const x1 = s < 2 ? seg[s] - r[s + 1] * 0.75 : seg[s] * 0.55;
      o.sq([(x1 - x0) / 2 + 0.012, w * 0.86, w * 0.9], 9, 4.5, p, M.shell, (q) => [q[0] + (x0 + x1) / 2, q[1], q[2]], 12, 26);
      // A soft fingertip: this is where it feels.
      if (s === 2) o.sq([seg[2] * 0.36, w * 0.98, w * 0.98], 2.3, 2.4, p, M.pale, (q) => [q[0] + seg[2] * 0.72, q[1], q[2]], 16, 26);
      yield;
    }
  }
  return o.mesh(g);
}

/** The ball it holds: an eye, and the way on. */
function ball(g: Gfx) {
  const o = new Geo();
  const a0 = Math.asin(0.116 / R);
  const prof = Array.from({ length: 27 }, (_, i) => {
    const a = mix(Math.PI, a0, i / 26);
    return [R * Math.cos(a), R * Math.sin(a), i === 26 ? 1 : 0] as const;
  });
  o.lathe(prof, m4.id(), 0, M.pale, 64);
  // The lip stays under the line, which comes in over it.
  o.lathe([[0.085, 0.117], [EYE_Z - 0.003, 0.117, 1], [EYE_Z + 0.001, 0.112, 1], [EYE_Z + 0.001, EYE + 0.004, 1], [EYE_Z, EYE, 1], [0.04, EYE]], m4.id(), 0, M.rubber, 72);
  return o.mesh(g);
}

/** A digit's three bones, so that its tip is at T: bent as fingers bend, the last joint going along with the middle one. */
function reach({ at, seg: [a, b, c], out }: Digit, T: V3): M4[] {
  const v = v3.sub(T, at);
  const len = Math.min(v3.len(v), (a + b + c) * 0.995);
  const tip = (p: number): V2 => [a + b * Math.cos(p) + c * Math.cos(p * 1.6), -b * Math.sin(p) - c * Math.sin(p * 1.6)];
  let lo = 0;
  let hi = 1.9;
  for (let i = 0; i < 16; i++) {
    const p = (lo + hi) / 2;
    if (Math.hypot(...tip(p)) > len) lo = p;
    else hi = p;
  }
  const E = tip(lo);
  const x = v3.norm(v);
  const z = v3.norm(v3.cross(x, out));
  const y = v3.cross(z, x);
  const o: M4[] = [];
  let P = at;
  let q = -Math.atan2(E[1], E[0]);
  [a, b, c].forEach((l, i) => {
    q -= i === 0 ? 0 : i === 1 ? lo : lo * 0.6;
    const X = v3.add(v3.mul(x, Math.cos(q)), v3.mul(y, Math.sin(q)));
    o.push(m4.basis(X, v3.cross(z, X), z, P));
    P = v3.add(P, v3.mul(X, l));
  });
  return o;
}

/** How far each digit is off the ball at a moment: they drum on it, one after the other, then rest. */
function lift(t: number, d: number) {
  const u = (((t / 4.4) % 1) + 1) % 1;
  if (d === 4) return 0;
  const k = (u * 4.4 - 0.35 - (3 - d) * 0.17) / 0.5;
  const again = (u * 4.4 - 1.75 - (d === 0 ? 0 : 9)) / 0.42;
  const up = (x: number) => (x > 0 && x < 1 ? Math.sin(Math.PI * x ** 0.8) ** 1.4 : 0);
  return 0.62 * up(k) + 0.8 * up(again);
}

/** A hand in a glove closes on nothing, and a robot's hand, a moment later, holds the ball. The line ties the one to the other, and the ball is the way on. */
export class Hands extends World {
  detail: World["detail"] = [[0.03, 0.12, 0], 0.36];
  private mine!: Mesh;
  private its!: Mesh;
  private ball!: Mesh;
  private line: Mesh | null = null;
  private mats!: Packed;
  private key: V3 = v3.norm([-0.45, 0.8, 0.62]);
  private bones = [new Float32Array(16 * 16), new Float32Array(16 * 16)];
  private face = new Float32Array(16);
  private go = 0;
  /** From the ball to where the other hand would have one, and how both arms lean. */
  private gap: V2 = [0.62, 0.28];
  private lean = 0.2;

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.pan = [0.04, 0.8];
  }

  *layout(env: Env) {
    this.mine ??= yield* glove(this.g);
    this.its ??= yield* robot(this.g);
    yield;
    this.ball ??= ball(this.g);
    yield;
    const { W, H, phone, free } = env;
    const h = free.y1 - free.y0;
    let at: V2;
    let px: number;
    if (phone) {
      px = Math.min(W * 0.64, h * 0.74);
      this.gap = [Math.min(0.66, (W * 0.37) / px), 0.3];
      at = [W * 0.5 + (this.gap[0] * px) / 2 + W * 0.005, free.y0 + h * 0.54];
      this.lean = 0.22;
    } else {
      px = H * 0.5;
      this.gap = [0.74, 0.16];
      at = [Math.max(W * 0.66, W * 0.5 + px * 0.3), Math.min(H * 0.42, env.words.y0 - px * 0.4)];
      this.lean = 0.16;
    }
    this.rest(env, { focus: [0, 0, 0], at, px, yaw: 0, pitch: 0.12, f: phone ? 900 : 1300 });
    this.hole = EYE;
    if (!phone) this.centre([0, 0, 0], 0.34, 0.12);
    this.mats = this.k.pack([MAT.pale, MAT.mech, { ...MAT.shell, from: 0.28, full: 1.12 }, MAT.rubber, line(this.lineIn, this.lineOut)]);
    this.face.set(m4.mul(this.Si, m4.id()));
    // The line comes in over us, goes once round the arm in the glove like a bracelet, over both hands, and down to the ball.
    const [gx, gy] = this.gap;
    const c = Math.cos(this.lean);
    const s = Math.sin(this.lean);
    /** A point about the gloved arm: so far along it, and at an angle round it. */
    const arm = (x: number, a: number, r: number): V3 => {
      const u = x - C[0];
      const v = r * Math.cos(a) - C[1];
      return [-gx + u * c - v * s, -gy + u * s + v * c, r * Math.sin(a) - C[2]];
    };
    const knots: { p: V3; w: number; up: V3 }[] = [];
    const turn = (x: number, a: number, r = 0.25, w = 0.062) => {
      const p = arm(x, a, r);
      const m = arm(x, a, 0);
      knots.push({ p, w, up: v3.norm(v3.sub(p, m)) });
    };
    turn(-0.42, -2.5, 0.42, 0.075);
    turn(-0.33, -1.5, 0.27, 0.066);
    for (const [x, a] of [[-0.27, -0.55], [-0.21, 0.4], [-0.15, 1.35], [-0.1, 2.3], [-0.05, 3.25], [0, 4.2]]) turn(x, a);
    turn(0.1, 5.2, 0.33, 0.058);
    // Between the hands it falls, and meets the ball from the side the robot's fingers leave free.
    const mid = -(gx * 0.5 + 0.03);
    knots.push(
      { p: [-gx * 0.92, 0.27, -0.1], w: 0.056, up: [-0.4, 0.65, 0.65] },
      { p: [mid - 0.1, 0.47, 0.06], w: 0.052, up: [-0.1, 0.45, 0.9] },
      { p: [mid + 0.06, 0.4, 0.2], w: 0.046, up: [0.5, 0.35, 0.8] },
      { p: [mid + 0.03, 0.14, 0.26], w: 0.036, up: [0.45, 0.1, 0.9] },
      { p: [mid + 0.03, -0.08, 0.24], w: 0.025, up: [0.1, 0.35, 0.93] },
    );
    yield;
    const o = new Geo();
    this.lay(o, knots, 0, M.line, { smooth: 14, steps: 14, thick: 0.045 });
    yield;
    this.g.free(this.line);
    this.line = o.mesh(this.g);
  }

  update(t: number, dt: number) {
    this.go -= dt * 0.1;
    const inn = 1 - ss(0.5, 0.96, this.arrive);
    const open = Math.max(1 - ss(0.72, 1, this.arrive), ss(0.02, 0.24, this.leave));
    // From afar their fingers show at the edge of the window, on either side of the ball.
    const back = 0.5 * inn * inn + 0.7 * ss(0.06, 0.5, this.leave);
    const [gx, gy] = this.gap;
    for (let h = 0; h < 2; h++) {
      const at = t - h * 0.09; // the robot follows
      const roll = 0.3 + 0.03 * Math.sin((at * TAU) / 5.3);
      const pose = m4.all(m4.Z(this.lean), m4.T(-back, 0, 0), m4.X(h ? 0.26 : roll), m4.T(-C[0], -C[1], -C[2]));
      const H = h ? m4.mul(m4.S(-1, 1, 1), m4.mul(m4.Z(-2 * this.lean), pose)) : m4.mul(m4.T(-gx, -gy, 0), pose);
      const B = this.bones[h];
      B.set(H, 0);
      D.forEach((d, i) => {
        const n = v3.norm(d.on);
        const free = i === 3;
        const touch = v3.add(C, v3.mul(free ? d.on : n, free ? 0.135 : R + d.r[2] * 0.93));
        const k = Math.max(lift(at, i), 1.25 * open);
        reach(d, v3.add(touch, v3.mul(d.off, k))).forEach((m, j) => B.set(m4.mul(H, m), part(i, j) * 16));
      });
    }
  }
  shade(s: Shadow) {
    const [gx, gy] = this.gap;
    this.k.shade(s, [{ m: this.mine, bones: this.bones[0] }, { m: this.its, bones: this.bones[1] }, { m: this.ball, bones: this.face }, { m: this.line!, bones: this.k.ids }], this.key, [-gx / 2, -gy / 2, 0], 1.25);
  }
  portal(): Portal {
    const p = m4.pt(this.St, [0, 0, 0]);
    return { p: [p[0], p[1], p[2] + EYE_Z], r: EYE };
  }
  draw(v: View) {
    const o = { ...this.scene(v), key: this.key, mats: this.mats, pitch: this.g.pitch(3.4), shadow: v.shadow, flow: this.go };
    const { gl } = this.g;
    const gap = 1.4 * this.g.dpr;
    gl.enable(gl.CULL_FACE);
    // The robot's hand is the other one's mirror image, so its faces run the other way round.
    gl.cullFace(gl.BACK);
    this.k.solid(this.its, { ...o, bones: this.bones[1] });
    gl.cullFace(gl.FRONT);
    this.k.solid(this.ball, { ...o, bones: this.face });
    this.k.solid(this.mine, { ...o, bones: this.bones[0] });
    gl.disable(gl.CULL_FACE);
    this.k.halo(this.line!, { ...o, bones: this.k.ids }, gap, this.bg);
    this.k.solid(this.line!, { ...o, bones: this.k.ids });
  }
}
