import { CREAM, ENG, flat, INK, line, type Kit, type Packed } from "../engrave";
import { LAYOUT } from "../geo";
import type { Gfx, Mesh, Prog } from "../gl";
import { clamp, m4, mix, relax, rng, spline, ss, TAU, v3, type M4, type RGB, type V2, type V3 } from "../math";
import { RIM, World, type Env, type Knot, type Portal, type Rect, type View } from "../world";
import { LAND } from "./land";

const RAD = Math.PI / 180;
/** The globe has radius 1 and sits at the origin. We rest this far from it, on every screen; from so close a ball looks a little larger than it is. */
const FAR = 4.65;
const BIG = 1 / Math.sqrt(1 - 1 / FAR ** 2);
const SUN: V3 = v3.norm([-0.47, 0.56, 0.68]);
/** Right and up as the sun sees it. */
const SUN_X = v3.norm(v3.cross([0, 1, 0], SUN));
const SUN_Y = v3.cross(SUN, SUN_X);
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
/** The storm's own axes: up out of its middle, and across. The third is y. */
const UP: V3 = [...STORM, ROOF];
const ACROSS: V3 = [ROOF, 0, -STORM[0]];
/** How fast the spiral winds in. The storm's arms and the ribbon follow the same one. */
const WIND = 0.36;
/** How high over the middle of the globe the ribbon passes. */
const RISE = 1.14;
/** Beyond this distance from the eye there is no storm: from there on the ground has a simpler shader. */
const CALM = 0.4;
/** The latitude and longitude the camera hangs over, and how far the pole leans to the right. */
const LAT = 15 * RAD;
const LON = -91 * RAD;
const LEAN = 12 * RAD;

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
  detail: World["detail"] = [[0.05, 0.13, 0], 1.07];
  private p: Record<"storm" | "wall" | "calm" | "rain", Prog>;
  private storm!: Mesh;
  private calm!: Mesh;
  private air: Mesh;
  private wall!: Mesh;
  private land: Land;
  private veil: Veil;
  private noise!: WebGLTexture;
  private drops: Mesh;
  private ribbon: Ribbon | null = null;
  private mats!: Packed;
  /** Scene to map directions, as columns. */
  private G: number[] = [];
  /** The pole along the storm's axes. */
  private pole: V3 = [0, 1, 0];
  private t = 0;
  /** How far the storm has stirred the sea, in radians at its edge. */
  private stir = 0;
  private flow = 0;

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.p = {
      storm: g.program(SHELL, "#define STORM\n" + GROUND),
      wall: g.program(WELL, WALL),
      calm: g.program(SHELL, GROUND),
      rain: g.program(RAIN, DROP),
    };
    this.air = hoop(g);
    const drawn = g.program(FLAT, DRAWN);
    // The storm can draw what is calm, only slower, and it rains when we leave. A driver that works beside us has all of them as soon.
    if (!g.aside) this.first = [this.p.storm, this.p.wall, drawn, k.flatP, k.solidP];
    this.land = new Land(g, drawn);
    this.veil = new Veil(g, drawn);
    this.drops = rainfall(g, 130);
  }

  *layout(env: Env) {
    const { g } = this;
    this.land.flat ??= texture(g, LAND.w, LAND.h, yield* landMap(), g.gl.CLAMP_TO_EDGE);
    yield;
    this.noise ??= texture(g, NOISE, NOISE, yield* noiseMap(), g.gl.REPEAT);
    yield;
    if (!this.storm) [this.storm, this.calm] = yield* shells(g);
    this.wall ??= yield* well(g);
    yield;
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
    yield;
    const path = spline(
      this.coil((RISE - STORM[1] * BIG) * BIG).map((k) => [...k.p, ...v3.norm(k.up), Math.log(k.w), k.free ?? 0, k.lit ?? 0]),
      12,
    );
    yield;
    const smooth = relax(even(path, 370), 6);
    yield;
    this.ribbon?.free();
    this.ribbon = new Ribbon(g, smooth, this.X[2] + this.e);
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
    this.veil.fresh = false;
    // The lines on the ribbon run at 16 pixels a second on every screen: any faster and they jump more than their own width from frame to frame, and flicker. Close up they stop.
    this.flow -= dt * 16 * (this.dt / this.f) * (1 - ss(0, 0.25, leave));
    // We hang over one spot, like a weather satellite: the Earth only sways, and what moves is the weather. As we come it swings the Americas round.
    const lon = -91 + 14 * (1 - ss(0.3, 1, arrive)) + 3 * Math.sin(t * 0.25);
    const [east, pole, south] = globe(lon * RAD);
    this.G = this.land.turn(east, pole, south);
    this.pole = [v3.dot(pole, ACROSS), pole[1], v3.dot(pole, UP)];
    this.stir = 2.1 * ss(0.4, 0.95, arrive) + 0.12 * Math.sin(t * 0.6);
    // The scene comes up to meet us as we pass the window, so the globe fills the picture early.
    const near = 4.4 * (1 - arrive) * ss(0.2, 0.46, arrive);
    this.St = m4.T(0, 0, near);
    this.Si = m4.T(0, 0, -near);
    this.ribbon!.pose(t, mix(0.34, 1, ss(0, 1, clamp((arrive - 0.28) / 0.66) ** 0.7)), 1 - ss(0, 0.2, leave), near);
  }

  /** The one shadow here is the ribbon's on the ground, and it is soft: a small picture of it does. */
  shade() {
    this.land.lay();
    if (this.leave < 0.5) this.veil.draw(this.ribbon!.mesh);
  }

  portal(): Portal {
    return { p: m4.pt(this.St, [...STORM, DEEP]), r: HOLE };
  }

  draw(v: View) {
    const { g, k, ribbon } = this;
    const { cam } = v;
    const o = { ...this.scene(v), bones: k.ids, key: SUN, mats: this.mats, pitch: g.pitch(3.4), flow: this.flow };
    k.halo(ribbon!.mesh, o, 0, INK); // its place first, so that no ground is worked out where the ribbon will cover it
    const far = v3.len(o.eye);
    const u = { uVP: o.vp, uX: o.eye, uPix: 1 / cam.f / g.dpr, uSun: SUN, uInk: INK, uPap: CREAM, uP: o.pitch, uT: this.t };
    g.gl.enable(g.gl.CULL_FACE);
    if (far > 1) {
      const ground = { ...u, uAir: 0, uG: this.G, uPole: this.pole, uLow: Math.asin(this.pole[2]), uStir: this.stir, uNoise: g.tex(2, this.noise), uVeil: g.tex(1, this.veil.map), uLand: g.tex(0, this.land.map), uCast: this.veil.fresh ? 0.7 : 0 };
      g.use(this.p.storm, ground);
      g.draw(this.storm);
      const calm = g.has(this.p.calm) ? this.p.calm : this.p.storm;
      g.use(calm, ground);
      g.draw(this.calm);
      if (far > 1.3) {
        // From any closer it is out of the picture.
        facing(g, this.air, o.eye, u.uPix);
        g.set(calm, { uAir: 1 });
        g.draw(this.air);
      }
    }
    g.use(this.p.wall, { ...u, uTurn: (this.t * 0.22) % TAU, uB: BILLOWS });
    g.draw(this.wall);
    g.gl.disable(g.gl.CULL_FACE);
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

  /** The same drops where they pass in front of the next world, in the ink that shows on it. */
  over(v: View) {
    if (v.lvl) return;
    const { gl } = this.g;
    gl.stencilFunc(gl.LESS, v.lvl, 255);
    this.rain(v, this.into === INK ? CREAM : INK);
  }

  /** `edge` widens the drops by up to that many CSS pixels, for a dark outline. */
  private rain(v: View, ink: RGB, edge = 0) {
    const { g } = this;
    const k = ss(0.18, 0.34, this.leave);
    if (k <= 0) return;
    g.use(this.p.rain, {
      uVP: v.vp,
      uView: [g.cv.width / 2, g.cv.height / 2, v.cam.f * g.dpr],
      uT: this.t,
      uNear: v.cam.X[2] - this.near * 1.6,
      uW: [0.001 * k, 2.6 * g.dpr, edge * g.dpr], // half width in the scene, and in device pixels the most it can be and the outline
      uCol: ink,
    });
    g.draw(this.drops);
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

/** Where the globe's own axes point in the scene, with this longitude under us: to where the equator meets the meridian of Greenwich, to the north pole, and to 90 degrees east. */
function globe(lon: number): [V3, V3, V3] {
  const roll = ([x, y, z]: V3): V3 => [x * Math.cos(LEAN) + y * Math.sin(LEAN), y * Math.cos(LEAN) - x * Math.sin(LEAN), z];
  const south: V3 = [0, -Math.sin(LAT), Math.cos(LAT)];
  const east: V3 = [1, 0, 0];
  return [roll(v3.sub(v3.mul(south, Math.cos(lon)), v3.mul(east, Math.sin(lon)))), roll([0, Math.cos(LAT), Math.sin(LAT)]), roll(v3.add(v3.mul(south, Math.sin(lon)), v3.mul(east, Math.cos(lon))))];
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

/** Cross-section of the ribbon, in pairs, six numbers each: across, up, normal across and up, side, material. Two faces, each with a hem at both edges. */
const RING = new Float32Array([
  -1, 1, -0.12, 1, 0.25, 0,
  1, 1, 0.12, 1, 0.25, 0,
  1, 1, 0, 1, 0.25, 1,
  1, 0, 1, 0, 0.25, 1,
  1, 0, 1, 0, 0.75, 1,
  1, -1, 0, -1, 0.75, 1,
  1, -1, 0.12, -1, 0.75, 0,
  -1, -1, -0.12, -1, 0.75, 0,
  -1, -1, 0, -1, 0.75, 1,
  -1, 0, -1, 0, 0.75, 1,
  -1, 0, -1, 0, 0.25, 1,
  -1, 1, 0, 1, 0.25, 1,
]);
/** How wide a hem is, as a share of half the ribbon. It has none where it meets the worlds on either side. */
const HEM = 0.15;
/** The wave that runs along the ribbon: radians per unit and per second, how far it lifts, and how far the face leans and rolls with it. */
const WAVE = { k: 6, w: 2.6, lift: 0.009, lean: 0.6, roll: 0.5 };
/** The slow breath of the veil, along our line of sight: radians per second, and its middle and reach as a share of the distance. We hardly see it move, but its shadow sweeps the continents. */
const BREATH = { w: 0.45, mid: -0.045, reach: 0.115 };

/** Numbers in one point of the ribbon's path. */
const PLACED = 9;

/**
 * The line, alive: a strip along a path of [point 3, up 3, log of half width,
 * free, lit]. It can be drawn out to any point, a wave runs along the
 * part that hangs free, and the whole veil breathes.
 */
class Ribbon {
  readonly mesh: Mesh;
  private v: Float32Array;
  /** Length so far at each ring, and the ring's frame: along, up, across. */
  private s: Float32Array;
  private T: Float32Array;
  private U: Float32Array;
  private S: Float32Array;
  private path: Float32Array;
  /** It hangs as it does for good, until it moves again. */
  private still = false;

  constructor(
    private g: Gfx,
    path: number[][],
    /** How high the window is that it comes in by. */
    private from: number,
  ) {
    const n = path.length;
    const m = RING.length / 6;
    const P = path.map((q): V3 => [q[0], q[1], q[2]]);
    const s = [0];
    for (let i = 1; i < n; i++) s.push(s[i - 1] + v3.len(v3.sub(P[i], P[i - 1])));
    const T = P.map((_, i) => v3.norm(v3.sub(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)])));
    const U = path.map((q, i) => {
      const u: V3 = [q[3], q[4], q[5]];
      return v3.norm(v3.sub(u, v3.mul(T[i], v3.dot(u, T[i]))));
    });
    this.s = new Float32Array(s);
    this.path = new Float32Array(path.flat());
    this.T = new Float32Array(T.flat());
    this.U = new Float32Array(U.flat());
    this.S = new Float32Array(T.flatMap((t, i) => v3.cross(t, U[i])));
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
    const settled = out === 1 && wind === 0 && near === 0;
    if (settled && this.still) return;
    this.still = settled;
    const { v, s, path: P, from, T, U, S } = this;
    const n = s.length;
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
      const a = k * PLACED;
      const b = Math.min(n - 1, k + 1) * PLACED;
      const free = P[a + 7] * wind;
      const w = WAVE.k * at - WAVE.w * t;
      const lift = WAVE.lift * free * Math.sin(w);
      const lean = WAVE.lean * free * Math.cos(w);
      const roll = WAVE.roll * free * Math.sin(w * 0.62 + 1);
      const cos = Math.cos(roll);
      const sin = Math.sin(roll);
      const wide = Math.exp(mix(P[a + 6], P[b + 6], f)) * (out < 1 ? ss(0, 0.5, head - at + 0.02) : 1);
      const thick = wide * 0.07;
      const hem = 1 - HEM * ss(0.08, 0.3, i / n) * ss(1, 0.9, i / n);
      const own = P[a + 8] > 0.5 ? 2 : 0;
      // The middle of the ring, breathing along our line of sight, and its frame, rolled.
      const nearer = 1 + breath * P[a + 7];
      const x = mix(STORM[0], mix(P[a], P[b], f), nearer);
      const y = mix(STORM[1], mix(P[a + 1], P[b + 1], f), nearer);
      const z = mix(FAR, mix(P[a + 2], P[b + 2], f), nearer);
      const c = k * 3;
      const sx = S[c] * cos - U[c] * sin;
      const sy = S[c + 1] * cos - U[c + 1] * sin;
      const sz = S[c + 2] * cos - U[c + 2] * sin;
      const ux = U[c] * cos + S[c] * sin;
      const uy = U[c + 1] * cos + S[c + 1] * sin;
      const uz = U[c + 2] * cos + S[c + 2] * sin;
      const nx = ux - T[c] * lean;
      const ny = uy - T[c + 1] * lean;
      const nz = uz - T[c + 2] * lean;
      for (let j = 0; j < RING.length; j += 6) {
        const side = wide * RING[j] * (RING[j + 1] ? hem : 1);
        const up = lift + thick * RING[j + 1];
        const high = z + sz * side + uz * up;
        v[q] = x + sx * side + ux * up;
        v[q + 1] = y + sy * side + uy * up;
        v[q + 2] = near > 0 ? high - near * clamp((high - 1) / (from - 1)) ** 1.25 : high; // it stays with the window behind us while the scene comes nearer
        v[q + 3] = sx * RING[j + 2] + nx * RING[j + 3];
        v[q + 4] = sy * RING[j + 2] + ny * RING[j + 3];
        v[q + 5] = sz * RING[j + 2] + nz * RING[j + 3];
        v[q + 6] = at;
        v[q + 7] = RING[j + 4];
        v[q + 9] = RING[j + 5] || own;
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

/** Points round the storm and the eye in every ring of the meshes below. */
const ROUND = 72;

/**
 * The ground as two meshes, wound about the middle of the storm: what the
 * storm can reach, and the rest of the ball. They only say which pixels to
 * draw. Every pixel finds its own place on the true ball, so they stand a
 * hair proud of it.
 */
function* shells(g: Gfx): Generator<void, [Mesh, Mesh]> {
  const at = (tilt: number, a: number): V3 => {
    const side = v3.add(v3.mul(ACROSS, Math.cos(a)), [0, Math.sin(a), 0]);
    return v3.add(v3.mul(UP, Math.cos(tilt)), v3.mul(side, Math.sin(tilt)));
  };
  // The ground begins at the lip of the well.
  const lip = Array.from({ length: ROUND + 1 }, (_, i): V2 => {
    const p = brim((i / ROUND) * TAU);
    return [Math.acos(v3.dot(p, UP)), Math.atan2(p[1], v3.dot(p, ACROSS))];
  });
  const calm = lip.map(([tilt, a]) => {
    let t = tilt;
    const far = ([x, y, z]: V3) => (Math.hypot(x - STORM[0], y - STORM[1]) * (FAR - ROOF)) / (FAR - z);
    while (t < 0.8 && far(at(t, a)) < CALM) t += 0.01;
    return t;
  });
  const shell = (n: number, tilt: (i: number, k: number) => number, proud: (k: number) => number) => {
    const v: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= ROUND; i++) {
        v.push(...v3.mul(at(tilt(i, j / n), lip[i][1]), 1 + 0.003 * proud(j / n)));
        const a = j * (ROUND + 1) + i;
        if (j < n && i < ROUND) idx.push(a, a + ROUND + 1, a + 1, a + 1, a + ROUND + 1, a + ROUND + 2);
      }
    return g.mesh(v, idx, [3]);
  };
  yield;
  const near = shell(6, (i, k) => mix(lip[i][0], calm[i], k), (k) => k);
  yield;
  return [near, shell(26, (i, k) => mix(calm[i], Math.PI, k), () => 1)];
}

/** Where the wall of the well comes out of the ground, at this angle about its axis. */
function brim(a: number): V3 {
  const out = STORM[0] * Math.cos(a) + STORM[1] * Math.sin(a);
  const foot = HOLE - SLOPE * DEEP;
  const b = SLOPE * (out + foot);
  const c = STORM[0] ** 2 + STORM[1] ** 2 + 2 * foot * out + foot * foot - 1;
  const z = (Math.sqrt(b * b - (1 + SLOPE * SLOPE) * c) - b) / (1 + SLOPE * SLOPE);
  const r = foot + SLOPE * z;
  return [STORM[0] + r * Math.cos(a), STORM[1] + r * Math.sin(a), z];
}

/** The edge of the air: a flat ring in as many pieces, a little wider than the line it is there for. */
const HOOP = 120;
function hoop(g: Gfx): Mesh {
  const idx = Array.from({ length: HOOP }, (_, i) => [2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3]).flat();
  return g.mesh(ring, idx, [3], true);
}
const ring = new Float32Array((HOOP + 1) * 6);
/** Turn it to face the eye. `pix` is the width of a pixel at distance 1. */
function facing(g: Gfx, hoop: Mesh, eye: V3, pix: number) {
  const far = v3.len(eye);
  const z = v3.mul(eye, 1 / far);
  const x = v3.norm(v3.cross([0, 1, 0], z));
  const y = v3.cross(z, x);
  for (const side of [0, 1]) {
    const r = 1.018 + (side - 0.5) * (0.012 + 2.5 * far * pix);
    const s = r / far;
    const c = Math.sqrt(1 - s * s);
    for (let i = 0; i <= HOOP; i++) {
      const [u, v] = [c * Math.cos((i / HOOP) * TAU), c * Math.sin((i / HOOP) * TAU)];
      for (let k = 0; k < 3; k++) ring[(2 * i + side) * 3 + k] = r * (x[k] * u + y[k] * v + s * z[k]);
    }
  }
  g.refill(hoop, ring);
}

/**
 * The billows of cloud on the wall of the eye, wound down it `N` to a turn:
 * the angle and the depth of each one's middle, how large it is and how its
 * puffs lie. Depth counts in turns, `TURNS` from the cloud tops to the foot.
 */
const TURNS = 4.2;
const N = 6.3;
/** The number of the first one, and the chances of each, in thousandths: its size, and how far it has slipped along and down. */
const FIRST = -13;
const DICE =
  "971195375676291631184718976234017385566215908824131511012320854539145261664957730633691255406867486918852750061888703000000000939112297082148250594133514367309745" +
  "336043270461855739988680146176869489434785092766983615816282024324709369029805625154156741447598814207215801820430374707689211215795986242719381664843516476393168" +
  "945188494535266178887719918496789402176219340707850693411004611996717092996659854641566613";
const COUNT = DICE.length / 9;
/** How far out one still throws a shadow, in its own radii, and how much the puffs can add to it. */
const SHADE = 1.34;
const PUFF = 0.34;
/** Half the width in radians and half the height in turns, of the smallest and the largest. */
const WIDTH: V2 = [(0.8 * TAU) / N, (1.1 * TAU) / N];
const HEIGHT: V2 = [0.8, 1.25];
const BILLOWS = new Float32Array(
  Array.from({ length: COUNT }, (_, i) => {
    const j = i + FIRST;
    const [size, along, down] = [0, 3, 6].map((k) => +DICE.slice(i * 9 + k, i * 9 + k + 3) / 1000);
    return [((j + 0.3 + 0.4 * along) * TAU) / N, (j + 0.5) / N + 0.3 * down - 0.15, size, down];
  }).flat(),
);

/**
 * The wall of the well, cut into cells. A vertex is its angle and depth, and
 * the billows that matter in its cell, the front one first, six bits each: so
 * a pixel need not look for them. There is room for eight; what lies under
 * those is never seen.
 */
function* well(g: Gfx): Generator<void, Mesh> {
  const rows = 24;
  const [from, to] = [-0.6, TURNS * 1.03]; // from above the highest point of the lip to just under the foot
  const columns = ROUND / 2; // two quads wide each, to be round
  const ha = Math.PI / columns;
  const hq = (to - from) / rows / 2;
  const v: number[] = [];
  const idx: number[] = [];
  const seen: { n: number; turn: number }[] = [];
  const cell = (i: number, j: number) => {
    const a = (2 * i + 1) * ha - Math.PI;
    const q = from + (2 * j + 1) * hq;
    seen.length = 0;
    let whole = -1;
    for (let n = 0; n < COUNT; n++) {
      const down = Math.abs(q - BILLOWS[n * 4 + 1]);
      if (down > 2) continue;
      const turn = Math.round((BILLOWS[n * 4] - a) / TAU);
      const round = Math.abs(a - BILLOWS[n * 4] + TAU * turn);
      const size = BILLOWS[n * 4 + 2];
      const x = 1 / (WIDTH[0] + (WIDTH[1] - WIDTH[0]) * size);
      const y = 1 / (HEIGHT[0] + (HEIGHT[1] - HEIGHT[0]) * size);
      if ((Math.max(0, round - ha) * x) ** 2 + (Math.max(0, down - hq) * y) ** 2 > (SHADE + 0.03) ** 2) continue;
      seen.push({ n, turn });
      if (((round + ha) * x) ** 2 + ((down + hq) * y) ** 2 < (1 - PUFF) ** 2) whole = Math.max(whole, n);
    }
    // Each turn lies over the one below, and in a turn each billow lies over the one before.
    seen.sort((x, y) => x.turn - y.turn || y.n - x.n);
    if (whole >= 0) seen.length = seen.findIndex((b) => b.n === whole) + 1; // nothing shows from under one that covers the whole cell
    const pack = (k: number) => {
      let sum = 0;
      for (let c = 3; c >= 0; c--) sum = sum * 64 + (seen[k + c]?.n ?? 63);
      return sum;
    };
    const [near, far] = [pack(0), pack(4)];
    const k = v.length / 4;
    for (const x of [a - ha, a, a + ha]) v.push(x, q - hq, near, far, x, q + hq, near, far);
    for (const c of [k, k + 2]) idx.push(c, c + 2, c + 1, c + 1, c + 2, c + 3);
  };
  for (let j = 0; j < rows; j++) {
    if (j % 6 === 0) yield;
    for (let i = 0; i < columns; i++) cell(i, j);
  }
  return g.mesh(v, idx, [2, 2]);
}

/** A picture that can be drawn into, and what to draw into it with. */
function canvas({ gl }: Gfx, size: number, format: number): { tex: WebGLTexture; fb: WebGLFramebuffer } {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, format === gl.R8 ? 1 : Math.log2(size) + 1, format, size, size);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, format === gl.R8 ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fb };
}
/** Draw into one from here on, over whatever is there. */
function onto({ gl }: Gfx, fb: WebGLFramebuffer, size: number) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.viewport(0, 0, size, size);
  for (const k of [gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.BLEND, gl.CULL_FACE]) gl.disable(k);
}

