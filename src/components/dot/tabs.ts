import { CREAM, INK, ORANGE } from "./engrave";
import type { Lay } from "./journey";
import { clamp, mix, ss, type RGB } from "./math";
import { pull, put, Row, type Spring } from "./row";
import { SIZE, type Box, type Window } from "./windows";

/** The parts of the page: a name, and the stops in it. */
export type Part = { name: string; stops: number[] };
/** Where the scene is: between stops a and b, u of the way. A leap is a fall into a stop that does not follow. */
export type Way = { a: number; b: number; u: number; leap: boolean };

/** Once the windows look out over the bar, one part after the other: seconds until the next one follows. */
const NEXT = 0.85;
/** Milliseconds a mouse has to rest on a name before its windows rise, and may be off both before they go. */
const [REST, AWAY] = [120, 260];

/**
 * The bar at the bottom, which is also the scrollbar. A bubble of glass lies
 * over the part of the page we are in, and marks under each name fill as we
 * go. Touch a name and the stops of that part rise out of the bar, each a
 * small round window with its picture in it: tap one to go there. All in one
 * stroke it works too: along the names, up to a window, and let go. Whatever
 * the finger is on can be seen in the way out of the picture before it lets
 * go: that is `peek`.
 *
 * React writes the elements, this moves them: it is stepped by the engine, so
 * the glass, the windows and the letters on them are always of the same frame.
 */
export class Tabs {
  private tabs: HTMLElement[];
  private labels: HTMLElement[];
  private marks: HTMLElement[][];
  private rows: Row[];
  /** The bubble: where, how wide, and how far it is lifted off by a finger. */
  private x: Spring = { x: 0, v: 0 };
  private w: Spring = { x: 60, v: 0 };
  private lift: Spring = { x: 0, v: 0 };
  private seen = 0;
  /** The glass the windows lie on: how far it has risen, and its place when it has. */
  private open: Spring = { x: 0, v: 0 };
  private px: Spring = { x: 0, v: 0 };
  private pw: Spring = { x: 0, v: 0 };
  /** The finger. On the bar it opens the part it is on, `was`: that was open already, and a second tap closes it. On a row it is about to pick, until it moves and pushes the row. */
  private hand: { id: number; on: "bar" | "row" | "push"; x: number; at: number; was: boolean; slid: boolean } | null = null;
  /** Where it is now, and how high it was a moment ago. */
  private finger = { x: 0, y: 0, was: 0 };
  /** The part whose windows are up, or were last, and the window under the finger. */
  private part = 0;
  private item = -1;
  up = false;
  /** When they rose. */
  private since = 0;
  /** A mouse that only points: the name it is on, or -1. Windows that rose for it go when it does. */
  private over = -1;
  private loose = false;
  /** What is to happen in a moment, if the finger or the mouse stays where it is. */
  private soon = 0;
  /** This click is only the end of a push. */
  private deaf = false;
  /** So is this one of a tap that found the words faded away: it must not press a link that nobody sees. */
  private blind = false;
  /** Seconds since the windows began to look out. -1: not yet, Infinity: that is done. How much of them there is, for they go when anything moves, and where the scene was in the last frame. */
  private hello = -1;
  private bold = 1;
  private was = 0;
  private tint: RGB = [...INK];
  private off: (() => void)[] = [];
  /** The stop we are at, and the part that says so. */
  private here = 0;
  private current = -1;

  constructor(
    private bar: HTMLElement,
    private pop: HTMLElement,
    private parts: Part[],
    /** `keys`: picked without a pointer. */
    private go: (stop: number, keys?: boolean) => void,
    /** Show a stop without going there; null when the finger is on nothing. */
    private peek: (stop: number | null) => void,
    public glassy: boolean,
  ) {
    this.tabs = [...bar.querySelectorAll<HTMLElement>("[data-tab]")];
    this.labels = this.tabs.map((t) => t.querySelector("span")!);
    this.marks = this.tabs.map((t) => [...t.querySelectorAll<HTMLElement>("b")]);
    this.rows = parts.map((p, i) => new Row(pop.children[i] as HTMLElement, p.stops));
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, e: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(e, f as EventListener, o);
      this.off.push(() => t.removeEventListener(e, f as EventListener, o));
    };
    const index = (all: HTMLElement[], e: Event) => all.indexOf((e.target as HTMLElement).closest("button")!);

