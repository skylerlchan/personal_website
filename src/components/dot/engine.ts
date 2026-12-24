import { Gfx } from "./gl";
import { Stage, type Stop } from "./journey";
import { clamp, mix, ss, TAU, type RGB } from "./math";
import type { Env, Rect } from "./world";

/** Screens of scroll between two stops. */
export const LEG = 1.6;
/** Words beside the picture instead of below it: the same rule as in dot.css. It goes by shape, so a phone on its side is wide too. */
const WIDE = "(min-width: 560px) and (orientation: landscape)";
/** Height of the scroll track, in large-viewport heights. */
export const trackHeight = (stops: number) => (stops - 1) * LEG + 1;

/**
 * Page to scene while a hand is on the page: one leg of scroll, 0 to 1, to one
 * leg of the way. It leaves a stop gently, so the thumb is answered at once
 * but nothing jumps, and rushes in between.
 */
const CALM = 0.7;
const shape = (y: number) => y - (CALM * Math.sin(TAU * y)) / TAU;
/** And back: where the page would be for the scene to be at s. */
const unshape = (s: number) => {
  let y = s;
  for (let i = 0; i < 8; i++) y -= (shape(y) - s) / (1 - CALM * Math.cos(TAU * y));
  return y;
};

export type Hooks = {
  /** The stop whose words are up, or were last. */
  onStop(i: number): void;
  /** Where we are on the whole way, in stops. Every frame that moves. */
  onMove(s: number): void;
  /** The ground under the button at the top, under the one at the foot of the screen, and behind each piece of the line at the right edge. */
  onGround(top: RGB, foot: RGB, side: RGB[]): void;
  /** Something broke while drawing. The engine has stopped. */
  onFail(e: unknown): void;
};
export type Handle = {
  /** Fly to a stop. */
  go(i: number, instant?: boolean): void;
  destroy(): void;
  /** Stop drawing while something covers the page. */
  pause(on: boolean): void;
  /** For tests: draw at s, and stop following the scroll. NaN lets go. */
  hold(s: number): void;
  readonly ready: boolean;
};