/** The map of the world, laid out once as seen from straight above the place we hang over: then no pixel has to work out its longitude and latitude. */
class Land {
  readonly map: WebGLTexture;
  private fb: WebGLFramebuffer | null;
  /** The map as it is worked out, north on top. */
  flat?: WebGLTexture;
  /** The map's own axes in globe directions: right, up and toward us. */
  private axes: M4;

  constructor(
    private g: Gfx,
    private p: Prog,
  ) {
    const { tex, fb } = canvas(g, MAP, g.gl.RGBA8);
    this.map = tex;
    this.fb = fb;
    const [a, b] = [LAT, LON];
    this.axes = m4.basis([-Math.sin(b), 0, Math.cos(b)], [-Math.sin(a) * Math.cos(b), Math.cos(a), -Math.sin(a) * Math.sin(b)], [Math.cos(a) * Math.cos(b), Math.sin(a), Math.cos(a) * Math.sin(b)], [0, 0, 0]);
  }

  /** The first time, draw it. Not when it is made: the shader would not be ready. */
  lay() {
    const { g, fb } = this;
    if (!fb) return;
    const { gl } = g;
    onto(g, fb, MAP);
    g.use(this.p, { uDo: 0, uM: m4.id(), uFrom: g.tex(0, this.flat!), uAxes: this.axes });
    if (!g.may()) return;
    g.draw(g.quad);
    gl.bindTexture(gl.TEXTURE_2D, this.map);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.deleteFramebuffer(fb);
    gl.deleteTexture(this.flat!);
    this.fb = null;
  }