    on(bar, "pointerdown", (e) => {
      if (e.button || this.hand) return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      clearTimeout(this.soon);
      const [at, now] = [this.under(e.clientX), performance.now()];
      if (this.loose) [this.loose, this.since] = [false, now]; // a click makes them stay
      this.hand = { id: e.pointerId, on: "bar", x: e.clientX, at, was: this.up && this.part === at && now - this.since > 280, slid: false };
      this.finger = { x: e.clientX, y: e.clientY, was: e.clientY };
      this.touch(at);
    });
    on(bar, "pointermove", (e) => this.along(e));
    on(bar, "pointerup", (e) => {
      const h = this.hand;
      if (h?.id !== e.pointerId) return;
      this.turn();
      this.hand = null;
      if (this.finger.was - e.clientY > 12) this.point(-1); // still on its way up: somebody scrolls, and only began here
      else if (this.item >= 0) this.pick(this.item);
      else if (this.alone(h.at)) this.go(parts[h.at].stops[0]);
      else if (h.was && !h.slid) this.hide(); // a second tap on the same name
    });
    on(bar, "pointercancel", () => {
      this.hand = null;
      this.hide();
    });
    on(bar, "pointerleave", () => !this.hand && this.gone());
    on(bar, "contextmenu", (e) => e.preventDefault());
    // A finger on the bar is ours alone: neither a scroll nor the browser's own swipe back.
    on(bar, "touchstart", (e) => e.cancelable && e.preventDefault(), { passive: false });
    // Keys and screen readers press without a pointer.
    on(bar, "click", (e) => {
      const i = index(this.tabs, e);
      if (e.detail || i < 0) return;
      if (this.alone(i)) this.go(parts[i].stops[0], true);
      else if (this.up && this.part === i) this.hide();
      else this.show(i, true);
    });
    on(bar, "keydown", (e) => {
      const i = this.tabs.indexOf(document.activeElement as HTMLElement);
      if (i < 0) return;
      const to = step(e.key, i, this.tabs.length);
      if (to !== null) this.tabs[to].focus();
      else if (/^Arrow/.test(e.key) && !this.alone(i)) this.show(i, true);
      else return;
      e.preventDefault();
    });

