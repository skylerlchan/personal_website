import { CREAM, INK, ORANGE, type Kit, type Shadow } from "./engrave";
import type { Gfx, Prog } from "./gl";
import type { Geo } from "./geo";
import { clamp, m4, mix, relax, spline, v3, type M4, type RGB, type V2, type V3 } from "./math";

/** A rectangle in CSS pixels. */
export type Rect = { x0: number; y0: number; x1: number; y1: number };
/** The screen a world is laid out for. */
export type Env = {
  W: number;
  H: number;
  phone: boolean;
  /** Where this world's words sit at rest: the whole block, and each line. Keep the subject clear of them. */
  words: Rect;
  lines: Rect[];
  /** Elements in the words marked data-mark="name". */
  marks: Record<string, Rect>;
  /** The part of the screen that is free for the subject: above the words on a phone, beside them on a wide screen, where the bar and the button float over its lower right corner. */
  free: Rect;
  /** Where the "Ask my AI anything" button floats, over everything. */
  ask: Rect;
};
/** A camera in some world: it looks down -z, turned by psi. c is where the view axis meets the screen, in CSS pixels. */
export type Cam = { X: V3; f: number; c: V2; psi: number };
/** What a world gets when it is drawn. */
export type View = {
  cam: Cam;
  /** World to clip. */
  vp: M4;
  /** The part of the screen it can be seen in, in clip space. */
  box: [number, number, number, number];
  /** 0: we are in it. 1: seen through its window. 2: a window in a window. */
  lvl: number;
  shadow: Shadow;
};
/**
 * The way out: centre and radius in camera-aligned world units, and, unless it
 * faces the camera squarely, the matrix that takes a unit disc onto it. Seen
 * at an angle it is an oval: r is then its larger half width, and it has to be
 * round and facing us by the time we fall through.
 */
export type Portal = { p: V3; r: number; M?: M4; shut?: boolean };
/** A place the line goes through, in scene coordinates: half width there, and which way its upper face looks. */
export type Knot = { p: V3; w: number; up: V3 };
/** The line as laid: points, half widths, normals and length so far, to place things along it. */
export type Laid = { P: V3[]; W: number[]; U: V3[]; S: number[]; at(s: number): { p: V3; dir: V3; up: V3; side: V3; w: number } };

/**
 * One station of the site: a scene with a round way in and a round way out.
 *
 * Coordinates. A world may use any units. Its camera at rest sits at X and
 * looks down -z. The way in is a round window behind that camera, at
 * z = X[2] + e, centred on `axis`, with radius `win`. The way out is
 * portal(): a disc in the scene whose nominal radius is `hole`. The next
 * world is drawn inside it, and falling through it is seamless because the
 * two discs are the same disc.
 *
 * Most worlds call rest() from layout() and then model in natural
 * coordinates (y up, on the ground), using St to go from those to the
 * camera-aligned world.
 */
export abstract class World {
  /** The flat ground colour. */
  bg: RGB = INK;
  near = 0.05;
  far = 100;

  // The camera at rest. rest() fills these in.
  f = 720;
  X: V3 = [0, 0, 1];
  c: V2 = [0, 0];
  axis: V2 = [0, 0];
  /** Distance from the eye to the subject. */
  dt = 1;
  /** Distance from the eye back to the window it came in by. */
  e = 0.28;
  /** Softness of the pass through the window. */
  h0 = 0.16;
  /** Radius of the window we came in by. */
  win = 1;
  /** Nominal radius of the way out. */
  hole = 0.1;
  /** The camera slides sideways to its resting place from this point of the arrival on. */
  lat0 = 0.6;
  /** Over which part of the leaving fall the way out drifts to the middle of the screen. */
  pan: V2 = [0.06, 1];

  /** Where the line crosses the rim of the window we came in by, and of the way out: radians, y up. Set by the route. */
  inA = Math.PI / 2;
  outA = Math.PI / 2;
  /** The line's colour as it comes in and as it goes out: the one of the three inks neither ground uses. Set by the route. */
  lineIn: RGB = CREAM;
  lineOut: RGB = CREAM;

  /** Set each frame before update(): 0 to 1 as we fall out of this world, and as we fall into it. */
  leave = 0;
  arrive = 0;
  /** Set with them. 1: somebody wants to see what is in the way out, though we are still at rest: a finger is on a name, or we are about to fall into a world that does not follow on the route. A way out that is shut or behind something then has to show itself. */
  ajar = 0;
  /** The ground of the world in the way out. */
  into: RGB = INK;
  /** Through the way out of another world a picture is seen from straight ahead. One that has its middle elsewhere says where to look from: so far to the side and up, for every unit of distance from the window. See centre(). */
  aim: V2 = [0, 0];
  /** What there is to see of it in a small round window of the bar: a scene point, and how much around it. Without this it is whatever stands in the middle. */
  detail?: [at: V3, r: number];
  stamp = -1;
  /** The programs it cannot be shown without, if that is not all of its own and the shapes of the kit. The others draw the same faster, or what comes later: ask g.has() for them. */
  first?: Prog[];

