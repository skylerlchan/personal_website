import { CREAM, ENG, line, MAT, type Kit, type Packed, type Shadow } from "../engrave";
import { Geo, roundRect } from "../geo";
import type { Gfx, Mesh, Prog } from "../gl";
import { clamp, m4, mix, spline, ss, TAU, v3, type M4, type V2, type V3 } from "../math";
import { World, type Env, type Portal, type View } from "../world";

/** Dog space: x forward, y up, z to its right. One unit is about one body length. */
const L1 = 0.29;
const L2 = 0.3;
const FOOT = 0.033;
const HX = 0.335;
const HZ = 0.222;
const HY = 0.575;
const B = { body: 0, head: 1, neck: 2, thigh: 3, shank: 7, tail: 11, box: 12, road: 13, ear: 14 };
const M = { shell: 0, mech: 1, pale: 2, rubber: 3, line: 4, card: 5 };
/** The lens: how far in front of the head's middle, and its radius. */
const EYE = 0.178;
const EYE_R = 0.079;

function model(g: Gfx): Mesh {
  const o = new Geo();
  const at =
    (x: number, y: number, z: number) =>
    (p: V3): V3 => [p[0] + x, p[1] + y, p[2] + z];
  const xAxis = m4.Y(Math.PI / 2);
  // The hull: a pressed shell, lofted along x through rounded rectangles of [x, half height, half width].
  const hy = HY + 0.032;
  const rows = spline([[-0.5, 0.056, 0.084], [-0.455, 0.083, 0.116], [-0.27, 0.1, 0.134], [0.02, 0.103, 0.138], [0.24, 0.1, 0.134], [0.42, 0.086, 0.116], [0.478, 0.06, 0.088]], 7);
  const ring = (x: number, a: number, b: number) => roundRect(2 * b, 2 * a, Math.min(a, b) * 0.5, 6).map(([z, y]): V3 => [x, hy + y, z]);
  const end = (x: number) => ring(x, 1e-9, 1e-9);
  const first = rows[0];
  const last = rows[rows.length - 1];
  o.loft([end(first[0]), ...rows.map(([x, a, b]) => ring(x, a, b)), end(last[0])], B.body, M.shell, [1, rows.length]);
  // Panel seams, and cooling slots in both flanks.
  for (const x of [-0.255, 0.225]) o.loft([-0.0055, 0.0055].map((d) => ring(x + d, 0.1022, 0.1364)), B.body, M.rubber);
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) o.sq([0.0055, 0.032, 0.006], 8, 4, B.body, M.rubber, at(-0.13 + i * 0.027, hy + 0.012, s * 0.1365), 8, 16);
  // Belly pan and chest plate.
  o.sq([0.27, 0.05, 0.1], 6, 4, B.body, M.mech, (p) => [p[0], HY - 0.058 + p[1], p[2]], 20, 36);
  o.lathe([[0, 0.034], [0.012, 0.034, 1], [0.014, 0.03, 1], [0.014, 0]], m4.mul(m4.T(0.474, hy + 0.004, 0), xAxis), B.body, M.pale, 36);
  for (const s of [-1, 1]) for (const e of [-1, 1]) o.drum(0.088, 0.05, 0.014, m4.T(HX * e, HY, s * 0.145), B.body, M.mech, 44);
  // Legs: one modelled, the other three the same on bones of their own. Even ones are on the near side.
  const leg = o.n;
  {
    const T = B.thigh;
    const K = B.shank;
    o.drum(0.082, 0.03, 0.012, m4.id(), T, M.shell, 44, 0.03);
    o.drum(0.034, 0.036, 0.006, m4.id(), T, M.pale, 32);
    o.link(L1, [[-0.1, 0.07, 0.026], [0.25, 0.066, 0.027], [0.75, 0.042, 0.024], [1.12, 0.042, 0.022]], T, M.shell, 3.4, 30);
    o.drum(0.047, 0.034, 0.008, m4.T(0, -L1, 0), T, M.mech, 36);
    o.drum(0.02, 0.038, 0.004, m4.T(0, -L1, 0), T, M.pale, 24);
    o.link(L2, [[-0.08, 0.036, 0.018], [0.18, 0.034, 0.018], [0.6, 0.021, 0.016], [1, 0.019, 0.016]], K, M.mech, 3, 24, (t) => [0.016 * Math.sin(Math.PI * clamp(t)), 0]);
    o.sq([FOOT, FOOT, FOOT], 2.2, 2.2, K, M.rubber, at(0, -L2, 0), 14, 24);
  }
  o.again(leg, 3);
  // Neck, head, ears, lens.
  o.lathe(Array.from({ length: 23 }, (_, i) => [(i / 22) * 0.22, 0.058 + 0.009 * Math.cos((i / 22) * TAU * 5.5)] as const), m4.id(), B.neck, M.mech, 36);
  o.sq([0.165, 0.112, 0.125], 3.6, 3.6, B.head, M.shell, (p) => [p[0] - 0.02, p[1] * (1 + (0.12 * p[0]) / 0.165), p[2] * (1 + (0.1 * p[0]) / 0.165)], 26, 48);
  o.lathe([[0.1, 0.1, 1], [0.158, 0.1], [0.168, 0.104, 1], [0.196, 0.104, 1], [0.2, 0.1, 1], [0.2, 0.086, 1], [0.17, 0.078, 1], [0.17, 0]], xAxis, B.head, M.pale, 72);
  // Ears: wedges, each on its own joint, so they can twitch.
  for (const e of [0, 1]) {
    o.sq([0.06, 0.08, 0.022], 3, 3, B.ear + e, M.shell, (p) => {
      const k = 1 - 0.8 * clamp((p[1] + 0.045) / 0.125) ** 1.25;
      return [p[0] * k - 0.012 * (1 - k), p[1] + 0.062, p[2] * (0.35 + 0.65 * k)];
    }, 26, 28);
  }
  // Tail.
  const P: V3[] = [];
  for (let i = 0; i <= 20; i++) {
    const a = i / 20;
    P.push([-0.17 * Math.sin(a * 1.5), 0.15 * a * a + 0.17 * a, 0]);
  }
  o.tube(P, (t) => 0.013 - 0.004 * t, B.tail, M.mech, 14);
  o.sq([0.022, 0.022, 0.022], 2, 2, B.tail, M.pale, at(...P[20]), 12, 20);
  // The parcel, with two straps.
  const bx = -0.075;
  const by = HY + 0.03 + 0.092 + 0.108;
  o.sq([0.18, 0.105, 0.15], 16, 16, B.box, M.card, at(bx, by, 0), 26, 48);
  for (const x of [-0.09, 0.09]) o.sq([0.014, 0.109, 0.154], 12, 16, B.box, M.mech, at(bx + x, by, 0), 8, 48);
  return o.mesh(g);
}

