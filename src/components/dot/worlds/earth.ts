import { CREAM, ENG, flat, INK, line, type Kit, type Packed, type Shadow } from "../engrave";
import { LAYOUT } from "../geo";
import type { Gfx, Mesh, Prog } from "../gl";
import { clamp, m4, mix, relax, rng, spline, ss, TAU, v3, type RGB, type V2, type V3 } from "../math";
import { RIM, World, type Cam, type Env, type Knot, type Portal, type Rect, type View } from "../world";
import { LAND } from "./data";

const RAD = Math.PI / 180;
/** The globe has radius 1 and sits at the origin. We rest this far from it, on every screen; from so close a ball looks a little larger than it is. */
const FAR = 4.65;
const BIG = 1 / Math.sqrt(1 - 1 / FAR ** 2);
const SUN: V3 = v3.norm([-0.47, 0.56, 0.68]);
/**
 * The middle of the storm: in the empty Pacific, so nothing famous is covered. We rest straight in front of it, so its
 * eye is a true circle all the way down and the next world shows in the middle of it.
 */
const STORM: V2 = [-0.49, 0];
/** The eye is a well: radius at the cloud tops and at its foot, and how high both are. */
const LIP = 0.158;
const HOLE = 0.13;
const ROOF = Math.sqrt(1 - STORM[0] ** 2 - STORM[1] ** 2);
const DEEP = ROOF - 0.7;
const SLOPE = (LIP - HOLE) / (ROOF - DEEP);
/** How fast the spiral winds in. The storm's arms and the ribbon follow the same one. */
const WIND = 0.36;
/** How high over the middle of the globe the ribbon passes. */
const RISE = 1.14;

/** The point at depth d along the ray (x, y, -1) from where we rest. */
const along = ([x, y]: V2, d: number): V3 => [STORM[0] + x * d, STORM[1] + y * d, FAR - d];
/** The depth at which such a ray meets a ball of this radius about the globe's middle. */
const meet = ([x, y]: V2, radius: number) => {
  const a = x * x + y * y + 1;
  const b = FAR - STORM[0] * x - STORM[1] * y;
  return (b - Math.sqrt(Math.max(b * b - a * (FAR * FAR + 1 - ROOF * ROOF - radius * radius), 0))) / a;
};

