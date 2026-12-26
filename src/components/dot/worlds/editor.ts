import { CREAM, flat, INK, line, MAT, type Packed } from "../engrave";
import { Geo, LAYOUT, roundRect, triangulate } from "../geo";
import type { Gfx, Mesh } from "../gl";
import { clamp, m4, mix, relax, spline, ss, TAU, v3, type M4, type V2, type V3 } from "../math";
import { RIM, World, type Env, type Portal, type Rect, type View } from "../world";

/** Slab space: x right, y up, z out of its face, which is z = 0. One unit is a little less than its height. */
const THICK = 0.2;
/** Radius of its corners, width of its border, and half width of the line, which runs just inside the border. */
const CORNER = 0.13;
const BORDER = 0.05;
const LINE = 0.028;
/** Both openings begin where the line ends, and turn their corners with it. */
const INSET = BORDER + 2 * LINE;
const NOOK = CORNER - INSET;
/** The title bar's height; a window button's opening, and the ink around it. */
const HEAD = 0.3;
const KEY = 0.08;
const RING = 0.018;
/** Width of the slot, and of the post between it and the code. */
const SLOT = 0.5;
const POST = 0.075;
/** How deep the code lies under the face, and how high its bars stand. */
const WELL = 0.075;
const RISE = 0.045;
/** Height of a row of code, and of the bars in it. */
const ROW = 0.082;
const BAR = 0.044;
/** One panel of a page, and how far apart folded ones lie. A page is three panels: a middle, and two wings folded behind it. */
const PW = 0.34;
const PH = 0.58;
const GAP = 0.008;
/** A wing bends: it is cut into strips that follow one another. */
const STRIPS = 3;
const SW = PW / STRIPS;

const M = { cream: 0, ink: 1, bar: 2, dim: 3, line: 4, caret: 5, paper: 6, photo: 7 };
/** The buttons are printed on the face, so they keep their distance from it while the rest is squashed flat. */
const B = { slab: 0, face: 1, caret: 2 };
const LIGHT = v3.norm([-0.45, 0.72, 0.6]);

/** One round of the scene, seconds: a page comes out and goes back. */
const BEAT = 7.2;
/** Seconds to write one row. */
const TYPE = 1.8;
/** From this point of the arrival on the round runs. */
const HERE = 0.86;
/** Seconds into a round when the page opens. Once it folds: seconds until it goes home, until it dives into the slot, and from there to the far end of the file. */
const OPEN = 0.72;
const HOME = 0.55;
const DIVE = 1.15;
const DOWN = 1.45;

/** Eases. */
const io = (x: number) => ss(0, 1, x);
/** Where io gets to y. */
const oi = (y: number) => 0.5 - Math.sin(Math.asin(1 - 2 * clamp(y)) / 3);
/** Shoots past the end by a little and comes back. */
const back = (x: number, k = 1.4) => {
  const t = clamp(x) - 1;
  return 1 + t * t * ((k + 1) * t + k);
};
/** Remainder that is never negative: the clock can jump back, when reduced motion is switched on. */
const mod = (a: number, n: number) => ((a % n) + n) % n;
/** A number from 0 to 1 that belongs to x. */
const dice = (x: number) => mod(Math.sin(x * 127.1) * 43758.5, 1);
/** What is left of a knock, s seconds later. */
const knock = (s: number) => (s > 0 ? Math.exp(-3.6 * s) * Math.sin(9.5 * s) : 0);

/** How the slab hangs at rest: turned, tipped, rolled. */
const HANG: V3 = [-0.42, 0.2, 0.03];
const stance = (yaw: number, pitch: number, roll: number, at: V3 = [0, 0, 0]) => m4.all(m4.T(...at), m4.X(pitch), m4.Y(yaw), m4.Z(roll));
const REST = stance(...HANG);
const REST_INV = m4.rigidInv(REST);
/** How far off it is seen from. The same on every screen, so its perspective is too. */
const AWAY = 3.14;
/** The box on screen that a slab w wide and h high fills as it hangs. In units, from its middle, y down. */
const spread = (w: number, h: number): Rect => {
  const X: number[] = [];
  const Y: number[] = [];
  for (const x of [-w / 2, w / 2])
    for (const y of [-h / 2, h / 2])
      for (const z of [0, -THICK]) {
        const q = m4.pt(REST, [x, y, z]);
        X.push((q[0] * AWAY) / (AWAY - q[2]));
        Y.push((-q[1] * AWAY) / (AWAY - q[2]));
      }
  return { x0: Math.min(...X), x1: Math.max(...X), y0: Math.min(...Y), y1: Math.max(...Y) };
};

/** Where things sit on the face of a slab w wide and h high. */
const plan = (w: number, h: number) => {
  const l = -w / 2;
  const y0 = INSET - h / 2;
  const y1 = h / 2 - HEAD;
  const slot: Rect = { x0: l + INSET, x1: l + INSET + SLOT, y0, y1 };
  const code: Rect = { x0: slot.x1 + POST, x1: w / 2 - POST, y0, y1 };
  const x0 = code.x0 + 0.08;
  const row = y0 + 0.05;
  const whole = Math.floor((y1 - row - BAR / 2 - 0.012) / ROW);
  return {
    w,
    h,
    slot,
    code,
    /** The open row, and where writing starts. */
    row,
    x0,
    /** Where rows scroll out of sight: halfway between two of them, so one at rest is whole or gone. */
    brim: Math.min(y1 - 0.012, row + (whole + 0.5) * ROW),
    /** Width of one character: wider where there is room for whole rows. */
    char: clamp((code.x1 - 0.12 - x0) / 36, 0.0235, 0.032),
    /** As many as are in sight, and two more on their way out and in. */
    rows: Math.ceil((y1 - y0) / ROW) + 2,
    keys: [0, 1, 2].map((i): V2 => [l + 0.235 + i * 0.235, h / 2 - 0.155]),
  };
};
type Plan = ReturnType<typeof plan>;

/** The code, as it looks: a and b are words in two tones. A narrow slab leaves out the words it has no room for. */
const CODE = [
  "aaaaa bbbbbbb aa aaaa bbbbbbbbb aaaa",
  "  aaa aaaaaaaa b aaaaaaaaaa bbbbb",
  "  aa bbb aaaaaaa bbbbbbbb aaaaaaaaa",
  "    aaaaaaaa aaa bbbb aaaaaa",
  "    aaa aaaaa aaaaaaaaaaa",
  "      bbbbbbbbb aaaa aaaaaaaaaaaaa",
  "    aa",
  "  aaaa aaaaaa bb aaaaaaaa",
  "  aaaaaaa bbb aaaaaaaaaa bbbbbb",
  "aa",
  "bbbbbbbbbb bbbbb bbbbbbbbbbbbbb",
  "aaaa aaaaaaa aa bbbb aaaaaaa",
  "  aaaaaa bb aaaaaa aaaaaaaaaa",
  "  aa aaaaaaaaaa",
  "    bbbb aaaaaaa aaaaaaaaa",
  "    aaaaaaa aaa",
  "  aaa",
  "aa",
];
/** Words in a row of code, at most. */
const WORDS = 5;
type Word = { x: number; w: number; mat: number };
const tokens = (s: string, p: Plan): Word[] =>
  [...s.matchAll(/a+|b+/g)]
    .map((m) => ({ x: m.index * p.char, w: m[0].length * p.char, mat: m[0][0] === "a" ? M.bar : M.dim }))
    .filter((q) => p.x0 + q.x + q.w < p.code.x1 - 0.02)
    .slice(0, WORDS);

/** The outline of an opening in the face, or one a little larger. Where the line runs along it the opening goes on underneath, so the line is its edge. */
const opening = (b: Rect, d = 0) => {
  const [x0, x1, y0, y1] = [b.x0 - d, b.x1 + d, b.y0 - LINE - d, b.y1 + d];
  return roundRect(x1 - x0, y1 - y0, NOOK + d, 6).map(([x, y]): V2 => [x + (x0 + x1) / 2, y + (y0 + y1) / 2]);
};
const circle = (x: number, y: number, r: number, n = 48) => Array.from({ length: n }, (_, i): V2 => [x + r * Math.cos((i / n) * TAU), y + r * Math.sin((i / n) * TAU)]);