  /** Scene to camera-aligned world, and back. */
  St: M4 = m4.id();
  Si: M4 = m4.id();

  constructor(
    readonly g: Gfx,
    readonly k: Kit,
  ) {}

  /** Make the shapes, if they are not there yet, and place the camera and whatever else depends on the screen. Called before the first picture, and again whenever the screen has changed. In steps, if it takes more than a few milliseconds: see docs/STYLE.md, section 8. */
  abstract layout(env: Env): void | Generator<void>;
  /** Animate. t is seconds since the page opened, dt since the last frame. Read leave and arrive here. */
  update?(t: number, dt: number): void;
  /** Draw shadow maps here, never in draw(). */
  shade?(s: Shadow): void;
  /** The way out, in camera-aligned world coordinates (send scene points through St). */
  abstract portal(): Portal;
  abstract draw(v: View): void;
  /** Drawn after the next world, over everything in this one's window. No depth test. */
  over?(v: View): void;

  /**
   * Put the camera at rest: scene point `focus` lands on screen point `at`
   * (CSS pixels), one scene unit is `px` pixels there, seen from `yaw` and
   * `pitch` (radians; positive pitch looks down on it). A longer `f` is a
   * flatter picture.
   */
  protected rest(env: Env, o: { focus: V3; at: V2; px: number; yaw?: number; pitch?: number; f?: number; win?: number }) {
    const f = (this.f = o.f ?? (env.phone ? 720 : 1050));
    const d = (this.dt = f / o.px);
    this.St = m4.mul(m4.X(o.pitch ?? 0), m4.Y(o.yaw ?? 0));
    this.Si = m4.rigidInv(this.St);
    const p = m4.pt(this.St, o.focus);
    this.X = [p[0], p[1], p[2] + d];
    this.c = o.at;
    this.axis = [p[0] + (env.W / 2 - o.at[0]) / o.px, p[1] - ((env.free.y0 + env.free.y1) / 2 - o.at[1]) / o.px];
    this.e = d * 0.26;
    this.h0 = d * 0.17;
    this.win = o.win ?? (env.phone ? env.W * 0.5 : env.H * 0.36) / o.px;
    this.near = d * 0.012;
    this.far = d * 40;
    this.aim = [0, 0];
  }

  /**
   * Seen from afar, through the way out of another picture: put the scene
   * point p in the middle of that window, or x to the right and y up from
   * there, in radii of it. For a picture that does not stand in the middle
   * of its own screen. Call it in layout(), once axis and win are set.
   */
  protected centre(p: V3, x = 0, y = 0) {
    const q = m4.pt(this.St, p);
    const d = this.X[2] + this.e - q[2];
    this.aim = [(this.axis[0] - q[0] + x * this.win) / d, (this.axis[1] - q[1] + y * this.win) / d];
  }

  /**
   * The scene point that is seen at rest at screen point (x, y), in CSS
   * pixels, k times as far from the eye as the subject. The way to compose
   * for every screen: say where on the picture a thing goes, get back where
   * in the scene that is.
   */
  protected seen(x: number, y: number, k = 1): V3 {
    const d = this.dt * k;
    return m4.pt(this.Si, [this.X[0] + ((x - this.c[0]) * d) / this.f, this.X[1] - ((y - this.c[1]) * d) / this.f, this.X[2] - d]);
  }

  /** The other way round: where a scene point is seen at rest, in CSS pixels, and how many times as far away as the subject. */
  protected shot(p: V3): V3 {
    const q = m4.pt(this.St, p);
    const d = this.X[2] - q[2];
    return [this.c[0] + ((q[0] - this.X[0]) * this.f) / d, this.c[1] - ((q[1] - this.X[1]) * this.f) / d, d / this.dt];
  }

  /**
   * For a picture that would run into the words in a small window. Given the
   * vertices of its outermost part, as it now stands: the nearest place to
   * the right, and the largest size, at which it is clear of every line.
   */
  protected aside(env: Env, v: number[], at: V2, px: number, most = 0.06): [V2, number] {
    const P: V2[] = [];
    for (let i = 0; i < v.length; i += 30) {
      const [x, y, k] = this.shot([v[i], v[i + 1], v[i + 2]]);
      if (k > 0.2) P.push([(x - at[0]) / px, (y - at[1]) / px]);
    }
    for (let k = 1; k > 0.4; k *= 0.95)
      for (let s = 0; s <= most; s += 0.015) {
        const x = at[0] + s * env.W;
        if (!P.some(([u, w]) => env.lines.some((r) => x + u * px * k > r.x0 - 12 && x + u * px * k < r.x1 + 12 && at[1] + w * px * k > r.y0 && at[1] + w * px * k < r.y1 + 4))) return [[x, at[1]], px * k];
      }
    return [at, px];
  }

