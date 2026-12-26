import { Kit, type Shadow } from "./engrave";
import { Glass, type Pane } from "./glass";
import type { Gfx, Prog } from "./gl";
import { SIZE, Windows, type Window } from "./windows";
import { clamp, m4, mix, rot, ss, v3, type M4, type RGB, type V2, type V3 } from "./math";
import { RIM, third, World, type Cam, type Env, type Factory, type Portal, type View } from "./world";

/** One row of the route: a world, its ground, and where the line crosses its two windows. `make` is missing until load() has brought its code. */
export type Stop = { id: string; make?: Factory; load?(): Promise<Factory>; bg: RGB; inA: number; outA: number; line?: RGB };

/** A round window on the screen: the matrix that takes a unit disc onto it, the box around it in clip space, and the ground seen in it. */
type Hole = { M: M4; box: View["box"]; x: number; y: number; r: number; bg: RGB; shut?: boolean };
/** A world on the screen. `rim` is its way out, `to` the window in it that the next one is drawn in, `dot` one where there is only a colour. */
type Link = View & { i: number; w: World; rim?: M4; to?: Hole; dot?: Hole };
/** What the bar lays on the picture. */
export type Lay = { below: Window[]; panes: Pane[]; windows: Window[] };
/** `after`: the world that stands in the way out of b, if it is not the next one on the route. `peek`: somebody points at b, we are not on the way there yet. `still`: nothing moves here, so a way out is open at once. `warm`: nobody is to see this. */
type Extra = { after?: number; peek?: boolean; still?: boolean; warm?: boolean };

/** Between two neighbours the camera turns as far as it takes for the line to run on through the window, if that is no more than this, in radians. Everywhere else pictures stand upright in the window, and a loop of the line around it does the rest. */
const BEND = 0.75;
/** Seconds for a way out to open onto another world. */
const OPEN = 0.32;
/** How quickly the camera finds its way after a change of course, in seconds. */
const FIND = 0.13;
/** A window smaller than this, in CSS pixels, is only its colour. */
const SPECK = 2.2;

/**
 * The journey. Worlds nested one in the next, each seen through a round
 * window of the one before. One camera falls down one axis and is carried
 * from world to world by a similarity, so every world keeps its own units and
 * precision never runs out. The distance to the window is a hyperbolic sine
 * of the scroll: the picture grows by the same factor for every bit of
 * scroll, passes through the window at a steady pace, and grows again inside.
 *
 * Along the route every way out holds the world that comes next. But any
 * window fits any world, so a way out can also open onto another one. It does
 * so in front of our eyes: the new picture grows out of the middle of the old
 * one, with the line tied in a loop around it.
 */
export class Stage {
  readonly kit: Kit;
  private worlds: (World | null)[];
  /** Laid out for the screen as it is now, and what that was like. */
  private fits: boolean[];
  private laid: (string | undefined)[] = [];
  /** The programs each world is drawn with. */
  private progs: Prog[][];
  /** Whether each has been drawn, so that showing it costs nothing out of the ordinary, and how many of POSES it has been tried out in. */
  private hot: boolean[];
  private tried: number[];
  /** The laying out of each, step by step, as far as that has come. */
  private work: (Generator<void> | undefined)[] = [];
  /** Something was drawn for the first time in the last picture: it took longer for a reason. */
  news = false;
  /** The way out of the world we are in, on screen, for taps. */
  hole: { x: number; y: number; r: number } | null = null;
  /** The world we are in, after the last render. */
  here = 0;
  /** The height on screen the falls go through: the middle of what is in sight. */
  middle = 0;
  /** A small sway of the resting camera, as a share of its distance. */
  sway: V2 = [0, 0];
  /** How far the whole picture is pushed up and to the right, in CSS pixels. */
  rise = 0;
  slide = 0;
  /** What lies on the next picture: windows, glass over those, and windows on the glass. */
  bar: Lay = { below: [], panes: [], windows: [] };
  private glass: Glass;
  private windows: Windows;
  /** The worlds that have a window in the bar, and whether its picture is of this screen. */
  private faces = new Map<number, boolean>();
  private tick = 0;
  /** The windows on screen after the last render, outermost first. */
  private rings: Hole[] = [];
  /**
   * What is in the way out of the world we are in (`of`), what was there
   * before, and how far the one has opened over the other. `~i` stands for
   * a world of which only the ground can be shown.
   */
  private door = { of: -1, to: 0, was: null as number | null, open: 1, loop: 0, arrive: 0, shut: false };
  /** The last picture: the world we were in, the camera there, and where it was one frame earlier. */
  private seen: { i: number; cam: Cam; was?: Cam; dt: number } | null = null;
  /** After a change of course: how far everything was from where the new way would have it, how fast it was going, for how long that has been, which way that is, and how far from its window we were. It goes to nothing like a door with a good damper. */
  private off = { t: 9, by: NONE, go: NONE, leave: 0, arrive: 0, come: 0, gone: 0, way: -1, h: 0 };
  private turned = false;