/** The Earth, and high above it the line: a ribbon that takes the edge off the sunlight. It winds in on a hurricane, and the eye of the storm is the way on. */
export class Earth extends World {
  readonly id = "hmei";
  private globeP: Prog;
  private rainP: Prog;
  private land: WebGLTexture;
  private noise: WebGLTexture;
  private drops: Mesh;
  private ribbon: Ribbon | null = null;
  private mats!: Packed;
  /** Scene to globe directions. */
  private G: number[] = [];
  private t = 0;
  /** How far the storm has stirred the sea, in radians at its edge. */
  private stir = 0;
  private flow = 0;
  private wet = false;

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.globeP = g.program(QUAD, GLOBE);
    this.rainP = g.program(RAIN, DROP);
    this.land = landMap(g);
    this.noise = noiseMap(g);
    this.drops = rainfall(g, 130);
  }

  layout(env: Env) {
    const [cx, cy, r] = fit(env);
    const R = r / BIG;
    const off = r * BIG; // seen from the side, its outline sits a little farther over than its middle
    this.rest(env, { focus: [...STORM, 0], at: [cx + STORM[0] * off, cy - STORM[1] * off], px: R, f: FAR * R });
    this.axis = [0, 0.08]; // seen from the world before, the globe hangs in the middle of the window
    this.e = this.dt * 0.12;
    this.hole = HOLE;

    const outside = { ...line(this.lineIn), hi: 0.82, pitch: 1, cast: 0 }; // its lines are never thinner than a pixel, or they would break into dots
    const inside = { light: this.lineOut, lo: 0.36, hi: 0.92 };
    this.mats = this.k.pack([
      { ...outside, from: 0, full: 0.95, under: inside },
      { ...flat(this.lineOut), under: { light: this.lineIn, lo: 1, hi: 1 } }, // each face is hemmed with the other's ink
      { ...outside, from: -1, full: 0.4, under: { ...inside, lo: 0.55 } }, // on the way in and down the well it brings its own light
    ]);
    const path = spline(
      this.coil((RISE - STORM[1] * BIG) * BIG).map((k) => [...k.p, ...v3.norm(k.up), Math.log(k.w), k.free ?? 0, k.lit ?? 0]),
      12,
    );
    this.ribbon?.free();
    this.ribbon = new Ribbon(this.g, relax(even(path, 370), 6), this.X[2] + this.e);
  }

  /**
   * The ribbon's way: in over our right shoulder, then one exact logarithmic
   * spiral on the screen about the eye of the storm, from the edge of the
   * picture round the globe and in, then over the lip and down the well. `up`
   * is how far above the eye it passes, in radii of the globe.
   */
  private coil(up: number): Place[] {
    const top = Math.atan(1 / WIND); // the angle at which it is highest
    const size = up / FAR / Math.sin(top);
    const curl = (a: number) => Math.exp(-WIND * (a - top));
    // It opens out where it leaves the picture: on a wide screen soon enough to be gone at the height of the eye, above the button.
    const open = Math.max(0, Math.log((this.g.W - this.c[0]) / this.f / size / curl(0))) / 0.75 ** 3;
    const ray = (a: number): V2 => {
      const r = size * curl(a) * Math.exp(open * Math.max(0, 0.75 - a) ** 3 + 7 * Math.max(0, -a) ** 3);
      return [r * Math.cos(a), r * Math.sin(a)];
    };
    // Start where it has left the picture on the right, also while we are still arriving and see more.
    const edge = Math.max(0.49, (this.g.W + 70 - this.c[0]) / this.f);
    const step = 8 * RAD;
    let a = top;
    while (ray(a)[0] < edge && a > -1) a -= step / 4;
    const first = a;
    // Its depth is ours to choose: near us at the edge, high over the sunny side, down to the cloud tops at the storm.
    const depth = (a: number) => {
      const high = FAR - 1.12 - 1.5 * clamp((top - a) / (top - first)) ** 1.8 + 0.2 * ss(110 * RAD, 210 * RAD, a);
      const low = meet(ray(a), 1.014 + 0.2 * (1 - ss(190 * RAD, 320 * RAD, a)));
      return high * (low / high) ** ss(185 * RAD, 275 * RAD, a);
    };
    const K: Place[] = [];
    for (; size * curl(a) > (1.12 * LIP) / (FAR - ROOF); a += step) {
      const d = depth(a);
      const p = along(ray(a), d);
      const out = v3.norm(v3.add(v3.add(v3.norm(p), v3.mul(v3.norm(v3.sub(this.X, p)), 0.45)), v3.mul(SUN, 0.5))); // away from the globe, tipped toward the sun and a little toward us
      const dir: V3 = [-Math.sin(a) - WIND * Math.cos(a), Math.cos(a) - WIND * Math.sin(a), 0];
      const side = v3.norm(v3.cross(dir, out));
      // The outside is up while it is the veil. Then it turns over, and lies on the storm with its inside up.
      const turn = Math.PI * ss(138 * RAD, 178 * RAD, a);
      K.push({
        p,
        up: v3.add(v3.mul(out, Math.cos(turn)), v3.mul(side, Math.sin(turn))),
        w: (0.082 / FAR) * curl(a) ** 0.62 * d,
        free: ss(top - 1.5, top - 0.5, a) * (1 - ss(120 * RAD, 175 * RAD, a)),
      });
    }
    return [...this.shoulder(K[0], v3.sub(K[1].p, K[0].p)), ...K, ...this.slide(K[K.length - 1], a - step)];
  }

  /** From just outside the window behind us, straight in at its rim, to the start of the spiral: one Bezier curve. */
  private shoulder(to: Place, dir: V3): Place[] {
    const { p: a, w, dir: ahead } = this.entry();
    const b = v3.add(a, v3.mul(ahead, 1.3));
    const c = v3.sub(to.p, v3.mul(v3.norm(dir), 0.9));
    const face: V3 = [-Math.cos(this.inA), -Math.sin(this.inA), 0.25];
    const way = Array.from({ length: 9 }, (_, i): Place => {
      const t = i / 9;
      const m = v3.mix(b, c, t);
      const p = v3.mix(v3.mix(v3.mix(a, b, t), m, t), v3.mix(m, v3.mix(c, to.p, t), t), t);
      return { p, up: v3.mix(face, to.up, ss(0.1, 1, t)), w: w * (to.w / w) ** t, lit: 1 };
    });
    return [{ ...way[0], p: v3.sub(a, v3.mul(ahead, 0.4)) }, ...way];
  }

  /** Over the lip and down the wall, unwinding into a straight drop where the next world takes it over. `a` is the angle it arrives at. */
  private slide(from: Place, a: number): Place[] {
    let end = this.outA;
    while (end < a + 3.4) end += TAU;
    const start = aside(from.p);
    const n = 30;
    return Array.from({ length: n }, (_, i) => {
      const t = (i + 1) / n;
      const b = mix(a, end, 1 - (1 - t) ** 1.6);
      const z = mix(from.p[2], DEEP, 0.6 * t + 0.4 * t * t);
      const w = mix(from.w, HOLE * RIM, ss(0, 0.94, t));
      // It banks like a slide, its face to us, and lies flat on the wall only at the foot.
      const bank = 1 - ss(0.7, 1, t);
      const wall = HOLE + SLOPE * (z - DEEP);
      const r = mix(start, wall * mix(0.96, 1, t) - 0.004, ss(0, 0.16, t)) - w * Math.sin(bank);
      const p: V3 = [STORM[0] + r * Math.cos(b), STORM[1] + r * Math.sin(b), z];
      const up: V3 = [Math.cos(b) * Math.cos(bank), Math.sin(b) * Math.cos(bank), -Math.sin(bank)];
      return { p, up: v3.mix(from.up, up, ss(0, 0.18, t)), w, lit: 1 };
    });
  }

  update(t: number, dt: number) {
    const { leave, arrive } = this;
    this.t = t;
    // The lines on the ribbon run at 16 pixels a second on every screen: any faster and they jump more than their own width from frame to frame, and flicker. Close up they stop.
    this.flow -= dt * 16 * (this.dt / this.f) * (1 - ss(0, 0.25, leave));
    // We hang over one spot, like a weather satellite: the Earth only sways, and what moves is the weather. As we come it swings the Americas round.
    const lon = -91 + 14 * (1 - ss(0.3, 1, arrive)) + 3 * Math.sin(t * 0.25);
    this.G = globe(15 * RAD, lon * RAD, 12 * RAD);
    this.stir = 2.1 * ss(0.4, 0.95, arrive) + 0.12 * Math.sin(t * 0.6);
    // The scene comes up to meet us as we pass the window, so the globe fills the picture early.
    const near = 4.4 * (1 - arrive) * ss(0.2, 0.46, arrive);
    this.St = m4.T(0, 0, near);
    this.Si = m4.T(0, 0, -near);
    this.ribbon!.pose(t, mix(0.34, 1, ss(0, 1, clamp((arrive - 0.28) / 0.66) ** 0.7)), 1 - ss(0, 0.2, leave), near);
  }

  shade(s: Shadow) {
    this.k.shade(s, [{ m: this.ribbon!.mesh, bones: this.k.ids }], SUN, [0, 0, 0], 1.02);
  }

  portal(): Portal {
    return { p: m4.pt(this.St, [...STORM, DEEP]), r: HOLE };
  }

  draw(v: View) {
    const { g, k, ribbon } = this;
    const { cam } = v;
    const o = { ...this.scene(v), bones: k.ids, key: SUN, mats: this.mats, pitch: g.pitch(3.4), shadow: v.shadow, flow: this.flow };
    g.tex(0, v.shadow.tex);
    g.tex(1, this.land);
    g.tex(2, this.noise);
    g.use(this.globeP, {
      uBox: this.frame(cam, o.eye, v.box),
      uMap: [Math.cos(cam.psi), Math.sin(cam.psi), 1 / cam.f / g.dpr],
      uC: [cam.c[0] * g.dpr, (g.H - cam.c[1]) * g.dpr],
      uX: o.eye,
      uVP: o.vp,
      uL: v.shadow.L,
      uG: this.G,
      uSun: SUN,
      uInk: INK,
      uPap: CREAM,
      uP: o.pitch,
      uT: this.t,
      uStir: this.stir,
      uSh: 0,
      uLand: 1,
      uNoise: 2,
    });
    g.draw(g.quad);
    // The gap around the ribbon must not hide the ribbon where it passes behind itself.
    g.gl.depthMask(false);
    k.halo(ribbon!.mesh, o, 2 * g.dpr, INK);
    g.gl.depthMask(true);
    k.solid(ribbon!.mesh, o);
    // Inside the eye it rains: drops falling past us toward the way out, light against the cloud.
    if (v.lvl) return;
    g.gl.disable(g.gl.DEPTH_TEST);
    this.rain(v, INK, 1.1);
    this.rain(v, CREAM);
    g.gl.enable(g.gl.DEPTH_TEST);
  }

  /** The same drops, dark, where they pass in front of the next world. */
  over(v: View) {
    if (v.lvl) return;
    const { gl } = this.g;
    gl.stencilFunc(gl.LESS, v.lvl, 255);
    this.rain(v, INK);
  }

  /** `edge` widens the drops by up to that many CSS pixels, for a dark outline. */
  private rain(v: View, ink: RGB, edge = 0) {
    const { g } = this;
    const k = ss(0.18, 0.34, this.leave);
    if (k <= 0 && this.wet) return;
    this.wet = true; // the first time it is drawn with no width, so the shader is ready before we fall
    g.use(this.rainP, {
      uVP: v.vp,
      uView: [g.cv.width / 2, g.cv.height / 2, v.cam.f * g.dpr],
      uT: this.t,
      uNear: v.cam.X[2] - this.near * 1.6,
      uW: [0.001 * k, 2.6 * g.dpr, edge * g.dpr], // half width in the scene, and in device pixels the most it can be and the outline
      uCol: ink,
    });
    g.draw(this.drops);
  }

  /** The part of a window the globe can be seen in, from a point in the scene. */
  private frame(cam: Cam, [x, y, z]: V3, box: View["box"]): number[] {
    const { W, H } = this.g;
    const c = Math.cos(cam.psi);
    const s = Math.sin(cam.psi);
    const reach = (u: number, side: number) => {
      const d = Math.hypot(u, z);
      return d < 1.3 ? side * 1e4 : cam.f * Math.tan(Math.atan2(u, z) + side * Math.asin(1.06 / d));
    };
    const X = (side: number) => ((cam.c[0] + reach(-c * x - s * y, side)) / W) * 2 - 1;
    const Y = (side: number) => 1 - ((cam.c[1] - reach(s * x - c * y, side)) / H) * 2;
    return [Math.max(box[0], X(-1)), Math.max(box[1], Y(-1)), Math.min(box[2], X(1)), Math.min(box[3], Y(1))];
  }
}

