import { Kit, type Shadow } from "./engrave";
import type { Gfx } from "./gl";
import { clamp, m4, mix, rot, ss, v3, type M4, type RGB, type V2 } from "./math";
import { third, type Cam, type Env, type Factory, type Portal, type View, type World } from "./world";

/** One row of the route: a world, its ground, and where the line crosses its two windows. */
export type Stop = { id: string; make: Factory; bg: RGB; inA: number; outA: number };

type Link = View & { i: number; w: World; out?: { M: M4; box: View["box"]; r: number; speck: boolean; x: number; y: number } };

/**
 * The journey. Worlds nested one in the next, each seen through a round
 * window of the one before. One camera falls down one axis and is carried
 * from world to world by a similarity, so every world keeps its own units and
 * precision never runs out. The distance to the window is a hyperbolic sine
 * of the scroll: the picture grows by the same factor for every bit of
 * scroll, passes through the window at a steady pace, and grows again inside.
 */
export class Stage {
  readonly kit: Kit;
  private worlds: (World | null)[];
  /** Laid out for the screen as it is now. */
  private fits: boolean[];
  /** The way out of the world we are in, on screen, for taps. */
  hole: { x: number; y: number; r: number } | null = null;
  /** The world we are in, after the last render. */
  here = 0;
  /** The height on screen the falls go through: the middle of what is in sight. */
  middle = 0;
  /** A small sway of the resting camera, as a share of its distance. */
  sway: V2 = [0, 0];
  private tick = 0;
  /** The windows on screen after the last render, outermost first, and the ground inside each. */
  private rings: { x: number; y: number; r: number; bg: RGB }[] = [];

  constructor(
    readonly g: Gfx,
    readonly route: Stop[],
    private env: (i: number) => Env,
  ) {
    this.kit = new Kit(g);
    this.worlds = route.map(() => null);
    this.fits = route.map(() => false);
  }

  /** Whether need(i) would cost nothing. */
  has(i: number) {
    return this.fits[i];
  }

  /** A world, built if it is not there yet and laid out for this screen. */
  need(i: number): World {
    const got = this.worlds[i];
    if (got && this.fits[i]) return got;
    const n = this.route.length;
    const r = this.route[i];
    const w = got ?? new r.make(this.g, this.kit);
    if (!got) {
      w.bg = r.bg;
      w.inA = r.inA;
      w.outA = r.outA;
      w.lineIn = third(this.route[(i + n - 1) % n].bg, r.bg);
      w.lineOut = third(r.bg, this.route[(i + 1) % n].bg);
      this.worlds[i] = w;
    }
    w.layout(this.env(i));
    this.fits[i] = true;
    this.link(i);
    this.link((i + n - 1) % n);
    return w;
  }

  /** Fit the window of world i to the opening of the next. */
  private link(i: number) {
    const a = this.worlds[i];
    const b = this.worlds[(i + 1) % this.route.length];
    if (!a || !b) return;
    a.sig = b.win / a.hole;
    const d = b.inA - a.outA;
    a.gam = Math.atan2(Math.sin(d), Math.cos(d));
  }

  /** The screen has changed: every world has to be laid out again, each when it is next needed. */
  layout() {
    this.fits.fill(false);
  }

  /** The ground at a point of the screen. */
  groundAt(x: number, y: number): RGB {
    let bg = this.route[this.here].bg;
    for (const o of this.rings) if (Math.hypot(x - o.x, y - o.y) < o.r) bg = o.bg;
    return bg;
  }

  private vp(w: World, cam: Cam): M4 {
    const { W, H } = this.g;
    const { f, c, X, psi } = cam;
    const n = Math.min(w.near, Math.max(0.5 * (X[2] - w.portal().p[2]), w.near * 0.02));
    const r = w.far;
    const P = [(2 * f) / W, 0, 0, 0, 0, (2 * f) / H, 0, 0, 1 - (2 * c[0]) / W, (2 * c[1]) / H - 1, -(r + n) / (r - n), -1, 0, 0, (-2 * r * n) / (r - n), 0];
    return m4.all(P, m4.Z(-psi), m4.T(-X[0], -X[1], -X[2]));
  }

  /** A point of a world on the screen: CSS x, y and pixels per unit there. */
  project(cam: Cam, p: readonly number[]): [number, number, number] {
    const [x, y] = rot(-cam.psi, p[0] - cam.X[0], p[1] - cam.X[1]);
    const z = cam.X[2] - p[2];
    return [cam.c[0] + (cam.f * x) / z, cam.c[1] - (cam.f * y) / z, cam.f / z];
  }

