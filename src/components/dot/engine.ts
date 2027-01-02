import { Tabs, type Part } from "./tabs";
import { Gfx } from "./gl";
import { Stage, type Stop } from "./journey";
import { density, type Opening } from "./greeting";
import { clamp, mix, ss, TAU, type RGB } from "./math";
import { LEG, ROUNDS, trackHeight, WIDE } from "./track";
import type { Env, Rect } from "./world";

/** The round we stand in. */
const MIDDLE = Math.floor(ROUNDS / 2);

/**
 * Page to scene: one leg of scroll, 0 to 1, to one leg of the way. It all but
 * rests around a stop, so there is time to read wherever the page comes to a
 * halt there, and rushes in between.
 */
const CALM = 0.93;
const shape = (y: number) => y - (CALM * Math.sin(TAU * y)) / TAU;
/** And back: where the page would be for the scene to be at s. */
const unshape = (s: number) => {
  let a = Math.floor(s);
  let b = a + 1;
  for (let i = 0; i < 24; i++) {
    const m = (a + b) / 2;
    if (shape(m) < s) a = m;
    else b = m;
  }
  return (a + b) / 2;
};

/** How much closer the picture comes while a finger points at a name, as the logarithm of its size. With the windows up the words are gone and there is room for more. */
const LEAN = [0.1, 0.62];

export type Hooks = {
  /** The first picture is up. */
  onReady(): void;
  /** The stop whose words are up, or were last. */
  onStop(i: number): void;
  /** Where we are on the whole way, in stops. Every frame that moves. */
  onMove(s: number): void;
  /** The ground at the top of the screen, for the browser's own bar, and at its foot, under the bar and the button. */
  onGround(top: RGB, foot: RGB): void;
  /** The file of a picture does not come, though we have asked three times and more. */
  onLost(): void;
  /** Something broke while drawing. The engine has stopped. */
  onFail(e: unknown): void;
};
export type Handle = {
  /** To a stop, whichever it is, through the way out of the picture we are in. */
  go(i: number, keys?: boolean): void;
  /** The same, but not if somebody is doing something with the page. */
  suggest(i: number): void;
  destroy(): void;
  /** Stop drawing while something covers the page. */
  pause(on: boolean): void;
  /** For tests: draw at s, with stop `to` in the way out instead of the next one, and stop following the scroll. NaN lets go. */
  hold(s: number, to?: number): void;
  /** For tests: the world we are in, its way out on the screen, and whether nothing has moved for a moment. */
  readonly eye: { here: number; hole: Stage["hole"]; still: boolean };
  readonly ready: boolean;
};