/** Middle and radius of the globe on the screen. Globe and ribbon are one drawing, hung from the top bar: as large as the words and the button allow, and whole on every screen. */
function fit({ W, H, phone, words, lines, free, ask }: Env): V3 {
  const bar = phone ? 54 : 66;
  const low = phone ? words.y0 + 40 : H - 24;
  const clear = phone ? lines : [...lines, ask]; // on a phone the button is always below the words
  const gap = phone ? 15 : 22;
  for (let r = phone ? W * 0.43 : H * 0.42; r > 60; r--) {
    const cy = bar + r * (RISE + 0.08);
    const apart = (cx: number, l: Rect) => Math.hypot(Math.max(l.x0 - cx, 0, cx - l.x1), Math.max(l.y0 - cy, 0, cy - l.y1)) - r;
    const right = phone ? (W + 0.17 * r) / 2 : Math.min((free.x0 + W) / 2 - 0.1 * r, W - 1.2 * r);
    // On a low screen it moves over to leave the button alone.
    const left = phone ? right : Math.min(right, free.x0 + 1.17 * r);
    for (let cx = right; cx >= left; cx -= 6)
      if (cy + r < low && clear.every((l) => apart(cx, l) > gap))
        return [cx, cy + (phone ? 0.5 * Math.max(0, words.y0 - 28 - cy - r) : 0), r]; // on a tall phone it comes down toward the words
  }
  return [W / 2, H / 2, 60];
}

/** Scene directions to globe directions, as columns: the latitude and longitude under us, and how far the pole leans to the right. */
function globe(lat: number, lon: number, lean: number): number[] {
  const roll = ([x, y, z]: V3): V3 => [x * Math.cos(lean) + y * Math.sin(lean), y * Math.cos(lean) - x * Math.sin(lean), z];
  const pole: V3 = [0, Math.cos(lat), Math.sin(lat)];
  const south: V3 = [0, -Math.sin(lat), Math.cos(lat)];
  const east: V3 = [1, 0, 0];
  const a = roll(v3.sub(v3.mul(south, Math.cos(lon)), v3.mul(east, Math.sin(lon))));
  const b = roll(pole);
  const c = roll(v3.add(v3.mul(south, Math.sin(lon)), v3.mul(east, Math.cos(lon))));
  return [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];
}