/**
 * Bone matrices for one moment. ph is the step (0 to 1), amp how hard he is
 * walking, look how far the head has turned to `cam`, a unit vector.
 */
function pose(t: number, ph: number, amp: number, look: number, cam: V3): M4[] {
  const D = 0.6;
  const A = 0.15 * amp;
  const o: M4[] = [];
  const bob = 0.009 * amp * Math.cos(ph * TAU * 2) - 0.012 * (1 - amp) * (1 - 0.3 * Math.sin(t * 1.7));
  const pit = 0.018 * amp * Math.sin(ph * TAU * 2 + 0.6);
  const rol = 0.02 * amp * Math.sin(ph * TAU);
  const BM = m4.all(m4.T(0, bob, 0), m4.T(0, HY, 0), m4.Z(pit), m4.X(rol), m4.T(0, -HY, 0));
  o[B.body] = BM;
  const bone = (P: V3, Q: V3): M4 => {
    const y = v3.norm(v3.sub(P, Q));
    const z = v3.norm(v3.cross([1, 0, 0], y));
    const zz = z[2] < 0 ? v3.mul(z, -1) : z;
    return m4.basis(v3.cross(y, zz), y, zz, P);
  };
  for (let i = 0; i < 4; i++) {
    const fr = i < 2 ? 1 : -1;
    const sd = i % 2 ? -1 : 1;
    const p = (ph + ((i < 2) === (i % 2 === 0) ? 0 : 0.5) + (i < 2 ? 0 : 0.03) + 1) % 1;
    let fx: number;
    let fy = 0;
    if (p < D) fx = A * (1 - (2 * p) / D);
    else {
      const q = (p - D) / (1 - D);
      fx = -A * Math.cos(q * Math.PI);
      fy = 0.085 * amp * Math.sin(q * Math.PI) ** 1.2;
    }
    const H = m4.pt(BM, [HX * fr, HY, HZ * sd]);
    const F: V3 = [HX * fr + fx - 0.025, FOOT + fy, HZ * sd];
    const v = v3.sub(F, H);
    const d = Math.min(v3.len(v), L1 + L2 - 0.002);
    const dir = v3.norm(v);
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const bk = v3.norm(v3.cross(dir, [0, 0, 1])); // knees point back
    const K = v3.add(H, v3.add(v3.mul(dir, a), v3.mul(bk, bk[0] < 0 ? h : -h)));
    o[B.thigh + i] = bone(H, K);
    o[B.shank + i] = bone(K, F);
  }
  const glance = 0.1 * Math.sin(t * 0.7) + 0.05 * Math.sin(t * 1.9);
  const fw = v3.norm([1, 0.02 + 0.03 * Math.sin(t * 1.3), 0.25 + glance]);
  const X = v3.norm(v3.mix(fw, cam, look));
  const HP = v3.add(m4.pt(BM, [0.47, 0.845, 0]), [0, -0.6 * bob, 0]);
  const tilt = 0.1 * Math.sin(t * 0.9) * (1 - look) + 0.32 * look * (1 - look);
  const Z = v3.norm(v3.cross(X, [0, 1, tilt]));
  o[B.head] = m4.basis(X, v3.cross(Z, X), Z, HP);
  const N0 = m4.pt(BM, [0.385, 0.655, 0]);
  const N1 = m4.pt(o[B.head], [-0.05, -0.04, 0]);
  const nz = v3.norm(v3.sub(N1, N0));
  const nx = v3.norm(v3.cross([0, 0, 1], nz));
  o[B.neck] = m4.basis(nx, v3.cross(nz, nx), v3.mul(nz, v3.len(v3.sub(N1, N0)) / 0.22), N0);
  o[B.tail] = m4.all(BM, m4.T(-0.455, 0.625, 0), m4.X(0.55 * Math.sin(t * (5 + 4 * look)) * (0.45 + 0.55 * look)), m4.Z(-0.12 + 0.06 * Math.sin(t * 2.1)));
  o[B.box] = m4.all(BM, m4.T(0, 0.003 * amp * Math.cos(ph * TAU * 2 - 1.2), 0));
  o[B.road] = m4.id();
  // A flick of one ear now and then, both pricked when he looks at you.
  for (const e of [0, 1]) {
    const s = e ? -1 : 1;
    const f = ((t * 0.31 + e * 0.37) % 1) * 9;
    const flick = f < 1 ? Math.sin(f * TAU * 2) * (1 - f) * 0.3 : 0;
    o[B.ear + e] = m4.all(o[B.head], m4.T(-0.075, 0.088, s * 0.082), m4.X(s * (0.3 - 0.14 * look)), m4.Z(0.3 - 0.22 * look + flick), m4.Y(s * 0.95));
  }
  return o;
}