  constructor(
    readonly g: Gfx,
    readonly route: Stop[],
    private env: (i: number) => Env,
  ) {
    this.kit = new Kit(g);
    this.glass = new Glass(g);
    this.windows = new Windows(g);
    this.worlds = route.map(() => null);
    this.fits = route.map(() => false);
    this.progs = route.map(() => []);
    this.hot = route.map(() => false);
    this.tried = route.map(() => 0);
  }

  /** The pen's strokes are still on the picture, its dot too: the way out keeps to its ground until they are gone, and opens then. */
  shut = false;

  /** The world after this one on the route. */
  next(i: number) {
    return (i + 1) % this.route.length;
  }

  /** Whether need(i) would cost nothing. */
  has(i: number) {
    return this.fits[i];
  }
  /** Whether it can be drawn now without anybody noticing: it is there, and has been drawn before. */
  can(i: number) {
    return this.fits[i] && this.hot[i];
  }
  /** Whether there is nothing left to do for it: it has also been drawn the way it is in a fall, and for the bar. */
  done(i: number) {
    return this.fits[i] && this.tried[i] === POSES.length && this.faces.get(i) !== false;
  }
  /** The programs without which there is no picture of world i. */
  private first(i: number) {
    const { ringP, flatP, solidP } = this.kit;
    return [ringP, ...(this.worlds[i]?.first ?? [...this.progs[i], flatP, solidP])];
  }
  /** Whether the first picture can be drawn: the driver is done with its programs. The others can wait. */
  ready(i: number) {
    return this.fits[i] && this.g.compiled(this.first(i), true);
  }
  /** Hand the driver one more of the programs it takes to draw world i, or only of those it takes to show it, after what the one we are in still lacks. True once it is done with all of them. */
  compile(i: number, show = false): boolean {
    const { g, here, seen, progs, kit, glass, windows } = this;
    const list = this.first(i);
    // Falling or flying. At rest, and at a door that is still shut, what counts is to be done soon.
    g.gentle = !!seen?.was && seen.was.X[2] !== seen.cam.X[2];
    if (i === here) return g.compiled([...list, glass.p, ...(this.faces.size ? [windows.p] : []), ...progs[i]]);
    try {
      if (!this.compile(here)) return false;
    } catch {
      // Not the fault of world i. It comes up again when it is the turn of this one.
    }
    // One that does not follow on this one is seen with a loop around it.
    if (!this.joined(here, i)) list.push(kit.loopP);
    return g.compiled(show ? list : [...list, ...progs[i], kit.loopP]);
  }
  /** For about so many ms, do what it takes for world i to be there, laid out for this screen. True once that is done, and only the driver is left. */
  prep(i: number, ms = 8) {
    for (const end = performance.now() + ms; !this.fits[i] && performance.now() < end; ) this.step(i);
    return this.fits[i];
  }
  /** A world, made if it is not there yet and laid out for this screen. Whoever needs it now waits for all the steps that are left. */
  need(i: number): World {
    while (!this.fits[i]) this.step(i);
    return this.worlds[i]!;
  }
  private step(i: number) {
    const work = this.work[i] ?? this.steps(i);
    this.work[i] = undefined; // if this one fails, the next starts all over
    if (!work.next().done) this.work[i] = work;
  }
  private *steps(i: number): Generator<void> {
    const fresh = !this.worlds[i];
    if (fresh) {
      this.make(i);
      yield;
    }
    const w = this.worlds[i]!;
    const env = this.env(i);
    const screen = JSON.stringify(env);
    // Words that stand where they stood, now in their own letters or after a turn of the phone and back: it still fits.
    if (this.laid[i] !== screen) {
      this.laid[i] = undefined;
      yield* w.layout(env) ?? [];
      this.laid[i] = screen;
    }
    // What has never run before is slow, and the first picture takes long enough. So once now, where nobody waits. Never again: the clock must not go back.
    if (fresh) {
      yield;
      w.arrive = 1;
      w.update?.(0, 0);
    }
    this.fits[i] = true;
  }
  private make(i: number) {
    const n = this.route.length;
    const r = this.route[i];
    const had = this.g.made.length;
    const w = (this.worlds[i] = new r.make!(this.g, this.kit));
    this.progs[i] = this.g.made.slice(had);
    w.bg = r.bg;
    w.inA = r.inA;
    w.outA = r.outA;
    w.lineIn = ink(this.route[(i + n - 1) % n], r);
    w.lineOut = ink(r, this.route[this.next(i)]);
  }