  /** The camera for that, as large as a circle of radius r around c, in CSS pixels. It stands where it does at rest: only the lens is another. */
  portrait(c: V2, r: number): Cam {
    const { detail, dt, f } = this;
    const [x, y, far] = detail ? this.shot(detail[0]) : [...this.c, 1];
    const k = r / (((detail ? detail[1] / far : 0.75 * this.win) * f) / dt);
    return { X: this.X, psi: 0, f: f * k, c: [c[0] + (this.c[0] - x) * k, c[1] + (this.c[1] - y) * k] };
  }

  /** Common camera values for drawing in scene coordinates. */
  protected scene(v: View) {
    return { vp: m4.mul(v.vp, this.St), eye: m4.pt(this.Si, v.cam.X), px: v.cam.f * this.g.dpr };
  }

  /**
   * Where the line comes in: the point on the window's rim, in scene
   * coordinates, with its half width there and the direction into the scene.
   */
  entry(k = 1): { p: V3; w: number; dir: V3 } {
    const a = this.inA;
    const p: V3 = [this.axis[0] + this.win * k * Math.cos(a), this.axis[1] + this.win * k * Math.sin(a), this.X[2] + this.e];
    return { p: m4.pt(this.Si, p), w: this.win * RIM, dir: m4.dir(this.Si, [0, 0, -1]) };
  }

  /**
   * Lay the line as a ribbon: in over the rim of the window behind us, through
   * your knots, and onto the rim of the way out where the next world picks it
   * up. Adds it to geo and returns the path, so things can sit on it. Leave
   * `from` or `to` false to begin or end at your own knots. Call it from
   * layout(), after rest() and once `hole` is set.
   */
  protected lay(geo: Geo, knots: Knot[], part: number, mat: number, o: { from?: boolean; to?: boolean; thick?: number; steps?: number; smooth?: number; nv?: number } = {}): Laid {
    const K = [...knots];
    const inn = (v: V3) => v3.norm(m4.dir(this.Si, v));
    if (o.from !== false) {
      const c = Math.cos(this.inA);
      const s = Math.sin(this.inA);
      const face = inn([-c, -s, 0.25]);
      const a = this.entry();
      K.unshift({ p: a.p, w: a.w, up: face }, { p: v3.add(this.entry(0.98).p, v3.mul(a.dir, this.e * 0.55)), w: a.w, up: face });
    }
    if (o.to !== false) {
      const { p, r } = this.portal();
      const c = Math.cos(this.outA);
      const s = Math.sin(this.outA);
      const at = (k: number, z: number) => m4.pt(this.Si, [p[0] + r * k * c, p[1] + r * k * s, p[2] + r * z]);
      const up = inn([c * 0.5, s * 0.5, 1]);
      K.push({ p: at(2, 0.5), w: r * RIM * 1.3, up }, { p: at(1.25, 0.16), w: r * RIM, up }, { p: at(0.99, 0.01), w: r * RIM, up });
    }
    const n = o.steps ?? 12;
    const V = spline(
      K.map((k) => [...k.p, ...k.up, Math.log(k.w)]),
      n,
    );
    if (o.smooth) relax(V, o.smooth);
    const P = V.map((q): V3 => [q[0], q[1], q[2]]);
    const U = V.map((q) => v3.norm([q[3], q[4], q[5]]));
    const W = V.map((q) => Math.exp(q[6]));
    const N = P.length - 1;
    const thick = o.thick ?? 0.05;
    geo.band(P, (t) => W[Math.round(t * N)], (t) => W[Math.round(t * N)] * thick, U, 0, part, mat, o.nv ?? 16);
    return along(P, W, U);
  }
}

/** Points of a polyline at a given length along it. */
function along(P: V3[], W: number[], U: V3[]): Laid {
  const S = [0];
  for (let i = 1; i < P.length; i++) S.push(S[i - 1] + v3.len(v3.sub(P[i], P[i - 1])));
  return {
    P,
    W,
    U,
    S,
    at(s) {
      let i = 1;
      while (i < S.length - 1 && S[i] < s) i++;
      const k = clamp((s - S[i - 1]) / (S[i] - S[i - 1] || 1));
      const dir = v3.norm(v3.sub(P[i], P[i - 1]));
      const u = v3.mix(U[i - 1], U[i], k);
      const up = v3.norm(v3.sub(u, v3.mul(dir, v3.dot(u, dir))));
      return { p: v3.mix(P[i - 1], P[i], k), dir, up, side: v3.cross(dir, up), w: mix(W[i - 1], W[i], k) };
    },
  };
}

/** Half width of the line where it crosses the rim of a window, as a share of the window's radius. Both sides of every window agree on it. */
export const RIM = 0.055;
/** The ink neither ground uses. */
export const third = (a: RGB, b: RGB): RGB => [INK, CREAM, ORANGE].find((c) => c !== a && c !== b) ?? CREAM;
export type Factory = new (g: Gfx, k: Kit) => World;