/** A robot dog walks a road that is the line, with a parcel on its back. Its lens is the way on. */
export class Dog extends World {
  readonly id = "exahuman";
  private body: Mesh;
  private road: Mesh | null = null;
  private glint: Prog;
  private mats!: Packed;
  private key: V3 = v3.norm([-0.42, 0.86, 0.55]);
  private ph = 0;
  private gone = 0;
  private bones = new Float32Array(16 * 16);
  private head: M4 = m4.id();

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.body = model(g);
    this.pan = [0.04, 0.66];
    this.glint = g.program(
      `layout(location=0) in vec2 aP;uniform mat4 uM;out vec2 vP;void main(){vP=aP;gl_Position=uM*vec4(aP,0.,1.);}`,
      ENG +
        `in vec2 vP;uniform vec3 uCol;uniform float uA,uP;out vec4 o;
void main(){float r=length(vP),a=atan(vP.y,vP.x),w=fwidth(r);float d=max(abs(r-.70)-.085,(abs(a-2.35)-.36)*r);float e=length(vP-vec2(.44,-.5))-.055;d=min(d,e);o=vec4(uCol,clamp(.5-d/w,0.,1.)*eng(r*8.,w*8.,uA,uP));}`,
    );
  }

  layout(env: Env) {
    const { W, H, phone, words } = env;
    const focus: V3 = [0.62, 0.86, 0.06];
    let at: V2;
    let px: number;
    let loop: number[];
    if (phone) {
      const y = Math.min(H * 0.25, words.y0 * 0.37);
      at = [W * 0.755, y];
      px = Math.min(W * 0.78, (words.y0 - 12 - y) / 0.97);
      loop = [0.62, 0.41, 0.3, 0.29];
    } else {
      at = [W * 0.79, H * 0.33];
      px = H * 0.66;
      loop = [0.43, 0.39, 0.3, 0.29];
    }
    this.hole = EYE_R;
    this.mats = this.k.pack([MAT.shell, MAT.mech, MAT.pale, MAT.rubber, line(this.lineIn), { ...MAT.pale, light: CREAM }]);
    const stand = () => {
      this.rest(env, { focus, at, px, yaw: -0.5, pitch: 0.13 });
      const mid = m4.pt(this.St, [0.07, 0.5, 0]);
      this.axis = [mid[0], mid[1]];
      this.e = this.dt * 0.24;
      return this.pave(focus, px, loop);
    };
    const road = stand();
    // On a wide screen his road loops up beside the words. In a small window he steps aside, or back.
    const [to, size] = phone ? [at, px] : this.aside(env, road, at, px);
    if (to !== at || size !== px) {
      [at, px] = [to, size];
      stand();
    }
  }

  /**
   * The road. The last stroke of his name comes in through the dot, comes
   * down beside us and runs under the dog's feet. Behind him it winds back as
   * a logarithmic spiral around the point we are falling to: his eye.
   */
  private pave(focus: V3, px: number, loop: number[]) {
    const { f, dt: d } = this;
    const eye = m4.pt(this.St, focus);
    const w: V3 = [this.axis[0], this.axis[1], this.X[2] + this.e];
    const q = (p: V3) => m4.pt(this.Si, p);
    // Seen from where we rest: angle, log radius and log depth of a road point about the eye.
    const pol = (x: number): V3 => {
      const p = m4.pt(this.St, [x, 0, 0]);
      const D = eye[2] + d - p[2];
      const u = ((p[0] - eye[0]) * f) / D;
      const v = ((p[1] - eye[1]) * f) / D;
      return [(Math.atan2(v, u) + TAU) % TAU, Math.log(Math.hypot(u, v)), Math.log(D)];
    };
    const p0 = pol(-0.72);
    const p1 = pol(-0.8);
    const sl = [1, 2].map((i) => (p1[i] - p0[i]) / (p1[0] - p0[0]));
    const top = Math.PI / 2;
    const her = (t: number, a: number, b: number, ma: number, mb: number) => {
      const u = t * t;
      const v = u * t;
      return a * (2 * v - 3 * u + 1) + ma * (v - 2 * u + t) + b * (3 * u - 2 * v) + mb * (v - u);
    };
    // Over the top, down in front, and out of sight behind his body: radius and depth at quarter turns.
    const kr = loop.map((x) => Math.log(x * px));
    const dp = [1.78, 2.25, 2.85, 3.5].map((x) => Math.log(d * x));
    const sp = top - p0[0];
    const cr = (k: number[], t: number) => {
      const i = Math.min(2, Math.floor(t));
      const m = (j: number) => (j <= 0 ? k[1] - k[0] : j >= 3 ? k[3] - k[2] : (k[j + 1] - k[j - 1]) / 2);
      return her(t - i, k[i], k[i + 1], m(i), m(i + 1));
    };
    const n1 = 10;
    const n2 = 17;
    const back: V3[] = [];
    for (let i = 1; i <= n1 + n2; i++) {
      const t = i / n1;
      const w2 = ((i - n1) / n2) * 2.55;
      const a = i <= n1 ? mix(p0[0], top, t) : top - (w2 * Math.PI) / 2;
      const g = (k: number[], j: number) => (i <= n1 ? her(t, p0[j], k[0], sl[j - 1] * sp, (-(k[1] - k[0]) / (Math.PI / 2)) * sp) : cr(k, w2));
      const D = Math.exp(g(dp, 2));
      const R = (Math.exp(g(kr, 1)) * D) / f;
      back.unshift(q([eye[0] + R * Math.cos(a), eye[1] + R * Math.sin(a), eye[2] + d - D]));
    }
    const rim = this.entry();
    const K: V3[] = [...back, [-0.72, 0, 0], [-0.3, 0, 0], [0.2, 0, 0], [0.7, 0, 0], [1.25, 0.02, 0.02]];
    const N = 8;
    const i0 = (K.length - 3) * N;
    K.push(q([w[0] + 1.32, w[1] - 0.1, w[2] * 0.34]), q([w[0] + 1.05, w[1] + 0.62, w[2] * 0.62]), q([w[0] + 0.5, w[1] + 0.72, w[2] * 0.86]), v3.add(this.entry(1.06).p, v3.mul(rim.dir, 0.42 * this.win)), rim.p);
    const n = K.length - 1;
    const tb = (n - 4) / n;
    this.g.free(this.road);
    const o = new Geo().band(spline(K, N), (t) => mix(0.27, rim.w, ss(tb, 0.99, t)), (t) => mix(0.012, rim.w * 0.5, ss(tb + 0.02, 0.99, t)), [0, 1, 0], i0, B.road, M.line, 24);
    this.road = o.mesh(this.g);
    return o.v;
  }

  update(t: number, dt: number) {
    const look = mix(0.62 + 0.1 * Math.sin(t * 0.55), 1, ss(0, 0.3, this.leave));
    const amp = 1 - ss(0.02, 0.3, this.leave);
    this.ph = (this.ph + dt * 1.02 * amp) % 1;
    this.gone += dt * 1.02 * amp * amp * 0.5;
    const b = pose(t, this.ph, amp, look, m4.dir(this.Si, [0, 0, 1]));
    b.forEach((m, i) => this.bones.set(m, i * 16));
    this.head = m4.mul(this.St, b[B.head]);
  }
  shade(s: Shadow) {
    const { gl } = this.g;
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    this.k.shade(s, [{ m: this.body, bones: this.bones }], this.key, [0, 0.45, 0], 0.98);
    gl.disable(gl.CULL_FACE);
  }
  private lens(dx: number) {
    return m4.all(this.head, m4.T(EYE + dx, 0, 0), m4.Y(Math.PI / 2), m4.S(EYE_R));
  }
  portal(): Portal {
    const m = this.lens(0);
    return { p: [m[12], m[13], m[14]], r: EYE_R, M: m };
  }
  draw(v: View) {
    const o = { ...this.scene(v), bones: this.bones, key: this.key, mats: this.mats, pitch: this.g.pitch(3.4), shadow: v.shadow, flow: this.gone, ao: 0.55 };
    const { gl } = this.g;
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    // What is in front first: what it hides is then never shaded.
    this.k.solid(this.body, o);
    // The road is so tight in its bends that it folds over: there we see its other side.
    gl.disable(gl.CULL_FACE);
    this.k.solid(this.road!, { ...o, ao: 0 });
  }
  over(v: View) {
    const a = 1 - ss(0.08, 0.24, this.leave); // gone before it could cover the world inside
    if (a < 0.01) return;
    this.g.use(this.glint, { uM: m4.mul(v.vp, this.lens(0.005)), uCol: CREAM, uA: a * 1.02, uP: this.g.pitch(3.4) });
    this.g.draw(this.g.quad);
  }
}