  /** The same camera, in the units of the world inside the window. */
  private inner(a: World, b: World, cam: Cam, p: Portal): Cam {
    const d = v3.sub(cam.X, p.p);
    const [x, y] = rot(a.gam, d[0] * a.sig, d[1] * a.sig);
    return { X: [b.axis[0] + x, b.axis[1] + y, b.X[2] + b.e + d[2] * a.sig], psi: cam.psi + a.gam, f: cam.f, c: cam.c };
  }

  private fresh(w: World, leave: number, arrive: number, t: number, dt: number) {
    if (w.stamp === this.tick) return w;
    w.stamp = this.tick;
    w.leave = leave;
    w.arrive = arrive;
    w.update?.(t, dt);
    return w;
  }

  /**
   * Draw the journey at s: 0 is the first world at rest, 1 the second. The
   * way out of the last world leads back to the first, so s may run on past
   * the last stop up to the number of stops.
   */
  render(s: number, t: number, dt: number, warm = false) {
    const { g, kit } = this;
    const { gl, W, H } = g;
    const n = this.route.length;
    this.tick++;
    const k = clamp(Math.floor(s), 0, n - 1);
    const u = clamp(s - k);
    const A = this.fresh(this.need(k), u, 1, t, dt);
    const B = this.fresh(this.need((k + 1) % n), 0, u, t, dt);

    // The camera, in the outer world and in the inner one.
    const p = A.portal();
    const L = A.sig * (A.X[2] - p.p[2]);
    const a = Math.asinh(L / B.h0);
    const b = Math.asinh(B.e / B.h0);
    const h = B.h0 * Math.sinh(a - (a + b) * u);
    const off = rot(A.gam, (A.X[0] - p.p[0]) * A.sig, (A.X[1] - p.p[1]) * A.sig);
    const q = Math.max(0, h / L);
    const late = ss(B.lat0, 1, u);
    const lx = late * (B.X[0] - B.axis[0]);
    const ly = late * (B.X[1] - B.axis[1]);
    const XB: Cam["X"] = [B.axis[0] + off[0] * q + lx, B.axis[1] + off[1] * q + ly, B.X[2] + B.e + h];
    const psi = A.gam * (1 - u);
    const f = Math.exp(mix(Math.log(A.f), Math.log(B.f), u));
    // The middle of the next world crosses the screen in a straight line, from the window it is seen in to where it comes to rest.
    const S1 = B.f / B.dt;
    const end: V2 = [B.c[0] + S1 * (B.axis[0] - B.X[0]), B.c[1] - S1 * (B.axis[1] - B.X[1])];
    const m = ss(A.pan[0], A.pan[1], u);
    const zA = B.e + h + B.dt;
    const [sx, sy] = rot(-psi, (-lx * f) / zA, (-ly * f) / zA);
    // On the way it swings through the middle of the screen, and settles aside only when the words need the room.
    const mid = 0.85 * ss(0.05, 0.42, u) * (1 - ss(0.55, 0.97, u));
    const c: V2 = [mix(mix(A.c[0], end[0], m), W / 2, mid) - sx, mix(mix(A.c[1], end[1], m), this.middle, mid) + sy];
    let camB: Cam = { X: XB, psi, f, c };
    const [x, y] = rot(-A.gam, (XB[0] - B.axis[0]) / A.sig, (XB[1] - B.axis[1]) / A.sig);
    let camA: Cam = { X: [p.p[0] + x, p.p[1] + y, p.p[2] + h / A.sig], psi: psi - A.gam, f, c };
    // At rest the camera sways a hair about the plane of the subject: it stays put, everything nearer or farther slides.
    const sway = (w: World, cam: Cam, k: number): Cam => {
      if (k <= 0) return cam;
      const z = cam.X[2] - (w.X[2] - w.dt);
      const dx = this.sway[0] * w.dt * k;
      const dy = this.sway[1] * w.dt * k;
      const [ox, oy] = rot(-cam.psi, dx, dy);
      return { ...cam, X: [cam.X[0] + dx, cam.X[1] + dy, cam.X[2]], c: [cam.c[0] + (cam.f * ox) / z, cam.c[1] - (cam.f * oy) / z] };
    };
    if (u < 0.3) {
      camA = sway(A, camA, 1 - ss(0, 0.3, u));
      camB = this.inner(A, B, camA, p);
    } else if (u > 0.8) camB = sway(B, camB, ss(0.8, 1, u));

    // Once the window is wider than the screen we are in the next world.
    let i = k;
    let cam = camA;
    if (h <= 0) {
      i = (k + 1) % n;
      cam = camB;
    } else {
      const [px, py, sc] = this.project(camA, p.p);
      if (sc * p.r * 0.985 > Math.max(Math.hypot(px, py), Math.hypot(W - px, py), Math.hypot(px, H - py), Math.hypot(W - px, H - py))) {
        i = (k + 1) % n;
        cam = camB;
      }
    }
    this.here = i;
    this.hole = null;

    // Which worlds are on screen, from the one we are in, inward.
    const chain: Link[] = [];
    let box: View["box"] = [-1, -1, 1, 1];
    for (let lvl = 0; lvl < 3; lvl++) {
      const w = i === k ? A : i === (k + 1) % n ? B : this.fresh(this.need(i), 0, 0, t, dt);
      const link: Link = { i, w, cam, vp: this.vp(w, cam), box, lvl, shadow: kit.slot(lvl) };
      chain.push(link);
      const o = w.portal();
      if (cam.X[2] - o.p[2] <= w.near * 0.04) break;
      const [ox, oy, sc] = this.project(cam, o.p);
      const r = sc * o.r;
      if (lvl === 0) this.hole = { x: ox, y: oy, r };
      if (r < 0.3 || o.shut) break;
      const e = r * 1.04 + 1;
      const b: View["box"] = [Math.max(box[0], ((ox - e) / W) * 2 - 1), Math.max(box[1], 1 - ((oy + e) / H) * 2), Math.min(box[2], ((ox + e) / W) * 2 - 1), Math.min(box[3], 1 - ((oy - e) / H) * 2)];
      if (b[0] >= b[2] || b[1] >= b[3]) break;
      const speck = r <= 2.2 || lvl === 2;
      link.out = { M: m4.mul(link.vp, o.M ?? m4.mul(m4.T(...o.p), m4.S(o.r))), box: b, r, speck, x: ox, y: oy };
      if (speck) break;
      cam = this.inner(w, this.need((i + 1) % n), cam, o);
      i = (i + 1) % n;
      box = b;
    }

    this.rings = chain.map((l, q) => ({ x: 0, y: 0, r: Infinity, ...chain[q - 1]?.out, bg: l.w.bg }));

    // Shadows first: changing render targets in the middle of a frame is what phones hate most.
    for (const l of chain) {
      l.shadow.L = FAR;
      this.clean();
      if (l.lvl === 0 || (chain[l.lvl - 1].out?.r ?? 0) > 9) l.w.shade?.(l.shadow);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (warm) gl.viewport(0, 0, 1, 1);
    else gl.viewport(0, 0, g.cv.width, g.cv.height);
    gl.disable(gl.SCISSOR_TEST);
    this.clean();
    const bg = chain[0].w.bg;
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clearStencil(0);
    gl.stencilMask(255);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.STENCIL_TEST);
    for (const l of chain) {
      this.window(l, gl.EQUAL, warm);
      if (l.lvl) {
        gl.depthFunc(gl.ALWAYS);
        kit.fill(l.box, 0.99999, l.w.bg);
        gl.depthFunc(gl.LEQUAL);
      }
      l.w.draw(l);
      if (!l.out) continue;
      this.window(l, gl.EQUAL, warm);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
      gl.colorMask(false, false, false, false);
      gl.depthMask(false);
      kit.disc(l.out.M);
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      // A world of a pixel or two is only its colour.
      if (l.out.speck) {
        gl.stencilFunc(gl.EQUAL, l.lvl + 1, 255);
        gl.disable(gl.DEPTH_TEST);
        kit.fill(l.out.box, 0, this.route[(l.i + 1) % n].bg);
      }
    }
    for (let q = chain.length - 1; q >= 0; q--) {
      const l = chain[q];
      if (!l.w.over) continue;
      this.window(l, gl.LEQUAL, warm);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      l.w.over(l);
    }
    gl.disable(gl.SCISSOR_TEST);
    // Depth and stencil have done their work: a phone need not carry them out of the chip's own memory.
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH, gl.STENCIL]);
  }

  /** Everything a world may have changed, back to normal. */
  private clean() {
    const { gl } = this.g;
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.colorMask(true, true, true, true);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
  }

  /** Limit drawing to the inside of a world's window. */
  private window(l: Link, fn: number, warm: boolean) {
    const { gl, cv } = this.g;
    this.clean();
    gl.stencilFunc(fn, l.lvl, 255);
    if (l.lvl === 0 || warm) {
      gl.disable(gl.SCISSOR_TEST);
      return;
    }
    const [x0, y0, x1, y1] = l.box;
    const px = (v: number) => Math.floor(((v + 1) / 2) * cv.width) - 1;
    const py = (v: number) => Math.floor(((v + 1) / 2) * cv.height) - 1;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(Math.max(0, px(x0)), Math.max(0, py(y0)), Math.max(1, px(x1) - px(x0) + 3), Math.max(1, py(y1) - py(y0) + 3));
  }
}
/** A light matrix that puts everything outside the shadow map: lit. */
const FAR: Shadow["L"] = m4.T(9, 9, 0);
