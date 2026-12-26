import { CREAM, INK, type Kit } from "../engrave";
import type { Gfx } from "../gl";
import { clamp, mix, relax, spline, ss, v3, type V2, type V3 } from "../math";
import { World, type Env, type Portal, type View } from "../world";
import { drawSheet, flourish, gulp, inkMesh, joined, pagePrograms, strokes, type Ink } from "./writing";

const PEN = strokes();

/**
 * "Say hi." A blank sheet; the line comes in and signs it. The dot of the i
 * holds the first page, so the way on is the way back to the start.
 */
export class Page extends World {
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
    const { W, H, phone, words, free, marks } = env;
    const f = (this.f = phone ? 720 : 1100);
    // The dot belongs to the printed "hi": it sits over the dotless i, wherever that is on this screen.
    const i = marks.i ?? { x0: W * 0.78, x1: W * 0.8, y0: H * 0.12, y1: H * 0.26 };
    const base = marks.base?.y1 ?? i.y1;
    const size = (i.y1 - i.y0) / 1.3; // the em: a line of this typeface is 1.3 of it tall
    const r = (this.hole = size * 0.15);
    const D: V2 = [(i.x0 + i.x1) / 2 + size * 0.025, base - size * 0.605 - r];
    this.X = [0, 0, f];
    this.c = D;
    this.dt = f;
    this.e = f * 0.28;
    this.h0 = f * 0.16;
    this.axis = [W / 2 - D[0], D[1] - H * 0.45];
    this.win = phone ? W * 0.5 : H * 0.42;
    // The dot is the one thing to see here from afar, so it stands well inside the window.
    this.aim = [(0.75 * this.axis[0]) / (this.dt + this.e), (0.75 * this.axis[1]) / (this.dt + this.e)];

    // The signature: under the headline on a phone, beside it on a wide screen.
    const x0 = phone ? W * 0.09 : Math.max(free.x0, i.x1 + W * 0.05);
    const x1 = phone ? W * 0.9 : W * 0.945;
    const y0 = phone ? free.y0 + 8 : Math.max(H * 0.2, 84);
    const y1 = phone ? words.y0 - 18 : H * 0.8;
    // Beside the headline the last stroke needs room to swing out to the right as well.
    const em = (this.em = Math.min((x1 - x0) / (phone ? 2.32 : 2.52), (y1 - y0) / 1.2));
    const sx = phone ? (x0 + x1) / 2 - 1.16 * em : x0 + ((x1 - x0) - 2.52 * em) / 2;
    const sy = (y0 + y1) / 2 + 0.135 * em;
    const at = ([x, y]: V2): V2 => [sx + x * em - D[0], D[1] - sy + y * em];
    const pw = Math.max(2.6, em * 0.033);
    // The S is written from its foot up, so the line can run straight into it.
    const S = [...PEN.S].reverse().map(at);
    const lift = 0.985;
    const s0: V3 = [S[0][0] * lift, S[0][1] * lift, f * (1 - lift)];
    const dir = v3.norm([S[4][0] - S[0][0], S[4][1] - S[0][1], 0]);
    const rim = this.entry();
    const left = -D[0];
    // It comes down past our left shoulder, just outside the left edge of the picture as it is at rest. So on the way in, from farther back, we see all of it.
    const beside = (z: number, y: number, out: number): V3 => [left * (1 - z) - out * W, mix(rim.p[1], s0[1], y), f * z];
    const K: V3[] = [
      rim.p,
      [rim.p[0] - W * 0.03, rim.p[1] - this.win * (phone ? 0.3 : 0.22), f * (phone ? 0.95 : 0.98)],
      ...(phone ? [beside(0.6, 0.52, 0.25), beside(0.28, 0.88, 0.18)] : [beside(0.68, 0.42, 0.035), beside(0.36, 0.78, 0.035), beside(0.12, 0.95, 0.03)]),
      phone ? [left - 0.1 * em, s0[1] + 0.13 * em, f * 0.05] : [mix(left, s0[0], 0.62), s0[1] - 0.02 * em, f * 0.05],
      v3.sub(s0, v3.mul(dir, 0.16 * em)),
      s0,
    ];
    const way = relax(spline(K, 14), 60) as V3[];

    // The last stroke rises past the i and curls into its dot.
    const a = this.outA;
    const u: V2 = [Math.cos(a), Math.sin(a)];
    const [x, y] = at(PEN.k[PEN.k.length - 1]);
    let sweep: V2[];
    if (phone) {
      const X = Math.min(Math.max(x + 0.1 * em, i.x1 - D[0] + W * 0.05), W - D[0] - 9);
      sweep = [[x, y], [mix(x, X, 0.65), y * 0.88], [X, y * 0.66], [X, y * 0.42], [X, y * 0.18], [X * 0.95, r * 0.7], [X * 0.7, r * 1.85], [X * 0.3, r * 2.35], [-0.3 * r, r * 2.2], [u[0] * r * 1.6, u[1] * r * 1.6], [u[0] * r * 0.86, u[1] * r * 0.86]];
    } else {
      const top = r * 2.3;
      const up = (k: number) => mix(y, top, k);
      sweep = [[x, y], [x + 0.12 * em, up(0.17)], [x + 0.16 * em, up(0.45)], [x + 0.05 * em, up(0.74)], [mix(x, 0, 0.18), up(0.93)], [mix(x, 0, 0.42), top * 1.04], [mix(x, 0, 0.7), top * 1.07], [mix(x, 0, 0.9), top * 1.06], [0, top], [u[0] * r * 1.6, u[1] * r * 1.7], [u[0] * r * 0.86, u[1] * r * 0.86]];
    }
    this.g.free(this.ink);
    this.ink = yield* inkMesh(
      this.g,
      [
        joined([{ free: true, pts: way, r: (t) => mix(rim.w, pw * lift, ss(0, 0.62, t)) }, { pts: S, r: () => pw, lam: (t) => mix(lift, 0.92, t) }], f, way.length - 1),
        joined([{ pts: PEN.k.map(at), r: () => pw, lam: (t) => mix(0.92, 0.81, t) }, flourish(relax(spline(sweep, 26), 420) as V2[], r, f, pw, 0.81, u)], f),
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
    const ink = this.ink!;
    const { arrive } = this;
    // Signed by the scroll: a thumb on the glass is a thumb on the pen. The line is waiting at the start of the S.
    const reach = arrive < 0.5 ? ink.lead : mix(ink.lead, ink.end, clamp((arrive - 0.5) / 0.44));
    drawSheet(this.g, this.p, v, this.f, {
      ink,
      ground: CREAM,
      line: this.lineIn,
      first: this.lineIn,
      rings: INK,
      speed: 0.42 * ss(0.03, 0.3, this.leave),
      reach,
      t: this.t,
      em: this.em,
      dot: this.hole,
      shadow: 0.4,
      fall: [0.1, -0.17],
      key: v3.norm([0.35, -0.6, 0.55]),
    });
  }
}