/** A place the ribbon goes through. `free`: how loosely it hangs in the wind there. `lit`: it brings its own light. */
type Place = Knot & { free?: number; lit?: number };
/** How far a point is from the axis of the well, which is also the middle of the spiral. */
const aside = ([x, y]: V3 | number[]) => Math.hypot(x - STORM[0], y - STORM[1]);

/** Resample a path to n points: as many in every turn of the spiral however small it is, so the ribbon is as smooth close up as from afar, and twice as many where it ripples. */
function even(P: number[][], n: number): number[][] {
  const S = [0];
  for (let i = 1; i < P.length; i++) S.push(S[i - 1] + ((1 + P[i][7]) * Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2])) / Math.max(0.1, aside(P[i])));
  const o: number[][] = [];
  let k = 1;
  for (let i = 0; i < n; i++) {
    const at = (S[P.length - 1] * i) / (n - 1);
    while (k < P.length - 1 && S[k] < at) k++;
    const f = clamp((at - S[k - 1]) / (S[k] - S[k - 1]));
    o.push(P[k].map((v, c) => mix(P[k - 1][c], v, f)));
  }
  return o;
}

/** Cross-section of the ribbon, in pairs: across, up, normal across and up, side, material. Two faces, each with a hem at both edges. */
const RING = [
  [-1, 1, -0.12, 1, 0.25, 0],
  [1, 1, 0.12, 1, 0.25, 0],
  [1, 1, 0, 1, 0.25, 1],
  [1, 0, 1, 0, 0.25, 1],
  [1, 0, 1, 0, 0.75, 1],
  [1, -1, 0, -1, 0.75, 1],
  [1, -1, 0.12, -1, 0.75, 0],
  [-1, -1, -0.12, -1, 0.75, 0],
  [-1, -1, 0, -1, 0.75, 1],
  [-1, 0, -1, 0, 0.75, 1],
  [-1, 0, -1, 0, 0.25, 1],
  [-1, 1, 0, 1, 0.25, 1],
];
/** How wide a hem is, as a share of half the ribbon. It has none where it meets the worlds on either side. */
const HEM = 0.15;
/** The wave that runs along the ribbon: radians per unit and per second, how far it lifts, and how far the face leans and rolls with it. */
const WAVE = { k: 6, w: 2.6, lift: 0.009, lean: 0.6, roll: 0.5 };
/** The slow breath of the veil, along our line of sight: radians per second, and its middle and reach as a share of the distance. We hardly see it move, but its shadow sweeps the continents. */
const BREATH = { w: 0.45, mid: -0.045, reach: 0.115 };

/**
 * The line, alive: a strip along a path of [point 3, up 3, log of half width,
 * free, lit]. It can be drawn out to any point, a wave runs along the
 * part that hangs free, and the whole veil breathes.
 */
class Ribbon {
  readonly mesh: Mesh;
  private v: Float32Array;
  /** Length so far at each ring, and the ring's frame: along, up, across. */
  private s = [0];
  private T: V3[];
  private U: V3[];
  private S: V3[];

  constructor(
    private g: Gfx,
    private path: number[][],
    /** How high the window is that it comes in by. */
    private from: number,
  ) {
    const n = path.length;
    const m = RING.length;
    const P = path.map((q): V3 => [q[0], q[1], q[2]]);
    for (let i = 1; i < n; i++) this.s.push(this.s[i - 1] + v3.len(v3.sub(P[i], P[i - 1])));
    this.T = P.map((_, i) => v3.norm(v3.sub(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)])));
    this.U = path.map((q, i) => {
      const u: V3 = [q[3], q[4], q[5]];
      return v3.norm(v3.sub(u, v3.mul(this.T[i], v3.dot(u, this.T[i]))));
    });
    this.S = this.T.map((t, i) => v3.cross(t, this.U[i]));
    const idx: number[] = [];
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < m; j += 2) {
        const a = i * m + j;
        idx.push(a, a + 1, a + m, a + m, a + 1, a + m + 1);
      }
    this.v = new Float32Array(n * m * 10);
    this.mesh = g.mesh(this.v, idx, LAYOUT, true);
  }

  /** How much of it has run out, 0 to 1, how much it moves in the wind, and how much nearer the scene is than at rest. Runs every frame: plain numbers, nothing allocated. */
  pose(t: number, out: number, wind: number, near: number) {
    const { v, s, path, from, T, U, S } = this;
    const n = path.length;
    const head = out * s[n - 1];
    const breath = wind * (BREATH.mid + BREATH.reach * Math.sin(BREATH.w * t));
    let tip = 0;
    while (tip < n - 2 && s[tip + 1] < head) tip++;
    let q = 0;
    for (let i = 0; i < n; i++) {
      // Rings past the head are folded into it.
      const past = s[i] > head;
      const k = past ? tip : i;
      const f = past ? (head - s[tip]) / (s[tip + 1] - s[tip]) : 0;
      const at = past ? head : s[i];
      const a = path[k];
      const b = path[Math.min(n - 1, k + 1)];
      const free = a[7] * wind;
      const w = WAVE.k * at - WAVE.w * t;
      const lift = WAVE.lift * free * Math.sin(w);
      const lean = WAVE.lean * free * Math.cos(w);
      const roll = WAVE.roll * free * Math.sin(w * 0.62 + 1);
      const cos = Math.cos(roll);
      const sin = Math.sin(roll);
      const wide = Math.exp(mix(a[6], b[6], f)) * (out < 1 ? ss(0, 0.5, head - at + 0.02) : 1);
      const thick = wide * 0.07;
      const nearer = 1 + breath * a[7];
      const hem = 1 - HEM * ss(0.08, 0.3, i / n) * ss(1, 0.9, i / n);
      for (let j = 0; j < RING.length; j++) {
        const c = RING[j];
        for (let d = 0; d < 3; d++) {
          const up = U[k][d] * cos + S[k][d] * sin;
          const across = S[k][d] * cos - U[k][d] * sin;
          const eye = d < 2 ? STORM[d] : FAR;
          v[q + d] = eye + (mix(a[d], b[d], f) - eye) * nearer + across * wide * c[0] * (c[1] ? hem : 1) + up * (lift + thick * c[1]);
          v[q + 3 + d] = across * c[2] + (up - T[k][d] * lean) * c[3];
        }
        v[q + 2] -= near * clamp((v[q + 2] - 1) / (from - 1)) ** 1.25; // it stays with the window behind us while the scene comes nearer
        v[q + 6] = at;
        v[q + 7] = c[4];
        v[q + 9] = c[5] || (a[8] > 0.5 ? 2 : 0);
        q += 10;
      }
    }
    this.g.refill(this.mesh, v);
  }

  free() {
    this.g.free(this.mesh);
  }
}

