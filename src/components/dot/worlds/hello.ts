import { CREAM, INK, type Kit } from "../engrave";
import type { Gfx } from "../gl";
import { clamp, mix, relax, spline, ss, v3, type V2, type V3 } from "../math";
import { World, type Env, type Portal, type View } from "../world";
import { drawSheet, flourish, gulp, inkMesh, joined, pagePrograms, strokes, type Ink, type Stroke } from "./writing";

const GAP = 0.13;
const PEN = strokes(GAP);
/** When the page opens the pen writes the greeting: from, to, in seconds. Quick: nobody came to watch a page load. */
const WRITE = [0, 1.05];

/** "hi, I'm Skyler", written in light on ink. The dot of the i is the way in. */
export class Hello extends World {
  readonly id = "intro";
  private p: ReturnType<typeof pagePrograms>;
  private ink: Ink | null = null;
  private em = 100;
  private t = 0;
  /** Written as the page opens, rather than there already. */
  private live: boolean | null = null;

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.p = pagePrograms(g);
    this.near = 3;
    this.far = 200000;
  }

  layout(env: Env) {
    const { W, H, phone, words } = env;
    const f = (this.f = phone ? 720 : 1100);
    // Two lines on a phone, one on a wide screen. x1, b1 and x2, b2 are where the em box of each line starts.
    let em: number;
    let x1: number;
    let b1: number;
    let x2: number;
    let b2: number;
    if (phone) {
      const top = 50;
      const low = words.y0 - Math.max(20, H * 0.034);
      em = Math.min(((W - 14) * 0.885) / 2.6, (low - top) / 2.86); // the line at the side takes a little of the width
      b1 = mix(top + 1.18 * em, low - 1.68 * em, 0.42);
      x1 = W * 0.075 - 0.521 * em;
      x2 = W * 0.075 + 0.013 * em;
      b2 = b1 + 1.17 * em;
    } else {
      em = Math.min(W * 0.158, H * 0.29);
      b1 = b2 = Math.min(H * 0.53, words.y0 - 0.72 * em - 10); // where it comes in from the left, the line hangs that far below the name
      const x0 = (W - 5.28 * em) / 2;
      x1 = x0 - 0.521 * em;
      x2 = x0 + (2.84 + GAP - 0.521) * em;
    }
    this.em = em;
    const D: V2 = [x1 + (0.905 + GAP) * em, b1 - 0.52 * em];
    const r = (this.hole = em * 0.185);
    this.X = [0, 0, f];
    this.c = D;
    this.dt = f;
    this.e = f * 0.25;
    this.h0 = f * 0.16;
    this.axis = [W / 2 - D[0], D[1] - (phone ? b1 + 0.2 * em : b1 - 0.2 * em)];
    this.win = phone ? Math.max(W * 0.49, em * 1.36) : em * 2.72;

    const pw = Math.max(2.6, em * 0.031);
    const L: Stroke[] = [];
    const word = (k: keyof typeof PEN, x0: number, base: number, a: number, b: number, cut = 0): Stroke => {
      const s = PEN[k];
      return { pts: s.slice(0, s.length - cut).map(([x, y]): V2 => [x0 + x * em - D[0], D[1] - base + y * em]), r: () => pw, lam: (t) => mix(a, b, t) };
    };
    // The line arrives from the page before, over our left shoulder, and runs straight into the h.
    const h = word("h", x1, b1, 0.985, 0.95);
    const at = (i: number): V3 => {
      const [x, y] = h.pts[i];
      const l = h.lam!(i / (h.pts.length - 1));
      return [x * l, y * l, f * (1 - l)];
    };
    const back = v3.norm(v3.sub(at(0), at(5)));
    const rim = this.entry();
    const left = -D[0];
    const K: V3[] = [rim.p, [rim.p[0] * 0.98 - 20, rim.p[1] - this.win * 0.35, f * 0.9], [left * 1.25 - 90, -1.5 * em, f * 0.42], [left - 60, -1.25 * em, f * 0.16], v3.add(at(0), [Math.min(-0.3 * em, left * 0.55 + 0.1 * em), -0.42 * em, f * 0.03]), v3.add(at(0), v3.mul(back, 0.2 * em)), at(0)];
    const way = relax(spline(K, 14), 60) as V3[];
    L.push(joined([{ free: true, pts: way, r: (t) => mix(rim.w, pw * 0.985, ss(0, 0.62, t)) }, h], f, way.length - 1));
    L.push(word("c", x1, b1, 0.95, 0.95), word("I", x1, b1, 0.93, 0.86), word("a", x1, b1, 0.86, 0.86), word("m", x1, b1, 0.84, 0.78, 7));
    const near = phone ? 0.5 : 0.68;
    L.push(word("S", x2, b2, phone ? 0.7 : 0.77, phone ? 0.62 : 0.74));
    // The last stroke runs on from the r, sweeps back over the name and dots the i.
    const e = PEN.k[PEN.k.length - 1];
    const s: V2 = [x2 + e[0] * em - D[0], D[1] - b2 + e[1] * em];
    const edge = W - D[0] - (phone ? 26 + 0.05 * em : 0.09 * em); // as far right as the stroke may go: a phone needs room for the line at the side
    const sweep: V2[] = phone
      ? [s, [mix(s[0], edge, 0.62), s[1] + 0.22 * em], [edge, s[1] + 0.66 * em], [edge - 0.03 * em, s[1] + 1.12 * em], [edge - 0.24 * em, s[1] + 1.56 * em], [1.3 * em, 0.58 * em], [0.86 * em, 0.67 * em], [0.45 * em, 0.61 * em], [0.15 * em, 0.41 * em], [0, r * 0.86]]
      : [s, [s[0] + 0.13 * em, s[1] + 0.22 * em], [s[0] + 0.2 * em, s[1] + 0.52 * em], [s[0] + 0.08 * em, s[1] + 0.86 * em], [s[0] - 0.32 * em, s[1] + 1.12 * em], [2.9 * em, 0.86 * em], [1.8 * em, 0.84 * em], [em, 0.74 * em], [0.46 * em, 0.56 * em], [0.14 * em, 0.36 * em], [0, r * 0.86]];
    L.push(joined([word("k", x2, b2, phone ? 0.62 : 0.74, near), flourish(sweep, r, f, pw, near, [Math.cos(this.outA), Math.sin(this.outA)])], f));
    this.g.free(this.ink);
    this.ink = inkMesh(this.g, L, f, em);
  }

  update(t: number) {
    // On a fresh visit the first frame is a step into the dot.
    this.live ??= t < 0.3 && this.leave > 0.1;
    this.t = t;
  }
  /** Seconds on the pulse's clock: it starts once the pen has landed. */
  private get beat() {
    return this.live ? this.t - WRITE[1] - 0.2 : this.t;
  }
  portal(): Portal {
    return { p: [0, 0, 0], r: this.hole * gulp(this.beat, (1 - ss(0, 0.08, this.leave)) * ss(0.94, 1, this.arrive)) };
  }

  draw(v: View) {
    const ink = this.ink!;
    const w = clamp((this.t - WRITE[0]) / (WRITE[1] - WRITE[0]));
    drawSheet(this.g, this.p, v, this.f, {
      ink,
      ground: INK,
      line: CREAM,
      first: this.lineIn,
      rings: CREAM,
      // The rings are speed, not wallpaper: at rest the ground behind the name is bare.
      speed: 0.55 * Math.max(ss(0.03, 0.3, this.leave), 1 - ss(0.7, 0.97, this.arrive)),
      reach: this.live && w < 1 ? mix(ink.lead * 0.92, ink.run * 1.01, w * (0.5 + 0.9 * w - 0.4 * w * w)) : 1e9,
      t: this.beat,
      em: this.em,
      dot: this.hole,
      shadow: 0,
      fall: [0.02, -0.03],
      key: v3.norm([-0.45, 0.75, 0.5]),
    });
  }
}