  /** Scene to map directions, as columns, when the globe's axes point this way in the scene. */
  turn(...axes: [V3, V3, V3]): number[] {
    return [0, 1, 2].flatMap((c) => [0, 4, 8].map((k) => axes[0][c] * this.axes[k] + axes[1][c] * this.axes[k + 1] + axes[2][c] * this.axes[k + 2]));
  }
}
/** Size of that map in pixels, and how much of the globe is on it: 2 is all of it, this is 120 degrees each way. */
const MAP = 1024;
const SPAN = 1.74;

/** The sunlight that gets past the ribbon, as the ground sees it from under each point of a picture taken from the sun. */
class Veil {
  readonly map: WebGLTexture;
  /** Drawn for this frame. */
  fresh = false;
  private sharp: { tex: WebGLTexture; fb: WebGLFramebuffer };
  private soft: { tex: WebGLTexture; fb: WebGLFramebuffer };

  constructor(
    private g: Gfx,
    private p: Prog,
  ) {
    this.sharp = canvas(g, 2 * VEIL, g.gl.R8);
    this.soft = canvas(g, VEIL, g.gl.R8);
    this.map = this.soft.tex;
  }

  draw(ribbon: Mesh) {
    const { g, p } = this;
    onto(g, this.sharp.fb, 2 * VEIL);
    g.gl.clearColor(1, 1, 1, 1);
    g.gl.clear(g.gl.COLOR_BUFFER_BIT);
    // (Whatever it draws into may not even lie at hand to be read.)
    g.use(p, { uDo: 1, uM: FROM_SUN, uFrom: g.tex(0, this.map) });
    g.draw(ribbon);
    onto(g, this.soft.fb, VEIL);
    g.use(p, { uDo: 2, uM: m4.id(), uFrom: g.tex(0, this.sharp.tex) });
    g.draw(g.quad);
    this.fresh = true;
  }
}
/** Size of that picture in pixels. */
const VEIL = 192;