/** Rain: a quad per drop. Its corner, then angle, distance from the middle, phase and speed. */
function rainfall(g: Gfx, n: number): Mesh {
  const rnd = rng(23);
  const v: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = [rnd() * TAU, Math.sqrt(mix(0.05, 0.9, rnd())), rnd(), rnd()];
    for (const y of [0, 1]) for (const x of [-1, 1]) v.push(x, y, ...s);
    const a = i * 4;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  return g.mesh(v, idx, [2, 4]);
}

/** The world as a picture, north on top: how much land in red, hills in green, and in blue the land with its lakes filled in. */
function landMap(g: Gfx): WebGLTexture {
  const { w, h, runs } = LAND;
  const b = atob(runs);
  const land = new Float32Array(w * h);
  let i = 0;
  let p = 0;
  let on = 0;
  while (i < b.length) {
    let r = 0;
    let shift = 0;
    let c: number;
    do {
      c = b.charCodeAt(i++);
      r |= (c & 127) << shift;
      shift += 7;
    } while (c & 128);
    if (on) land.fill(1, p, p + r);
    p += r;
    on ^= 1;
  }
  // Softened, so shores run round and specks of islands sink below the line where land begins.
  const soft = soften(land, w, h);
  const o = new Uint8Array(w * h * 4);
  for (let q = 0; q < w * h; q++) {
    o[q * 4] = o[q * 4 + 2] = soft[q] * 255;
    o[q * 4 + 1] = 128;
  }
  for (const l of LAKES) lake(o, w, l);
  for (const r of RANGES) range(o, w, r);
  return texture(g, w, h, o, g.gl.CLAMP_TO_EDGE);
}

/** Water the map leaves out or blurs: shores as longitude and latitude. Superior, Michigan with Huron, Erie, Ontario, the Gulf of California. */
const LAKES = [
  [-92.1, 46.7, -90.6, 47.5, -89.4, 48.1, -88.2, 48.8, -86.4, 48.8, -85, 48, -84.6, 46.9, -85, 46.5, -86.6, 46.4, -87.6, 46.6, -88, 47.3, -88.8, 47, -90.4, 46.6],
  [-87.5, 41.6, -87.9, 42.8, -87.6, 44, -88, 44.6, -87.2, 45.5, -86, 46, -84.6, 46.1, -82.4, 46.2, -80.8, 46, -79.9, 45, -80.4, 44.5, -81.3, 45.1, -81.8, 43.8, -82.4, 43, -82.8, 44, -83.7, 43.8, -83.3, 45, -84.8, 45.7, -86.1, 44.8, -86.5, 43.6, -86.3, 42.4],
  [-83.4, 41.7, -82.4, 41.4, -80.8, 41.9, -78.9, 42.7, -79.9, 42.9, -81.5, 42.6, -82.6, 42.1],
  [-79.8, 43.2, -77.4, 43.2, -76.2, 43.6, -76.4, 44.2, -78.8, 43.9],
  [-114.9, 31.6, -113.2, 31.4, -112.2, 29.4, -110.6, 27.6, -109, 25.9, -107.6, 24.2, -108.4, 22.4, -109.9, 23.6, -111, 25.6, -112.6, 27.8, -114, 29.8],
];
/** Cut a lake out of the land, soft at the shore: how much of each cell it covers, from 16 samples. No sea runs in it. */
function lake(map: Uint8Array, w: number, shore: number[]) {
  const n = shore.length;
  const inside = (x: number, y: number) => {
    let c = false;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) if (shore[i + 1] > y !== shore[j + 1] > y && x < ((shore[j] - shore[i]) * (y - shore[i + 1])) / (shore[j + 1] - shore[i + 1]) + shore[i]) c = !c;
    return c;
  };
  const lon = shore.filter((_, i) => i % 2 === 0);
  const lat = shore.filter((_, i) => i % 2 === 1);
  for (let y = Math.floor((90 - Math.max(...lat)) * 2); y < (90 - Math.min(...lat)) * 2; y++)
    for (let x = Math.floor((Math.min(...lon) + 180) * 2); x < (Math.max(...lon) + 180) * 2; x++) {
      let k = 0;
      for (let i = 0; i < 16; i++) if (inside((x + ((i % 4) + 0.5) / 4) / 2 - 180, 90 - (y + ((i >> 2) + 0.5) / 4) / 2)) k++;
      const q = (y * w + x) * 4;
      map[q] *= 1 - k / 16;
      map[q + 2] = Math.max(map[q + 2], k * 15.9);
    }
}