    // On the windows a finger pushes the row or taps one of them. Up and down it scrolls the page, as anywhere else, and the row goes away.
    on(pop, "pointerdown", (e) => {
      if (e.button || this.hand || !this.up) return;
      const row = this.rows[this.part];
      this.deaf = row.moves;
      row.hold();
      this.hand = { id: e.pointerId, on: "row", x: e.clientX, at: this.part, was: true, slid: false };
      this.point(this.deaf ? -1 : row.under(e.clientX));
    });
    on(pop, "pointermove", (e) => {
      const [h, row] = [this.hand, this.rows[this.part]];
      if (!h) return void (e.pointerType === "mouse" && this.up && this.point(row.under(e.clientX)));
      if (h.id !== e.pointerId) return;
      if (h.on === "row" && row.most && Math.abs(e.clientX - h.x) > 8) {
        [h.on, h.x, this.deaf] = ["push", e.clientX, true];
        pop.setPointerCapture(h.id);
        this.point(-1);
      }
      if (h.on === "push") [row.held, h.x] = [row.held! + h.x - e.clientX, e.clientX];
    });
    const release = (e: PointerEvent) => {
      if (this.hand?.id !== e.pointerId || this.hand.on === "bar") return;
      this.hand = null;
      this.rows[this.part].free();
      if (e.type === "pointercancel") this.hide();
    };
    on(pop, "pointerup", release);
    on(pop, "pointercancel", release);
    on(pop, "pointerleave", () => !this.hand && this.gone());
    on(pop, "contextmenu", (e) => e.preventDefault());
    // The focus would bring the row along, and the window from under the mouse.
    on(pop, "mousedown", (e) => e.preventDefault());
    on(pop, "click", (e) => {
      const k = index(this.rows[this.part].names, e);
      if (k >= 0 && !(e.detail && this.deaf)) this.pick(k, !e.detail);
    });
    on(
      pop,
      "wheel",
      (e) => {
        const row = this.rows[this.part];
        if (!row.most || e.ctrlKey) return;
        e.preventDefault();
        e.stopPropagation();
        row.push((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode ? 32 : 1));
        this.point(-1);
      },
      { passive: false },
    );
    on(pop, "focusin", (e) => {
      const k = index(this.rows[this.part].names, e);
      this.rows[this.part].seek(k);
      this.point(k);
    });
    on(pop, "keydown", (e) => {
      const { names } = this.rows[this.part];
      const i = names.indexOf(document.activeElement as HTMLElement);
      const to = step(e.key.replace("Down", "Right").replace("Up", "Left"), i, names.length);
      if (to !== null) names[to].focus({ preventScroll: true });
      else if (e.key === "Escape" || e.key === "Tab") {
        this.hide();
        this.tabs[this.part].focus();
        if (e.key === "Tab" && !e.shiftKey) return; // and on from there; backwards it is the name itself
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    const doc = document as unknown as HTMLElement;
    const words = bar.parentElement!.querySelector("main")!;
    on(doc, "pointerdown", (e) => {
      this.blind = +getComputedStyle(words).opacity < 0.5;
      if (!this.hand && !bar.contains(e.target as Node) && !pop.contains(e.target as Node)) this.hide();
    });
    const unseen = (e: MouseEvent) => {
      if (!this.blind || !e.detail || !words.contains(e.target as Node)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    on(doc, "click", unseen, { capture: true });
    // One that a finger or a mouse has brought up does not have the focus. Escape is for it too.
    on(doc, "keydown", (e) => e.key === "Escape" && !this.hand && this.hide());
  }

  /** The box on the screen in which the windows are. */
  get cover() {
    return this.up ? this.rows[this.part].box : null;
  }
  /** Somebody is using it, or it is still moving: draw every frame. */
  get busy() {
    return !!this.hand || this.up || this.open.x > 0.002 || (this.hello >= 0 && this.hello < Infinity) || Math.abs(this.x.v) > 2 || Math.abs(this.lift.v) > 0.02;
  }
  /** Nobody is pushing the windows about: time to let them live. */
  get calm() {
    return this.up && !this.hand && !this.rows[this.part].moves && this.open.x > 0.98;
  }
  /** The part a stop is in, or -1 at the greeting. */
  private of(stop: number) {
    return this.parts.findIndex((p) => p.stops.includes(stop));
  }
  /** One stop needs no windows: its name leads straight there. */
  private alone(i: number) {
    return this.parts[i].stops.length < 2;
  }
  private under(x: number) {
    const b = this.bar.getBoundingClientRect();
    return Math.max(0, this.tabs.findLastIndex((t) => x - b.left > t.offsetLeft - 2));
  }

  /** A finger has come to the name of a part. */
  private touch(i: number) {
    if (!this.alone(i)) return this.show(i);
    this.hide();
    this.peek(this.parts[i].stops[0]);
  }
  /** It goes along the bar, or up from there to the windows. */
  private along(e: PointerEvent) {
    const h = this.hand;
    if (!h) {
      const at = this.under(e.clientX);
      if (e.pointerType !== "mouse" || at === this.over) return;
      this.over = at;
      return this.wait(REST, () => {
        this.loose ||= !this.up;
        this.touch(at);
      });
    }
    if (e.pointerId !== h.id) return;
    Object.assign(this.finger, { x: e.clientX, y: e.clientY });
    h.slid ||= Math.abs(e.clientX - h.x) > 7;
    const row = this.rows[this.part];
    this.point(this.up && e.clientY < row.box.y + row.box.h && e.clientY > row.box.y - 60 ? row.under(e.clientX) : -1);
  }
  /** The mouse has left the bar or the row. It may only be on its way from one to the other. */
  private gone() {
    this.over = -1;
    this.point(-1);
    this.wait(AWAY, () => (this.loose || !this.up) && this.hide());
  }
  /** Not yet: in a moment, unless something else happens first. */
  private wait(ms: number, f: () => void) {
    clearTimeout(this.soon);
    this.soon = window.setTimeout(f, ms);
  }
  /** Along the bar it opens part after part. On its way up to a window it may cross the next name: that does not count. */
  private turn() {
    const [h, { x, y, was }] = [this.hand, this.finger];
    if (h?.on !== "bar" || this.item >= 0 || was - y > 5) return;
    const at = this.under(x);
    if (at === h.at) return;
    h.at = at;
    navigator.vibrate?.(4);
    this.touch(at);
  }

  show(i: number, focus = false) {
    const row = this.rows[i];
    if (this.hello < 0) this.hello = Infinity; // whoever has found them need not be told
    if (!this.up || this.part !== i) {
      const t = this.tabs[i].getBoundingClientRect();
      row.lay(this.pop.getBoundingClientRect(), (t.left + t.right) / 2);
      row.seek(Math.max(0, row.stops.indexOf(this.here)), true);
      // Out of the bar it comes as one piece, from another part it glides over.
      if (this.open.x < 0.02) {
        this.rows.forEach((r, k) => put(r.aside, Math.sign(k - i)));
        put(this.px, row.box.x);
        put(this.pw, row.box.w);
      }
      // The one that comes follows on the one that goes, like one long row.
      if (Math.abs(row.aside.x) > 0.99) row.aside.x = Math.sign(i - this.part);
      this.point(-1);
      if (!this.up) this.since = performance.now();
      [this.up, this.part] = [true, i];
      document.documentElement.dataset.menu = "";
      this.tell();
    }
    if (focus) row.names[Math.max(0, row.stops.indexOf(this.here))].focus({ preventScroll: true });
  }
  hide() {
    clearTimeout(this.soon);
    this.peek(null);
    if (!this.up) return;
    this.up = this.loose = false;
    this.item = -1;
    delete document.documentElement.dataset.menu;
    this.tell();
  }
  /** For the style sheet and for screen readers. */
  private tell() {
    this.rows.forEach((r, k) => {
      if (this.alone(k)) return;
      const up = this.up && k === this.part;
      r.el.dataset.on = String(up);
      this.tabs[k].setAttribute("aria-expanded", String(up));
      r.names.forEach((n, q) => n.setAttribute("aria-current", String(r.stops[q] === this.here)));
    });
  }
  private pick(k: number, keys = false) {
    const stop = this.parts[this.part].stops[k];
    this.hide();
    this.go(stop, keys);
  }
  /** The finger is on window k, or on none. One that has just come down on the row may be about to push it: the picture waits for a moment with its answer. */
  private point(k: number) {
    if (k === this.item) return;
    clearTimeout(this.soon);
    this.item = k;
    // The words on a wide screen stay until there is something else to look at.
    if (this.up) document.documentElement.dataset.menu = k < 0 || this.rows[this.part].stops[k] === this.here ? "" : "look";
    if (k < 0) return this.peek(null);
    if (this.hand?.on === "bar") navigator.vibrate?.(4);
    const show = () => this.peek(this.parts[this.part].stops[k]);
    if (this.hand?.on === "row") this.wait(REST, show);
    else show();
  }

  /** One frame. ground is what lies behind the bar. `idle`: everything rests, with words to read, and the windows have their pictures. */
  step({ a: i, b: j, u: f, leap }: Way, dt: number, ground: RGB, ask: HTMLElement | null, idle: boolean): Lay {
    // All the measuring comes first. After anything has been written, the next question makes the browser lay out the page anew.
    const at = this.tabs.map((t) => ({ x: t.offsetLeft, w: t.offsetWidth }));
    const br = this.bar.getBoundingClientRect();
    const show = clamp(parseFloat(getComputedStyle(this.bar).opacity) || 0);
    const button = ask && ask.dataset.hidden !== "true" ? ask.getBoundingClientRect() : null;
    this.finger.was = mix(this.finger.y, this.finger.was, Math.exp(-dt / 0.08));
    this.turn();
    /** Reduced motion: everything is where it goes. */
    const move = (s: Spring, to: number, stiff: number, damp: number) => (this.glassy ? pull(s, to, dt, stiff, damp) : put(s, to));

    this.here = f < 0.5 ? i : j;
    const [a, b] = [this.of(i), this.of(j)];
    // Along the way the bubble goes with the page. Picked by hand it is there already, and the page follows.
    const k = leap ? 1 : ss(0.32, 0.68, f);
    // The marks fill as a scrollbar would.
    const s = mix(i, j, leap ? ss(0, 1, f) : f);
    this.parts.forEach((p, q) => p.stops.forEach((stop, z) => this.write(this.marks[q][z], "--f", (j < i && !leap ? 1 - f : clamp(s - stop + 1)).toFixed(3))));
    // The bubble: over the part we are in, or where the finger holds it.
    const h = this.hand?.on === "bar" && this.item < 0 ? this.hand : null;
    const here = a >= 0 ? at[a] : null;
    const next = b >= 0 ? at[b] : null;
    let to = here && next ? { x: mix(here.x, next.x, k), w: mix(here.w, next.w, k) } : (here ?? next ?? at[0]);
    let shown = (a >= 0 ? 1 - k : 0) + (b >= 0 ? k : 0);
    if (h || this.up) {
      to = at[h ? h.at : this.part];
      shown = 1;
      const last = at[at.length - 1];
      if (h?.slid) to = { x: clamp(this.finger.x - br.left - to.w / 2, 2, last.x + last.w - to.w), w: to.w };
    }
    if (this.seen < 0.02 && !h) {
      put(this.x, to.x);
      put(this.w, to.w);
    }
    this.seen += (shown - this.seen) * (1 - Math.exp(-dt / 0.07));
    move(this.x, to.x, h?.slid ? 900 : 420, h?.slid ? 48 : 30);
    move(this.w, to.w, 380, 30);
    move(this.lift, h ? 1 : 0, 420, 26);
    this.tabs.forEach((t, q) => {
      const { x, w } = at[q];
      const over = clamp(1 - Math.abs(x + w / 2 - this.x.x - this.w.x / 2) / (w * 0.6)) * this.seen;
      this.write(this.labels[q], "--on", over.toFixed(3));
      this.write(t, "transform", this.lift.x > 0.004 ? `scale(${(1 + 0.13 * over * this.lift.x).toFixed(3)})` : "none");
    });
    const current = f < 0.5 ? a : b;
    if (current !== this.current) {
      this.tabs[this.current]?.removeAttribute("aria-current");
      this.tabs[current]?.setAttribute("aria-current", "true");
      this.current = current;
    }

    // Letters are ink, but cream on ink. Without glass it is the other way round: see dot.css.
    const text = (ground === INK) === this.glassy ? CREAM : INK;
    const out: Lay = { below: this.glassy ? this.greet(at, br, dt, idle && show === 1, i + f, text) : [], panes: [], windows: [] };

    // The glass takes on what it lies on, a little lighter.
    this.tint = this.tint.map((c, q) => mix(c, (ground === INK ? [0.17, 0.158, 0.15] : ground === CREAM ? [1, 0.99, 0.965] : [0.965, 0.47, 0.32])[q], 1 - Math.exp(-dt / 0.06))) as RGB;
    // Between two stops anything can lie behind it, not only the ground its letters are made for. And ink on orange has less to spare than ink on cream.
    const base = { tint: this.tint, mix: mix(ground === ORANGE ? 0.78 : 0.5, 0.84, ss(0.04, 0.14, Math.min(f, 1 - f))), frost: 1, bend: 22, lift: 0.75 };
    const bubble: Box = { x: br.left + this.x.x, y: br.top + 4, w: this.w.x, h: br.height - 8, r: br.height / 2 - 4 };
    if (this.glassy && button) out.panes.push({ ...base, x: button.left, y: button.top, w: button.width, h: button.height, r: button.height / 2, a: 1 });
    if (this.glassy && show > 0.01) {
      out.panes.push({ ...base, x: br.left, y: br.top, w: br.width, h: br.height, r: br.height / 2, a: show });
      // The bubble lies on glass: its colour, with a little of its own. Pulled along it stretches, as a drop does.
      const lens: RGB = ground === INK ? [1, 0.98, 0.94] : ground === ORANGE ? [1, 0.93, 0.86] : [0.1, 0.09, 0.08];
      const on = this.tint.map((c, q) => mix(c, lens[q], ground === CREAM ? 0.12 : 0.17)) as RGB;
      const pulled = clamp(Math.abs(this.x.v) / 2600, 0, 0.16);
      const grow = this.lift.x * 5;
      const [w, hh] = [bubble.w * (1 + pulled) + 2 * grow, bubble.h * (1 - pulled * 0.5) + 2 * grow];
      const up = clamp(this.lift.x);
      out.panes.push({ x: bubble.x + bubble.w / 2 - w / 2, y: bubble.y + bubble.h / 2 - hh / 2, w, h: hh, r: hh / 2, tint: on, mix: mix(0.66, 0.4, up), frost: mix(1, 0.3, up), bend: mix(8, 26, up), lift: 0.7 * up, a: show * this.seen });
    }

    move(this.open, this.up ? 1 : 0, this.up ? 330 : 1100, this.up ? 27 : 64);
    const o = this.open.x;
    if (o < 0.004) return out;
    const { box } = this.rows[this.part];
    move(this.px, box.x, 300, 30);
    move(this.pw, box.w, 300, 30);
    // The glass comes out of the bubble, and goes back into it.
    const full = { x: this.px.x, y: box.y, w: this.pw.x, h: box.h, r: 31 };
    const pane = Object.fromEntries((["x", "y", "w", "h", "r"] as const).map((q) => [q, mix(bubble[q], full[q], o)])) as Box;
    // It comes from behind the bar, and so do the windows: nothing lies under the names there.
    if (this.glassy) out.panes.unshift({ ...base, ...pane, mix: Math.max(base.mix, 0.82), lift: 1, a: clamp(o * 4) });
    else out.windows.push({ ...pane, bg: ground === INK ? CREAM : INK, rim: INK, edge: -1, a: 1 });
    const high = clamp(br.top - 1 - pane.y, 0, pane.h - 2);
    const within: Box = { x: pane.x + 1, y: pane.y + 1, w: pane.w - 2, h: high, r: Math.min(pane.r - 1, high / 2) };
    this.rows.forEach((row, q) => {
      if (this.alone(q)) return;
      const mine = q === this.part;
      // One that is out of sight changes sides unseen: only the one that comes and the one that goes are on the way.
      if (!mine && Math.abs(row.aside.x) > 0.99) return put(row.aside, Math.sign(q - this.part));
      move(row.aside, Math.sign(q - this.part), 330, 34);
      if (Math.abs(row.aside.x) > 0.99) return;
      if (mine && this.hand?.on === "bar" && this.item >= 0) this.drag(row, dt);
      row.step(dt);
      row.stops.forEach((stop, z) => {
        const x = this.px.x + row.mid(z) + row.aside.x * this.pw.x;
        row.near[z] += ((mine && z === this.item ? 1 : 0) - row.near[z]) * (1 - Math.exp(-dt / 0.045));
        // They come out of the bubble too, the one above it first and the others after it.
        const from = bubble.x + bubble.w / 2;
        const late = clamp(Math.abs(x - from) / 340) * 0.45;
        const come = Math.max(0, (o - late) / (1 - late));
        const cx = mix(from, x, come);
        const cy = mix(bubble.y + bubble.h / 2, box.y + 11 + SIZE / 2 - 2 * row.near[z], come);
        // A name goes before the edge of the glass would cut it.
        const edge = Math.min(cx - pane.x, pane.x + pane.w - cx);
        this.write(row.names[z], "opacity", (clamp((edge / row.first - 0.44) * 2) * clamp(o * 8 - 7)).toFixed(3));
        // One that is out of sight waits just outside: then there is nothing to write for it.
        this.write(row.names[z], "transform", `translate3d(${clamp(cx - row.box.x, -SIZE, row.box.w + SIZE).toFixed(1)}px,0,0)`);
        if (edge < -SIZE) return;
        const size = SIZE * mix(0.3, 1, come) * (1 + 0.14 * row.near[z]);
        const is = stop === this.here;
        out.windows.push({ i: stop, x: cx - size / 2, y: cy - size / 2, w: size, h: size, r: size / 2, rim: is ? (ground === ORANGE && this.glassy ? CREAM : ORANGE) : text, edge: is ? 3 : 1, a: clamp(come * 4), in: within });
      });
    });
    return out;
  }

  /** A finger that came up from the bar and rests near an end of the glass moves the row along. */
  private drag(row: Row, dt: number) {
    const x = this.finger.x - row.box.x;
    const by = x < 40 ? x - 40 : Math.max(0, x - row.box.w + 40);
    if (!by || !row.most) return;
    row.at.x = clamp(row.at.x + by * 9 * dt, 0, row.most);
    this.point(row.under(this.finger.x));
  }

  /** Once, when there is nothing else to look at: over one name after the other its windows look out from behind the bar, and go back. */
  private greet(at: { x: number; w: number }[], br: DOMRect, dt: number, idle: boolean, s: number, rim: RGB): Window[] {
    const moved = Math.abs(s - this.was) > 1e-4;
    this.was = s;
    if (this.hello === Infinity || (this.hello < 0 && !idle)) return [];
    this.hello = Math.max(0, this.hello) + dt;
    if (moved || this.bold < 1 || this.hand || this.up) this.bold -= dt / (this.up ? 0.07 : 0.2);
    // Cut short before there was much to see: once more where we rest next.
    if (this.bold <= 0) [this.hello, this.bold] = [this.up || this.hello > 2 * NEXT ? Infinity : -1, 1];
    else if (this.hello > this.rows.length * NEXT) this.hello = Infinity;
    if (this.hello < 0 || this.hello === Infinity) return [];
    return this.rows.flatMap((row, q) => {
      const some = this.alone(q) ? [] : row.stops.slice(0, 5);
      return some.map((i, z) => {
        const t = this.hello - q * NEXT - z * 0.04;
        const e = ss(0, 0.36, t) * (1 - ss(0.9, 1.25, t)) * this.bold;
        const x = br.left + at[q].x + at[q].w / 2 + (z - (some.length - 1) / 2) * 24;
        return { i, x: x - 17, y: br.top + 5 - 26 * e, w: 34, h: 34, r: 17, rim, edge: 1, a: clamp(e * 5) };
      });
    });
  }

  /** What was last written on each element. The same once more is not free. */
  private told = new Map<HTMLElement, Record<string, string>>();
  private write(el: HTMLElement, k: string, v: string) {
    let was = this.told.get(el);
    if (!was) this.told.set(el, (was = {}));
    if (was[k] !== v) el.style.setProperty(k, (was[k] = v));
  }

  destroy() {
    this.hand = null;
    this.hide();
    this.off.forEach((f) => f());
  }
}

/** Where a key leads in a row of n, from i: null if it is not for that. */
const step = (key: string, i: number, n: number) => (key === "ArrowRight" ? (i + 1) % n : key === "ArrowLeft" ? (i + n - 1) % n : /^(Home|PageLeft)$/.test(key) ? 0 : /^(End|PageRight)$/.test(key) ? n - 1 : null);