  /** World i cannot be drawn on this device. Its stop stays, with its words, its ground and a way out. */
  bare(i: number) {
    if (this.route[i].make === Bare) return false;
    this.route[i].make = Bare;
    this.worlds[i] = null;
    this.progs[i] = [];
    this.work[i] = this.laid[i] = undefined;
    this.fits[i] = this.hot[i] = false;
    this.tried[i] = 0;
    return true;
  }

  /** The turn that would let the line of world a run on into world b. */
  private bend(a: number, b: number) {
    const d = this.route[b].inA - this.route[a].outA;
    return Math.atan2(Math.sin(d), Math.cos(d));
  }
  /** Whether it does run on. If not, a loop of it lies around the window between them. */
  private joined(a: number, b: number) {
    return this.next(a) === b && Math.abs(this.bend(a, b)) < BEND;
  }
  /** How world b lies in the way out of world a: units of b to a unit of a, and the turn between them. */
  private fit(a: number, b: number): [number, number] {
    return [this.need(b).win / this.need(a).hole, this.joined(a, b) ? this.bend(a, b) : 0];
  }

  /** The screen has changed: every world has to be laid out again, each when it is next needed. */
  layout() {
    this.fits.fill(false);
    this.faces.forEach((_, i) => this.faces.set(i, false));
    this.work = [];
    this.seen = null;
    this.off.t = 9;
  }

  /** Letters have come, and words may stand elsewhere now. What stands beside those has to be laid out again. */
  check() {
    this.work = [];
    const good = this.fits.map((fit, i) => fit && this.laid[i] === JSON.stringify(this.env(i)));
    if (good.every((ok, i) => ok === this.fits[i])) return;
    this.layout();
    this.fits = good;
  }

  /** The next picture may be on another way than the last one: the camera is not to jump there but to find it. */
  turn() {
    this.turned = !!this.seen;
  }

  /** The way from a to b in terms of the distance to the window: the hyperbolic sine of something that runs evenly with the scroll. Where that starts and ends, and the scale of the distance. */
  private depth(a: number, b: number): [number, number, number] {
    const A = this.need(a);
    const B = this.need(b);
    const L = this.fit(a, b)[0] * (A.X[2] - A.portal().p[2]);
    return [Math.asinh(L / B.h0), Math.asinh(B.e / B.h0), B.h0];
  }
  /** How far along the way from a to b we are now, judged by the distance to the window. 0 is a at rest. */
  along(a: number, b: number): number {
    if (this.seen?.i !== a) return 0;
    const [top, end, h0] = this.depth(a, b);
    const h = this.fit(a, b)[0] * (this.seen.cam.X[2] - this.need(a).portal().p[2]);
    return clamp((top - Math.asinh(h / h0)) / (top + end));
  }
  /** From u on the way from a to b, a little closer to the window: everything in front of it e to the power of z times as large. */
  closer(a: number, b: number, u: number, z: number): number {
    if (!z) return u;
    const [top, end] = this.depth(a, b);
    const at = top - (top + end) * u;
    return at <= 0 ? u : clamp((top - Math.asinh(Math.sinh(at) * Math.exp(-z))) / (top + end));
  }