/** Mountain chains of the side we see, as longitude and latitude along the crest. */
const RANGES = [
  [-150, 62, -142, 61, -134, 58, -128, 54, -122, 51, -116, 48, -112, 45, -109, 42, -106, 39, -105.5, 35, -105, 31, -104, 26, -101, 21, -97, 17.5, -92, 15.5, -87, 14, -84, 10],
  [-122, 49, -121.5, 44, -120, 39, -118, 35],
  [-73.5, 9, -75, 5, -77.5, 1, -79, -4, -77.5, -9, -74, -14, -69, -18, -67.5, -23, -69, -28, -70, -33, -71, -39, -72.5, -45, -73, -50],
  [-85, 35, -81, 37.5, -77, 41, -72, 44],
];
/** Hills as an engraver cuts them: a sharp crest, bright toward the sun, with shade falling off its far side. 128 is flat. */
function range(map: Uint8Array, w: number, R: number[]) {
  for (let i = 0; i + 3 < R.length; i += 2) {
    const [x0, y0, x1, y1] = R.slice(i, i + 4);
    const k = Math.cos(((y0 + y1) / 2) * RAD);
    const len = Math.hypot((x1 - x0) * k, y1 - y0);
    const ux = ((x1 - x0) * k) / len;
    const uy = (y1 - y0) / len;
    for (let y = Math.floor((86 - Math.max(y0, y1)) * 2); y <= (94 - Math.min(y0, y1)) * 2; y++)
      for (let x = Math.floor((Math.min(x0, x1) + 172) * 2); x <= (Math.max(x0, x1) + 188) * 2; x++) {
        // How far along the crest, and how far to its shaded side.
        const dx = (x / 2 - 180 - x0) * k;
        const dy = 90 - y / 2 - y0;
        const s = dx * ux + dy * uy;
        const d = dy * ux - dx * uy;
        if (s < -0.3 || s > len + 0.3 || d < -1.2) continue;
        const spur = y0 + uy * s;
        const far = 2.4 + 1.6 * Math.abs(Math.sin(spur * 1.9) * Math.sin(spur * 0.83 + 1));
        const q = (y * w + x) * 4 + 1;
        if (d > 0) map[q] = Math.min(map[q], 128 - 74 * Math.max(0, 1 - d / far));
        else if (map[q] >= 128) map[q] = Math.max(map[q], 128 + 34 * (1 + d / 1.2));
      }
  }
}

/** A soft mean over five cells each way. Where the map begins and ends, at the poles and in the far Pacific, we never look. */
function soften(a: Float32Array, w: number, h: number): Float32Array {
  const b = new Float32Array(w * h);
  const c = new Float32Array(w * h);
  for (let q = 2; q < w * h - 2; q++) b[q] = (a[q - 2] + a[q + 2] + 3 * (a[q - 1] + a[q + 1]) + 4 * a[q]) / 12;
  for (let q = 2 * w; q < w * (h - 2); q++) c[q] = (b[q - 2 * w] + b[q + 2 * w] + 3 * (b[q - w] + b[q + w]) + 4 * b[q]) / 12;
  return c;
}

/** Smooth noise that tiles. */
function noiseMap(g: Gfx): WebGLTexture {
  const n = 128;
  const a = new Float32Array(n * n);
  const rnd = rng(7);
  let amp = 1;
  for (let k = 4; k <= 64; k *= 2) {
    const G = Float32Array.from({ length: k * k }, rnd);
    const step = n / k;
    for (let y = 0; y < n; y++) {
      const j = Math.floor(y / step);
      const v = ss(0, 1, y / step - j);
      const j1 = ((j + 1) % k) * k;
      for (let i = 0; i < k; i++) {
        const i1 = (i + 1) % k;
        const from = mix(G[j * k + i], G[j1 + i], v);
        const to = mix(G[j * k + i1], G[j1 + i1], v);
        for (let x = 0; x < step; x++) a[y * n + i * step + x] += amp * mix(from, to, ss(0, 1, x / step));
      }
    }
    amp *= 0.55;
  }
  let lo = 9;
  let hi = -9;
  for (const v of a) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const o = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) o[i * 4] = ((a[i] - lo) / (hi - lo)) * 255;
  return texture(g, n, n, o, g.gl.REPEAT);
}

/** `wrap` is for up and down; sideways it always goes round. */
function texture({ gl }: Gfx, w: number, h: number, data: Uint8Array, wrap: number): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return t;
}

const QUAD = `layout(location=0) in vec2 aP;uniform vec4 uBox;void main(){gl_Position=vec4(mix(uBox.xy,uBox.zw,aP*.5+.5),0.,1.);}`;

const num = (v: number) => v.toFixed(6);
/** The well, for the shaders. */
const PLACE = `const float TAU=6.2831853,FAR=${num(FAR)},LIP=${num(LIP)},HOLE=${num(HOLE)},SLOPE=${num(SLOPE)},ROOF=${num(ROOF)},DEEP=${num(DEEP)},WIND=${num(WIND)};const vec2 EYE=vec2(${STORM.map(num)});
`;

/**
 * Drops fall from the cloud tops to the foot of the well, over and over. Each
 * is a round head with a long thin tail. Widths are in the scene, so near ones
 * are bold and far ones fine, and a tail ends where it gets too thin to print.
 */
const RAIN =
  PLACE +
  `layout(location=0) in vec2 aP;layout(location=1) in vec4 aS;uniform mat4 uVP;uniform vec3 uView;uniform vec3 uW;uniform float uT,uNear;out vec4 vD;
vec4 at(float z){return uVP*vec4(EYE+HOLE*aS.y*vec2(cos(aS.x),sin(aS.x)),z,1.);}
void main(){
 float len=.035+.085*aS.w,z=mix(ROOF,DEEP-len,fract(aS.z+uT*(.7+.5*aS.w))),hi=min(min(z+len,ROOF),uNear);z=max(z,DEEP);
 if(uW.x<=0.||hi<=z){gl_Position=vec4(2.);return;}
 vec4 A=at(z),B=at(hi);vec2 a=A.xy/A.w*uView.xy,d=B.xy/B.w*uView.xy-a;float l=max(length(d),1e-3),w=min(uW.x*uView.z/A.w,uW.y),k=w;w+=min(uW.z,w);d/=l;
 vD=vec4(aP.x,aP.y<.5?-1.:l/w,l/w,k);a+=w*(d*vD.y+vec2(-d.y,d.x)*vD.x);gl_Position=vec4(a/uView.xy*A.w,A.z,A.w);
}`;
const DROP = `uniform vec3 uCol;in vec4 vD;out vec4 o;
void main(){float y=vD.y,s=y<0.?sqrt(max(1.-y*y,0.)):mix(1.,.12,pow(min(y/vD.z,1.),.6));if(abs(vD.x)>s||y>0.&&s*vD.w<.5)discard;o=vec4(uCol,1.);}`;