/** A convex shape lying flat, engraved along dir. x0 is where its own origin lies on the thing it is cut from, so the lines run on. */
const patch = (o: Geo, q: V2[], z: number, part: number, mat: number, dir: V2 = [0, 1], nrm: V3 = [0, 0, 1], x0 = 0) => {
  const n = o.n;
  for (const [x, y] of q) {
    o.v.push(x, y, z, nrm[0], nrm[1], nrm[2], (x + x0) * dir[0] + y * dir[1], 0, part, mat);
    o.n++;
  }
  for (let e = 2; e < q.length; e++) o.i.push(n, n + e - 1, n + e);
};
/** A bar standing on the face: walls, a bevel, a flat top. Its middle is at x, its own left end at `from`. */
const chip = (o: Geo, x: number, w: number, h: number, d: number, part: number, side: number, top: number, from = 0) => {
  const b = 0.005;
  const r = Math.min(w, h) * 0.3;
  const at = (k: number, z: number) => roundRect(w - 2 * k, h - 2 * k, r - k, 3).map(([a, c]): V3 => [x + a, c, z]);
  const lid = at(b, d);
  o.loft([at(0, 0), at(0, d - b), lid], part, side, [1]);
  patch(o, lid.map(([a, c]): V2 => [a, c]), d, part, top, [0.7, 0.7], [0, 0, 1], -from);
};

/** A run of triangles: where it starts and where it ends. */
type Run = [from: number, to: number];

/** The slab: a plate with two openings, the slot and a well for the code, and three window buttons. It fills the screen in two plain colours, so those are told apart: they can be laid down without any engraving. */
function machine(g: Gfx, p: Plan): { m: Mesh; cream: Run; ink: Run; caret: Run } {
  const o = new Geo();
  const rim = roundRect(p.w, p.h, CORNER, 14);
  const { pts, tri } = triangulate([rim, opening(p.slot), opening(p.code)]);
  for (let i = 0; i < tri.length; i += 3) patch(o, [pts[tri[i]], pts[tri[i + 1]], pts[tri[i + 2]]], 0, B.slab, M.cream);
  // Its sides would be ink on ink, so they are left out. Only the right edge at the back catches the light, which shows how thick it is.
  const lit = (x: number) => 0.04 * clamp(1 + (x - p.w / 2) / CORNER);
  o.loft([1, 0].map((k) => rim.map(([x, y]): V3 => [x, y, k * lit(x) - THICK])), B.slab, M.cream);
  const a = o.i.length;
  // The floor of the well goes on under the face, so one never sees past it.
  patch(o, opening(p.code, 0.06), -WELL, B.slab, M.ink);
  // Rows scroll away under an ink edge along the top of it, not into the cream of the title bar.
  patch(o, rect(p.code.x0 + NOOK, p.brim, p.code.x1 - NOOK, p.code.y1), 0, B.slab, M.ink);
  for (const [x, y] of p.keys) patch(o, circle(x, y, KEY + RING, 120), 0.002, B.face, M.ink);
  const b = o.i.length;
  chip(o, 0, 0.02, ROW * 1.15, 0.1, B.caret, M.caret, M.caret);
  return { m: o.mesh(g), cream: [0, a], ink: [a, b], caret: [b, o.i.length] };
}

/**
 * The rows of code as raised bars, all in one mesh, and a bone to a row. Every
 * word is in there twice: the second time its own origin is its left end and it
 * hangs on the last bone, so it can be drawn out from there as it is written.
 */
type Written = { m: Mesh; lines: { from: number; words: Run[] }[]; fresh: Run[][]; all: number };
function* writing(g: Gfx, p: Plan, rows: Word[][]) {
  const o = new Geo();
  const run = (fn: () => void): Run => {
    const from = o.i.length;
    fn();
    return [from, o.i.length];
  };
  const lines: Written["lines"] = [];
  for (const [k, r] of rows.entries()) {
    const [from] = run(() => patch(o, circle(p.code.x0 + 0.042 - p.x0, 0, 0.0085, 14), 0.004, k, M.cream));
    lines.push({ from, words: r.map(({ x, w, mat }) => run(() => chip(o, x + w / 2, w, BAR, RISE, k, M.dim, mat, x))) });
    if (k % 4 === 3) yield;
  }
  const all = o.i.length;
  const fresh: Run[][] = [];
  for (const [k, r] of rows.entries()) {
    fresh.push(r.map(({ w, mat }) => run(() => chip(o, w / 2, w, BAR, RISE, rows.length, M.dim, mat))));
    if (k % 4 === 3) yield;
  }
  yield;
  return { m: o.mesh(g), lines, fresh, all };
}

/** The part of a convex outline between two uprights. */
const slice = (p: V2[], a: number, b: number) => {
  for (const [x, s] of [
    [a, 1],
    [b, -1],
  ]) {
    const q: V2[] = [];
    p.forEach((c, i) => {
      const d = p[(i + p.length - 1) % p.length];
      const u = (c[0] - x) * s;
      const v = (d[0] - x) * s;
      if (u >= 0 !== v >= 0) q.push([x, mix(d[1], c[1], v / (v - u))]);
      if (u >= 0) q.push(c);
    });
    p = q;
  }
  return p;
};
const rect = (x0: number, y0: number, x1: number, y1: number): V2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
/** Straight across the light, still toward the viewer: a normal between it and the light gives any tone. */
const ACROSS = v3.norm(v3.sub([0, 0, 1], v3.mul(LIGHT, LIGHT[2])));
/** Tone 0 to 1 as a normal, for the material `photo`, which runs from DARK to full light. */
const DARK = -0.55;
const toned = (t: number): V3 => {
  const k = mix(DARK, 0.9, oi(t));
  return v3.add(v3.mul(LIGHT, k), v3.mul(ACROSS, Math.sqrt(1 - k * k)));
};
type Tone = "ink" | "cream" | number;
/**
 * Something on a page that moves while the page is out: a shift and a stretch
 * about the point `at`, s seconds after the page has opened. At s = 0 it is as
 * it waits in the file.
 */
type Act = { at: V2; go: (s: number) => [dx: number, dy: number, sx: number, sy: number] };
/** Puts a filled convex shape on a page, over what is there. A shape that acts must not cross a fold. */
type Print = (shape: V2[], tone: Tone, dir?: V2, act?: Act) => void;

/** Lines of text as bars, the first one at y, set left in a column around x. */
function text(p: Print, x: number, y: number, w: number[], h = 0.013, step = 0.034) {
  const l = x - Math.max(...w) / 2;
  w.forEach((n, i) => p(roundRect(n, h, h / 2, 3).map(([a, b]): V2 => [a + l + n / 2, b + y - i * step]), "ink"));
}
const headline = (p: Print, x: number, y: number, w: number[]) => text(p, x, y, w, 0.032, 0.05);

/**
 * The pages, each drawn unfolded: x from -0.51 to 0.51, y from -0.29 to 0.29.
 * The middle third must do on its own. Of those that wait one sees the top
 * edge, so dark tops and light ones take turns.
 */