export function mount(o: { canvas: HTMLCanvasElement; track: HTMLElement; rail: HTMLElement; words: HTMLElement[]; route: Stop[]; hooks: Hooks; intro?: boolean }): Handle {
  const { canvas: cv, track, words, route, hooks } = o;
  const g = new Gfx(cv);
  const N = route.length;
  const stage = new Stage(g, route, env);
  const calmly = matchMedia("(prefers-reduced-motion: reduce)");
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
    // The button slides in, so ask where it will be, not where it is.
    const fab = document.querySelector<HTMLElement>(".ask-fab");
    const [fw, fh] = fab ? [fab.offsetWidth, fab.offsetHeight] : [0, 0];
    const fy = innerHeight - (fab ? parseFloat(getComputedStyle(fab).bottom) || 0 : 0) - fh;
    const fx = phone ? W * 0.06 : W - 32 - fw;
    const ask: Rect = { x0: fx, y0: fy, x1: fx + fw, y1: fy + fh };
    const low = phone || el?.dataset.place === "low";
    const free: Rect = low ? { x0: 0, y0: cap, x1: W, y1: box.y0 - 14 } : { x0: box.x1 + 28, y0: 36, x1: W, y1: H - 24 };
    return { W, H, phone, words: box, lines, marks, free, ask };
  }

  // ---- Resolution. As sharp as this device can draw sixty times a second. It starts at what a good phone or laptop can do; late frames bring it down within a third of a second.
  const Q = { k: 1, n: 0, sum: 0, min: 0, max: 0, was: 0, late: 0, smooth: 0, ups: 2, skip: 0 };
  const LEAST = 0.55;
  const MOST = 7e6; // pixels: a 5K screen gets fewer than it has, and nobody can tell
  let ratio = 0;
  const sharp = () => {
    ratio = devicePixelRatio;
    const d = Math.max(1, Math.min(devicePixelRatio || 1, g.phone ? 2.4 : 2, Math.sqrt(MOST / (g.W * g.H))) * Q.k);
    cv.width = Math.round(g.W * d);
    cv.height = Math.round(g.H * d);
    g.dpr = cv.width / g.W;
    Q.n = 0;
    Q.skip = 2; // new buffers cost a frame or two
  };
  /** Look at how long the last frames took, eighteen at a time. */
  const pace = (ms: number, calm: boolean) => {
    if (Q.skip-- > 0 || document.hidden) return;
    if (!Q.n++) [Q.sum, Q.min, Q.max] = [0, ms, ms];
    Q.sum += Math.min(ms, 60);
    Q.min = Math.min(Q.min, ms);
    Q.max = Math.max(Q.max, ms);
    if (Q.n < 18) return;
    const mean = Q.sum / Q.n;
    Q.n = 0;
    // Slow, but as regular as a clock: either we are, or the screen never gives more (50 Hz, a phone saving power). One try tells.
    const even = mean > 18.6 && Q.max - Q.min < 4;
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
  /** Worlds still to be made, or made again for a new screen, in quiet moments. */
  const build: number[] = [];
  /** Not innerWidth: on an iPhone that is only the part you have zoomed in on. */
  const wide = () => cv.clientWidth || innerWidth;
  /** Where the line at the right edge begins and ends. */
  let railY = [0, 0];
  const layout = () => {
    g.W = wide();
    g.H = cv.clientHeight || innerHeight;
    g.phone = !matchMedia(WIDE).matches;
    stage.middle = innerHeight / 2;
    const r = o.rail.getBoundingClientRect();
    railY = [r.top, r.bottom];
    sharp();
    stage.layout();
    build.splice(0, N, ...route.keys());
  };

  /** The opening: the camera steps back from the dot while the greeting is written. A hand on the page ends it. */
  let intro = o.intro && !calmly.matches && scrollY < 20 ? 1 : 0;
  let introAt = 0;
  /** While nobody has moved yet, the picture leans in now and then, to show that there is a way in. */
  let lure = o.intro && !calmly.matches ? 1 : 0;

  /** The scene: where it is on the whole way, in stops, and how fast it is going. */
  const S = { s: 0, v: 0, hold: NaN, stop: -1, ground: "", ready: false, paused: false };

  // ---- Scroll.
  // The page scrolls natively, and while a hand is on it the scene is wherever the page is. When the hand lets go, the scene falls on to the next stop by itself, in one breath, and the page is put there once it has landed. Nobody can tell, for everything on screen is fixed. So a flick does not have to run out first, which on a phone takes two seconds, and the fall is the same in every browser.
  // The last stop is a real end. Once we have landed there the page grows by one more leg, which falls through the dot of its "i" and back to the start.
  let endless = false;
  const extend = (on: boolean) => {
    if (on === endless) return;
    endless = on;
    track.style.height = `${(trackHeight(N) + (on ? LEG : 0)) * 100}lvh`;
  };
  const leg = () => (track.offsetHeight * LEG) / (trackHeight(N) + (endless ? LEG : 0));
  const y0 = () => track.getBoundingClientRect().top + scrollY;
  const end = () => (endless ? N : N - 1);
  /** Where the page is, in legs. */
  const raw = () => clamp((scrollY - y0()) / leg(), 0, end());
  let prev = raw();
  const put = (y: number) => {
    scrollTo({ top: Math.round(y0() + y * leg()), behavior: "instant" });
    prev = raw();
  };

  /** The scene is falling by itself, at most so many stops a second. */
  let fall: { to: number; rate: number } | null = null;
  /** How far the scene is ahead of the page, in legs: only after a hand has caught it in mid-fall. */
  let ahead = 0;
  /** Where the page waits during a fall that a finger began: holding it there stops a flick that is still running. */
  let pin = 0;
  /** The stop it was falling to when it was caught. */
  let missed = NaN;
  /** What moves the page, or did last. */
  let grip: "touch" | "wheel" | null = null;
  let touching = false;
  let lifted = false;
  /** The page's speed under the hand, legs a second, and the way it last went. */
  let speed = 0;
  let dir = -1;
  /** Seconds since the page last moved. */
  let still = 0;
  /** When the scene last came down on a stop, and whether it and the page have settled there. */
  let landed = 0;
  let rest = false;
  /** The stop we are at or on the way to. */
  const dest = () => (fall ? fall.to % N : Math.round(clamp(prev + ahead, 0, end())) % N);

  /** A hand takes hold: from here the scene goes where the page goes. */
  function grab(by: "touch" | "wheel") {
    grip = by;
    rest = false;
    if (!fall && !intro) return;
    missed = fall ? fall.to : NaN;
    fall = null;
    intro = 0;
    ahead = unshape(S.s) - raw();
    speed = 0;
  }
  /** Which stop to fall to from y. It takes a pull to leave a stop, less with a flick. */
  function next(y: number) {
    const flick = grip === "touch" && Math.abs(speed) > 0.3;
    const pull = flick ? 0.012 : grip === "touch" ? 0.1 : Math.min(0.05, 80 / leg()); // as shares of a leg: a short swipe of a thumb, one notch of a wheel
    const k = Math.floor(y + 1e-6);
    let to = dir > 0 ? (y - k > pull ? k + 1 : k) : y - k < 1 - pull ? k : k + 1;
    // One flick, one world. A very hard one goes further, and so does a second one before the first has landed.
    if (flick && lifted) to += dir * (Math.abs(speed) > 6.6 ? 2 : Math.abs(speed) > 4.4 || (to === missed && Math.abs(to - y) < 0.5) ? 1 : 0);
    return reach(to);
  }
  /** As far as the way goes. A step beyond the loop, asked for before we are through it, is taken once we have landed. */
  let onward = false;
  function reach(to: number) {
    onward = endless && to > N;
    return clamp(to, 0, end());
  }
  function send(to: number) {
    const n = Math.abs(to - S.s);
    dir = Math.sign(to - S.s) || dir;
    // About two seconds from one stop to the next, a little less after a strong flick; far ones faster, but never in a blink.
    fall = { to, rate: Math.max(n / (0.95 + 0.17 * n), clamp(0.85 + (Math.abs(S.v) - 0.85) * 0.3, 0.85, 1.3)) };
    landed = 0;
    pin = raw();
  }
  /** We are down and the page is at the same stop. */
  function land(to: number) {
    fall = null;
    grip = null;
    ahead = S.v = 0;
    rest = true;
    S.s = to % N;
    extend(S.s === N - 1);
    if (Math.abs(raw() - S.s) > 0.002) put(S.s);
    if (to === N && onward) send(1);
    onward = false;
  }
  function go(i: number, instant = false) {
    intro = 0;
    grip = null;
    if (instant || calmly.matches) {
      land(i);
      landed = performance.now();
    } else if (Math.abs(i - S.s) > 1e-3) send(i);
  }

  on<TouchEvent>(window, "touchstart", (e) => {
    if ((e.target as HTMLElement).closest?.(".drawer")) return;
    touching = true;
    grab("touch");
  });
  for (const e of ["touchend", "touchcancel"])
    on<TouchEvent>(window, e, (ev) => {
      touching = ev.touches.length > 0;
      lifted = !touching;
    });
  const wheel = { at: -1e9, last: -1e9, sign: 0, level: 0, peak: 0 };
  on<WheelEvent>(window, "wheel", (e) => {
    if (e.ctrlKey || !e.deltaY || S.paused || (e.target as HTMLElement).closest?.(".drawer")) return;
    const t = performance.now();
    const px = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? innerHeight : 1);
    if (fall && px < 6) return; // fingers that tremble on the pad, not a wish
    const sign = Math.sign(e.deltaY);
    /** A new flick or turn, not more of the last one. */
    const fresh = t - wheel.last > 260 || sign !== wheel.sign || px > wheel.level * 1.8 + 8;
    wheel.last = t;
    wheel.sign = sign;
    wheel.level = fresh ? px : mix(wheel.level, px, 0.25);
    wheel.peak = fresh ? px : Math.max(wheel.peak, px);
    // A trackpad goes on for a second after the fingers have left, ever weaker: that is not a hand.
    if (px < wheel.level * 0.97 || px < wheel.peak * 0.25) return;
    if (fall && sign === dir) {
      // Already on the way there. Another flick goes one further; a wheel that just keeps turning rests a moment first.
      if (fresh ? Math.abs(fall.to - S.s) < 0.5 : landed && t - landed > 650) send(reach(fall.to + dir));
      return;
    }
    wheel.at = t;
    grab("wheel");
  });
  on<KeyboardEvent>(
    window,
    "keydown",
    (e) => {
      if (S.paused || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el.closest?.("input,textarea,select,[contenteditable],[role=dialog],.drawer")) return;
      const space = e.key === " " && !el.closest?.("button,a");
      const at = fall ? fall.to : S.s;
      const to =
        e.key === "ArrowDown" || e.key === "PageDown" || (space && !e.shiftKey)
          ? Math.floor(at + 1.02)
          : e.key === "ArrowUp" || e.key === "PageUp" || space
            ? Math.ceil(at - 1.02)
            : e.key === "Home"
              ? 0
              : e.key === "End"
                ? N - 1
                : NaN;
      if (to !== to) return;
      e.preventDefault();
      // A key held down goes on after a moment's rest at each stop, like a wheel that keeps turning.
      if (e.repeat && (fall || performance.now() - landed < 650)) return;
      go(to > N ? reach(to) : clamp(to, 0, N));
    },
    { passive: false },
  );
  // Tap the way out to fall through it.
  const nearHole = (x: number, y: number) => {
    const h = stage.hole;
    return !!h && Math.hypot(x - h.x, y - h.y) < Math.max(30, h.r * 1.35);
  };
  on<PointerEvent>(cv, "click" as "pointerup", (e) => {
    if (Math.abs(S.s - Math.round(S.s)) >= 0.02 || !nearHole(e.clientX, e.clientY)) return;
    if (Math.round(S.s) === N) land(N);
    go(Math.round(S.s) + 1);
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

  // ---- Words. They never tilt, ride or crop: they are up only while the scene is at rest behind them.
  const shown = words.map(() => -1);
  function speak(s: number, veil: number) {
    for (let i = 0; i < N; i++) {
      const d = i === 0 && s > N - 0.5 ? s - N : s - i;
      const a = (d <= 0 ? ss(-0.15, -0.045, d) : 1 - ss(0.014, 0.06, d)) * veil;
      const v = a > 0.995 ? 1 : a < 0.005 ? 0 : a;
      if (v === shown[i]) continue;
      const el = words[i];
      if (!el) continue;
      if (v > 0 !== shown[i] > 0) el.dataset.on = String(v > 0);
      shown[i] = v;
      el.style.opacity = v.toFixed(3);
      el.style.transform = v === 1 ? "none" : `translate3d(0,${((1 - v) * (d <= 0 ? 14 : -10)).toFixed(1)}px,0)`;
    }
  }

  // ---- The loop.
  let T = 0;
  let last = 0;
  let raf = 0;
  let quiet = 0;
  let skip = false;
  /** Seconds between two turns of the screen, about. */
  let beat = 0.016;
  let owed = 0;
  /** A world was made in this frame: it took long for a reason. */
  let made = false;
  // Only what the first picture shows is made before it: the page opens at once. The rest follows as soon as the greeting is written, or when it is needed.
  const FIRST = 2;
  const warm = [...route.keys()];
  let lastBuild = 0;

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    try {
      step(now);
    } catch (e) {
      destroy();
      hooks.onFail(e);
    }
  }
  function step(now: number) {
    if (S.paused) return void (last = 0);
    const dt = clamp(last ? (now - last) / 1000 : 0.016, 0.001, 0.05); // two frames may carry the same time
    beat = mix(beat, dt, 0.1);
    /** Every other frame will do when nobody has touched it for a while, and at rest on screens that ask for 120 a second. The phone stays cool. */
    const lazy = quiet > 8 || (quiet > 0.4 && beat < 0.012);
    if (last && !made && !lazy && !calmly.matches) pace(now - last, quiet > 0);
    made = false;
    last = now;
    T += dt;
    owed += dt;

    if (devicePixelRatio !== ratio) {
      sharp();
      calmAt = -1;
    }
    const page = raw();
    const d = page - prev;
    prev = page;
    still = Math.abs(d) > 1e-5 ? 0 : still + dt;
    const held = touching || now - wheel.at < 70;
    const was = S.s;
    let open = 0;

    if (calmly.matches) {
      // No falls: the page is all there is, and each stop fades in as it comes nearest.
      if (!held && still > 0.25) {
        if (page > N - 0.004) land(N);
        else extend(page > N - 1.004);
      }
      S.s = Math.round(page) % N;
    } else if (fall) {
      // Quickly into the hole, softly down on the other side.
      const left = fall.to - S.s;
      const want = Math.sign(left) * Math.min(fall.rate, 2 * Math.abs(left) + 0.03);
      S.v += (want - S.v) * (1 - Math.exp(-dt / 0.12));
      S.s += S.v * dt;
      if (Math.abs(left) < 0.02) landed ||= now;
      const down = (fall.to - S.s) * Math.sign(left) < 4e-4;
      if (down) {
        S.s = fall.to;
        S.v = 0;
      }
      // The page may be told more than once: a phone moves it in another process, and that one can be a few frames behind.
      const pushed = grip === "wheel" && now - wheel.last < 270;
      const wait = down ? fall.to % N : pin;
      if (!pushed && (down || grip === "touch")) {
        if (Math.abs(page - wait) > 0.002) put(wait);
        else if (down && still > 0.03) land(fall.to);
      }
    } else {
      if (intro) {
        introAt ||= now;
        const p = (now - introAt) / 800;
        if (p >= 1) intro = 0;
        else open = 0.3 * (1 - p) ** 2.6;
      }
      if (d) {
        dir = Math.sign(d);
        rest = false;
      }
      speed = mix(speed, d / dt, 1 - Math.exp(-dt / 0.04));
      const y = clamp(page + ahead, 0, end());
      S.s += (shape(y) + open - S.s) * (open ? 1 : 1 - Math.exp(-dt / 0.045));
      S.v = mix(S.v, (S.s - was) / dt, 1 - Math.exp(-dt / 0.04));
      if (!held && !intro) {
        const to = next(y);
        const off = Math.abs(to - y) > 0.004;
        // Let go by a finger: at once. By a wheel: as soon as it has pulled us off the stop. Whatever else moves a page may finish first.
        if (off && (lifted || (grip === "wheel" && (to - y) * dir > 0) || still > 0.09)) send(to);
        else if (!off && !rest && still > 0.25) land(to);
      }
      lifted = false;
    }
    quiet = held || Math.abs(S.s - was) > 1e-6 ? 0 : quiet + dt;

    // Build the rest one at a time while the page is quiet and the pen has landed, then touch every shader once so nothing stalls mid-fall.
    if (!intro && (T > 1.5 || S.s > 0.3) && now - lastBuild > 24) {
      if (build.length && quiet > 0.05) {
        lastBuild = now;
        const here = Math.round(S.s) + 0.6;
        build.sort((a, b) => Math.abs(a - here) - Math.abs(b - here));
        while (build.length && stage.has(build[0])) build.shift();
        if (build.length) stage.need(build.shift()!);
        made = true;
      } else if (!build.length && warm.length && quiet > 0.2 && !calmly.matches) {
        lastBuild = now;
        stage.render(warm.shift()!, T, 0, true);
        made = true;
      }
    }

    if (calmly.matches) return calm(S.s);
    if (lazy && (skip = !skip)) return;

    let s = S.hold === S.hold ? S.hold : S.s;
    /** For the words and the line at the side, which take no part in the opening. */
    const at = s - open;
    if (S.s > 0.03 && !intro) lure = 0;
    if (lure && !intro && !held && S.hold !== S.hold) s += 0.009 * lean(T - 1.9);
    const k = 1 - Math.exp(-dt / 0.25);
    stage.sway[0] += ((g.phone ? 0 : mouse.x * 0.05) + 0.0042 * Math.sin(T * 0.53) - stage.sway[0]) * k;
    stage.sway[1] += ((g.phone ? 0 : -mouse.y * 0.04) + 0.0036 * Math.sin(T * 0.41 + 1) - stage.sway[1]) * k;
    stage.render(s, T, owed);
    owed = 0;
    tell(at);
    if (!intro) S.ready = true;
  }

  /** Two short nods, then a rest: the picture comes closer and goes back, as if a thumb had started to pull. */
  const lean = (t: number) => {
    const u = t % 3.6;
    return t < 0 || u > 1.5 ? 0 : Math.sin((Math.PI * u) / 0.75) ** 2 * (u < 0.75 ? 1 : 0.55);
  };

  let told = NaN;
  function tell(s: number, veil = 1) {
    speak(s, veil);
    if (!(Math.abs(s - told) < 1e-4)) hooks.onMove((told = s));
    const stop = Math.round(s) % N;
    if (stop !== S.stop) hooks.onStop((S.stop = stop));
    const top = stage.groundAt(g.W * 0.84, 30);
    const foot = stage.groundAt(g.W * (g.phone ? 0.3 : 0.9), innerHeight - 46);
    const side = words.map((_, i) => stage.groundAt(g.W - 10, mix(railY[0], railY[1], (i + 0.5) / N)));
    const key = top.join() + foot.join() + side.join();
    if (key !== S.ground) {
      S.ground = key;
      hooks.onGround(top, foot, side);
    }
  }

  // Reduced motion: only the stops, with a fade between them.
  let calmAt = -1;
  let fading = 0;
  function calm(i: number) {
    if (i === calmAt) return;
    if (calmAt < 0) {
      calmAt = i;
      stage.render(i, 1.2, 0);
      tell(i);
      S.ready = true;
      return;
    }
    if (!fading) {
      fading = 1;
      cv.style.opacity = "0";
      speak(calmAt + 0.5, 0);
      setTimeout(() => {
        fading = 0;
        calmAt = S.s;
        stage.render(calmAt, 1.2, 0);
        tell(calmAt);
        cv.style.opacity = "1";
      }, 240);
    }
  }

  // ---- Start.
  on(window, "resize", () => {
    // A phone's bars come and go, but the canvas is as tall as the screen without them: nothing to redo.
    if (wide() === g.W && cv.clientHeight === g.H) return;
    const at = dest(); // where we were before the page changed length
    layout();
    calmAt = -1;
    land(at);
    if (S.paused) stage.render(S.s, T, 0);
  });
  on(cv, "webglcontextlost", (e: Event) => e.preventDefault(), { passive: false });
  on(cv, "webglcontextrestored", () => location.reload());
  layout();
  S.s = shape(raw());
  const start = Math.floor(S.s);
  for (let i = 0; i < Math.min(FIRST, N); i++) stage.need((start + i) % N);
  raf = requestAnimationFrame(frame);

  function destroy() {
    cancelAnimationFrame(raf);
    off.forEach((f) => f());
    extend(false);
    words.forEach((el) => el && (el.dataset.on = "false"));
  }
  return {
    go,
    pause: (on) => (S.paused = on),
    hold: (s) => (S.hold = s),
    destroy,
    get ready() {
      return S.ready;
    },
  };
}