  /** How far world i has opened in the way out of the world we are in, 0 to 1. */
  private there(i: number) {
    const { was, to, open } = this.door;
    return to !== i && to !== ~i ? 0 : was === null || was === ~to ? 1 : open;
  }
  /** How much there is to wait for, 0 to 1, before we may go on into world i: it has yet to open in a way out that is nearly all there is to see. At full speed we would be in it all at once. */
  tight(i: number) {
    return this.hole ? (1 - ss(0.5, 1, this.there(i))) * ss(0.15, 0.35, this.hole.r / Math.max(this.g.W, this.g.H)) : 0;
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
    // Far outside its window there is nothing of it close to the eye. Its depths are told apart the finer, or thin things that lie on each other would show through.
    const n = Math.max(0.25 * (X[2] - w.X[2] - w.e), Math.min(w.near, Math.max(0.5 * (X[2] - w.portal().p[2]), w.near * 0.02)));
    const r = w.far + Math.max(0, X[2] - w.X[2]);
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
  private inner(a: World, b: World, cam: Cam, [sig, gam]: [number, number]): Cam {
    const d = v3.sub(cam.X, a.portal().p);
    const [x, y] = rot(gam, d[0] * sig, d[1] * sig);
    return { X: [b.axis[0] + x, b.axis[1] + y, b.X[2] + b.e + d[2] * sig], psi: cam.psi + gam, f: cam.f, c: cam.c };
  }

  /**
   * A way out can lie to one side of the eye, and then we would look through
   * it at an angle and see whatever is over there, not the middle of the world
   * inside. So the eye moves about the plane of the window, which stays where
   * it is, until it looks straight in. As the window grows over the screen
   * that wears off: then the middle of the screen counts, not that of the
   * window.
   */
  private straight(b: number, cam: Cam): Cam {
    const { W, H } = this.g;
    const B = this.need(b);
    const h = cam.X[2] - B.X[2] - B.e;
    if (h <= 0) return cam;
    const k = 1 - ss(0.15, 0.8, (2 * cam.f * B.win) / h / Math.hypot(W, H));
    if (!k) return cam;
    const dx = (B.aim[0] - (cam.X[0] - B.axis[0]) / h) * k;
    const dy = (B.aim[1] - (cam.X[1] - B.axis[1]) / h) * k;
    const [ox, oy] = rot(-cam.psi, dx, dy);
    return { ...cam, X: [cam.X[0] + dx * h, cam.X[1] + dy * h, cam.X[2]], c: [cam.c[0] + cam.f * ox, cam.c[1] - cam.f * oy] };
  }

  private fresh(w: World, leave: number, arrive: number, t: number, dt: number) {
    if (w.stamp === this.tick) return w;
    w.stamp = this.tick;
    w.leave = clamp(leave);
    w.arrive = clamp(arrive);
    w.update?.(t, dt);
    return w;
  }

  /** Draw a world that is laid out where nobody sees it, with one program more each time until done(i), so that nothing is left to compile in the middle of a fall. First with those it takes to show it, then with all of them, and at last its picture for the bar. True if it did: then the picture that was up is gone. */
  warm(i: number, t: number): boolean {
    const { g, door, seen, here, hole, rings, off, turned, news, tried } = this;
    if (tried[i] === POSES.length) {
      this.portray(i, t, 0);
      g.put();
      return true;
    }
    if (!this.compile(i, !this.hot[i])) return false;
    const all = this.progs[i].every((p) => p.u);
    this.door = { ...door, of: -1 };
    this.off = { ...off, t: 9 };
    g.held = 0;
    g.trial = g.aside ? 1 : 99; // one that does all on one thread is done with a program once it is linked
    try {
      this.render(i, this.next(i), POSES[tried[i]], t, 0, { warm: true });
    } finally {
      g.trial = null;
      Object.assign(this, { door, seen, here, hole, rings, off, turned, news });
    }
    g.put();
    if (!g.held) {
      if (all) tried[i]++;
      this.hot[i] = true;
    }
    return true;
  }

  /** Take the picture of world i for its window in the bar: all but arrived, for then every hero is in its place and no way out opens in front of it. One that is on the screen too is not to notice. */
  portray(i: number, t: number, dt: number) {
    const { g, kit } = this;
    const { gl, W, H } = g;
    const w = this.need(i);
    const { leave, arrive, ajar, into } = w;
    const next = this.route[this.next(i)].bg;
    Object.assign(w, { leave: 0, arrive: 0.9, ajar: 0, into: next });
    w.update?.(t, w.stamp === this.tick ? 0 : dt);
    const r = SIZE / 2;
    const cam = w.portrait([r, H - r], r);
    const l: Link = { i, w, cam, vp: this.vp(w, cam), box: [-1, -1, (4 * r) / W - 1, (4 * r) / H - 1], lvl: 1, shadow: kit.slot(2) };
    l.shadow.L = FAR;
    this.clean();
    w.shade?.(l.shadow);
    this.clean();
    this.windows.begin(w.bg);
    this.only(l, gl.EQUAL, false);
    w.draw(l);
    const out = this.window(l, 1, l.box);
    this.flat(l, gl.EQUAL, false);
    if (out && !out.shut) kit.disc(out.M, next);
    w.over?.(l);
    this.windows.end(i);
    this.faces.set(i, true);
    Object.assign(w, { leave, arrive, ajar, into });
  }
  /** From now on these are to have a window in the bar: not before the first picture is up. */
  face(list: number[]) {
    for (const i of list) this.faces.set(i, false);
  }
  /** Whether all of these have their pictures. */
  faced(list: number[]) {
    return list.every((i) => this.faces.get(i));
  }

  /** Draw the way from world a into world b: at u = 0 we are at rest in a, at u = 1 in b. */
  render(a: number, b: number, u: number, t: number, dt: number, { after = this.next(b), peek = false, still = false, warm = false }: Extra = {}) {
    const { off, door } = this;
    const { W, H } = this.g;
    this.tick++;
    // What is left of a change of course is measured in units of the way it was made on. If that ends first, we find our way anew from where we are.
    const way = a * this.route.length + b;
    const turned = (this.turned || (off.t < 1.2 && off.way !== way)) && !!this.seen && !!this.route[b].make && !warm;
    this.turned = false;
    if (turned) {
      // Whatever each world was doing goes on from where it is.
      const w = this.worlds[this.seen!.i]!;
      const [outer, inner] = [this.seen!.i === a, this.seen!.i === b];
      Object.assign(off, { t: 0, h: 0, leave: outer ? w.leave - u : 0, arrive: outer ? w.arrive - 1 : 0, come: inner ? w.arrive - u : 0, gone: inner ? w.leave : 0 });
    } else off.t = off.way === way ? off.t + dt : 9;
    off.way = way;
    const fade = Math.exp(-off.t / FIND);
    /** What is left of the distance. */
    let k = (1 + off.t / FIND) * fade;
    if (k < 0.002) k = 0;
    const A = this.need(a);
    // Once open it stays so until we are back at rest.
    if (peek || b !== this.next(a)) A.ajar += (1 - A.ajar) * (1 - Math.exp(-dt / 0.07));
    else if (u < 0.01) A.ajar *= Math.exp(-dt / 0.07);
    A.into = this.route[b].bg;
    this.fresh(A, u + k * off.leave, 1 + k * off.arrive, t, dt);

    let camA: Cam = { X: A.X, psi: 0, f: A.f, c: A.c };
    let camB: Cam | null = null;
    /** How far the eye is from the window, in units of b. */
    let h = 1;
    // At rest it makes no difference what comes next, so it need not be there yet.
    const near = !warm && !!this.route[b].make && (u > 0 || k > 0 || this.has(b));
    if (near) {
      const B = this.need(b);
      const fit = this.fit(a, b);
      const [sig, gam] = fit;
      const p = A.portal();
      const L = sig * (A.X[2] - p.p[2]);
      const top = Math.asinh(L / B.h0);
      const end = Math.asinh(B.e / B.h0);
      h = B.h0 * Math.sinh(top - (top + end) * u);
      const q = Math.max(0, h / L);
      const away = rot(gam, (A.X[0] - p.p[0]) * sig, (A.X[1] - p.p[1]) * sig);
      const late = ss(B.lat0, 1, u);
      const lx = late * (B.X[0] - B.axis[0]);
      const ly = late * (B.X[1] - B.axis[1]);
      // The eye comes round to the front of the window while that is still small, which brings it to the middle of the screen. From the side it would grow over the edge.
      const beside = q * (1 - ss(0, 0.42, u));
      const X: V3 = [B.axis[0] + away[0] * beside + lx, B.axis[1] + away[1] * beside + ly, B.X[2] + B.e + h];
      let psi = gam * (1 - u);
      let f = Math.exp(mix(Math.log(A.f), Math.log(B.f), u));
      // The middle of the next world crosses the screen in a straight line, from the window it is seen in to where it comes to rest.
      const S1 = B.f / B.dt;
      const to: V2 = [B.c[0] + S1 * (B.axis[0] - B.X[0]), B.c[1] - S1 * (B.axis[1] - B.X[1])];
      const m = ss(A.pan[0], A.pan[1], u);
      const zA = B.e + h + B.dt;
      const [sx, sy] = rot(-psi, (-lx * f) / zA, (-ly * f) / zA);
      // On the way it swings through the middle of the screen, and settles aside only when the words need the room.
      const mid = 0.85 * ss(0.05, 0.42, u) * (1 - ss(0.55, 0.97, u));
      const c: V2 = [mix(mix(A.c[0], to[0], m), W / 2, mid) - sx + this.slide, mix(mix(A.c[1], to[1], m), this.middle, mid) + sy - this.rise];

      if (turned) {
        const { i, cam, was, dt: took } = this.seen!;
        /** That camera in terms of the new way. */
        const here = (q: Cam) => {
          const { X, psi, f, c } = i === a ? this.inner(A, B, q, fit) : q;
          return [...X, psi, Math.log(f), ...c];
        };
        const last = i === a || i === b ? here(cam) : null;
        const speed = last && was ? here(was).map((v, j) => (last[j] - v) / Math.max(took, 0.004)) : NONE;
        // From where it would be by now if nothing had changed.
        off.by = last ? [...X, psi, Math.log(f), ...c].map((v, j) => last[j] + speed[j] * dt - v) : NONE;
        off.by[3] = Math.atan2(Math.sin(off.by[3]), Math.cos(off.by[3]));
        // Standing at the start of the new way, it still has the speed it came with. Anywhere else the way itself carries it on.
        off.go = u ? NONE : speed;
      }
      if (k) {
        // The closer the window, the more a step aside counts: what is left of it shrinks with the distance, or we would miss it.
        off.h ||= Math.abs(h) || 1;
        const close = clamp(Math.abs(h) / off.h);
        const d = off.by.map((v, j) => (v * k + off.go[j] * off.t * fade) * (j < 3 ? close : 1));
        for (const j of [0, 1, 2]) X[j] += d[j];
        psi += d[3];
        f *= Math.exp(d[4]);
        c[0] += d[5];
        c[1] += d[6];
        h = X[2] - B.X[2] - B.e;
      }
      camB = { X, psi, f, c };
      const [x, y] = rot(-gam, (X[0] - B.axis[0]) / sig, (X[1] - B.axis[1]) / sig);
      camA = { X: [p.p[0] + x, p.p[1] + y, p.p[2] + h / sig], psi: psi - gam, f, c };
    }

    // Once the window is wider than the screen we are in the next world, unless that has still to open over another one.
    let here = a;
    if (camB && (h <= 0 || door.of !== a || this.there(b) === 1)) {
      const p = A.portal();
      const [px, py, sc] = h > 0 ? this.project(camA, p.p) : [0, 0, Infinity];
      if (sc * p.r * 0.985 > Math.max(Math.hypot(px, py), Math.hypot(W - px, py), Math.hypot(px, H - py), Math.hypot(W - px, H - py))) here = b;
    }
    const w = here === a ? A : this.worlds[b]!;
    // What only shows its colour so far must not start to draw either.
    if (near && (here === b || this.can(b))) {
      const B = this.worlds[b]!;
      B.ajar = 0;
      B.into = this.route[after].bg;
      this.fresh(B, k * off.gone, u + k * off.come, t, dt);
    }
    let cam = here === a ? camA : camB!;
    this.here = here;
    // At rest the camera sways a hair about the plane of the subject: it stays put, everything nearer or farther slides. Some ways out lie behind that plane, and the camera passes through it.
    const z = cam.X[2] - (w.X[2] - w.dt);
    const calm = (1 - k) * (here === a ? 1 - ss(0, 0.3, u) : ss(0.8, 1, u)) * clamp(z / w.dt);
    if (calm > 0) {
      const dx = this.sway[0] * w.dt * calm;
      const dy = this.sway[1] * w.dt * calm;
      const [ox, oy] = rot(-cam.psi, dx, dy);
      cam = { ...cam, X: [cam.X[0] + dx, cam.X[1] + dy, cam.X[2]], c: [cam.c[0] + (cam.f * ox) / z, cam.c[1] - (cam.f * oy) / z] };
    }
    this.seen = { i: here, cam, was: this.seen?.i === here ? this.seen.cam : undefined, dt };

    if (still) door.of = -1;
    this.draw(this.chain(here, w, cam, a, b, after, u, t, dt), t, warm);
  }

  /** The worlds on screen, from the one we are in, inward. */
  private chain(here: number, w: World, cam: Cam, a: number, b: number, after: number, u: number, t: number, dt: number): Link[] {
    const { door, kit } = this;
    const link = (i: number, w: World, cam: Cam, box: View["box"], lvl: number, slot: number): Link => ({ i, w, cam, vp: this.vp(w, cam), box, lvl, shadow: kit.slot(slot) });
    const first = link(here, w, cam, [-1, -1, 1, 1], 0, 0);
    const chain = [first];
    const way = this.window(first, 1, INSIDE);
    // Shut or not, it can be tapped.
    this.hole = way && { x: way.x, y: way.y, r: way.r };
    const out = way?.shut ? null : way;

    // What its way out holds: the next world, or the one we are falling into. A world we have just left cannot be in two places, and one that is not ready yet can only show its ground.
    const then = here === a ? b : after;
    const to = then === a || this.shut || !this.can(then) || this.g.trial !== null ? ~then : then;
    if (door.of !== here) Object.assign(door, { of: here, to, was: null, open: 1, loop: 0 });
    else if (door.to !== to) {
      if (door.open > 0.4) door.was = door.to;
      door.to = to;
      door.open = door.shut ? 1 : 0; // where nothing was to be seen there is nothing to grow over
    }
    door.shut = !out;
    door.open = Math.min(1, door.open + dt / OPEN);
    if (door.open === 1) door.was = null;
    // The loop is there while one world opens over another, and stays where the line does not run on by itself.
    door.loop = mix(door.loop, (door.was !== null && door.was !== ~to) || !this.joined(here, then) ? 1 : 0, 1 - Math.exp(-dt / 0.07));
    if (!out) return chain;
    first.rim = out.M;

    const old = door.was;
    /** Put a world into a window of another, and its own way out as a speck in that. */
    const fill = (l: Link, i: number, o: Hole, arrive: number, slot: number) => {
      if (i < 0 || o.r <= SPECK) return void (l.dot = { ...o, bg: this.route[i < 0 ? ~i : i].bg });
      l.to = o;
      o.bg = this.route[i].bg;
      const w = this.need(i);
      const next = i === b ? after : this.next(i);
      w.ajar = 0;
      w.into = this.route[next].bg;
      this.fresh(w, 0, arrive, t, dt);
      const q = link(i, w, this.straight(i, this.inner(first.w, w, first.cam, this.fit(here, i))), o.box, chain.length, slot);
      chain.push(q);
      const e = this.window(q, 1, o.box);
      if (e && !e.shut) q.dot = { ...e, bg: this.route[next].bg };
      return q;
    };
    if (old !== null) {
      const under = fill(first, old, out, door.arrive, 2);
      const o = this.window(first, grown(door.open), INSIDE);
      if (o) fill(under ?? first, to, o, here === a ? u : 0, 1);
    } else {
      door.arrive = here === a ? u : 0;
      fill(first, to, out, door.arrive, 1);
    }
    return chain;
  }

  /** The way out of a world on the screen, or a smaller circle in the middle of it: null when it is behind us, too small or off the screen. */
  private window(l: Link, k: number, box: View["box"]): Hole | null {
    const { W, H } = this.g;
    const o: Portal = l.w.portal();
    if (l.cam.X[2] - o.p[2] <= l.w.near * 0.04) return null;
    const [x, y, sc] = this.project(l.cam, o.p);
    const r = sc * o.r * k;
    if (r < 0.3) return null;
    const e = r * 1.04 + 1;
    const b: View["box"] = [Math.max(box[0], ((x - e) / W) * 2 - 1), Math.max(box[1], 1 - ((y + e) / H) * 2), Math.min(box[2], ((x + e) / W) * 2 - 1), Math.min(box[3], 1 - ((y - e) / H) * 2)];
    if (b[0] >= b[2] || b[1] >= b[3]) return null;
    return { M: m4.all(l.vp, o.M ?? m4.mul(m4.T(...o.p), m4.S(o.r)), m4.S(k, k, 1)), box: b, x, y, r, bg: l.w.bg, shut: o.shut };
  }

  private draw(chain: Link[], t: number, warm: boolean) {
    const { g, kit, door } = this;
    const { gl } = g;
    const [first] = chain;
    this.rings = chain.flatMap((l) => [l.dot, l.to]).filter((o) => !!o);
    this.news = chain.some((l) => !this.hot[l.i]);
    if (!warm) for (const l of chain) this.hot[l.i] = true;

    // Shadows first: changing render targets in the middle of a frame is what phones hate most.
    chain.forEach((l, q) => {
      l.shadow.L = FAR;
      this.clean();
      if (!q || chain[q - 1].to!.r > 9) l.w.shade?.(l.shadow);
    });

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (warm) gl.viewport(0, 0, 1, 1);
    else gl.viewport(0, 0, g.cv.width, g.cv.height);
    gl.disable(gl.SCISSOR_TEST);
    this.clean();
    const bg = first.w.bg;
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clearStencil(0);
    gl.stencilMask(255);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.STENCIL_TEST);
    for (const l of chain) {
      this.only(l, gl.EQUAL, warm);
      if (l.lvl) {
        gl.depthFunc(gl.ALWAYS);
        kit.fill(l.box, 0.99999, l.w.bg);
        gl.depthFunc(gl.LEQUAL);
      }
      l.w.draw(l);
      if (l.dot) {
        this.only(l, gl.EQUAL, warm);
        gl.disable(gl.DEPTH_TEST);
        kit.disc(l.dot.M, l.dot.bg);
      }
      if (l.to) {
        this.only(l, gl.EQUAL, warm);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
        // A picture that opens over another one covers all of it, also what stands out towards us.
        if (l.lvl) gl.disable(gl.DEPTH_TEST);
        gl.colorMask(false, false, false, false);
        gl.depthMask(false);
        kit.disc(l.to.M);
      }
    }
    const last = chain.length - 1;
    for (let q = last; q >= 0; q--) {
      const l = chain[q];
      // Over everything in its window, but a picture that is being replaced must not reach over the one that replaces it.
      if (l.rim && (warm ? kit.loopP.u : door.loop > 0.01)) {
        this.flat(l, gl.LEQUAL, warm);
        kit.loop(l.rim, grown(door.open), 2 * RIM * door.loop, third(l.w.bg, this.route[door.to < 0 ? ~door.to : door.to].bg), t * -3);
      }
      if (!l.w.over) continue;
      this.flat(l, q && q < last ? gl.EQUAL : gl.LEQUAL, warm);
      l.w.over(l);
    }
    gl.disable(gl.SCISSOR_TEST);
    if (!warm) {
      const { below, panes, windows } = this.bar;
      const ground = (i: number) => this.route[i].bg;
      this.windows.draw(below, ground);
      if (panes.length) this.glass.draw(panes);
      this.windows.draw(windows, ground);
    }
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
  private only(l: Link, fn: number, warm: boolean) {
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

  /** The same, for what lies flat on top. */
  private flat(l: Link, fn: number, warm: boolean) {
    const { gl } = this.g;
    this.only(l, fn, warm);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
}
/** A ground and a way on: what is left of a picture that cannot be drawn. */
class Bare extends World {
  layout(env: Env) {
    const { x0, y0, x1, y1 } = env.free;
    this.rest(env, { focus: [0, 0, 0], at: [(x0 + x1) / 2, (y0 + y1) / 2], px: 1 });
    this.hole = env.phone ? 30 : 45;
  }
  portal(): Portal {
    return { p: [0, 0, 0], r: this.hole };
  }
  draw() {}
}
/** The line's ink between two worlds: the one the first asks for, if it shows on the ground of the second, or else the one neither ground uses. */
const ink = (a: Stop, b: Stop): RGB => (a.line && a.line !== b.bg ? a.line : third(a.bg, b.bg));
/** The size of a new picture over the old one, by how far it has opened: quick at first, then settling. */
const grown = (open: number) => 1 - (1 - open) ** 3;
/** How far out of a world we are when it is tried out: at rest, and on the way, where some draw what they do not at rest. */
const POSES = [0, 0.3];
/** A light matrix that puts everything outside the shadow map: lit. */
const FAR: Shadow["L"] = m4.T(9, 9, 0);
/** Nothing in any of the ways a camera can move: place, turn, lens and middle of the picture. */
const NONE = [0, 0, 0, 0, 0, 0, 0];
/** The whole screen, in clip space. */
const INSIDE: View["box"] = [-1, -1, 1, 1];