/** The whole globe, storm and well in one quad: every pixel looks along its own ray. */
const GLOBE =
  ENG +
  PLACE +
  `
uniform mat4 uVP,uL;uniform mat3 uG;uniform vec3 uMap,uX,uSun,uInk,uPap;uniform vec2 uC;uniform float uP,uT,uStir;
uniform sampler2D uLand,uNoise;uniform highp sampler2D uSh;out vec4 o;

// How much sunlight gets past the ribbon to a point on the ground. Soft at the edges.
float veil(vec3 p){
 vec3 q=(uL*vec4(p,1.)).xyz*.5+.5;q.z-=.004;if(any(greaterThan(abs(q.xy-.5),vec2(.49))))return 1.;
 float s=0.;for(int i=0;i<16;i++){float a=float(i)*2.4,r=sqrt((float(i)+.5)/16.)*.02;s+=step(q.z,textureLod(uSh,q.xy+r*vec2(cos(a),sin(a)),0.).r);}
 return s/16.;
}

// The wall of the eye, from inside: billows of cloud wound down it like overlapping scales. Each hangs over the next and
// over the turn below, so it is light at its brow and dark where it goes under another. The lines run round it.
// A pixel covers w across the wall and dz down it; we fall down the middle, so that is exact.
vec3 wall(vec3 p,float w,float dz){
 const float TURNS=4.2,N=6.3,LINES=8.,LOBES=8.,K=TURNS/(ROOF-DEEP);
 vec2 v=p.xy-EYE;float a=atan(v.y,v.x)-uT*.22;a-=TAU*floor(a/TAU+.5);
 vec2 q=vec2(a,(ROOF-p.z)*K),px=vec2(w/length(v),dz*K); // where we are, as angle and depth in turns, and how far a pixel goes
 // From the row above us down, and in each row from the last billow back: the first that covers us is the one we see.
 float row=floor(q.y-a/TAU)-1.,d=2.,dim=1.;vec2 e,R;
 for(int c=0;c<9&&d>1.;c++){
  float y=a+TAU*(row+float(c/3)),j=floor(y*N/TAU)+1.-float(c%3);vec3 r=fract(sin(j*vec3(12.9898,78.233,37.719))*43758.5453);
  R=vec2(TAU/N*mix(.8,1.1,r.x),mix(.8,1.25,r.x));e=(vec2(y,q.y)-vec2((j+.3+.4*r.y)*TAU/N,(j+.5)/N+.3*r.z-.15))/R;d=length(e);
  if(d>1.34)continue; // too far off even to throw a shadow here
  // Puffs round its edge, deeper below, where we see them from above and they would look flat.
  float x=2.*fract((atan(e.y,e.x)/TAU+r.z)*LOBES)-1.,k=e.y/d;d/=1.-mix(.13,.34,k*k)*(1.-sqrt((1.-x*x)*(1.-x*x)+.03))*smoothstep(.25,1.,d);
  if(d>1.)dim=min(dim,(d-1.)*3.);
 }
 float h=LINES*R.y*(d-1.),g=LINES*R.y*length(e/R/length(e)*px);
 float t=mix(.04,1.,smoothstep(.1,.95,d)*smoothstep(-.4,.5,e.y)*smoothstep(0.,1.,dim))*(.775-.275*dot(normalize(v),normalize(uSun.xy)))*mix(1.,.3,smoothstep(.35,1.,q.y/TURNS));
 t*=1.-smoothstep(.2,.5,px.y*uP); // billows too small to draw stay dark
 return mix(uInk,uPap,eng(h,g,clamp(t,0.,1.),uP)*clamp(.5-h/g,0.,1.));
}

// The wind. Every engraved line carries its own train of gusts, blunt in front and long behind, so the lines themselves seem
// to run: west in the trades, east nearer the poles, and round the storm against the clock. low is the storm's latitude.
float wind(float h,float g,float lon,float low){
 float l=log2(max(g*uP,1e-9)),n=floor(l),s=exp2(n),x=h/s,j=2.*floor(x*.5+.5);
 if(abs(x-j)>.5+.5*(l-n))j=2.*floor(x*.5)+1.; // the line this pixel belongs to, as eng() draws them
 float y=j*s,lat=y/1.5,way=abs(lat)>.53||lat<low&&lat>low-.35?1.:-1.;
 vec2 r=fract(sin(y*vec2(917.3,431.7))*43758.5453);
 float u=way*lon*.9+r.x*9.-uT*(.25+.12*r.y),c=floor(u),q=fract(sin(c*12.9898+y*78.233)*43758.5453),z=(1.-u+c)/mix(.45,1.,q);
 return z<1.?smoothstep(0.,.12,z)*(1.-z)*(1.-z)*mix(.4,1.,fract(q*7.)):0.;
}

// The ground at n, seen along d, where a pixel is w wide: sea, land and storm.
vec3 ground(vec3 n,vec3 d,float w){
 w/=max(-dot(n,d),.02);
 vec3 g=uG*n,pole=vec3(uG[0].y,uG[1].y,uG[2].y);
 vec3 map=textureLod(uLand,vec2(.5+atan(g.z,g.x)/TAU,.5-asin(clamp(g.y,-1.,1.))*2./TAU),log2(max(w*720./TAU,1.))).rgb;
 float light=smoothstep(-.1,.34,dot(n,uSun));if(light>0.)light*=mix(.3,1.,veil(n));
 // Where this is about the eye of the storm, as seen from rest.
 vec3 ax=vec3(EYE,ROOF);vec2 v=(n.xy-EYE)*(FAR-ROOF)/(FAR-n.z);float r=length(v);
 // The ground is cut along the parallels, thick over land and thin over sea, and the storm stirs them round with it.
 float a=uStir*exp(-pow(max(r-LIP,0.)/.2,1.3));vec3 m=n*cos(a)+cross(ax,n)*sin(a)+ax*dot(ax,n)*(1.-cos(a));
 float lat=asin(clamp(dot(m,pole),-1.,1.)),h=lat*1.5,gh=gr(h);
 vec3 e=vec3(ax.z,0.,-ax.x);float gust=wind(h,gh,atan(dot(m,e),dot(m,cross(e,pole))),asin(dot(ax,pole)));
 float shore=(map.r-.46)/max(fwidth(map.r),1e-4),coast=(map.b-.46)/max(fwidth(map.b),1e-4),glint=pow(max(dot(n,normalize(uSun-d)),0.),9.);
 float sea=(.02+.24*glint+.6*gust*smoothstep(.05,.35,-dot(n,d)))*light*clamp(.5-coast-uP*.3,0.,1.); // it stops short of the coast, so that is crisp; lakes stay black
 // Hills show only where the lines are fine enough to draw them. Land keeps a little light at night, so its shape is never lost.
 float land=clamp(.85+1.1*(map.g-.502)*smoothstep(.022,.013,w*uP),.2,1.)*max(light,.15);
 vec3 c=mix(uInk,uPap,mix(eng(h,gh,sea,uP),eng(h,gh,land,uP),clamp(shore+.5,0.,1.)));
 if(r>.6)return c;
 // The storm: a round core and two long arms, on the ribbon's own spiral. ph is the angle round an arm, x how far out we are.
 float lr=log(max(r,1e-4)),ph=atan(v.y,v.x)+lr/WIND-uT*.64,x=(lr-log(LIP))/.6,ld=log2(max(w/max(r,1e-3)/TAU*128.,1.));vec2 q=vec2(ph/TAU,lr*.32+uT*.06);
 float n1=textureLod(uNoise,q*2.,ld+1.).x,n2=textureLod(uNoise,q*vec2(6.,5.)+.37+n1*.15,ld+2.5).x,n3=textureLod(uNoise,q*vec2(16.,13.)+.71+n2*.1,ld+3.9).x;
 float rim=.67+.25*cos(2.*ph)+.315*n1-.1575-x,body=rim+.23*n2+.155*n3-.1925,fb=max(fwidth(body),1e-5);
 // Its arms are rolls of cloud, light on the side of the sun, torn by streaks, over a calm dark edge where they lift off the sea.
 vec2 u=v/max(r,1e-4),s=(u/WIND+vec2(-u.y,u.x))/max(r,1e-4)*8./TAU;float gs=length(vec2(dot(s,dFdx(v)),dot(s,dFdy(v))));
 float t=.86+.34*sin(2.*ph)*dot(u,normalize(uSun.xy))*smoothstep(0.,.4,x)-.75*smoothstep(.5,.85,n3*.6+n2*.4);
 c=mix(c,uInk,clamp((rim+.17)/max(fwidth(rim),1e-5)+.5,0.,1.));
 return mix(c,mix(uInk,uPap,eng(ph*8./TAU,gs,clamp(t,.12,1.)*light,uP)),clamp(body/fb+.5,0.,1.));
}

void main(){
 vec2 q=(gl_FragCoord.xy-uC)*uMap.z;vec3 d=normalize(vec3(uMap.x*q.x-uMap.y*q.y,uMap.y*q.x+uMap.x*q.y,-1.));
 // The ray from uX along d meets the ground at n, unless we are under it already, down the well.
 float b=dot(uX,d),xx=dot(uX,uX),D=b*b-xx+1.;bool above=xx>1.,hit=D>0.&&(b<0.||!above);
 vec3 n=above?uX+d*(-b-sqrt(max(D,0.))):uX,at=n,col=uInk;
 // lip is 0 in the opening of the well and 1 on the ground around it.
 vec2 v=n.xy-EYE;float r0=HOLE+SLOPE*(n.z-DEEP),k=length(v)-r0,lip=above?clamp(k/max(fwidth(k),1e-6)+.5,0.,1.):0.;
 if(hit&&lip<1.){
  // On down the cone to its wall, or to just behind the way out.
  float r1=SLOPE*d.z,A=dot(d.xy,d.xy)-r1*r1,B=dot(v,d.xy)-r0*r1,C=min(dot(v,v)-r0*r0,0.),t=A>1e-7?(-B+sqrt(max(B*B-A*C,0.)))/A:1e3;
  at=n+d*t;if(at.z<DEEP)at=n+d*((DEEP-n.z)/d.z+.02);
  float w=distance(at,uX)*uMap.z;col=wall(at,w,w/(length(d.xy)/-d.z+SLOPE));
 }
 if(!hit||lip>0.){
  // The edge of the air: a line a hair above the ground, thicker toward the sun.
  float lim=sqrt(max(0.,xx-b*b)),w=-b*uMap.z,air=clamp(.5-(abs(lim-1.018)-.0008-.0035*smoothstep(-.5,.7,dot(normalize(uX-d*b),uSun)))/w,0.,1.);
  if(!hit&&air<=0.)discard;
  vec3 s=mix(uInk,uPap,air);
  if(hit){
   s=mix(col,mix(s,ground(n,d,distance(n,uX)*uMap.z),clamp((1.-lim)/w+.5,0.,1.)),lip);
   if(lip>.5)at=n;
  }else at=uX-d*b;
  col=s;
 }
 vec4 c=uVP*vec4(at,1.);gl_FragDepth=clamp(c.z/c.w*.5+.5,0.,1.);
 o=vec4(col,1.);
}`;