const PAGES: ((p: Print) => void)[] = [
  // A film.
  (p) => {
    p(rect(-0.495, -0.03, 0.495, 0.275), "ink");
    p(circle(0, 0.145, 0.075, 40), "cream");
    p([[-0.024, 0.105], [0.048, 0.145], [-0.024, 0.185]], "ink");
    p(rect(-0.47, 0.004, 0.47, 0.013), "cream");
    p(circle(-0.13, 0.0085, 0.018, 20), "cream", undefined, { at: [0, 0], go: (s) => [0.26 * clamp(s / 3), 0, 1, 1] });
    headline(p, 0, -0.09, [0.25]);
    text(p, 0, -0.15, [0.28, 0.22, 0.27, 0.13]);
    for (const s of [-1, 1])
      for (const [i, y] of [-0.09, -0.175, -0.26].entries()) {
        p(rect(s * 0.34 - 0.14, y - 0.02, s * 0.34 - 0.035, y + 0.042), i % 2 ? "ink" : 0.4, [0.5, 0.8]);
        text(p, s * 0.34 + 0.06, y + 0.028, [0.14, 0.1]);
      }
  },
  // A map.
  (p) => {
    const road = (a: V2, b: V2, w: number) => {
      const n = v3.norm([a[1] - b[1], b[0] - a[0], 0]);
      const at = (c: V2, s: number): V2 => [c[0] + n[0] * w * s, c[1] + n[1] * w * s];
      p([at(a, -1), at(b, -1), at(b, 1), at(a, 1)], "ink");
    };
    p([[-0.51, -0.29], [-0.32, -0.29], [-0.03, 0.29], [-0.26, 0.29], [-0.51, 0.02]], 0.4, [0.85, -0.5]);
    p(rect(0.24, -0.02, 0.35, 0.13), 0.6, [0.7, 0.7]);
    const roads: [V2, V2, number][] = [[[-0.51, 0.15], [0.51, 0.21], 0.008], [[-0.51, -0.08], [0.51, -0.02], 0.015], [[-0.51, -0.2], [0.51, -0.14], 0.007], [[0.19, 0.29], [0.26, -0.29], 0.015], [[0.37, 0.29], [0.44, -0.29], 0.007], [[0.07, 0.29], [0.14, -0.29], 0.007], [[-0.11, 0.29], [-0.04, -0.29], 0.007], [[-0.42, 0.29], [-0.35, -0.29], 0.007]];
    for (const [a, b, w] of roads) road(a, b, w);
    const hop: Act = { at: [0, 0], go: (s) => [0, 0.09 * Math.abs(Math.sin(s * 4)) * Math.exp(-s * 1.1), 1, 1] };
    p([[-0.05, 0.13], [0, 0.03], [0.05, 0.13]], "ink", undefined, hop);
    p(circle(0, 0.155, 0.063, 32), "ink", undefined, hop);
    p(circle(0, 0.155, 0.027, 24), "cream", undefined, hop);
  },
  // A gallery.
  (p) => {
    const m = 0.012;
    const tiles: [number, number, number, number, Tone, V2][] = [[-0.51, 0.02, -0.17, 0.29, 0.35, [0.7, 0.7]], [-0.17, -0.06, 0.17, 0.29, "ink", [0, 1]], [0.17, 0.1, 0.51, 0.29, 0.55, [1, 0]], [-0.51, -0.29, -0.17, 0.02, "ink", [0, 1]], [-0.17, -0.29, 0.17, -0.06, 0.4, [0.7, -0.7]], [0.17, -0.29, 0.51, 0.1, "ink", [0, 1]]];
    for (const [a, b, c, d, t, dir] of tiles) p(rect(a + m, b + m, c - m, d - m), t, dir);
    p(circle(0, 0.115, 0.105, 40), "cream");
    p(circle(0.05, 0.145, 0.07, 40), "ink", undefined, { at: [0, 0], go: (s) => [-0.05 * (1 - Math.cos(s * 1.4)), -0.03 * Math.sin(s * 1.4), 1, 1] });
    p([[-0.44, -0.24], [-0.24, -0.24], [-0.34, -0.05]], "cream");
    for (let i = 0; i < 4; i++) p(rect(0.225 + i * 0.062, -0.24, 0.262 + i * 0.062, -0.18 + 0.055 * i), "cream");
  },
  // A song.
  (p) => {
    for (let i = 0; i < 30; i++) {
      const x = -0.493 + i * 0.034;
      const h = 0.02 + 0.085 * Math.abs(Math.sin(i * 0.9) * Math.sin(i * 0.23 + 0.4)) + 0.012 * (i % 3);
      p(rect(x - 0.0095, 0.11 - h, x + 0.0095, 0.11 + h), "ink", undefined, { at: [x, 0.11], go: (s) => [0, 0, 1, 1 + io(s / 0.5) * 0.45 * Math.sin(s * 6 + i * 0.75)] });
    }
    headline(p, 0, -0.115, [0.23]);
    text(p, 0, -0.18, [0.28, 0.2, 0.24]);
    for (const x of [-0.34, 0.34]) text(p, x, -0.115, [0.28, 0.26, 0.22, 0.27, 0.12]);
  },
  // A story with a wide picture on top: a lighthouse, and its beam opens with the page.
  (p) => {
    p(rect(-0.495, 0, 0.495, 0.275), "ink");
    p(rect(-0.495, 0, 0.495, 0.045), 0.45, [0, 1]);
    const beam: Act = { at: [0, 0.2], go: (s) => [0, 0, 1, mix(0.12, 1, back(s / 0.9)) * (1 - 0.25 * io(s) * Math.sin(s * 2.2) ** 2)] };
    for (const d of [-1, 1]) p([[d * 0.02, 0.193], [d * 0.495, 0.13], [d * 0.495, 0.27], [d * 0.02, 0.207]], "cream", undefined, beam);
    p([[-0.075, 0], [-0.045, 0.035], [0.05, 0.035], [0.085, 0]], 0.3, [0.7, 0.7]);
    p([[-0.034, 0.03], [0.034, 0.03], [0.021, 0.175], [-0.021, 0.175]], "cream");
    for (const y of [0.06, 0.12]) p([[-0.032 + y * 0.08, y], [0.032 - y * 0.08, y], [0.029 - y * 0.08, y + 0.03], [-0.029 + y * 0.08, y + 0.03]], "ink");
    p(rect(-0.032, 0.172, 0.032, 0.18), "cream");
    p(rect(-0.018, 0.18, 0.018, 0.22), "cream");
    p([[-0.027, 0.22], [0.027, 0.22], [0, 0.25]], "cream");
    headline(p, 0, -0.055, [0.24, 0.15]);
    text(p, 0, -0.16, [0.28, 0.26, 0.28, 0.16]);
    for (const x of [-0.34, 0.34]) text(p, x, -0.055, [0.28, 0.26, 0.28, 0.23, 0.27, 0.28, 0.15]);
  },
  // A feed.
  (p) => {
    for (const x of [-0.34, 0, 0.34])
      for (const [i, y] of [0.24, 0.052, -0.136].entries()) {
        p(circle(x - 0.108, y, 0.031, 24), i === 1 ? 0.4 : "ink");
        text(p, x + 0.04, y + 0.014, [0.2, 0.12], 0.015, 0.031);
        if ((i + Math.round(x * 3)) % 2 === 0) p(rect(x - 0.14, y - 0.128, x + 0.14, y - 0.048), 0.35, [0.8, 0.6], { at: [x, y - 0.048], go: (s) => [0, 0, 1, mix(0.2, 1, back((s - 0.2 * i) / 0.7, 1))] });
        else text(p, x, y - 0.06, [0.28, 0.26, 0.18]);
      }
  },
  // The news: today, a cat.
  (p) => {
    p(rect(-0.48, 0.2, 0.48, 0.262), "ink");
    p(rect(-0.14, -0.05, 0.14, 0.165), 0.5, [0.6, -0.8]);
    for (const d of [-1, 1]) {
      p([[d * 0.074, 0.03], [d * 0.078, 0.15], [d * 0.01, 0.092]], "ink");
      p([[d * 0.055, 0.075], [d * 0.066, 0.122], [d * 0.034, 0.095]], 0.5, [0.7, 0.7]);
    }
    p(circle(0, 0.03, 0.078, 40), "ink");
    for (const d of [-1, 1]) {
      // It blinks, and looks from side to side.
      const lid = (s: number) => 1 - 0.94 * Math.max(0, 1 - Math.abs(((s + 0.9) % 1.9) - 1.5) / 0.09);
      p(circle(d * 0.034, 0.044, 0.0235, 24), "cream", undefined, { at: [d * 0.034, 0.044], go: (s) => [0, 0, 1, lid(s)] });
      p(circle(d * 0.034, 0.044, 0.015, 20).map(([x, y]): V2 => [d * 0.034 + (x - d * 0.034) * 0.45, y]), "ink", undefined, { at: [d * 0.034, 0.044], go: (s) => [0.01 * Math.sin(s * 1.7), 0, 1, lid(s)] });
      for (const a of [-0.2, 0.12]) p([[d * 0.03, 0.002 + a * 0.05], [d * 0.115, 0.002 + a * 0.2], [d * 0.115, 0.006 + a * 0.2], [d * 0.03, 0.006 + a * 0.05]], "cream");
    }
    p([[-0.0095, 0.014], [0.0095, 0.014], [0, 0.003]], "cream");
    text(p, 0, -0.085, [0.28, 0.28, 0.27, 0.28, 0.25, 0.12]);
    for (const x of [-0.34, 0.34]) {
      headline(p, x, 0.14, [0.28, 0.2]);
      text(p, x, 0.04, [0.28, 0.27, 0.28, 0.25, 0.28, 0.26, 0.28, 0.27, 0.14]);
    }
  },
  // Figures.
  (p) => {
    for (let i = 0; i < 12; i++) {
      const x = -0.4675 + i * 0.085;
      const h = 0.05 + 0.2 * (0.5 + 0.5 * Math.sin(i * 0.8 - 1.2)) * (0.45 + i / 20);
      p(rect(x - 0.028, 0.02, x + 0.028, 0.02 + h), i % 3 === 1 ? "ink" : 0.45, [0.7, 0.7], { at: [x, 0.02], go: (s) => [0, 0, 1, mix(0.6, 1, back((s - i * 0.07) / 0.7, 1.6))] });
    }
    p(rect(-0.49, 0.008, 0.49, 0.018), "ink");
    headline(p, 0, -0.05, [0.2]);
    text(p, 0, -0.11, [0.28, 0.24, 0.28, 0.26, 0.14]);
    for (const s of [-1, 1]) {
      p(circle(s * 0.34 - 0.06, -0.13, 0.075, 40), "ink");
      p(circle(s * 0.34 - 0.06, -0.13, 0.038, 32), "cream");
      text(p, s * 0.34 + 0.09, -0.085, [0.1, 0.08, 0.1, 0.06]);
    }
  },
  // A shop.
  (p) => {
    for (let i = 0; i < 6; i++)
      for (const [j, y] of [0.115, -0.13].entries()) {
        const x = -0.425 + i * 0.17;
        const k = (i + j) % 3;
        p(rect(x - 0.073, y - 0.045, x + 0.073, y + 0.14), k ? "ink" : 0.35, [0.6, 0.8]);
        // One after another they give a little jump.
        const jump = (s: number) => 1 + 0.3 * Math.sin(Math.PI * clamp((((s + 0.4) % 1.6) - 0.4 - i * 0.11 - j * 0.06) / 0.34)) ** 2;
        const act: Act = { at: [x, y + 0.045], go: (s) => [0, 0, jump(s), jump(s)] };
        if (k === 0) p(circle(x, y + 0.048, 0.046, 28), "ink", undefined, act);
        else if (k === 1) p([[x - 0.046, y], [x + 0.046, y], [x, y + 0.095]], "cream", undefined, act);
        else p(circle(x, y + 0.048, 0.044, 28), "cream", undefined, act);
        text(p, x, y - 0.075, [0.14, 0.08]);
      }
  },
];