/** The world as a picture, north on top: how much land in red, hills in green, and in blue the land with its lakes filled in. */
function* landMap(): Generator<void, Uint8Array> {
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
  const soft = yield* soften(land, w, h);
  const o = new Uint8Array(w * h * 4);
  const row = (q: number) => {
    for (const end = q + w; q < end; q++) {
      o[q * 4] = o[q * 4 + 2] = soft[q] * 255;
      o[q * 4 + 1] = 128;
    }
  };
  for (let y = 0; y < h; y++) {
    if (y % 90 === 0) yield;
    row(y * w);
  }
  for (const l of LAKES) {
    yield;
    lake(o, w, l);
  }
  for (const r of RANGES)
    for (let i = 0; i + 3 < r.length; i += 2) {
      yield;
      range(o, w, r.slice(i, i + 4));
    }
  return o;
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
function range(map: Uint8Array, w: number, [x0, y0, x1, y1]: number[]) {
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

/** A soft mean over five cells each way. Where the map begins and ends, at the poles and in the far Pacific, we never look. */
function* soften(a: Float32Array, w: number, h: number): Generator<void, Float32Array> {
  const b = new Float32Array(w * h);
  const c = new Float32Array(w * h);
  /** Row y of one from the other, over cells that lie s apart. */
  const row = (from: Float32Array, to: Float32Array, y: number, s: number) => {
    const end = Math.min((y + 1) * w, w * h - 2 * s);
    for (let q = Math.max(y * w, 2 * s); q < end; q++) to[q] = (from[q - 2 * s] + from[q + 2 * s] + 3 * (from[q - s] + from[q + s]) + 4 * from[q]) / 12;
  };
  for (const s of [1, w])
    for (let y = 0; y < h; y++) {
      if (y % 45 === 0) yield;
      if (s === 1) row(a, b, y, s);
      else row(b, c, y, s);
    }
  return c;
}

/** Smooth noise that tiles, and its size. */
const NOISE = 128;
function* noiseMap(): Generator<void, Uint8Array> {
  const n = NOISE;
  const a = new Float32Array(n * n);
  const rnd = rng(7);
  /** Add k by k bumps of this height. */
  const add = (k: number, high: number) => {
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
        for (let x = 0; x < step; x++) a[y * n + i * step + x] += high * mix(from, to, ss(0, 1, x / step));
      }
    }
  };
  let amp = 1;
  for (let k = 4; k <= 64; k *= 2) {
    add(k, amp);
    amp *= 0.55;
    yield;
  }
  const lo = a.reduce((x, y) => Math.min(x, y), 9);
  const hi = a.reduce((x, y) => Math.max(x, y), -9);
  const o = new Uint8Array(n * n * 4);
  a.forEach((v, i) => (o[i * 4] = ((v - lo) / (hi - lo)) * 255));
  return o;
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

const num = (v: number) => v.toFixed(6);
/** The well, for the shaders. */
const PLACE = `const float TAU=6.2831853,FAR=${num(FAR)},LIP=${num(LIP)},HOLE=${num(HOLE)},SLOPE=${num(SLOPE)},ROOF=${num(ROOF)},DEEP=${num(DEEP)},WIND=${num(WIND)},TURNS=${num(TURNS)},K=TURNS/(ROOF-DEEP);const vec2 EYE=vec2(${STORM.map(num)});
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

// ---- The pictures drawn beforehand

/** As the sun sees the scene, from straight above the middle of what it lights. */
const FROM_SUN = m4.rigidInv(m4.basis(SUN_X, SUN_Y, SUN, [0, 0, 0]));
const FLAT = `layout(location=0) in vec3 aP;uniform mat4 uM;out vec3 vP;void main(){vP=(uM*vec4(aP,1.)).xyz;gl_Position=vec4(vP.xy,0.,1.);}`;
/**
 * All of them with one program, because the shortest takes a phone 12 ms.
 * uDo 0, the map: equal areas, a point at angle b from the middle lies
 * 2 sin(b/2) out. 1, what the ribbon keeps from the sun: only what is above
 * the ground is in the way. 2, the same, blurred.
 */
const DRAWN = `uniform sampler2D uFrom;uniform mat4 uAxes;uniform int uDo;in vec3 vP;out vec4 o;
void main(){
 if(uDo==0){vec2 p=vP.xy*${num(SPAN)};float r=min(dot(p,p),4.);vec3 g=mat3(uAxes)*vec3(p*sqrt(1.-r*.25),1.-r*.5);
  o=textureLod(uFrom,vec2(.5+atan(g.z,g.x)/6.2831853,.5-asin(clamp(g.y,-1.,1.))/3.1415927),0.);}
 else if(uDo==1){if(vP.z<.016+sqrt(max(1.-dot(vP.xy,vP.xy),0.)))discard;o=vec4(0.);}
 else{float s=0.;for(int i=0;i<16;i++){float a=float(i)*2.4,r=sqrt((float(i)+.5)/16.)*.0204;s+=textureLod(uFrom,vP.xy*.5+.5+r*vec2(cos(a),sin(a)),0.).r;}o=vec4(s/16.);}
}`;

// ---- The globe

/** What the shaders of the globe share: the eye, the width of a pixel at distance 1, the sun, the inks, the spacing of the lines and the time. */
const SCENE = PLACE + `uniform vec3 uX,uSun,uInk,uPap;uniform float uPix,uP,uT;in vec3 vP;out vec4 o;
`;
const SHELL = `layout(location=0) in vec3 aP;uniform mat4 uVP;out vec3 vP;void main(){vP=aP;gl_Position=uVP*vec4(aP,1.);}`;

const WELL =
  PLACE +
  `layout(location=0) in vec2 aP;layout(location=1) in vec2 aJ;uniform mat4 uVP;uniform float uTurn;out vec3 vP;out vec2 vQ;flat out ivec2 vJ;
void main(){
 // Where the wall comes out of the ground: see brim().
 vec2 u=vec2(cos(aP.x+uTurn),sin(aP.x+uTurn));float foot=HOLE-SLOPE*DEEP,A=1.+SLOPE*SLOPE,B=SLOPE*(dot(EYE,u)+foot),C=dot(EYE,EYE)+2.*foot*dot(EYE,u)+foot*foot-1.;
 float z=min(ROOF-aP.y/K,(sqrt(B*B-A*C)-B)/A);
 vP=vec3(EYE+u*(foot+SLOPE*z)*${num(1 / Math.cos(Math.PI / ROUND))},z);vQ=vec2(aP.x,(ROOF-z)*K);vJ=ivec2(aJ);gl_Position=uVP*vec4(vP,1.);
}`;
/**
 * The wall of the eye, from inside: billows of cloud wound down it like
 * overlapping scales. Each hangs over the next and over the turn below, so it
 * is light at its brow and dark where it goes under another. The lines run
 * round it.
 */
const WALL =
  ENG +
  SCENE +
  `in vec2 vQ;flat in ivec2 vJ;uniform vec4 uB[${COUNT}];
void main(){
 const float LINES=8.,LOBES=8.;
 // A pixel covers w across the wall and w over the slant down it; we fall down the middle, so that is exact.
 // The mesh has flat sides. On along the ray by t, and we are on the round wall.
 vec3 E=vP-uX,p=E/length(E);vec2 v=vP.xy-EYE,Q=vQ;float r=length(v),t=(HOLE+SLOPE*(vP.z-DEEP)-r)/(dot(v,p.xy)/r-SLOPE*p.z);E+=p*t;v+=p.xy*t;Q.y-=p.z*t*K;
 float w=length(E)*uPix;vec2 px=w*vec2(1./r,K/(length(E.xy)/-E.z+SLOPE)); // in angle and in turns
 // From the front billow back: the first that covers us is the one we see.
 float d=2.,dim=1.;vec2 e=vec2(1.),R=e;
 for(int c=0;c<8;c++){
  int j=((c<4?vJ.x:vJ.y)>>(6*(c&3)))&63;if(j==63)break;
  vec4 b=uB[j];vec2 q=Q-b.xy;q.x-=TAU*floor(q.x/TAU+.5);R=mix(vec2(${num(WIDTH[0])},${num(HEIGHT[0])}),vec2(${num(WIDTH[1])},${num(HEIGHT[1])}),b.z);e=q/R;d=length(e);
  if(d>${num(SHADE)})continue; // too far off even to throw a shadow here
  // Puffs round its edge, deeper below, where we see them from above and they would look flat.
  if(d>.25){float x=2.*fract((atan(e.y,e.x)/TAU+b.w)*LOBES)-1.,k=e.y/d;d/=1.-mix(.13,${num(PUFF)},k*k)*(1.-sqrt((1.-x*x)*(1.-x*x)+.03))*smoothstep(.25,1.,d);}
  if(d<=1.)break;
  dim=min(dim,(d-1.)*3.);
 }
 float h=LINES*R.y*(d-1.),g=LINES*R.y*length(e/R*px)/length(e);
 t=mix(.04,1.,smoothstep(.1,.95,d)*smoothstep(-.4,.5,e.y)*smoothstep(0.,1.,dim))*(.775-.275*dot(normalize(v),normalize(uSun.xy)))*mix(1.,.3,smoothstep(.35,1.,Q.y/TURNS));
 t*=1.-smoothstep(.2,.5,px.y*uP); // billows too small to draw stay dark
 o=vec4(mix(uInk,uPap,eng(h,g,clamp(t,0.,1.),uP)*clamp(.5-h/g,0.,1.)),1.);
}`;

/** Sea, land and, with STORM, the storm. Or, with uAir, the edge of the air: a line a hair above the ground, thicker toward the sun. */
const GROUND =
  ENG +
  SCENE +
  `uniform mat3 uG;uniform vec3 uPole;uniform float uLow,uStir,uCast,uAir;uniform sampler2D uLand,uVeil,uNoise;
// The wind. Every engraved line carries its own train of gusts, blunt in front and long behind, so the lines themselves seem
// to run: west in the trades, east nearer the poles, and round the storm against the clock. uLow is the storm's latitude.
float wind(float h,float g,float lon){
 float l=log2(max(g*uP,1e-9)),n=floor(l),s=exp2(n),x=h/s,j=2.*floor(x*.5+.5);
 if(abs(x-j)>.5+.5*(l-n))j=2.*floor(x*.5)+1.; // the line this pixel belongs to, as eng() draws them
 float y=j*s,lat=y/1.5,way=abs(lat)>.53||lat<uLow&&lat>uLow-.35?1.:-1.;
 vec2 r=fract(sin(y*vec2(917.3,431.7))*43758.5453);
 float u=way*lon*.9+r.x*9.-uT*(.25+.12*r.y),c=floor(u),q=fract(sin(c*12.9898+y*78.233)*43758.5453),z=(1.-u+c)/mix(.45,1.,q);
 return z<1.?smoothstep(0.,.12,z)*(1.-z)*(1.-z)*mix(.4,1.,fract(q*7.)):0.;
}
void main(){
 // The mesh only says where to look. The ray from uX along d meets the true ball at n, and a pixel there is w wide.
 vec3 d=normalize(vP-uX);float b=dot(uX,d),lim=sqrt(max(0.,dot(uX,uX)-b*b));
 if(uAir>0.){o=vec4(mix(uInk,uPap,clamp(.5+(abs(lim-1.018)-.0008-.0035*smoothstep(-.5,.7,dot(normalize(uX-d*b),uSun)))/(b*uPix),0.,1.)),1.);return;}
 float D=b*b-dot(uX,uX)+1.,up=sqrt(max(D,0.)),far=-b-up,w=far*uPix/max(up,.02);vec3 n=uX+d*far;
 float light=smoothstep(-.1,.34,dot(n,uSun));
 if(light>0.)light*=1.-uCast*(1.-textureLod(uVeil,.5+.5*vec2(dot(n,vec3(${SUN_X.map(num)})),dot(n,vec3(${SUN_Y.map(num)}))),0.).r);
 // Where this is about the eye of the storm, as seen from rest.
 vec2 v=(n.xy-EYE)*(FAR-ROOF)/(FAR-n.z);float r=length(v);
#ifdef STORM
 // A round core and two long arms, on the ribbon's own spiral. ph is the angle round an arm, x how far out we are.
 float lr=log(max(r,1e-4)),ph=atan(v.y,v.x)+lr/WIND-uT*.64,x=(lr-log(LIP))/.6,ld=log2(max(w/max(r,1e-3)/TAU*128.,1.));vec2 q=vec2(ph/TAU,lr*.32+uT*.06);
 float n1=textureLod(uNoise,q*2.,ld+1.).x,n2=textureLod(uNoise,q*vec2(6.,5.)+.37+n1*.15,ld+2.5).x,n3=textureLod(uNoise,q*vec2(16.,13.)+.71+n2*.1,ld+3.9).x;
 float rim=.67+.25*cos(2.*ph)+.315*n1-.1575-x,body=rim+.23*n2+.155*n3-.1925,fb=max(fwidth(body),1e-5),gap=clamp((rim+.17)/max(fwidth(rim),1e-5)+.5,0.,1.);
 // Its arms are rolls of cloud, light on the side of the sun, torn by streaks, over a calm dark edge where they lift off the sea.
 vec2 u=v/max(r,1e-4),s=(u/WIND+vec2(-u.y,u.x))/max(r,1e-4)*8./TAU;float gs=length(vec2(dot(s,dFdx(v)),dot(s,dFdy(v))));
 float t=.86+.34*sin(2.*ph)*dot(u,normalize(uSun.xy))*smoothstep(0.,.4,x)-.75*smoothstep(.5,.85,n3*.6+n2*.4);
#endif
 // The ground is cut along the parallels, thick over land and thin over sea, and the storm stirs them round with it. m is n along the storm's axes.
 float a=uStir*exp(-pow(max(r-LIP,0.)/.2,1.3)),ca=cos(a),sa=sin(a);vec3 m=vec3(dot(n,vec3(${ACROSS.map(num)})),n.y,dot(n,vec3(${UP.map(num)})));m.xy=vec2(m.x*ca-m.y*sa,m.x*sa+m.y*ca);
 float h=asin(clamp(dot(m,uPole),-1.,1.))*1.5,gh=gr(h);
 vec3 g=uG*n,map=textureLod(uLand,.5+g.xy*inversesqrt(max(.5+.5*g.z,1e-4))*${num(0.5 / SPAN)},log2(max(w*200.,1.))).rgb; // equal areas, see DRAWN
 float shore=clamp((map.r-.46)/max(fwidth(map.r),1e-4)+.5,0.,1.),coast=(map.b-.46)/max(fwidth(map.b),1e-4),tone=0.;
 if(shore<1.&&light>0.){ // the sea stops short of the coast, so that is crisp; lakes stay black
  float glint=max(dot(n,normalize(uSun-d)),0.),g3=glint*glint*glint,gust=wind(h,gh,atan(m.x,m.z*uPole.y-m.y*uPole.z));
  tone=eng(h,gh,(.02+.24*g3*g3*g3+.6*gust*smoothstep(.05,.35,up))*light*clamp(.5-coast-uP*.3,0.,1.),uP)*(1.-shore);
 }
 // Hills show only where the lines are fine enough to draw them. Land keeps a little light at night, so its shape is never lost.
 if(shore>0.)tone+=eng(h,gh,clamp(.85+1.1*(map.g-.502)*smoothstep(.022,.013,w*uP),.2,1.)*max(light,.15),uP)*shore;
#ifdef STORM
 tone=mix(tone*(1.-gap),eng(ph*8./TAU,gs,clamp(t,.12,1.)*light,uP),clamp(body/fb+.5,0.,1.));
#endif
 tone*=clamp((1.-lim)/(-b*uPix)+.5,0.,1.);
 o=vec4(mix(uInk,uPap,tone),1.);
}`;
