import { CREAM, INK, ORANGE, type Kit } from "../engrave";
import type { Gfx } from "../gl";
import { greeting, type Letters } from "../greeting";
import { m4, mix, relax, spline, ss, v3 } from "../math";
import { RIM, World, type Env, type Portal, type View } from "../world";
import { drawSheet, flourish, gulp, inkMesh, joined, pagePrograms, strokes, type Ink, type Stroke } from "./writing";

const P = strokes(0.13); // room for the dot of the i
/** The greeting. The m ends short of the last stroke, which passes close by. */
export const HI: Letters = { ...P, m: P.m.slice(0, -7) };

/** "hi, I'm Skyler", written in light on ink. The dot of the i is the way in. */
export class Hello extends World {
  private p: ReturnType<typeof pagePrograms>;
  private ink: Ink | null = null;
  private em = 100;
  private t = 0;

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.p = pagePrograms(g);
    this.first = [this.p.tube, this.p.paper];
    this.near = 3;
    this.far = 200000;
  }

  *layout(env: Env) {
    const { W, H, phone } = env;
    const f = (this.f = phone ? 720 : 1100);
    const q = greeting(W, H, phone, env.words.y0, f, HI, this.inA, this.outA, spline, relax);
    const { em, r, pen, lines } = q;
    this.em = em;
    this.hole = r;
    this.X = [0, 0, f];
    this.c = q.D;
    this.dt = f;
    this.e = f * 0.25;
    this.h0 = f * 0.16;
    this.axis = q.axis;
    this.win = q.win;
    this.aim = [0, 0];
    if (!phone) this.centre([...q.axis, 0], 0.2); // the name, without the line that leads to it

    // The strokes float above the paper, some nearer to the eye than others.
    const word = (k: keyof Letters, a: number, b: number): Stroke => ({ pts: lines[k], r: () => pen, lam: (t) => mix(a, b, t) });
    const near = phone ? 0.5 : 0.68;
    const rim = this.win * RIM;
    this.g.free(this.ink);
    this.ink = yield* inkMesh(
      this.g,
      [
        joined([{ free: true, pts: q.way, r: (t) => mix(rim, pen * 0.985, ss(0, 0.62, t)) }, word("h", 0.985, 0.95)], f, q.way.length - 1),
        word("c", 0.95, 0.95),
        word("I", 0.93, 0.86),
        word("a", 0.86, 0.86),
        word("m", 0.84, 0.78),
        word("S", phone ? 0.7 : 0.77, phone ? 0.62 : 0.74),
        joined([word("k", phone ? 0.62 : 0.74, near), flourish(q.sweep, r, f, pen, near, [Math.cos(this.outA), Math.sin(this.outA)])], f),
      ],
      f,
      em,
    );
  }

  update(t: number) {
    this.t = t;
  }
  portal(): Portal {
    return { p: [0, 0, 0], r: this.hole * gulp(this.t, (1 - ss(0, 0.08, this.leave)) * ss(0.94, 1, this.arrive)) };
  }

  draw(v: View) {
    drawSheet(this.g, this.p, v, this.f, {
      ink: this.ink!,
      ground: INK,
      line: CREAM,
      first: this.lineIn,
      rings: CREAM,
      // The rings are speed, not wallpaper: at rest the ground behind the name is bare.
      speed: 0.55 * Math.max(ss(0.03, 0.3, this.leave), 1 - ss(0.7, 0.97, this.arrive)),
      reach: 1e9,
      t: this.t,
      em: this.em,
      dot: this.hole,
      shadow: 0,
      fall: [0.02, -0.03],
      key: v3.norm([-0.45, 0.75, 0.5]),
    });
  }

  over(v: View) {
    // Whatever goes on inside it, the dot of the i stays a dot: it has a rim. As we fall that closes onto the edge of the hole.
    const k = 1 - ss(0.05, 0.24, this.leave);
    if (k > 0.01) this.k.ring(m4.mul(v.vp, m4.S(this.portal().r * 1.1)), mix(1 / 1.1, 0.92, k), 0.07 * k, ORANGE);
  }
}