/** What moves as one: from x0 to x1 on the unfolded page, with its own origin at o. `edge`: which of its two sides are edges or folds, and not joints of a wing. */
type Cut = { x0: number; x1: number; o: number; part: number; edge: [boolean, boolean] };
const MIDDLE = PAGES.map((_, part): Cut => ({ x0: -PW / 2, x1: PW / 2, o: 0, part, edge: [true, true] }));
/** The strips of the left wing and of the right, each from the fold outward. All pages share these parts: only one page is ever open. */
const WINGS = [-1, 1].flatMap((d, w) =>
  Array.from({ length: STRIPS }, (_, j): Cut => {
    const o = d * (PW / 2 + j * SW);
    const ends: [boolean, boolean] = [j === 0, j === STRIPS - 1];
    // A hair too wide, so no light shows between them.
    return { x0: Math.min(o, o + d * SW) - 0.0008, x1: Math.max(o, o + d * SW) + 0.0008, o, part: PAGES.length + w * STRIPS + j, edge: d > 0 ? ends : [ends[1], ends[0]] };
  }),
);
/** Paper left bare along a fold. */
const CREASE = 0.0016;
/** A page's moving shapes, and the runs of vertices they lie in. */
type Cast = { runs: [first: number, n: number][]; parts: { from: number; n: number; at: V2; go: Act["go"] }[] };

/** Indices to the ink sheet behind a panel. */
const BACK = 6;
type Web = { m: Mesh; middles: Run[]; wings: Run[]; cast: Cast[]; drawn: Float32Array; now: Float32Array };
/** All pages in one mesh: an ink sheet for every panel, which grows into its outline; then every middle, so the file can be drawn in one go; then the wings of each. */
function* print(g: Gfx) {
  const o = new Geo();
  const cast = PAGES.map((): Cast => ({ runs: [], parts: [] }));
  for (const c of [...MIDDLE, ...WINGS]) {
    const n = o.n;
    patch(o, rect(c.x0 - c.o, -PH / 2, c.x1 - c.o, PH / 2), 0, c.part, M.ink);
    // It grows the way its normals point: outward at every corner, but not across a joint.
    rect(-1, -1, 1, 1).forEach(([x, y], i) => o.v.splice((n + i) * 10 + 3, 3, ...(c.edge[x < 0 ? 0 : 1] ? [x, y, 0] : [0, y, -1])));
  }
  const press = (i: number, cuts: Cut[]): Run => {
    const from = o.i.length;
    for (const c of cuts) patch(o, rect(c.x0 - c.o, -PH / 2, c.x1 - c.o, PH / 2), 0, c.part, M.paper);
    let z = 0;
    // Shapes that move are laid last, side by side, but keep their place in the pile.
    const later: (() => void)[] = [];
    PAGES[i]((shape, tone, dir, move) => {
      const h = (z += 0.0004);
      const [mat, nrm] = tone === "ink" ? [M.ink] : tone === "cream" ? [M.paper] : [M.photo, toned(tone)];
      const lay = () => {
        for (const c of cuts) {
          const q = slice(shape, c.x0 + (c.edge[0] ? CREASE : 0), c.x1 - (c.edge[1] ? CREASE : 0));
          if (q.length < 3) continue;
          if (move) cast[i].parts.push({ from: o.n, n: q.length, at: [move.at[0] - c.o, move.at[1]], go: move.go });
          patch(o, q.map(([x, y]) => [x - c.o, y]), h, c.part, mat, dir, nrm, c.o);
        }
      };
      if (move) later.push(lay);
      else lay();
    });
    const first = o.n;
    for (const f of later) f();
    if (o.n > first) cast[i].runs.push([first, o.n - first]);
    return [from, o.i.length];
  };
  const middles: Run[] = [];
  for (const [i, c] of MIDDLE.entries()) {
    middles.push(press(i, [c]));
    yield;
  }
  const wings: Run[] = [];
  for (const i of PAGES.keys()) {
    wings.push(press(i, WINGS));
    yield;
  }
  const drawn = new Float32Array(o.v);
  return { m: g.mesh(drawn, o.i, LAYOUT, true), middles, wings, cast, drawn, now: drawn.slice() };
}

