import { clamp, mix } from "./math";
import { SIZE } from "./windows";

export type Spring = { x: number; v: number };
export const pull = (s: Spring, to: number, dt: number, stiff: number, damp: number) => {
  // In small steps, so that a late frame cannot throw it.
  const n = Math.ceil(dt / 0.008);
  for (let i = 0; i < n; i++) {
    s.v += ((to - s.x) * stiff - s.v * damp) * (dt / n);
    s.x += (s.v * dt) / n;
  }
};
/** There at once. */
export const put = (s: Spring, x: number) => void Object.assign(s, { x, v: 0 });

/** From the edge of the glass to the first window. */
const PAD = 14;
/** From the middle of one window to the next: as they like to stand, and the closest they can. */
const WIDE = 74;
const close = (big: number) => 56 * big + 8; // a name, and some air
/** Seconds in which a row that was let go loses most of its speed. */
const GLIDE = 0.325;

/**
 * The stops of one part, side by side. As many as fit stand still. If there
 * are more they keep their size and the row can be pushed: it goes with the
 * finger, glides on, slows down, and gives a little at its ends. The last one
 * in sight is then cut in half, so that everybody sees there is more.
 */
export class Row {
  readonly names: HTMLElement[];
  /** How far it is pushed, and how fast it goes. */
  readonly at: Spring = { x: 0, v: 0 };
  /** Where a finger holds it, and where it goes by itself. */
  held: number | null = null;
  private to: number | null = null;
  /** The glass it lies on, at rest. */
  box = { x: 0, y: 0, w: 0, h: 0 };
  /** How much there is to push. */
  most = 0;
  private pitch = WIDE;
  /** From the edge to the middle of the first one. */
  first = PAD + SIZE / 2;
  /** 0: it is here. 1 or -1: it has gone to that side. */
  readonly aside: Spring = { x: 0, v: 0 };
  /** How far each window has come up to the finger, 0 to 1. */
  readonly near: number[];

  constructor(
    readonly el: HTMLElement,
    readonly stops: number[],
  ) {
    this.names = [...el.children] as HTMLElement[];
    this.near = stops.map(() => 0);
  }

  /** Lay it out within `room`, over x if it can be. */
  lay(room: DOMRect, x: number) {
    const n = this.stops.length;
    // Somebody with larger letters has longer names under the same windows.
    const big = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    this.first = (PAD + SIZE / 2) * big;
    const ends = 2 * this.first;
    let [pitch, w] = [Math.min(WIDE * big, (room.width - ends) / (n - 1)), room.width];
    if (pitch >= close(big)) w = ends + (n - 1) * pitch;
    else pitch = (w - this.first) / Math.floor((w - this.first) / close(big));
    this.pitch = pitch;
    this.most = Math.max(0, ends + (n - 1) * pitch - w);
    this.box = { x: clamp(x - w / 2, room.left, room.right - w), y: room.top, w, h: room.height };
    for (const [k, v] of [["left", this.box.x - room.left], ["width", w]] as const) this.el.style[k] = `${v.toFixed(1)}px`;
    this.el.style.setProperty("--pitch", `${pitch.toFixed(1)}px`);
  }
  /** The middle of window k, from the left edge of the glass. */
  mid(k: number) {
    return this.first + k * this.pitch - this.at.x;
  }
  /** The window at x on the screen. */
  under(x: number) {
    return clamp(Math.round((x - this.box.x - this.mid(0)) / this.pitch), 0, this.stops.length - 1);
  }

  /** Bring window k to the middle, as far as the row goes. */
  seek(k: number, jump = false) {
    this.to = this.edge(this.at.x + this.mid(k) - this.box.w / 2);
    if (!jump) return;
    put(this.at, this.to);
    this.to = null;
  }
  /** By wheel. */
  push(by: number) {
    this.to = this.edge((this.to ?? this.at.x) + by);
  }
  /** A finger takes hold of it where it is. */
  hold() {
    const { x } = this.at;
    const over = x - this.edge(x);
    this.held = x + over * (2 / (1 - Math.min(50, Math.abs(over)) / 60) - 1);
    this.to = null;
  }
  /** And lets go: maybe before any frame has seen where it went. */
  free() {
    if (this.held !== null) this.at.x = this.give(this.held);
    this.held = null;
  }
  private edge(x: number) {
    return clamp(x, 0, this.most);
  }
  /** Past an end it gives, ever less. */
  private give(x: number) {
    const over = x - this.edge(x);
    return x - over + over / (2 + Math.abs(over) / 60);
  }

  step(dt: number) {
    const { at, held, to } = this;
    const edge = this.edge(at.x);
    if (held !== null) {
      const x = this.give(held);
      at.v = mix(at.v, (x - at.x) / dt, 1 - Math.exp(-dt / 0.03));
      at.x = x;
    } else if (to !== null) pull(at, to, dt, 420, 41);
    else if (at.x !== edge) pull(at, edge, dt, 200, 27);
    else {
      at.x += at.v * dt;
      at.v *= Math.exp(-dt / GLIDE);
    }
  }
  /** It is gliding: a finger that comes down now only stops it. Slower than this it looks as if it stood. */
  get moves() {
    return Math.abs(this.at.v) > 90;
  }
}