export function mount(o: { canvas: HTMLCanvasElement; /** What scrolls. */
  box: HTMLElement;
  track: HTMLElement;
  /** The stop to open at. */
  start: number; /** The bar at the bottom, and the names of the windows that rise from it. */
  bar: HTMLElement;
  pop: HTMLElement;
  parts: Part[];
  words: HTMLElement[]; route: Stop[]; hooks: Hooks; /** A pen that is writing on the canvas. The first picture waits until it has landed. A hand on the page does not. */
  pen?: Opening; }): Handle {
  const { canvas: cv, track, words, route, hooks, start } = o;
  const g = new Gfx(cv);
  const N = route.length;
  /** The stops that have a small window in the bar. */
  const faces = o.parts.flatMap((p) => (p.stops.length > 1 ? p.stops : []));
  const stage = new Stage(g, route, env);
  // Read once and then listened to: who keeps asking a media query gets no word when it changes.
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let calmly = motion.matches;
  const off: (() => void)[] = [];
  const on = <T extends Event>(t: EventTarget, e: string, f: (e: T) => void, opt: AddEventListenerOptions = { passive: true }) => {
    t.addEventListener(e, f as EventListener, opt);
    off.push(() => t.removeEventListener(e, f as EventListener, opt));
  };

  // ---- The screen each world is laid out for: measured from the real words.
  function env(i: number): Env {
    const { W, H, phone } = g;
    const el = words[i];
    const top = phone ? 58 : 64;
    let box: Rect = { x0: 0, y0: H * 0.7, x1: W, y1: H * 0.9 };
    const lines: Rect[] = [];
    let cap = top;
    const marks: Record<string, Rect> = {};
    if (el) {
      const was = el.style.transform;
      el.style.transform = "none";
      const q = document.createRange();
      el.querySelectorAll<HTMLElement>("[data-line]").forEach((n) => {
        q.selectNodeContents(n);
        // A headline of its own at the top of the page is not part of the block below.
        const up = !!n.closest("[data-top]");
        for (const r of q.getClientRects()) {
          if (r.width <= 2) continue;
          if (up) cap = Math.max(cap, r.bottom);
          else lines.push({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
        }
      });
      el.querySelectorAll<HTMLElement>("[data-mark]").forEach((n) => {
        const r = n.getBoundingClientRect();
        marks[n.dataset.mark!] = { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
      });
      el.style.transform = was;
      if (lines.length) box = { x0: Math.min(...lines.map((r) => r.x0)), y0: Math.min(...lines.map((r) => r.y0)), x1: Math.max(...lines.map((r) => r.x1)), y1: Math.max(...lines.map((r) => r.y1)) };
    }
    const free: Rect = phone ? { x0: 0, y0: cap, x1: W, y1: box.y0 - 14 } : { x0: box.x1 + 28, y0: 36, x1: W, y1: H - 24 };
    return { W, H, phone, words: box, lines, marks, free, ask: button };
  }
  /** The Ask button, the same for all pictures: it gets shorter once somebody moves. It slides in, so this is where it will be, not where it is. */
  let button: Rect;
  const fabAt = () => {
    const fab = document.querySelector<HTMLElement>(".ask-fab");
    const [w, h] = fab ? [fab.offsetWidth, fab.offsetHeight] : [0, 0];
    const y = high - (fab ? parseFloat(getComputedStyle(fab).bottom) || 0 : 0) - h;
    const x = g.phone ? g.W * 0.06 : g.W - 32 - w;
    return { x0: x, y0: y, x1: x + w, y1: y + h };
  };

  // ---- Resolution. As sharp as this device can draw sixty times a second. It starts at what a good phone or laptop can do; late frames bring it down within a third of a second.
  const Q = { k: 1, ms: [] as number[], was: 0, late: 0, smooth: 0, ups: 2, skip: 0 };
  const LEAST = 0.55;
  /** The canvas has another size and nothing on it yet. */
  let empty = false;
  let ratio = 0;
  const sharp = () => {
    ratio = devicePixelRatio;
    const d = Math.max(1, density(g.W, g.H, g.phone) * Q.k);
    const [w, h] = [Math.round(g.W * d), Math.round(g.H * d)];
    // Even the same size again would wipe it, and cost new buffers.
    if (cv.width !== w || cv.height !== h) {
      [cv.width, cv.height] = [w, h];
      empty = true;
    }
    g.dpr = cv.width / g.W;
    Q.ms = [];
    Q.skip = 2; // new buffers cost a frame or two
  };
  /** Look at how long the last frames took, eighteen at a time. */
  const pace = (ms: number, calm: boolean) => {
    if (Q.skip-- > 0 || document.hidden) return;
    if (Q.ms.push(ms) < 18) return;
    const all = Q.ms.sort((a, b) => a - b);
    Q.ms = [];
    // Without the four longest. Where the ground changes, the browser paints the bar anew, and those frames come late however coarse the picture is.
    const mean = all.slice(0, 14).reduce((a, b) => a + Math.min(b, 60), 0) / 14;
    // Slow, but as regular as a clock: either we are, or the screen never gives more (50 Hz, a phone saving power). One try tells.
    const even = mean > 18.6 && all[17] - all[0] < 4;
    const k = Q.k;
    if (Q.was) {
      if (even) [Q.k, Q.ups] = [Q.was, -1];
      Q.was = 0;
    } else if (Q.ups < 0) return;
    else if (even) [Q.was, Q.k] = [k, Math.max(LEAST, k * 0.6)];
    else {
      // A little late twice running, or very late once: a single hitch says nothing.
      Q.late = mean > 18.6 ? Q.late + 1 : 0;
      if (Q.late > 1 || mean > 23) [Q.k, Q.late] = [Math.max(LEAST, k * clamp(Math.sqrt(16 / mean), 0.7, 0.92)), 0];
    }
    // Quick again for a good while: it may only have been busy starting up.
    Q.smooth = mean < 17.4 && calm ? Q.smooth + 1 : 0;
    if (Q.smooth > 6 && Q.k < 1 && Q.ups > 0) {
      Q.k = Math.min(1, k * 1.25);
      Q.smooth = 0;
      Q.ups--;
    }
    if (Q.k !== k) sharp();
  };
  /** How much of the page is in sight. Not innerHeight: on an iPhone that is only the part you have zoomed in on. */
  let high = innerHeight;
  const layout = () => {
    g.W = cv.clientWidth || innerWidth;
    g.H = cv.clientHeight || innerHeight;
    g.phone = !matchMedia(WIDE).matches;
    high = o.box.clientHeight;
    stage.middle = high / 2;
    button = fabAt();
    sharp();
    stage.layout();
  };

  if (start) o.box.scrollTop = Math.round((start * track.offsetHeight * LEG) / trackHeight(N));
  /** While nobody has moved yet, the picture nods now and then, to show that there is a way in. */
  let lure = !start && !location.hash && !calmly;
  let dip = 0;

  /** The scene: where it is, in stops, counted from the top of the page, and how fast it is going. */
  const S = { s: 0, v: 0, t: 0, hold: NaN, to: -1, stop: -1, ground: "", ready: false, paused: false };

  // ---- Scroll.
  // The page scrolls natively and the scene is wherever the page is, in both directions, for as long as it runs and wherever it stops. Only a tap on a name or a key makes the scene fly by itself; the page is put there once it has landed, or where the scene is when a hand catches it on the way.
  const mod = (s: number) => ((s % N) + N) % N;
  // A whole number on the page is a stop, and which world stands there is that number, moved by `shift`. To go somewhere else the way is cut behind the stop we are at, and beyond the cut another shift holds: so any world can come next, a finger can scrub the fall like any other, and pulling back leads out through the same window. The cut is forgotten once we have come to rest.
  let shift = 0;
  let cut: { at: number; shift: number } | null = null;
  const world = (p: number) => mod(p + (cut && p > cut.at ? cut.shift : shift));
  /** What a finger on the bar points at. It shows in the way out of the picture we are in, at stop `at`, before anything is decided. */
  let wish: number | null = null;
  let look: { at: number; i: number; u: number } | null = null;
  let lean = 0;
  /** How fast it is leaning in. */
  let tilt = 0;
  /** Where to go once the page is no longer covered, and not before when: whatever covers it is still closing. */
  let later: number | null = null;
  let since = 0;
  /** The stop that was left before its words were all there: they do not come up any more. */
  let hush = -1;
  /** The stop whose world we are in. */
  const stand = () => {
    const p = Math.floor(S.s);
    return stage.here === world(p) ? p : p + 1;
  };
  const leg = () => (track.offsetHeight * LEG) / trackHeight(N);
  /** Where the page is, in legs from its top. */
  const raw = () => clamp(o.box.scrollTop / leg(), 0, N * ROUNDS);
  let prev = raw();
  const put = (y: number) => {
    o.box.scrollTop = Math.round(y * leg());
    prev = raw();
  };
  /** At rest: to the place in the middle round where the world we are at belongs, unseen. Halfway through a cut there is no such place. */
  const centre = () => {
    const p = Math.round(prev);
    if (cut && (S.s > p + 0.02 || S.s < p - 2e-4)) return;
    const by = MIDDLE * N + world(p) - p;
    if (cut) stage.turn();
    cut = null;
    shift = 0;
    if (!by) return;
    put(prev + by);
    S.s += by;
    if (look) look.at += by;
  };

  /** The scene is flying by itself, at most so many stops a second, and lands the softer the lower `brake` is. */
  type Fall = { to: number; rate: number; brake: number };
  let fall: Fall | null = null;
  /** A flight that a finger has stopped, and where the page was then. If that was only a tap, it goes on. */
  let caught: { fall: Fall; top: number } | null = null;
  let touching = false;
  /** Seconds since the page last moved. */
  let still = 0;
  /** When a flight last came down on a stop. */
  let landed = 0;
  /** The world we are at or on the way to. */
  const dest = () => world(Math.round(fall ? fall.to : S.s));

  // ---- The worlds. The code of each is fetched when its turn comes. Then it is worked out, made and tried out, a little in every frame, so that nobody has to wait for it: a frame is never held up long enough to be felt.
  const here = (i: number) => !!route[i].make;
  /** From how far away a world counts: the one we are in, then the nearest, and those ahead before those behind. */
  const far = (i: number) => (i === stage.here ? 0 : Math.abs(mod(i - stage.here - 0.6 + N / 2) - N / 2));
  /** What somebody is waiting for: a finger points at it, or we are on the way there. */
  const wanted = () => [wish, later, missing, ahead, fall && dest(), ...inSight()].filter((i) => i !== null);
  /** The stops whose windows are up. */
  const inSight = () => (S.ready ? stage.bar.windows.flatMap((w) => w.i ?? []) : []);
  let whole = false;
  /** Those that were asked for, and how many of them are on their way. */
  const asked = new Set<number>();
  let coming = 0;
  /** Fetch what is wanted at once, and the others three at a time. */
  function supply() {
    const get = (i: number) => void (here(i) || asked.has(i) || bring(i));
    wanted().forEach(get);
    for (const i of [...route.keys()].sort((a, b) => far(a) - far(b))) if (coming < 3) get(i);
  }
  function bring(i: number, tries = 0) {
    asked.add(i);
    coming++;
    route[i].load!().then(
      (make) => {
        coming--;
        route[i].make = make;
        whole = route.every((r) => r.make);
        if (dead) return;
        supply();
        wake();
      },
      (e) => {
        coming--;
        if (dead) return;
        // No line just now: again in a moment. But a page that has nothing to show at all is better a plain one.
        if (i === start && !S.ready && tries > 2) return fail(e);
        // Somebody wants to go on, and it does not come: then the stop is one without a picture. Its words are better than a page that does not move.
        if (tries > 4 && (i === missing || (fall && i === dest())) && stage.bare(i)) {
          supply();
          return wake();
        }
        if (tries > 1 && !S.paused) hooks.onLost();
        setTimeout(bring, Math.min(1500 * 1.5 ** Math.max(0, tries - 3), 60000), i, tries + 1);
      },
    );
  }
  /** The next world, when its code is not here yet. */
  let missing: number | null = null;
  /** The world we are on the way to, as long as it cannot be drawn yet, and how many seconds it has held us up. */
  let ahead: number | null = null;
  let stuck = 0;
  /**
   * As far toward s as we get. Where the code of a world is not here yet, the
   * scene rests at the stop before it. One that is here but was never drawn
   * is waited for at its door: so far its colour fills the way out, and no
   * more of it is to be seen. The scene goes on by itself.
   */
  const reach = (s: number) => {
    const up = s > S.s;
    let at = S.s;
    ahead = missing = null;
    if (up) s = mix(s, S.s, stage.tight(world(stand() + 1)));
    while (up ? at < s : at > s) {
      // One leg after the other: from stop q to the next, or back.
      const q = up ? Math.floor(at) : Math.ceil(at) - 1;
      const i = world(up ? q + 1 : q);
      if (!here(i)) {
        missing = i;
        return at;
      }
      const door = q + (up ? 0.4 : 0.8);
      if (!stage.can(i) && (up ? at <= door : at >= door)) {
        ahead = i;
        if (stuck < 1.5) return up ? Math.min(s, door) : Math.max(s, door);
      }
      at = up ? q + 1 : q;
    }
    return s;
  };
  /** Nothing moves, and nothing is about to. Before the first picture there is only the pen. */
  const resting = () => !begun || (quiet > 0.05 && !touching && !(lure && (nod(T - 1.1) || nod(T - 1.2))));
  /** The worlds with something left to do: what is wanted, and at rest the others too, the nearest first. Every frame of a fall belongs to the picture, and so do those in which it nods. */
  const todo = () => {
    const all = resting() ? [...route.keys()].sort((a, b) => far(a) - far(b)) : [];
    return [...wanted(), ...all].filter((i): i is number => typeof i === "number" && here(i) && !stage.done(i));
  };
  /** One more bit of world i. One picture that this device cannot draw does not take the others with it. What fails even without it is not its fault. */
  const bit = (i: number, f: () => boolean) => {
    try {
      return f();
    } catch (e) {
      if (i === stage.here || !stage.bare(i)) throw e;
      console.error(e);
      return false;
    }
  };
  /** The driver is at work on something heavy, a program or a world that is tried out. It gets one at a time: a finger waits for all that is in its queue, and so does whoever asks it about a program. */
  let busy = false;
  /** When there is time to try out the next one. */
  let next = 0;
  /** In a frame: try out the nearest world, once it has its shapes and its programs. */
  function build() {
    const [i] = todo();
    if (i === undefined) return;
    made = true;
    wake();
    if ((busy && resting()) || S.t < next || !stage.has(i)) return;
    const t = performance.now();
    wiped = bit(i, () => stage.warm(i, T));
    busy ||= wiped;
    // As long a pause as it took: a finger may be waiting to be heard. Unless we stand at the door.
    const took = performance.now() - t;
    next = took > 6 && !stuck ? S.t + 2 * took : 0;
  }
  /** Between the frames: hand the driver the next program. While it is at that, frames come seldom and this thread would only wait. So it works out shapes, a little at a time. */
  let working = 0;
  const wake = () => void (working ||= window.setTimeout(work));
  function work() {
    working = 0;
    if (dead || S.paused) return;
    const t = performance.now();
    try {
      if (!begun) fit();
      const list = todo();
      busy = !g.idle();
      if (!busy) {
        for (const i of list) {
          busy = !bit(i, () => stage.compile(i, !stage.can(i)));
          if (busy || stage.has(i)) break;
        }
        // As long as there are no frames, a world is tried out here. That wipes the canvas, but the pen draws all it has written anew each time, and in a tab that nobody sees there is only the ground.
        const [i] = list;
        if (!begun && !busy && stage.has(i)) {
          busy = bit(i, () => stage.warm(i, 0));
          blank();
        }
      }
      const i = list.find((i) => !stage.has(i));
      if (!busy && i === undefined) return;
      made = true;
      // Not both in one go: the driver's answer can take 5 to 30 ms.
      if (i !== undefined && performance.now() - t < 3) bit(i, () => stage.prep(i, stuck ? 12 : quiet ? 6 : 3));
      wake();
    } catch (e) {
      fail(e);
    }
  }

  /** A hand takes hold: from here the scene goes where the page goes. */
  function grab() {
    if (!fall) return;
    fall = null;
    put(unshape(S.s));
  }
  function fly(to: number) {
    later = null;
    if (world(to) === hush) hush = -1; // back to where we came from: its words may come up again
    if (calmly) {
      put(to);
      landed = performance.now();
      return;
    }
    const n = Math.abs(to - S.s);
    if (n > 1e-3) fall = { to, rate: Math.max(n / (0.95 + 0.17 * n), 0.85), brake: 2 };
  }
  /** Picked by keyboard: the focus is there at once, so that Tab goes on from its words. */
  function go(i: number, keys = false) {
    leap(i);
    if (keys) words[i].focus({ preventScroll: true });
  }
  /** To a world. If it is not the next one, the way out in front of us opens onto it, and we fall straight in. */
  function leap(i: number) {
    wish = caught = later = null;
    if (S.paused || !S.ready || !here(i)) return void (later = i);
    if (calmly) {
      cut = null;
      shift = 0;
      return fly(MIDDLE * N + i);
    }
    if (fall && dest() === i) return;
    const at = look?.at ?? stand();
    const a = world(at);
    const next = look?.i ?? world(at + 1);
    const u = look ? stage.closer(a, next, look.u, lean) : S.s - at;
    const back = i === a;
    hush = back ? -1 : a;
    if (!back) {
      S.s = at + Math.min(1, i === next ? u : stage.along(a, i));
      S.v = S.s === at ? 0 : Math.max(0, S.v + tilt / 6);
      // What comes next as it is needs no other cut.
      if (world(at + 1) !== i) {
        if (cut && at > cut.at) shift = cut.shift;
        cut = mod(at + 1 + shift) === i ? null : { at, shift: i - at - 1 };
      }
    }
    if (!back || look) stage.turn();
    look = null;
    lean = tilt = stage.rise = stage.slide = 0;
    fall = { to: back ? at : at + 1, rate: 1.35, brake: 3.6 };
  }

  on<TouchEvent>(window, "touchstart", (e) => {
    if ((e.target as HTMLElement).closest?.(".drawer,.dot-bar,.ask-fab")) return;
    touching = true;
    if (!fall) return;
    const was = fall;
    grab();
    caught = { fall: was, top: o.box.scrollTop };
  });
  for (const e of ["touchend", "touchcancel"])
    on<TouchEvent>(window, e, (ev) => {
      touching = ev.touches.length > 0;
      if (touching || !caught) return;
      if (ev.type === "touchend" && Math.abs(o.box.scrollTop - caught.top) < 8) fall = caught.fall;
      caught = null;
    });
  const view = window.visualViewport;
  if (view) on(view, "resize", () => document.documentElement.toggleAttribute("data-large", view.scale > 1.05));
  const wheel = { last: -1e9, level: 0 };
  on<WheelEvent>(window, "wheel", (e) => {
    if (e.ctrlKey || !e.deltaY || S.paused || (e.target as HTMLElement).closest?.(".drawer")) return;
    const px = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? innerHeight : 1);
    // A trackpad goes on for a second after the fingers have left, ever weaker: that must not stop a flight. By the event's own clock: we may have been too busy to hear it.
    const pause = e.timeStamp - wheel.last > 200;
    const hand = pause || px > wheel.level * 1.5 + 4;
    wheel.last = e.timeStamp;
    // While something is going on, the least so far: a stroke may start softly, and only a new one rises above it.
    wheel.level = pause || !(fall || tabs.up) ? px : Math.min(wheel.level, px);
    if (hand && px > 5) {
      grab();
      tabs.hide();
    }
  });
  on<KeyboardEvent>(
    window,
    "keydown",
    (e) => {
      if (S.paused || e.defaultPrevented) return;
      const el = e.target as HTMLElement;
      if (el.closest?.("input,textarea,select,[contenteditable],[role=dialog],.drawer")) return;
      // Whatever would scroll the page is ours, with Cmd, Ctrl or Alt too. Left to the browser, it rushes through every picture up to the end of the track.
      const bare = !e.metaKey && !e.ctrlKey;
      const space = e.key === " " && !e.altKey && !el.closest?.("button,a");
      const home = (e.key === "Home" && !e.altKey) || (e.metaKey && e.key === "ArrowUp");
      const end = (e.key === "End" && !e.altKey) || (e.metaKey && e.key === "ArrowDown");
      const down = bare && (e.key === "ArrowDown" || e.key === "PageDown" || (space && !e.shiftKey));
      const up = bare && (e.key === "ArrowUp" || e.key === "PageUp" || (space && e.shiftKey));
      if (!down && !up && !home && !end) return;
      e.preventDefault();
      tabs.hide();
      // A key held down goes on after a moment's rest at each stop.
      if (e.repeat && (fall || performance.now() - landed < 650)) return;
      const at = fall ? fall.to : S.s;
      if (home || end) return go(home ? 0 : N - 1, true);
      const to = down ? Math.floor(at + 1.02) : Math.ceil(at - 1.02);
      fly(to);
      words[world(to)].focus({ preventScroll: true });
    },
    { passive: false },
  );
  // Tap the way out to fall through it.
  const nearHole = (x: number, y: number) => {
    const h = stage.hole;
    return !!h && Math.hypot(x - h.x, y - h.y) < Math.max(30, h.r * 1.35);
  };
  /** What was in it when the finger came down: by the time it is a click, a list that was up has closed. */
  let aim: number | null = null;
  on(cv, "pointerdown", () => (aim = look?.i ?? null));
  on<PointerEvent>(cv, "click" as "pointerup", (e) => {
    // In full flight a tap means nothing. Once the next picture stands there with its words it does, though the last hair of the way is still to go.
    if ((fall && Math.abs(fall.to - S.s) > 0.16) || !nearHole(e.clientX, e.clientY)) return;
    if (aim !== null) go(aim);
    else fly((fall ? fall.to : stand()) + 1);
  });
  // A link reached by keyboard or screen reader brings its stop with it.
  let away: Element | null = null;
  on(window, "blur", () => (away = document.activeElement));
  words.forEach((el, i) => on(el, "focusin", (e: Event) => (e.target !== away || (away = null)) && dest() !== i && go(i)));
  const mouse = { x: 0, y: 0 };
  on<PointerEvent>(window, "pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    mouse.x = e.clientX / g.W - 0.5;
    mouse.y = e.clientY / g.H - 0.5;
    cv.style.cursor = nearHole(e.clientX, e.clientY) ? "pointer" : "";
  });

  // ---- The bar.
  const tabs = new Tabs(o.bar, o.pop, o.parts, (i, keys) => (dispatchEvent(new CustomEvent("dot-jump", { detail: words[i].dataset.stop })), go(i, keys)), (i) => (wish = i), !calmly);
  const ask = document.querySelector<HTMLElement>(".ask-fab");

  // ---- Words. They never tilt, ride or crop. A picture arriving is small and leaves them room, so they are up early; one we fly into soon grows over them, so they go first.
  const shown = words.map(() => -1);
  /** An i that gets its dot from the picture waits until that is above it. */
  const late = words.map((el) => (el?.querySelector('[data-mark="i"]') ? 0.1 : 0));
  function speak(a: number, b: number, u: number, veil: number) {
    for (let i = 0; i < N; i++) {
      let v = clamp(i === a ? (1 - ss(0.007, 0.026, u)) * veil : i === b ? ss(0.8, 0.89, u - late[i]) * veil : 0);
      if (i === hush && v > shown[i] && shown[i] >= 0) v = shown[i];
      if (v === shown[i]) continue;
      const el = words[i];
      if (!el) continue;
      if (v > 0 !== shown[i] > 0) el.dataset.on = String(v > 0);
      shown[i] = v;
      el.style.opacity = v.toFixed(3);
      el.style.transform = v === 1 ? "none" : `translate3d(0,${((1 - v) * (i === b ? 14 : -10)).toFixed(1)}px,0)`;
    }
  }

  // ---- The loop.
  let T = 0;
  let last = 0;
  let raf = 0;
  /** The stop behind us in the last frame. */
  let behind = 0;
  let quiet = 0;
  let skip = false;
  /** Seconds between two turns of the screen, about. */
  let beat = 0.016;
  let owed = 0;
  /** Something was made in this frame: it took long for a reason. */
  let made = false;
  /** Trying out a world has wiped the picture off the canvas. */
  let wiped = false;
  /** Whether this device keeps its pace with the small windows alive, what that is without them, and whose turn it is. */
  let lively = true;
  let usual = beat;
  let turn = 0;
  /** How much of the pen's strokes there is still to see. */
  let veil = 0;

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (!cv.isConnected) return; // React has taken the page away or written it anew, and is about to end this
    try {
      // The graphics card has forgotten everything and does not say that it is back: after a while the words at least.
      if (gl.isContextLost()) fail(new Error("the graphics card does not come back"));
      if (!dead) step(now);
    } catch (e) {
      fail(e);
    }
  }
  function step(now: number) {
    S.t = now;
    if (S.paused) return void (last = 0);
    fit();
    // Nothing to show before the driver is done with the first world. Until then the page is not held up. The screen may have changed since that was laid out.
    if (!S.ready && (!here(start) || (stage.need(start), !stage.ready(start)))) return;
    if (later !== null && S.ready && now > since && here(later)) leap(later);
    const dt = clamp(last ? (now - last) / 1000 : 0.016, 0.001, 0.05); // two frames may carry the same time
    beat = mix(beat, dt, 0.1);
    /** Every other frame will do when nobody has touched it for a while, and at rest on screens that ask for 120 a second. The phone stays cool. */
    const lazy = quiet > 8 || (quiet > 0.4 && beat < 0.012);
    if (last && !made && !lazy && !calmly) pace(now - last, quiet > 0);
    made = wiped = false;
    last = now;
    T += dt;
    owed += dt;

    if (devicePixelRatio !== ratio) {
      sharp();
      calmAt = -1;
    }
    const page = drawn ? prev : raw();
    const moved = Math.abs(page - prev) > 1e-5;
    prev = page;
    still = moved ? 0 : still + dt;
    const held = touching || now - wheel.last < 70;
    const was = S.s;

    if (calmly) {
      // No falls: each stop fades in as it comes nearest.
      if (!held && still > 0.25) centre();
      S.s = Math.round(prev);
    } else if (fall) {
      // The page has an end, the way has none: whole rounds make no difference.
      const by = Math.abs(fall.to - (MIDDLE + 0.5) * N) > 1.5 * N ? N * Math.round(MIDDLE + 0.5 - fall.to / N) : 0;
      if (by) {
        S.s += by;
        fall.to += by;
        if (cut) cut.at += by;
      }
      // Quickly into the hole, softly down on the other side.
      const way = Math.sign(fall.to - S.s);
      const left = reach(fall.to) - S.s;
      const want = Math.sign(left) * Math.min(fall.rate, fall.brake * Math.abs(left) + 0.03);
      S.v += (want - S.v) * (1 - Math.exp(-dt / 0.11));
      S.s = reach(S.s + S.v * dt);
      if ((fall.to - S.s) * way < 4e-4) {
        S.s = fall.to;
        S.v = 0;
        // The page may be told more than once: a phone moves it in another process, and that one can be a few frames behind.
        if (Math.abs(page - S.s) > 0.002) put(S.s);
        else if (still > 0.03) {
          fall = null;
          landed = now;
          hush = -1;
        }
      }
    } else {
      // A mouse wheel moves the page in steps: those are smoothed out more than a finger, which must be answered at once.
      S.s += (reach(shape(page)) - S.s) * (1 - Math.exp(-dt / (touching || now - wheel.last > 400 ? 0.045 : 0.09)));
      S.v = mix(S.v, (S.s - was) / dt, 1 - Math.exp(-dt / 0.04));
      if (!touching && still > 0.35) centre();
      hush = -1;
    }
    quiet = held || tabs.busy || Math.abs(S.s - was) > 1e-6 ? 0 : quiet + dt;
    stuck = ahead !== null && Math.abs(S.s - was) < 1e-3 ? stuck + dt : 0;

    if (!whole) supply();
    if (S.ready && !fading) build();

    // The page moves in whole pixels, so it rests a hair before or after a stop. That hair is not worth a world.
    const s = S.hold === S.hold ? S.hold : Math.abs(S.s - Math.round(S.s)) < 2e-4 ? Math.round(S.s) : S.s;
    const p = Math.floor(s);
    const a = world(p);
    const b = S.hold === S.hold && S.to >= 0 ? S.to : world(p + 1);
    const u = s - p;
    if (calmly) {
      const moves = tabs.busy;
      stage.bar = tabs.step({ a, b, u, leap: false }, dt, under, null, false);
      return calm(a, moves);
    }
    if (!wiped && !empty && lazy && (skip = !skip)) return;
    empty = false;

    // Scrolling is a change of mind. A page that is still gliding only has to come to rest first.
    if (held && moved) {
      wish = later = null;
      if (touching) tabs.hide(); // a wheel that is only running out does not: see above
    }
    const at = look?.at ?? stand();
    const want = wish !== null && !fall && still > 0.05 && wish !== world(at) && stage.can(wish) && S.s - at < 0.3 ? wish : null;
    if (want !== (look?.i ?? null)) {
      const near = want !== null && (!look || look.u) ? stage.closer(world(at), want, stage.along(world(at), want), -lean) : 0;
      look = want === null ? null : { at, i: want, u: near < 0.01 ? 0 : near };
      stage.turn();
    }
    // A spring without a bounce.
    for (let i = 0; i < 4; i++) {
      tilt += (((look ? LEAN[+tabs.up] : 0) - lean) * 130 - tilt * 23) * (owed / 4);
      lean += (tilt * owed) / 4;
    }
    // It leans toward the way out of the stop we are at. Past that stop this is one more thing that wears off.
    if (!look && lean > 1e-3 && p !== behind) {
      stage.turn();
      lean = tilt = 0;
    }
    behind = p;
    // The list must not lie on what it shows: the picture moves up from under it, or where there is no room above, to the side.
    const list = look && tabs.cover;
    const h = stage.hole;
    let [up, aside] = [0, 0];
    if (list && h) {
      const [x, y, r] = [h.x - stage.slide, h.y + stage.rise, h.r * 1.2 + 16];
      if (x + r > list.x && x - r < list.x + list.w && y + r > list.y) {
        const [left, right] = [list.x - r - x, list.x + list.w + r - x];
        if (list.y >= 2 * r) up = y + r - list.y;
        else aside = x + left >= r && (-left < right || x + right > g.W - r) ? left : right;
      }
    }
    const soon = 1 - Math.exp(-owed / 0.09);
    stage.rise += (up - stage.rise) * soon;
    stage.slide += (aside - stage.slide) * soon;
    if (lure && (fall || look || held || Math.min(a + u, N - a - u) > 0.03)) {
      lure = false;
      lean += dip;
      dip = 0;
    }
    if (lure) dip = 0.05 * nod(T - 1.2);

    const k = 1 - Math.exp(-dt / 0.25);
    stage.sway[0] += ((g.phone ? 0 : mouse.x * 0.05) + 0.0042 * Math.sin(T * 0.53) - stage.sway[0]) * k;
    stage.sway[1] += ((g.phone ? 0 : -mouse.y * 0.04) + 0.0036 * Math.sin(T * 0.41 + 1) - stage.sway[1]) * k;
    // Where words are up. A picture that does not come is not waited for.
    const idle = quiet > 0.45 && S.to < 0 && shown.some((v) => v > 0.9) && (quiet > 4 || stage.faced(faces));
    stage.bar = tabs.step({ a, b, u, leap: cut?.at === p || S.to >= 0 }, owed, under, ask, idle);
    // From here on the canvas is ours. The strokes that were on it fade from the picture that stands in their place, unless that has moved on.
    if (!S.ready && o.pen?.ink) [o.pen.off, veil] = [true, 1];
    const [x, y, at0] = look ? [world(look.at), look.i, look.u] : [a, b, u];
    if (Math.min(a + u, N - a - u) > 3e-4) veil = 0;
    stage.shut = veil > 0;
    stage.render(x, y, lean + dip > 1e-3 && stage.has(y) ? stage.closer(x, y, at0, lean + dip) : at0, T, owed, { peek: !!look, after: look || S.to >= 0 ? undefined : world(p + 2) });
    if (stage.news) made = true;
    // The small windows are alive while they are up: one more picture in every frame, for one of them after the other. A device that is slow with that shows them as they are.
    if (!tabs.up) [lively, usual] = [true, beat];
    else if (tabs.calm && lively) {
      const all = inSight();
      const i = all[turn++ % all.length];
      if (stage.done(i)) stage.portray(i, T, Math.min(owed * all.length, 0.2));
      made = true;
      lively = beat < Math.max(0.021, usual * 1.3);
    }
    if (veil > 0) o.pen!.ink!(veil);
    veil -= owed / 0.3;
    owed = 0;
    tell(a, b, u);
  }

  /** Two short nods, then a rest: the picture comes closer and goes back, as if a thumb had started to pull. */
  const nod = (t: number) => {
    const u = t % 3.6;
    return t < 0 || u > 1.5 ? 0 : Math.sin((Math.PI * u) / 0.75) ** 2 * (u < 0.75 ? 1 : 0.55);
  };

  let told = NaN;
  /** The ground behind the bar. */
  let under: RGB = route[0].bg;
  function tell(a: number, b: number, u: number, veil = 1) {
    speak(a, b, u, veil);
    if (!(Math.abs(a + u - told) < 1e-4)) hooks.onMove((told = a + u));
    const stop = u < 0.5 ? a : b;
    if (stop !== S.stop) {
      hooks.onStop((S.stop = stop));
      // Words that go would take the focus out of sight with them, and Space would press a button nobody sees. It comes along.
      const had = document.activeElement?.closest(".dot-w");
      if (had && had !== words[stop] && dest() === stop) words[stop].focus({ preventScroll: true });
    }
    const top = stage.groundAt(g.W * 0.84, 30);
    const foot = stage.groundAt(g.W * (g.phone ? 0.3 : 0.9), high - 46);
    const key = top.join() + foot.join();
    if (key !== S.ground) {
      S.ground = key;
      hooks.onGround(top, (under = foot));
    }
    if (S.ready) return;
    S.ready = true;
    stage.face(faces);
    document.documentElement.toggleAttribute("data-glass", !calmly);
    // The first frame is on its way to the screen now, and there with the next one.
    requestAnimationFrame(hooks.onReady);
  }

  // Reduced motion: only the stops, with a fade between them. calmAt is the one on the canvas, or -1.
  let calmAt = -1;
  /** Whether there was a picture in its way out. */
  let filled = false;
  let fading = false;
  function calm(i: number, again: boolean) {
    if (fading) return;
    if (!here(i)) [missing, i] = [i, calmAt < 0 && S.ready ? stage.here : calmAt]; // the last one stays up until it has come, on another screen too
    const next = i >= 0 && stage.can(mod(i + 1));
    if (i < 0 || (i === calmAt && !wiped && !again && next === filled)) return;
    if (calmAt >= 0 && i !== calmAt) {
      fading = true;
      cv.style.opacity = "0";
      speak(-1, -1, 0, 0);
      setTimeout(() => {
        fading = false;
        calmAt = -1;
      }, 240);
      return;
    }
    calmAt = i;
    filled = next;
    if (o.pen) o.pen.off = true;
    stage.render(i, mod(i + 1), 0, 1.2, 0, { still: true });
    tell(i, mod(i + 1), 0);
    cv.style.opacity = "1";
  }

  // The setting can be changed while we are here.
  on(motion, "change", () => {
    calmly = motion.matches;
    const to = Math.round(fall ? fall.to : S.s);
    fall = look = caught = wish = null;
    lean = tilt = stage.rise = stage.slide = 0;
    hush = -1;
    put(to);
    S.s = to;
    S.v = 0;
    calmAt = -1;
    cv.style.opacity = "1"; // it may have been fading
    tabs.glassy = !calmly;
    stage.bar = { below: [], panes: [], windows: [] };
    document.documentElement.toggleAttribute("data-glass", tabs.glassy);
  });

  /**
   * Lays everything out anew if the canvas has another size than before. That
   * is asked in every frame, for nobody may say so: when a link starts Safari,
   * the page has begun before it gets its true size, and the window is not
   * told. A phone's bars may come and go. The canvas is as tall as the screen
   * without them.
   */
  function fit() {
    high = o.box.clientHeight;
    if (!cv.clientWidth || (cv.clientWidth === g.W && cv.clientHeight === g.H)) return;
    const at = fall ? fall.to : prev; // where we were before the page changed length
    fall = look = caught = null;
    veil = 0;
    tabs.hide();
    layout();
    calmAt = -1;
    put(at);
    S.s = reach(shape(prev));
    if (S.paused && S.ready) stage.render(world(Math.floor(S.s)), world(Math.floor(S.s) + 1), mod(S.s) % 1, T, 0);
  }

  // ---- Start.
  on(window, "resize", fit);
  // The words are measured. If their letters come later than that, once more. Safari never says loadingdone.
  const anew = () => {
    stage.check();
    calmAt = -1;
  };
  on(document.fonts, "loadingdone", anew);
  document.fonts.ready.then(anew);
  on(cv, "webglcontextlost", (e: Event) => e.preventDefault(), { passive: false });
  on(cv, "webglcontextrestored", () => location.reload());
  layout();
  S.s = shape(raw());
  centre();
  // Somebody may have scrolled before there was a scene. It opens at rest, and then goes where the page is as far as there are pictures.
  S.s = MIDDLE * N + start;
  // A link to a piece of text has brought us here, and Chrome moves the page to where it takes that to be, even while it is asked where that is: see layout.tsx. Until somebody takes hold of it, we stay.
  let drawn = "text" in document.documentElement.dataset;
  if (drawn) prev = S.s;
  for (const e of ["pointerdown", "touchstart", "wheel", "keydown"])
    on(window, e, () => {
      if (drawn) put(unshape(S.s));
      drawn = false;
    });
  stage.here = start; // its neighbours are the next to be fetched, not those of the greeting
  const { gl } = g;
  /** Until there is a picture, its ground: an empty canvas is black, and that is not one of our inks. */
  function blank() {
    gl.clearColor(...route[start].bg, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  blank();
  let [begun, dead] = [false, false];
  /** When the graphics card forgot everything. */
  let lost = 0;
  const fail = (e: unknown) => {
    // It says so when it is back, and then the page starts again: see above. Give it a moment.
    if (gl.isContextLost() && performance.now() - (lost ||= performance.now()) < 4000) return;
    destroy();
    hooks.onFail(e);
  };
  const begin = () => {
    if (begun) return;
    begun = true;
    raf = requestAnimationFrame(frame);
  };
  if (!here(start)) {
    bring(start);
    // A request can also hang for ever. All the words are better than those of one stop.
    const id = setTimeout(() => here(start) || fail(new Error("the picture of this stop does not come")), 9000);
    off.push(() => clearTimeout(id));
  }
  // Whoever has scrolled already does not wait for the pen.
  if (!o.pen?.done || Math.abs(prev - S.s) > 0.01) begin();
  else {
    // Between two strokes of the pen there is time for the world its greeting belongs to, and then for the one in the dot: somebody may fall into that at once.
    wake();
    o.pen.done.then(begin, begin); // a pen that breaks must not hold up the scene
    for (const e of ["pointerdown", "touchstart", "wheel", "keydown"]) on(window, e, begin);
  }
  // In a tab behind the one in front no frame runs. The pictures can come all the same. Elsewhere they wait for the first one: Safari does not call a page loaded before all that was asked for is here.
  if (document.hidden || !begun) supply();

  function destroy() {
    begun = dead = true;
    if (o.pen) o.pen.off = true;
    cancelAnimationFrame(raf);
    off.forEach((f) => f());
    tabs.destroy();
    document.documentElement.removeAttribute("data-glass");
    words.forEach((el) => el && (el.dataset.on = "false"));
  }
  return {
    go,
    suggest(i) {
      if (!S.paused && !fall && !touching && wish === null && !tabs.busy && still > 1 && performance.now() - landed > 1500 && dest() !== i) go(i);
    },
    pause(on) {
      S.paused = on;
      since = performance.now() + 280;
    },
    hold: (s, to = -1) => ([S.hold, S.to] = [s, to]),
    destroy,
    get eye() {
      return { here: stage.here, hole: stage.hole, still: S.ready && !fall && later === null && quiet > 0.3 };
    },
    get ready() {
      return S.ready;
    },
  };
}