/** Write part i of a bone table: m, then a move and a stretch in its own space. */
const put = (o: Float32Array, i: number, m: M4, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => {
  const k = i * 16;
  for (let r = 0; r < 3; r++) {
    o[k + r] = m[r] * sx;
    o[k + 4 + r] = m[4 + r] * sy;
    o[k + 8 + r] = m[8 + r] * sz;
    o[k + 12 + r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
  }
  o[k + 15] = 1;
};
const bones = (n: number) => new Float32Array(16 * n);

/** The file of pages behind the slot: how far off the first one is and by how much each next one is farther, in distances from the eye to the slot. */
const NEAR = 1.22;
const STEP = 1.33;
/** How deep the file is in the flat picture, as a share of its real depth. */
const SHALLOW = 0.04;

/** One station of the line: its middle, which way its orange face looks, its half width. */
type Bead = { p: V3; u: V3; w: number };
/** The line is three sheets: an orange face, a cream one, and between them an ink core a little wider than both, which outlines whichever is seen. */
const SHEETS: [lift: number, wider: number, mat: number, under: number][] = [
  [0.002, 0, M.line, 0],
  [0, 0.0055, M.ink, 0],
  [-0.002, 0, M.line, 1],
];
/** Vertices to a station, and indices from one station to the next. */
const RUNG = SHEETS.length * 2;
const SPAN = SHEETS.length * 6;
const ribbon = (K: Bead[], held: number) => {
  const o = new Geo();
  let run = 0;
  K.forEach((b, i) => {
    const dir = v3.norm(v3.sub(K[Math.min(K.length - 1, i + 1)].p, K[Math.max(0, i - 1)].p));
    const u = v3.norm(v3.sub(b.u, v3.mul(dir, v3.dot(b.u, dir))));
    const side = v3.cross(dir, u);
    if (i) run += v3.len(v3.sub(b.p, K[i - 1].p));
    for (const [lift, wider, mat, under] of SHEETS)
      for (const d of [-1, 1]) {
        const at = v3.add(b.p, v3.add(v3.mul(u, lift), v3.mul(side, d * (b.w + Math.min(wider, b.w * 0.4)))));
        o.v.push(...at, ...v3.mul(u, under ? -1 : 1), run, under, i < held ? 0 : 1, mat);
        o.n++;
        if (i && d > 0) o.i.push(o.n - 2 - RUNG, o.n - 1 - RUNG, o.n - 2, o.n - 2, o.n - 1 - RUNG, o.n - 1);
      }
  });
  return o;
};

/**
 * A code editor as a solid thing, with the whole web behind a slot in its
 * side. The line comes in from the right and is what everything in it stands
 * on: the caret runs along it and writes, and it climbs the frame to the first
 * window button, the way on.
 *
 * Seen from the world before, it is a flat picture of an editor, square to the
 * eye. As we arrive the line runs around it, and the picture turns out to be a
 * thing: it thickens, its code stands up, and its slot falls open.
 */
export class Editor extends World {
  private p!: Plan;
  /** When the page folds again, seconds into a round. On a phone it covers the code, so it is out for a shorter time. */
  private fold = 0;
  private mats!: Packed;
  private slab: ReturnType<typeof machine> | null = null;
  private lid: Mesh | null = null;
  private shaft: Mesh | null = null;
  private code: Written | null = null;
  /** The word being written: its row, its place in it, and whether anything of it shows. */
  private pen = { row: 0, word: 0, down: false };
  private rows: Word[][] = [];
  private web!: Web;

  private lead: Mesh | null = null;
  /** Of its free part: the vertices as laid and as bent now, and how firmly the slab holds it at each station. The rest lies on the slab and just goes with it. */
  private laid = new Float32Array(0);
  private bent = new Float32Array(0);
  private hold = new Float32Array(0);
  private bLead = bones(2);
  /** Where it lies on the slab, how many stations it has before that, and how many are out. */
  private track: Bead[] = [];
  private before = 0;
  private rungs = 0;

  private S: M4 = m4.id();
  private bSlab = bones(3);
  private bCode = bones(0);
  private bWeb = bones(PAGES.length + 2 * STRIPS);
  private bShaft = bones(1);
  /** The resting eye, the point where the pages run together, and how far below that line they hang. Slab space. */
  private eye: V3 = [0, 0, 1];
  private vanish: V3 = [0, 0, 0];
  private drop = 0;
  /** The page that is out of the slot, or on its way. */
  private out = 0;
  /** The pages in front of the slot: the open one, or those that come flying in as we arrive. And the way they come. */
  private loose: number[] = [];
  private sweep: V3[] = [];
  /** Where a page unfolds when the slab is at rest, how it hangs there, and which wings it opens. */
  private stand: { at: V3; pose: V3; left: boolean; angle: number } = { at: [0, 0, 0], pose: [0, 0, 0], left: true, angle: 0 };
  /** How solid the thing is: 0 a picture, 1 itself. */
  private made = 1;
  /** When the first round began. A page that opens here finds a sheet already unfolding. */
  private epoch = -0.7;
  private flow = 0;

  *layout(env: Env) {
    const { g } = this;
    if (!this.web) {
      this.web = yield* print(g);
      PAGES.forEach((_, i) => this.act(i, 0));
      yield;
    }
    const { W, H, phone, free, words, ask } = env;
    // All there is between the bar, the words and the button, less a little to sway in.
    const room: Rect = phone ? { x0: W * 0.05, x1: W * 0.97, y0: free.y0 + W * 0.022, y1: free.y1 - W * 0.022 } : { x0: Math.max(words.x1 + 40, W * 0.385), x1: W * 0.97, y0: 64 + H * 0.024, y1: ask.y0 - 12 - H * 0.024 };
    const [wide, high] = [room.x1 - room.x0, room.y1 - room.y0];
    // The slab takes the shape of the room, as far as it may. As it hangs it looks taller than it is, by about a tenth of its width.
    const [w0, w1, h0, h1] = phone ? [1.42, 1.42, 1.2, 1.62] : [1.86, 2.3, 1.09, 1.28];
    const shape = high / wide - 0.092;
    const w = clamp(h0 / shape, w0, w1);
    const p = (this.p = plan(w, clamp(w * shape, h0, h1)));
    this.detail = [[p.slot.x0 + 0.38, p.slot.y1 - 0.05, 0], 0.48]; // its three buttons, and where the line climbs into the first
    const q = spread(p.w, p.h);
    const px = Math.min(wide / (q.x1 - q.x0), high / (q.y1 - q.y0));
    const at: V2 = [(room.x0 + room.x1 - (q.x0 + q.x1) * px) / 2, (room.y0 + room.y1 - (q.y0 + q.y1) * px) / 2];
    this.rest(env, { focus: [0, 0, 0], at, px, f: px * AWAY, win: phone ? undefined : Math.max((H * 0.36) / px, p.w * 0.56) });
    // We fall toward the slab itself, and move over to where it rests only at the end.
    this.axis = [0.05, -0.03];
    this.fold = phone ? 3.2 : 4.65;
    this.hole = KEY;
    if (phone) {
      // Beside the slot, so one can always look into it: over the code, under the buttons. It faces us, which the slab does not.
      const k = 0.86;
      const [x, y, z] = m4.pt(REST, [p.slot.x1 + 0.03, p.slot.y1 + 0.02, 0]);
      const u = this.f / (AWAY - z);
      this.stand = { at: this.seen(at[0] + x * u + ((PW / 2) * px) / k, at[1] - y * u + ((PH / 2) * px) / k, k), pose: [-0.14, 0.05, 0.02], left: false, angle: 0.36 };
    } else {
      // Over the words and as wide as the column they stand in.
      const [x0, x1, y1] = [words.x0, at[0] + q.x0 * px - W * 0.034, words.y0 - 28];
      const k = Math.max(0.82, (0.985 * px) / (x1 - x0), (PH * 1.1 * px) / (y1 - 84));
      this.stand = { at: this.seen((x0 + x1) / 2, mix(84, y1, 0.56), k), pose: [0.04, 0.06, 0.02], left: true, angle: 0.4 };
    }
    // From the right, low under the slab, and up in front of the slot: across, down (shares of the screen) and how near.
    const way: V3[] = phone
      ? [[1.42, 0.5, 0.5], [1.02, 0.7, 0.56], [0.6, 0.8, 0.64], [0.2, 0.74, 0.72], [0.14, 0.52, 0.8]]
      : [[1.2, 0.74, 0.5], [0.9, 0.98, 0.56], [0.52, 0.98, 0.64], [0.22, 0.74, 0.72], [0.26, 0.46, 0.8]];
    this.sweep = spline(way.map(([x, y, k]) => this.seen(W * x, H * y, k)), 16);
    // In the order of M.
    this.mats = this.k.pack([
      flat(CREAM),
      flat(INK),
      { ...MAT.pale, from: -0.5, full: 0.4, rim: 0 },
      { ...MAT.pale, lo: 0.1, hi: 0.45, rim: 0 },
      { ...line(this.lineIn, this.lineOut), lo: 0.55, under: { light: this.lineOut, lo: 0.4, hi: 0.98 } },
      MAT.accent,
      { ...MAT.pale, lo: 0.36, rim: 0 }, // never all dark, or a wing that turns away would be gone
      { ...MAT.pale, from: DARK, full: 0.9, rim: 0 },
    ]);
    for (const m of [this.slab?.m, this.lid, this.shaft, this.code?.m]) g.free(m);
    yield;
    this.slab = machine(g, p);
    yield;
    this.rows = CODE.slice(0, p.rows).map((s) => tokens(s, p));
    this.code = yield* writing(g, p, this.rows);
    yield;
    this.bCode = bones(this.rows.length + 1);
    const lid = new Geo();
    patch(lid, opening(p.slot, 0.003), 0, 0, M.ink);
    this.lid = lid.mesh(g);
    this.eye = m4.pt(REST_INV, this.X);
    this.vanish = [(p.slot.x0 + p.slot.x1) / 2 + 0.03, p.slot.y1 - 0.07, 0];
    this.drop = (this.vanish[1] - mix(p.slot.y0, p.slot.y1, 0.4)) * NEAR + PH / 2;
    yield;
    this.shaft = this.dig();
    yield;
    yield* this.run(phone ? 0 : 0.2);
  }

  /** The walls behind the slot: the same opening all the way down, engraved around, fading into the dark. */
  private dig(): Mesh {
    const { p, eye, vanish } = this;
    const o = new Geo();
    const lip = opening(p.slot, 0.01);
    const n = lip.length;
    for (let i = 0; i <= 26; i++) {
      const z = 1.02 * 1.1 ** i;
      const c = v3.mix(eye, vanish, z);
      for (let j = 0; j <= n; j++) {
        const q = lip[j % n];
        const a = lip[(j + n - 1) % n];
        const b = lip[(j + 1) % n];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        // Light on the floor and the right wall, less on the ceiling and the left; all of it gone by the end.
        const t = (0.48 + (0.18 * (b[1] - a[1])) / l + (0.24 * (b[0] - a[0])) / l) * z ** -1.3;
        // The rings step by a factor, as the pages do, so the way in looks the same however deep one is.
        o.v.push(c[0] + q[0] - vanish[0], c[1] + q[1] - vanish[1], c[2], ...m4.dir(REST_INV, toned(t)), 1.35 * Math.log(z), 0, 0, M.photo);
        o.n++;
        if (i && j < n) {
          const k = o.n - 1;
          o.i.push(k, k - n - 1, k + 1, k + 1, k - n - 1, k - n);
        }
      }
    }
    return o.mesh(this.g);
  }

  /** Where the line lies on the slab: under both openings, round the corner, up the side, and in a hook into the first button. Slab space. */
  private route(): Bead[] {
    const { w, h, keys } = this.p;
    const inset = BORDER + LINE;
    const x = inset - w / 2;
    const y = inset - h / 2;
    const P: V2[] = [];
    const arc = (cx: number, cy: number, r: number, a: number, b: number, n: number) => {
      for (let i = 0; i <= n; i++) P.push([cx + r * Math.cos(mix(a, b, i / n)), cy + r * Math.sin(mix(a, b, i / n))]);
    };
    const r = CORNER - inset;
    for (let q = w / 2 + 0.02; q > x + r + 0.008; q -= 0.016) P.push([q, y]);
    arc(x + r, y + r, r, -Math.PI / 2, -Math.PI, 10);
    // The hook is one bend, from straight up to straight at the middle of the button, and ends on its rim.
    const [c, s] = [Math.cos(this.outA), Math.sin(this.outA)];
    const end: V2 = [keys[0][0] + KEY * 0.99 * c, keys[0][1] + KEY * 0.99 * s];
    const R = (end[0] - x) / (1 + s);
    const top = end[1] + R * c;
    for (let q = y + r + 0.016; q < top - 0.008; q += 0.016) P.push([x, q]);
    const n = 30;
    arc(x + R, top, R, Math.PI, Math.atan2(-c, s), n);
    return P.map(([a, b], i): Bead => {
      const q = clamp((i - P.length + 1 + n) / n);
      // It thins on the way, and turns over where it comes onto the ink ring: cream shows there.
      const width = mix(LINE, KEY * RIM, 1 - (1 - q ** 1.4) ** 1.8);
      const over = Math.PI * io((q - 0.78) / 0.14);
      const d = v3.norm([P[Math.min(P.length - 1, i + 1)][0] - P[Math.max(0, i - 1)][0], P[Math.min(P.length - 1, i + 1)][1] - P[Math.max(0, i - 1)][1], 0]);
      return { p: [a, b, 0.007 + width * Math.sin(over)], u: [d[1] * Math.sin(over), -d[0] * Math.sin(over), Math.cos(over)], w: width };
    });
  }

  /**
   * The line: a free run from the window's rim, wide of the picture, and round
   * onto the slab; then its route there. `lift` is how much it comes down on
   * its way in, where there is screen to the right of the slab.
   */
  private *run(lift: number) {
    const on = this.route();
    const e = this.entry();
    const face = m4.dir(REST, [0, 0, 1]);
    const land = m4.pt(REST, on[0].p);
    const ahead = m4.dir(REST, [1, 0, 0]);
    const at = (d: number, dy: number, dz: number): V3 => v3.add(v3.add(land, v3.mul(ahead, d)), [0, dy, dz]);
    const knots: Bead[] = [
      { p: e.p, u: [-Math.cos(this.inA), -Math.sin(this.inA), 0.25], w: e.w },
      { p: v3.add(this.entry(0.98).p, v3.mul(e.dir, this.e * 0.55)), u: [-0.7, -0.65, 0.3], w: e.w },
      { p: v3.mix(e.p, at(0.62, 0.36, 1.1), 0.55), u: [-0.95, -0.25, 0.3], w: LINE * 1.7 },
      { p: at(0.62, 0.36, 1.1), u: [-0.85, 0.2, 0.5], w: LINE * 1.5 },
      { p: at(0.62, 0.05 + lift, 0.42), u: [-0.45, 0.4, 0.8], w: LINE * 1.25 },
      { p: at(0.38, -0.05 + lift * 0.45, 0.12), u: v3.mix([-0.3, 0.3, 0.9], face, 0.5), w: LINE * 1.08 },
      { p: at(0.16, -0.012, 0.03), u: face, w: LINE },
      { p: land, u: face, w: LINE },
    ];
    const free = relax(spline(knots.map((b) => [...b.p, ...v3.norm(b.u), b.w]), 10), 12)
      .slice(0, -1)
      .map((q): Bead => ({ p: [q[0], q[1], q[2]], u: [q[3], q[4], q[5]], w: q[6] }));
    const all = [...free, ...on.map((b): Bead => ({ ...b, p: m4.pt(REST, b.p), u: m4.dir(REST, b.u) }))];
    yield;
    const o = ribbon(all, free.length);
    this.track = on;
    this.before = free.length;
    this.laid = Float32Array.from(o.v.slice(0, free.length * RUNG * 10));
    this.bent = this.laid.slice();
    this.hold = Float32Array.from(free, (_, i) => ss(free.length * 0.4, free.length, i));
    put(this.bLead, 0, m4.id());
    this.g.free(this.lead);
    this.lead = o.mesh(this.g, true);
  }

  /** Bend the line between where it comes in and where the slab, which has moved by D, has taken it. */
  private follow(D: M4) {
    const { laid: q, bent: v, hold } = this;
    for (let i = 0, k = 0; i < hold.length; i++)
      for (let j = 0; j < RUNG; j++, k += 10)
        for (let r = 0; r < 3; r++) {
          v[k + r] = mix(q[k + r], D[r] * q[k] + D[4 + r] * q[k + 1] + D[8 + r] * q[k + 2] + D[12 + r], hold[i]);
          v[k + 3 + r] = mix(q[k + 3 + r], D[r] * q[k + 3] + D[4 + r] * q[k + 4] + D[8 + r] * q[k + 5], hold[i]);
        }
    this.g.refill(this.lead!, v);
    this.bLead.set(D, 16);
  }

  /** Place k in the file of pages, in slab space. While the thing is still a picture they all lie in the slot. */
  private place(k: number, lift = 0): V3 {
    const { made, p: { slot } } = this;
    const q = v3.mix(this.eye, this.vanish, 1 + (NEAR * STEP ** k - 1) * mix(SHALLOW, 1, made));
    return [mix((slot.x0 + slot.x1) / 2, q[0], made), mix((slot.y0 + slot.y1) / 2, q[1] - this.drop + lift, made), q[2]];
  }

  update(t: number, dt: number) {
    const { leave, arrive: a } = this;
    const live = 1 - ss(0, 0.26, leave);
    const turn = ss(0.02, 0.36, leave);
    this.flow += dt * 0.12 * live;
    // The round waits at its start until we are here. (With reduced motion no time passes, and it stays where it is.)
    if (a < HERE && dt > 0) this.epoch = t - (Math.floor((t - this.epoch) / BEAT) + 1e-6) * BEAT;
    const n = Math.floor((t - this.epoch) / BEAT);
    const s = t - this.epoch - n * BEAT;
    const here = ss(HERE, 0.99, a);

    // The line runs on from the slab's edge as we arrive, and everything stands up behind it.
    this.rungs = this.before + (this.track.length - 1) * clamp((a - 0.48) / 0.42);
    this.made = io((a - 0.5) / 0.26);
    const thick = mix(0.08, 1, back((a - 0.5) / 0.26));

    // The slab hangs, sways, and gives a little when something hits it.
    const hits = (at: number) => (knock(s - at) + knock(s - at + BEAT)) * here;
    const pose = ss(0.46, 0.9, a) * (1 - turn);
    const yaw = 0.07 * Math.sin(t * 0.55) - 0.02 * hits(0.3) + 0.022 * hits(this.fold + DIVE);
    const pitch = 0.042 * Math.sin(t * 0.43 + 1) + 0.012 * hits(this.fold + DIVE);
    const roll = 0.012 * Math.sin(t * 0.37);
    const bob: V3 = [0, 0.018 * Math.sin(t * 0.7) * live, 0];
    const S = (this.S = stance((HANG[0] + yaw) * pose, (HANG[1] + pitch) * pose, (HANG[2] + roll) * pose, bob));
    put(this.bSlab, B.slab, S, 0, 0, 0, 1, 1, thick);
    put(this.bSlab, B.face, S);
    // What is behind the slot turns with it, though not all the way when it looks at us.
    const lean = ss(0.46, 0.9, a);
    const tilt: V3 = [(HANG[0] + yaw * 0.6) * lean, (HANG[1] + pitch * 0.6) * lean, (HANG[2] + roll) * lean];
    const D = stance(...tilt, bob);
    const deep = mix(0.001, 1, this.made);
    const [kx, ky] = [0, 1].map((i) => ((this.vanish[i] - this.eye[i]) / -this.eye[2]) * (deep - 1));
    put(this.bShaft, 0, m4.mul(D, [1, 0, 0, 0, 0, 1, 0, 0, kx, ky, deep, 0, 0, 0, 0, 1]));
    this.follow(m4.all(S, m4.T(0, 0, 0.004 * (1 - thick)), m4.S(1, 1, thick), REST_INV));

    this.write(t, S, thick);
    this.browse(t, n, s, S, D, tilt, here);
  }

  /** How far something at height y on the slab has stood up. It leaps, and settles. */
  private risen(y: number) {
    const q = clamp((this.arrive - 0.6 - 0.2 * (y / this.p.h + 0.5)) / 0.15);
    return mix(0.08, 1, io(q * 1.6)) + 1.7 * Math.sin(Math.PI * q) ** 2;
  }

  private write(t: number, S: M4, thick: number) {
    const { p, rows } = this;
    const r = Math.floor(t / TYPE);
    const q = t / TYPE - r;
    const N = rows.length;
    const now = rows[r % N];
    const done = clamp(q / 0.74) * now.length;
    const j = Math.min(now.length - 1, Math.floor(done));
    const f = io(clamp(done - j));
    const w = now[j];
    const nxt = now[j + 1];
    const wrap = clamp((q - 0.76) / 0.2);
    const shift = back(wrap);
    const floor = -WELL * thick;
    let cx = w.x + w.w * clamp(f * 1.15) + (nxt ? (nxt.x - w.x - w.w) * clamp((f - 0.87) / 0.13) : 0) + 0.014;
    cx = p.x0 + mix(cx, rows[(r + 1) % N][0].x, io(wrap));
    // On the way in the caret rides the head of the line, and gets off at its place in the row.
    const head = this.track[Math.floor(this.rungs) - this.before].p;
    const riding = head[1] === this.track[0].p[1] && head[0] > cx;
    put(this.bSlab, B.caret, S, riding ? head[0] : cx, p.row, riding ? Math.max(floor, head[2] * thick) : floor + 0.03 * Math.sin(Math.PI * wrap), 1, 1, mix(0.3, 1, thick));
    this.pen = { row: r % N, word: j, down: f > 0 };
    for (let i = 0; i < N; i++) {
      const k = mod(r - i, N);
      const y = p.row + (k + shift) * ROW;
      // Rows that have run up under the title bar must not come through it, nor out beyond it.
      const on = y > p.code.y1 + BAR ? 0 : 1;
      const up = Math.min(this.risen(y), y > p.code.y1 - BAR ? 1.5 : 9);
      put(this.bCode, i, S, p.x0, y, floor, on, on, on * up);
      if (!k) put(this.bCode, N, S, p.x0 + w.x, y, floor, Math.max(clamp(f * 1.15), 1e-3), 1, up);
    }
  }

  /** The pages step forward; the first one comes out, unfolds, and later flies home over the others to the far end of the file. */
  private browse(t: number, n: number, s: number, S: M4, D: M4, tilt: V3, here: number) {
    const { fold, bWeb, stand } = this;
    const N = PAGES.length;
    // When we leave, the page folds up first and then goes home.
    const live = here * (1 - ss(0.04, 0.24, this.leave));
    const inside = m4.rigidInv(S);
    this.loose = [];
    for (let k = 0; k < N; k++) {
      const i = mod(n + k, N);
      let C: M4;
      let far: number;
      let e = 0;
      let on = 1;
      if (k) {
        // On the way in they come along the line, one behind the other, and dive into the slot.
        const w = clamp((this.arrive - 0.54 - 0.028 * (k - 1)) / 0.2);
        on = w > 0 ? 1 : 0;
        if (w < 1) {
          e = on * (1 - io((w - 0.42) / 0.36));
          far = mix(-0.5, k, io((w - 0.6) / 0.4));
          const x = clamp(w / 0.78) * (this.sweep.length - 1);
          const at = v3.mix(this.sweep[Math.floor(x)], this.sweep[Math.ceil(x)], x % 1);
          const out: V3 = [mix(-0.9, 0.35, w), 0.35 * Math.sin(Math.PI * w), mix(0.55, -0.5, w)];
          C = stance(mix(tilt[0], out[0], e), mix(tilt[1], out[1], e), mix(tilt[2], out[2], e), this.through(S, D, e, at, far, k));
        } else {
          const step = (s - 0.55 - k * 0.085) / 0.9;
          far = k - io(step) * live;
          // It hangs by its top edge, and swings as it goes.
          const swing = (0.22 * Math.sin(TAU * clamp(step)) + 0.05 * knock((step - 1) * 0.9)) * live;
          // While it waits it gets untidy, until the page that goes home passes over it: then it snaps straight.
          const passed = s - fold - DIVE - DOWN * oi((k - 0.5) / (N - 0.5)) + 0.15;
          const mess = io((s - 1 - 0.1 * k) / 2.2) * (1 - back(passed / 0.28, 2.2)) * live;
          const askew = (i % 2 ? 1 : -1) * mix(0.08, 0.2, dice(n * N + i));
          C = m4.all(D, m4.T(...this.place(far)), m4.T(0.06 * mess * (dice(i - n) - 0.5), PH / 2, 0), m4.Z(askew * mess), m4.X(swing), m4.T(0, -PH / 2, 0));
        }
      } else {
        if (i !== this.out) this.act(this.out, 0);
        this.out = i;
        e = io(s / 1.05) * (1 - io((s - fold - HOME) / 0.85)) * live;
        const home = s > fold;
        far = home ? mix(-0.5, N - 1, io((s - fold - DIVE + 0.15) / DOWN)) * live : 0;
        // Over the slab it sways along with it. Beside it, less: there it lines up with the words.
        const out = v3.mix(stand.at, m4.pt(m4.mul(D, REST_INV), stand.at), stand.left ? 0.3 : 1);
        const P = this.through(S, D, e, out, far, home ? N - 1 : 0, live);
        P[1] += 0.012 * Math.sin(t * 1.7) * e;
        const [yaw, pitch, roll] = stand.pose;
        C = stance(mix(tilt[0], yaw, e) + 0.3 * Math.sin(Math.PI * e), mix(tilt[1], pitch, e), mix(tilt[2], roll + 0.01 * Math.sin(t * 1.1), e), P);
        this.act(i, Math.max(0, s - OPEN - 0.3) * live);
        this.unfold(t, s, C, here * (1 - ss(0, 0.13, this.leave)));
      }
      // Farther pages are printed darker: their paper turns away from the light, though the sheet does not.
      const f = clamp(far * 0.08, 0, 0.62) * (1 - e) * this.made;
      const z = v3.norm(v3.mix([C[8], C[9], C[10]], [0.75, -0.55, 0.36], f));
      C[8] = z[0];
      C[9] = z[1];
      C[10] = z[2];
      put(bWeb, i, C, 0, 0, 0, on, on, 1);
      if (e > 0 && m4.pt(inside, [C[12], C[13], C[14]])[2] > -0.3) this.loose.push(i);
    }
  }

  /** Between a point outside (e = 1) and place `far` in the file (e = 0), by way of the slot. A page bound for place `to` passes over those that wait before it, `high` or less so. */
  private through(S: M4, D: M4, e: number, outside: V3, far: number, to: number, high = 1): V3 {
    const { slot } = this.p;
    const x = (slot.x0 + slot.x1) / 2;
    const y = (slot.y0 + slot.y1) / 2;
    const lift = to ? (0.62 * (1 - ss(to - 1.4, to, far)) - 0.17 * (1 - ss(-0.5, 0.2, far))) * high : 0;
    const a = m4.pt(D, this.place(far, lift));
    const b = m4.pt(S, [x, y, -0.16]);
    const c = m4.pt(S, [x, y, 0.3]);
    const q = 1 - e;
    return [0, 1, 2].map((i) => q * q * q * a[i] + 3 * q * q * e * b[i] + 3 * q * e * e * c[i] + e * e * e * outside[i]) as V3;
  }

  /** The wings swing out from behind the page C. Each strip does what the one before it did a moment ago, so they curl open and settle. */
  private unfold(t: number, s: number, C: M4, flat: number) {
    const { fold, stand } = this;
    [-1, 1].forEach((d, w) => {
      let at: V3 = [(d * PW) / 2, 0, -GAP];
      for (let j = 0; j < STRIPS; j++) {
        const u = s - w * 0.2 - j * 0.075;
        // It must be all but folded before the page goes home, or it cuts into the slab.
        const a = (u > OPEN ? back((u - OPEN) / 0.8, 1.9) : 0) * (1 - io((u - fold) / 0.5)) * flat;
        const A = m4.Y(d * mix(Math.PI, stand.angle + 0.05 * Math.sin(t * 1.9 - j * 0.9 + w), a));
        const on = a > 0.004 && (w || stand.left) ? 1 : 0;
        put(this.bWeb, PAGES.length + w * STRIPS + j, m4.all(C, m4.T(...at), A, m4.T(0, 0, GAP)), 0, 0, 0, on, on, 1);
        at = v3.add(at, m4.dir(A, [d * SW, 0, 0]));
      }
    });
  }

  /** Move the shapes that act on page i from where they were drawn to where they are s seconds after it opened. */
  private act(i: number, s: number) {
    const { cast, drawn, now, m } = this.web;
    const { gl } = this.g;
    for (const q of cast[i].parts) {
      const [dx, dy, sx, sy] = q.go(s);
      for (let k = q.from * 10; k < (q.from + q.n) * 10; k += 10) {
        now[k] = q.at[0] + (drawn[k] - q.at[0]) * sx + dx;
        now[k + 1] = q.at[1] + (drawn[k + 1] - q.at[1]) * sy + dy;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, m.b);
    for (const [first, n] of cast[i].runs) gl.bufferSubData(gl.ARRAY_BUFFER, first * 40, now, first * 10, n * 10);
  }

  portal(): Portal {
    const [x, y] = this.p.keys[0];
    const M = m4.all(this.S, m4.T(x, y, 0.006), m4.S(this.hole));
    return { p: [M[12], M[13], M[14]], r: this.hole, M };
  }

  draw(v: View) {
    const { g, k } = this;
    const { gl } = g;
    const o = { ...this.scene(v), key: LIGHT, mats: this.mats, pitch: g.pitch(3.4), flow: this.flow };
    const slab = { ...o, bones: this.bSlab };
    const { m: plate, cream, ink, caret } = this.slab!;
    const part = ([a, b]: Run) => ({ first: a, count: b - a });
    // An outline of no width is a plain colour: that is all most of the picture is.
    k.halo(plate, { ...slab, ...part(cream) }, 0, CREAM, 0);
    k.halo(plate, { ...slab, ...part(ink) }, 0, INK, 0);
    k.solid(plate, { ...slab, ...part(caret) });
    // The code: up to the word being written, that word, and on from the next row.
    const { m: text, lines, fresh, all } = this.code!;
    const { row, word, down } = this.pen;
    const code = { ...o, bones: this.bCode };
    k.solid(text, { ...code, count: lines[row].words[word][0] });
    if (down) k.solid(text, { ...code, ...part(fresh[row][word]) });
    if (row + 1 < lines.length) k.solid(text, { ...code, ...part([lines[row + 1].from, all]) });
    k.solid(this.lead!, { ...o, bones: this.bLead, count: Math.floor(this.rungs) * SPAN });
    const page = { ...o, bones: this.bWeb };
    const { m, middles, wings } = this.web;
    const N = PAGES.length;
    const outline = (first: number, n: number, w: number) => k.halo(m, { ...page, first: first * BACK, count: n * BACK }, w * g.dpr, INK);
    const print = (run: Run) => k.solid(m, { ...page, ...part(run) });
    for (const i of this.loose) {
      outline(i, 1, 3);
      if (i !== this.out) continue;
      outline(N, 2 * STRIPS, 3);
      print(wings[i]);
    }
    for (const i of this.loose) print(middles[i]);
    // What is behind the slot shows only through it.
    const lid = (from: number, op: number) => {
      gl.colorMask(false, false, false, false);
      gl.depthMask(false);
      gl.stencilFunc(gl.EQUAL, from, 255);
      gl.stencilOp(gl.KEEP, gl.KEEP, op);
      k.halo(this.lid!, slab, 0, INK);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
    };
    lid(v.lvl, gl.INCR);
    gl.stencilFunc(gl.EQUAL, v.lvl + 1, 255);
    k.solid(this.shaft!, { ...o, bones: this.bShaft });
    outline(0, N, 2);
    print([middles[0][0], middles[N - 1][1]]);
    gl.depthFunc(gl.ALWAYS);
    lid(v.lvl + 1, gl.DECR);
    gl.depthFunc(gl.LEQUAL);
    gl.stencilFunc(gl.EQUAL, v.lvl, 255);
  }
}
