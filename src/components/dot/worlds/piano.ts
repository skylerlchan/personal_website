import { CREAM, ENG, floor, INK, MAT, ORANGE, type Kit, type Material, type Packed, type Shadow } from "../engrave";
import { Geo, triangulate } from "../geo";
import type { Gfx, Mesh, Prog } from "../gl";
import { clamp, m4, mix, relax, spline, ss, TAU, v3, type M4, type V2, type V3 } from "../math";
import { RIM, World, type Env, type Knot, type Laid, type Portal, type View } from "../world";
import { wind } from "./wind";

// Piano space, in metres: x toward the treble, y up, z toward the player. The white keys end at z = 0.

/** Half width of the case, its lower and upper edge, how thick its wall is, and how wide the lit line on its outer edge. */
const HALF = 0.77;
const LOW = 0.655;
const RIM_Y = 1;
const WALL = 0.06;
const TRIM = 0.022;
/** Where the case proper begins behind the keys; in front of it are the two arms. */
const FRONT = 0.27;
/** The floor: a little higher than life, so the body looks its weight. */
const FLOOR = 0.12;
/** Top of the white keys, how much of them shows in front of the line, and the width of one. */
const KEY_Y = 0.745;
const KEY_L = 0.153;
const PITCH = 0.0235;
/** How far the lid stands open, in radians. */
const OPEN = 0.74;
/** Where it turns about while we come in, and how steeply we look down on it there: enough to see the black keys and the strings. */
const HEART: V3 = [0, 0.85, -0.9];
const LOOK = 0.38;
/** Toward the lamp, as we see it: high on the left, a little behind us. */
const LIGHT = v3.norm([-0.42, 0.72, 0.62]);

/**
 * Notes on the ribbon: the right hand's part of one bar, beat by beat. The
 * last beat has two quavers instead of four semiquavers: it stands where the
 * ribbon curls, and more would run together there.
 */
const BEATS = [4, 4, 4, 2];
const NOTES = BEATS.flatMap((of, beat) => Array.from({ length: of }, (_, j) => ({ beat, j, of, tick: beat * 4 + (j * 4) / of })));
const SLOTS = NOTES.length;
/** Bones. The great last note has two: the head, which turns, and the stem. */
const B = { body: 0, lid: 1, stick: 2, pedal: 3, coin: 4, stem: 5, heads: 6 };
const BONES = B.heads + SLOTS;
/** Parts from here on belong to a key: they move with its touch, not with a bone. */
const KEYS = 64;
const M = { lacquer: 0, lid: 1, edge: 2, ink: 3, plate: 4, white: 5, black: 6, string: 7, brass: 8, ribbon: 9, shade: 10, wood: 11 };

// ---- The score.

/**
 * What it plays, as MIDI numbers: eight bars in C, the right hand over eight
 * quavers, with two long notes on top. Written for this page. The right hand,
 * which is what stands on the ribbon, keeps to the white keys, so its staff
 * needs no accidentals; the colour is in the left. The two notes of the last
 * beat stay high, on the outside of the curl, where there is room for them.
 */
const SCORE: { r: number[]; l: number[]; top: [number, number] }[] = [
  { r: [64, 67, 71, 74, 76, 74, 71, 67, 71, 74, 76, 79, 76, 74], l: [36, 43, 48, 52, 55, 52, 48, 43], top: [83, 86] },
  { r: [64, 67, 69, 72, 74, 72, 69, 67, 69, 72, 74, 76, 74, 72], l: [33, 40, 45, 48, 52, 48, 45, 40], top: [88, 84] },
  { r: [65, 67, 72, 67, 72, 77, 79, 77, 72, 67, 72, 77, 79, 77], l: [37, 44, 49, 53, 56, 53, 49, 44], top: [84, 89] },
  { r: [65, 69, 72, 74, 77, 74, 72, 69, 71, 74, 77, 79, 77, 74], l: [31, 38, 43, 50, 53, 50, 43, 38], top: [86, 81] },
  { r: [62, 67, 71, 74, 76, 74, 71, 67, 71, 74, 76, 79, 76, 74], l: [40, 47, 52, 55, 59, 55, 52, 47], top: [83, 91] },
  { r: [65, 67, 72, 74, 77, 74, 72, 67, 72, 74, 77, 79, 77, 74], l: [34, 41, 46, 50, 56, 50, 46, 41], top: [86, 84] },
  { r: [67, 72, 74, 72, 79, 77, 74, 72, 74, 77, 79, 77, 77, 74], l: [32, 39, 44, 48, 51, 48, 44, 39], top: [84, 91] },
  { r: [62, 65, 67, 71, 74, 77, 79, 77, 74, 71, 69, 67, 74, 77], l: [31, 38, 43, 47, 50, 47, 43, 38], top: [86, 83] },
];
/** Seconds per semiquaver: 72 crotchets a minute. */
const TICK = 60 / 72 / 4;
const TICKS = SCORE.length * 16;
/** Every fourth bar ends in a glissando of so many ticks: a hand sweeps up all the white keys into the next downbeat. */
const PHRASE = 64;
const SWEEP = 5;
/** Whoever comes in hears the music from here, a moment before such a sweep: the first thing to see after landing is the keys going down like dominoes. */
const PICKUP = TICKS - SWEEP - 3;
/** Every stroke by the tick it falls on: which key, how many ticks it is held, how hard. */
const STROKES = Array.from({ length: TICKS }, (_, n) => {
  const bar = SCORE[n >> 4];
  const q = n & 15;
  const k = NOTES.findIndex((v) => v.tick === q);
  const o = k < 0 ? [] : [{ key: bar.r[k] - 21, hold: NOTES[k].of === 4 ? 1.15 : 2.1, force: q % 4 ? 0.82 : 1 }];
  if (q % 2 === 0) o.push({ key: bar.l[q >> 1] - 21, hold: q % 8 ? 2.6 : 5.5, force: 0.95 });
  if (q % 8 === 0) o.push({ key: bar.top[q >> 3] - 21, hold: 7.2, force: 1 });
  return o;
});

/** White keys below key i. For a white key this is also its step on the staff. */
const degree = (i: number) => Math.floor((i + 9) / 12) * 7 + [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6][(i + 9) % 12] - 5;
/** Which of the 88 keys are black, and the middle of each. */
const KEY = Array.from({ length: 88 }, (_, i) => {
  const pc = (i + 9) % 12;
  const black = [1, 3, 6, 8, 10].includes(pc);
  // Black keys do not sit exactly over the gap: the outer ones of each group lean out.
  const lean = black ? { 1: -0.12, 3: 0.12, 6: -0.14, 8: 0, 10: 0.14 }[pc as 1 | 3 | 6 | 8 | 10] : 0.5;
  return { black, x: (degree(i) - 26 + lean) * PITCH };
});

/** The next white key on one side of a white key, or itself at either end. */
const beside = (i: number, s: number) => {
  const j = KEY[i + s]?.black ? i + 2 * s : i + s;
  return KEY[j] ? j : i;
};

/** Stems of the first beat go up, the others down, so everything stays on the ribbon. */
const UP = (k: number) => (NOTES[k].beat ? -1 : 1);
/** Bar by bar, how high every head and the far end of its stem stand above the middle line (B4), in gaps between lines. */
const STAFF = SCORE.map(({ r }) => {
  const y = r.map((m) => (degree(m - 21) - degree(71 - 21)) / 2);
  const top = NOTES.map(({ j, of }, k) => {
    // The beam follows its heads at half their slope and keeps clear of the nearest one.
    const own = y.slice(k - j, k - j + of);
    const slope = ((own[of - 1] - own[0]) / (of - 1)) * 0.55;
    const mid = (of - 1) / 2;
    const near = Math.max(...own.map((v, i) => UP(k) * (v - slope * (i - mid))));
    return clamp(UP(k) * (near + 2.4) + slope * (j - mid), -3.25, 3.25);
  });
  return { y, top };
});

// ---- Modelling.

/** Numbers per vertex in the kit's layout: position, normal, h, a, part, material. */
const VERTS = 10;

/** One place along a sweep: where the profile sits and which way its two axes point. */
type Rail = { o: V3; a: V3; b: V3 };

/**
 * Carry a profile along rails, like a moulding. The engraved lines follow the
 * rails. Corners of the profile sharper than about 35 degrees stay sharp.
 * One material, or one per edge of the profile.
 */
function sweep(g: Geo, prof: V2[], rails: Rail[], part: number, mats: number | number[], closed = true) {
  const N = prof.length;
  const E = closed ? N : N - 1;
  const at = (i: number) => prof[(i + N) % N];
  const edge = (i: number): [number, number, number] => {
    const [p, q] = [at(i), at(i + 1)];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[1] - p[1]) / l, -(q[0] - p[0]) / l, l];
  };
  let h = prof[0][1];
  for (let i = 0; i < E; i++) {
    const n = edge(i);
    const join = (k: number): V2 => {
      const m = edge(k);
      if ((!closed && (k < 0 || k >= E)) || m[0] * n[0] + m[1] * n[1] < 0.82) return [n[0], n[1]];
      const l = Math.hypot(m[0] + n[0], m[1] + n[1]);
      return [(m[0] + n[0]) / l, (m[1] + n[1]) / l];
    };
    const ends = [
      [at(i), join(i - 1), h],
      [at(i + 1), join(i + 1), h + n[2]],
    ] as const;
    const base = g.n;
    rails.forEach((r, k) => {
      for (const [c, m, hh] of ends) {
        const p = v3.add(r.o, v3.add(v3.mul(r.a, c[0]), v3.mul(r.b, c[1])));
        const q = v3.norm(v3.add(v3.mul(v3.norm(r.a), m[0]), v3.mul(r.b, m[1])));
        g.v.push(...p, ...q, hh, k / (rails.length - 1), part, typeof mats === "number" ? mats : mats[i]);
        g.n++;
      }
    });
    for (let q = base; q < g.n - 2; q += 2) g.i.push(q, q + 1, q + 2, q + 2, q + 1, q + 3);
    h += n[2];
  }
}

/** A flat face from an outline cut into triangles, its lines running where `dir` is constant. */
function face(g: Geo, { pts, tri }: ReturnType<typeof triangulate>, at: (p: V2) => V3, n: V3, part: number, mat: number, dir: V2) {
  for (const k of tri) g.i.push(g.n + k);
  for (const p of pts) g.v.push(...at(p), ...n, p[0] * dir[0] + p[1] * dir[1], 0, part, mat);
  g.n += pts.length;
}

/** A profile given as z, y, from x0 to x1, with its two ends closed. */
function bar(g: Geo, prof: V2[], x0: number, x1: number, part: number, mats: number | number[], cap = typeof mats === "number" ? mats : mats[0]) {
  sweep(
    g,
    prof,
    [x0, x1].map((x) => ({ o: [x, 0, 0], a: [0, 0, 1], b: [0, 1, 0] })),
    part,
    mats,
  );
  const end = triangulate([prof]);
  for (const [x, s] of [
    [x0, -1],
    [x1, 1],
  ])
    face(g, end, (p) => [x, p[1], p[0]], [s, 0, 0], part, cap, [0, 1]);
}

/** A square post with rounded corners: [y, half width] from the top down; a third number marks a hard edge. */
function post(g: Geo, x: number, z: number, sec: (readonly [number, number, number?])[], part: number, mat: number, sq = 5, nv = 28) {
  const pw = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / sq);
  g.loft(
    sec.map(([y, r]) =>
      Array.from({ length: nv }, (_, j): V3 => {
        const a = (TAU * (j + 0.5)) / nv;
        return [x + r * pw(Math.cos(a)), y, z + r * pw(Math.sin(a))];
      }),
    ),
    part,
    mat,
    sec.map((s, i) => (s[2] ? i : 0)).filter((i) => i > 0 && i < sec.length - 1),
  );
}

/** The curve that makes a grand: x of the treble side against the distance behind the keys, ending on the flat of the tail. */
const BENT: V2[] = [
  [0.77, 0.6],
  [0.77, 0.8],
  [0.762, 0.96],
  [0.725, 1.11],
  [0.64, 1.26],
  [0.51, 1.41],
  [0.37, 1.56],
  [0.255, 1.73],
  [0.18, 1.91],
  [0.13, 2.08],
  [0.07, 2.23],
  [-0.03, 2.35],
  [-0.17, 2.41],
  [-0.3, 2.42],
];
const TAIL = 2.42;

/** Outward direction at corner i of a closed outline, long enough to keep the sides parallel when it is moved out. */
function miter(o: V2[], i: number): V2 {
  const N = o.length;
  const n = (k: number): V2 => {
    const [p, q] = [o[(k + N) % N], o[(k + 1) % N]];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
  };
  const [a, b] = [n(i - 1), n(i)];
  const k = 1 + a[0] * b[0] + a[1] * b[1];
  return [(a[0] + b[0]) / k, (a[1] + b[1]) / k];
}

/**
 * The case from above, as x and z, from the front left corner round the tail
 * to the front right. `front` is how far behind the keys it starts, `grow`
 * moves every side out. Corners get close neighbours, so smooth shading stops there.
 */
function plan(front: number, grow = 0): V2[] {
  const e = 0.004;
  const r = 0.12;
  const o: V2[] = [
    [-HALF, -front],
    [-HALF, -front - e],
  ];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * (Math.PI / 2);
    o.push([-HALF + r - r * Math.cos(a), -TAIL + r - r * Math.sin(a)]);
  }
  for (const [x, d] of spline(BENT, 5).reverse()) if (d > front + e) o.push([x, -d]);
  o.push([HALF, -front - e], [HALF, -front], [HALF - e, -front], [-HALF + e, -front]);
  return o.map((p, i) => {
    const m = miter(o, i);
    return [p[0] + m[0] * grow, p[1] + m[1] * grow];
  });
}
/** The top edge of the arms as z, y: from the front of the key bed up to the level of the case. */
const ARM = spline<V2>([[0.054, 0.75], [0.05, 0.79], [0.03, 0.822], [-0.01, 0.845], [-0.06, 0.862], [-0.11, 0.887], [-0.155, 0.924], [-0.195, 0.962], [-0.235, 0.989], [-0.272, RIM_Y]], 4);

/** Rails for the whole case in one piece: up the bass arm, round the body, down the treble arm. The walls get lower where the arms do. */
function shell(): Rail[] {
  const arm = (s: number) =>
    ARM.map(([z, y]): Rail => {
      const k = (y - LOW) / (RIM_Y - LOW);
      return { o: [s * HALF, LOW * (1 - k), z], a: [s, 0, 0], b: [0, k, 0] };
    });
  return [...arm(-1), ...around(plan(FRONT)).slice(1, -5), ...arm(1).reverse()];
}
/** Rails round a closed outline: the profile's first axis points out of it, the second up. */
const around = (o: V2[]): Rail[] =>
  [...o, o[0]].map((p, i) => {
    const m = miter(o, i % o.length);
    return { o: [p[0], 0, p[1]], a: [m[0], 0, m[1]], b: [0, 1, 0] };
  });

/** The far ends of the strings follow the bentside, a hand's breadth inside it. */
const BRIDGE = spline(
  BENT.map((p): V2 => [p[0] - 0.15, p[1] - 0.02]),
  6,
);
/** Where string i begins at the front and ends at the far bridge, as x and z. The lowest 26 cross over the others. */
function string(i: number): [V2, V2] {
  if (i < 26) {
    const u = i / 25;
    return [
      [mix(-0.63, -0.2, u), -0.5],
      [mix(-0.34, 0.06, u), mix(-2.24, -1.82, u)],
    ];
  }
  const E = BRIDGE;
  const u = (87 - i) / 61;
  const s = mix(0.02, 0.93, u ** 0.92) * (E.length - 1);
  const k = Math.min(E.length - 2, Math.floor(s));
  return [
    [mix(0.64, -0.12, u), -0.5],
    [mix(mix(E[k][0], E[k + 1][0], s - k), -0.56, ss(0.75, 1, u)), -Math.max(mix(E[k][1], E[k + 1][1], s - k), 0.68)],
  ];
}

/** Everything that stands still or moves with a bone. The first `solid` indices only need the side that faces us. */
function* body(g: Gfx) {
  const o = new Geo();
  const sideways = m4.Y(Math.PI / 2);

  // The case: outer wall, a lit line along its edge, inner wall, sounding board.
  sweep(o, [[0, LOW], [0, RIM_Y - 0.006], [-0.006, RIM_Y], [-TRIM, RIM_Y], [-WALL, RIM_Y], [-WALL, LOW]], shell(), B.body, [M.lacquer, M.edge, M.edge, M.lacquer, M.ink], false);
  yield;
  face(o, triangulate([plan(0.42, -WALL + 0.004)]), (p) => [p[0], 0.845, p[1]], [0, 1, 0], B.body, M.ink, [1, 0]);

  yield;

  // The iron frame: a flange that follows the case, pierced by round holes, and struts between the choirs of strings.
  const flange = o.v.length;
  sweep(o, [[-0.185, 0.862], [-0.185, 0.882], [-0.066, 0.888], [-0.066, 0.87]], around(plan(0.42)), B.body, M.plate, false);
  // Its profile runs the other way round: turn it to face up.
  for (let k = flange; k < o.v.length; k += VERTS) for (let c = 3; c < 6; c++) o.v[k + c] *= -1;
  const side = spline(BENT, 8);
  let run = 0;
  for (let i = 1; i < side.length - 1; i++) {
    const t: V2 = [side[i + 1][0] - side[i - 1][0], side[i + 1][1] - side[i - 1][1]];
    const l = Math.hypot(...t);
    run += l / 2;
    if (run < 0.1 || side[i][1] < 0.76) continue;
    run = 0;
    const [x, z] = [side[i][0] - (t[1] / l) * 0.132, -side[i][1] - (t[0] / l) * 0.132];
    o.lathe([[0.8895, 0.026], [0.8895, 0]], m4.all(m4.T(x, 0, z), m4.X(-Math.PI / 2)), B.body, M.ink, 20);
  }
  yield;
  for (const i of [28, 42, 56, 70]) {
    const [a, b] = string(i);
    const d = v3.norm([b[0] - a[0], 0, b[1] - a[1]]);
    const rail = (p: V2, y: number): Rail => ({ o: [p[0], y, p[1]], a: [-d[2], 0, d[0]], b: [0, 1, 0] });
    sweep(o, [[-0.013, 0], [0.013, 0], [0.013, 0.05], [-0.013, 0.05]], [rail(a, 0.89), rail([b[0] + d[0] * 0.1, b[1] + d[2] * 0.1], 0.885)], B.body, [M.ink, M.ink, M.plate, M.ink]);
  }

  // A dark bed under the bass strings, so that where they cross the others one fan lies clearly over the other.
  const [b0, b1] = [string(0), string(25)];
  face(o, triangulate([[b0[0], b0[1], b1[1], b1[0]].map((p, i): V2 => [p[0] + (i < 2 ? -0.012 : 0.012), p[1]])]), (p) => [p[0], 0.916, p[1]], [0, 1, 0], B.body, M.ink, [1, 0]);

  yield;

  // Key bed, slip, blocks and arms. What lies between the arms reaches into them: light would fall through a gap.
  const END = HALF - WALL + 0.002;
  bar(o, [[-0.3, 0.6], [0.036, 0.6], [0.05, 0.612], [0.05, 0.655], [0.042, 0.665], [-0.3, 0.665]], -HALF, HALF, B.body, M.lacquer);
  bar(o, [[0.006, 0.66], [0.036, 0.66], [0.036, 0.703], [0.03, 0.71], [0.012, 0.71], [0.006, 0.703]], -0.7, 0.7, B.body, [M.lacquer, M.lacquer, M.edge, M.edge, M.edge, M.lacquer]);
  for (const s of [-1, 1]) {
    const from = (a: number, b: number): [number, number] => (s < 0 ? [-b, -a] : [a, b]);
    bar(o, [[-0.19, 0.66], [0.034, 0.66], [0.034, 0.742], [0.026, 0.756], [-0.19, 0.77]], ...from(0.612, END), B.body, M.lacquer);
    // The arm's blunt end, with the lit line running down it.
    for (const [a, b, mat] of [[HALF - WALL, HALF - TRIM, M.lacquer], [HALF - TRIM, HALF, M.edge]]) o.sheet([s > 0 ? a : -b, LOW - 0.045, ARM[0][0]], [b - a, 0, 0], [0, ARM[0][1] - LOW + 0.045, 0], B.body, mat);
  }

  yield;

  // Fallboard, dark right above the keys and rolled over at the top into the shelf the music stands on; music desk; its ledge.
  const board: V2[] = [[-0.44, 0.9], [-0.3, 0.7], [-0.166, 0.7], [-0.173, 0.775], [-0.21, 0.955], [-0.217, 0.976], [-0.228, 0.988], [-0.246, 0.996], [-0.44, 0.996]];
  bar(o, board, -END, 0.65, B.body, board.map((_, i) => (i === 2 ? M.ink : i === 5 ? M.edge : M.lacquer)));
  bar(o, board, 0.65, END, B.body, M.lacquer, M.ink);
  const desk: V2[] = [[-0.37, 0], [0.37, 0], [0.37, 0.2]];
  for (let i = 0; i <= 12; i++) desk.push([mix(0.335, -0.335, i / 12), 0.245 + 0.045 * Math.sin((Math.PI * i) / 12)]);
  desk.push([-0.37, 0.2]);
  const lean = m4.all(m4.T(0, RIM_Y + 0.012, -0.345), m4.X(-0.36));
  o.extrude([desk], 0.016, B.body, M.lacquer, { M: lean, side: M.edge });
  // A lit edge all round: without it the desk is lost against the lid, which mirrors the same lamps.
  const inner = desk.map((p, i): V2 => {
    const m = miter(desk, i);
    return [p[0] - m[0] * 0.011, p[1] - m[1] * 0.011];
  });
  o.extrude([desk, inner], 0.001, B.body, M.edge, { M: m4.mul(lean, m4.T(0, 0, 0.0015)) });
  bar(o, [[-0.36, 0.996], [-0.285, 0.996], [-0.285, 1.02], [-0.293, 1.026], [-0.36, 1.026]], -0.38, 0.38, B.body, [M.lacquer, M.lacquer, M.edge, M.lacquer, M.lacquer]);

  yield;

  // The lid, with its front leaf folded back on top.
  const [y0, y1] = [RIM_Y + 0.01, RIM_Y + 0.036];
  sweep(o, [[-0.006, y0], [0, y0 + 0.005], [0, y1 - 0.005], [-0.006, y1]], around(plan(0.44, 0.014)), B.lid, M.edge, false);
  const top = triangulate([plan(0.44, 0.008)]);
  for (const [y, s] of [[y0, -1], [y1, 1]]) face(o, top, (p) => [p[0], y, p[1]], [0, s, 0], B.lid, M.lid, [1, 0]);
  bar(o, [[-0.7, y1 + 0.002], [-0.436, y1 + 0.002], [-0.43, y1 + 0.008], [-0.43, y1 + 0.022], [-0.436, y1 + 0.028], [-0.7, y1 + 0.028]], -HALF - 0.014, HALF + 0.014, B.lid, [M.lacquer, M.edge, M.edge, M.edge, M.lacquer, M.edge], M.edge);
  // Its stick, one unit long from the origin up, with one lit side.
  const upright = (y: number): Rail => ({ o: [0, y, 0], a: [1, 0, 0], b: [0, 0, 1] });
  sweep(o, [[-0.014, -0.012], [0.014, -0.012], [0.014, 0.012], [-0.004, 0.012], [-0.014, 0.004]], [upright(0), upright(1)], B.stick, [M.ink, M.ink, M.ink, M.edge, M.edge]);

  yield;

  // Legs.
  const legs: V2[] = [[-0.6, -0.2], [0.6, -0.2], [-0.4, -2.0]];
  for (const [x, z] of legs) {
    post(o, x, z, [[0.66, 0], [0.66, 0.088, 1], [0.49, 0.088, 1], [0.478, 0.08, 1], [0.462, 0.066, 1], [0.36, 0.057], [FLOOR + 0.15, 0.05, 1], [FLOOR + 0.142, 0.058, 1], [FLOOR + 0.122, 0.058, 1], [FLOOR + 0.114, 0.05, 1], [FLOOR + 0.1, 0.03], [FLOOR + 0.05, 0.026]], B.body, M.ink);
  }
  yield;
  // Pedal lyre. The right pedal is played.
  for (const s of [-1, 1]) {
    post(o, s * 0.075, -0.2, [[0.62, 0.026], [0.45, 0.02], [FLOOR + 0.18, 0.024]], B.body, M.ink, 3, 16);
    o.tube([[s * 0.07, FLOOR + 0.17, -0.25], [s * 0.1, 0.62, -0.62]], () => 0.009, B.body, M.ink, 10);
  }
  o.box(0.3, 0.075, 0.13, B.body, M.lacquer, { r: 0.02, bevel: 0.008, M: m4.T(0, FLOOR + 0.11, -0.19) });
  // Each pedal is bright on top and ink below: too small for engraving.
  const pedal = (part: number, at: V3) => {
    for (const [mat, down] of [[M.string, 0], [M.ink, 0.009]])
      o.sq([0.024, 0.008, 0.075], 6, 3, part, mat, ([x, y, z]) => v3.add(at, [x * (0.62 + 0.38 * ss(-0.05, 0.06, z)), y - down, z]), 10, 16);
  };
  for (const x of [-0.075, 0]) pedal(B.body, [x, FLOOR + 0.13, -0.09]);
  pedal(B.pedal, [0, 0, 0]);
  // Brass casters. We see into their hubs, so they are the one part that is drawn from both sides.
  const solid = o.i.length;
  for (const [x, z] of legs) for (const s of [-1, 1]) o.drum(0.046, 0.011, 0.004, m4.all(m4.T(x + s * 0.021, FLOOR + 0.046, z + 0.012), sideways), B.body, M.brass, 28, 0.012);
  yield;
  wind(o);
  yield;
  return Object.assign(o.mesh(g), { solid });
}

/** The 88 keys, their dampers and strings. A vertex's part is KEYS plus the key it belongs to. */
function* action(g: Gfx) {
  const o = new Geo();
  const quad = (p: V3[], n: V3, h: number[], part: number, mat: number, a = 0) => {
    o.i.push(o.n, o.n + 1, o.n + 2, o.n, o.n + 2, o.n + 3);
    p.forEach((q, i) => o.v.push(...q, ...n, h[i], a, part, mat));
    o.n += 4;
  };
  /** A block whose top may be smaller than its foot, each as [half width, front, back, y]. No back, no bottom. `next` is what its left and right side carry. */
  const block = (x: number, lo: number[], hi: number[], part: number, mat: number, side = mat, next = [0, 0]) => {
    const P = (s: number, e: number, [w, f, b, y]: number[]): V3 => [x + s * w, y, e ? b : f];
    const front = v3.norm([0, lo[1] - hi[1], hi[3] - lo[3]]);
    quad([P(-1, 0, hi), P(1, 0, hi), P(1, 1, hi), P(-1, 1, hi)], [0, 1, 0], [hi[1], hi[1], hi[2], hi[2]], part, mat);
    quad([P(-1, 0, lo), P(1, 0, lo), P(1, 0, hi), P(-1, 0, hi)], front, [lo[3], lo[3], hi[3], hi[3]], part, mat);
    for (const s of [-1, 1]) quad([P(s, 0, lo), P(s, 1, lo), P(s, 1, hi), P(s, 0, hi)], [s, 0, 0], [lo[3], lo[3], hi[3], hi[3]], part, side, next[(s + 1) / 2]);
  };
  const one = ({ black, x }: (typeof KEY)[number], i: number) => {
    const part = KEYS + i;
    if (black) block(x, [0.0072, -0.062, -0.19, KEY_Y - 0.01], [0.0052, -0.071, -0.19, KEY_Y + 0.017], part, M.black);
    // Its sides know the white key next to them, and are bare wood where that one has gone down.
    else block(x, [PITCH / 2 - 0.0016, 0, -KEY_L, KEY_Y - 0.045], [PITCH / 2 - 0.0016, 0, -KEY_L, KEY_Y], part, M.white, M.wood, [-1, 1].map((s) => beside(i, s)));
    // One string for two keys: more would run together on a phone. It is a flat strip as wide as the shader makes it, but never more than a part of the room it has.
    // Its normal carries its direction, h the side and that room, a the place along it.
    const [a, b] = string(i);
    const y = i < 26 ? 0.925 : 0.905;
    if (i % 2 === 0) {
      const d = v3.norm([b[0] - a[0], 0, b[1] - a[1]]);
      const [c, e] = string(i === 86 || i === 24 ? i - 2 : i + 2);
      const gap = (p: V2, q: V2) => Math.abs((p[0] - q[0]) * d[2] - (p[1] - q[1]) * d[0]);
      const n = 14;
      for (let k = 0; k <= n; k++) {
        if (k < n) o.i.push(o.n + 1, o.n, o.n + 2, o.n + 1, o.n + 2, o.n + 3);
        for (const s of [-1, 1]) o.v.push(mix(a[0], b[0], k / n), y, mix(a[1], b[1], k / n), ...d, s * mix(gap(a, c), gap(b, e), k / n), k / n, part, M.string);
        o.n += 2;
      }
    }
    // The top strings of a piano have no dampers.
    if (i >= 68) return;
    const u = i < 26 ? 0.115 : 0.12 + 0.1 * (i / 68);
    const z = mix(a[1], b[1], u);
    block(mix(a[0], b[0], u), [0.0045, z + 0.028, z - 0.028, y + 0.004], [0.0045, z + 0.024, z - 0.024, y + 0.04], part, M.white, M.black);
  };
  for (const [i, k] of KEY.entries()) {
    if (i % 22 === 21) yield;
    one(k, i);
  }
  yield;
  wind(o);
  yield;
  return o.mesh(g);
}

/** A head is an oval, in gaps between two lines, leaning like printed ones: the cosine and sine of that. */
const HEAD = [0.82, 0.58] as const;
const TILT = [Math.cos(0.4), Math.sin(0.4)];

/** The notes: the heads on the ribbon first (`heads` indices), then the great last one, a coin with a round opening, a stem and a flag. */
function* notes(g: Gfx) {
  const o = new Geo();
  const [c, s] = TILT;
  for (let k = 0; k < SLOTS; k++) o.sq([...HEAD, 0.36], 2, 2, B.heads + k, M.ink, ([x, y, z]) => [x * c - y * s, x * s + y * c, z], 9, 18);
  const heads = o.i.length;
  yield;
  // One unit is the radius of the opening.
  o.lathe([[0, 1, 1], [0.05, 1.01], [0.06, 1.035], [0.05, 1.06], [0.02, 1.07, 1]], m4.id(), B.coin, M.string, 72);
  o.lathe([[0.02, 1.07, 1], [0.04, 1.14], [-0.02, 1.26], [-0.14, 1.31], [-0.3, 1.22], [-0.42, 0.85], [-0.46, 0]], m4.id(), B.coin, M.ink, 72);
  yield;
  const stem = o.n;
  o.box(0.24, 4.35, 0.24, B.stem, M.ink, { r: 0.06, M: m4.T(1.17, 0.15, -0.16) });
  const out = spline<V2>([[1.06, 4.5], [1.2, 3.95], [1.62, 3.42], [2.06, 2.92], [2.3, 2.35], [2.26, 1.75], [2.02, 1.25]], 5);
  const back = spline<V2>([[2.02, 1.25], [2.04, 1.75], [1.94, 2.2], [1.66, 2.56], [1.28, 2.8], [1.06, 2.92]], 5);
  o.extrude([[...out, ...back.slice(1)]], 0.2, B.stem, M.ink, { M: m4.T(0, 0, -0.06) });
  weld(o, stem);
  yield;
  wind(o);
  yield;
  return Object.assign(o.mesh(g), { heads });
}

/** Give vertices that share a place one normal, from vertex `first` on. These parts are plain ink, so only their outline looks at it, and that would come apart at every edge. */
function weld(o: Geo, first: number) {
  const { v } = o;
  const sums = new Map<string, V3>();
  const place = (k: number) => `${v[k].toFixed(4)},${v[k + 1].toFixed(4)},${v[k + 2].toFixed(4)}`;
  const all: V3[] = [];
  for (let k = first * VERTS; k < v.length; k += VERTS) {
    const at = place(k);
    let sum = sums.get(at);
    if (!sum) sums.set(at, (sum = [0, 0, 0]));
    for (let c = 0; c < 3; c++) sum[c] += v[k + 3 + c];
    all.push(sum);
  }
  all.forEach((sum, i) => v3.norm(sum).forEach((x, c) => (v[(first + i) * VERTS + 3 + c] = x)));
}

// ---- Shading.

/** The gap between two staff lines, as a share of the ribbon's half width. */
const GAP = 0.29;

const VERT = `
layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec4 aH;
uniform mat4 uB[${BONES}],uVP;uniform vec4 uK[88];uniform vec3 uEye;uniform float uPx,uW;
out vec3 vP,vN,vH;flat out int vM;
void main(){
 int p=int(aH.z+.5),m=int(aH.w+.5);vec3 q=aP,n=aN;vM=m;vH=vec3(aH.xy,1.);
 if(m==${M.ribbon})vH=vec3(aH.x,aH.y*aH.z,aH.z); // its part is its half width, so lines stay straight where it tapers
 else if(p<${KEYS}){mat4 b=uB[p];q=(b*vec4(q,1.)).xyz;n=mat3(b)*n;}
 else{
  vec4 k=uK[p-${KEYS}]; // turn of the key, lift of the damper, swing of the string
  if(m==${M.string}){vec3 a=vec3(-n.z,0.,n.x),e=uEye-q;q+=a*(k.z*sin(3.14159*aH.y)+sign(aH.x)*min(uW*length(e)/uPx/abs(dot(a,normalize(cross(n,e)))),.2*abs(aH.x)));n=vec3(0.,1.,0.);}
  else if(q.z<-.4)q.y+=k.y; // the dampers stand far behind the keys
  else{if(m==${M.wood})vH.y=uK[int(aH.y+.5)].x-k.x;vec2 o=vec2(${KEY_Y - 0.02},-.3);mat2 r=mat2(cos(k.x),sin(k.x),-sin(k.x),cos(k.x));q.yz=r*(q.yz-o)+o;n.yz=r*n.yz;}
 }
 if(m==${M.shade})q+=.0025*(uEye-q); // shadows are flat, the paper is not: hold them a hair nearer to the eye
 vP=q;vN=n;gl_Position=uVP*vec4(q,1.);
}`;

const FRAG =
  ENG +
  `
in vec3 vP,vN,vH;flat in int vM;out vec4 o;
uniform vec3 uEye,uKey;uniform float uP,uPx,uFlow,uDpr,uFree,uGleam;
uniform vec4 uA[12],uQ[12];uniform vec3 uD[12],uC[12];
// What the lacquer mirrors, by direction: a few long soft lamps, whose images swell and taper along a panel and bend round the curve of the case.
float lamp(float d,float w){return 1.-smoothstep(0.,w,abs(d));}
float room(vec3 r){
 r.y+=uGleam;
 if(vM==${M.lid})return max(.62*lamp(r.y+.55,.1),.5*lamp(r.y+.4,.03))*smoothstep(.15,.07,r.x);
 if(r.z>0.)return .5*lamp(r.x+.62,.13);
 // On the treble side the image is painted on: a true one would slide off to the bend as we come in, and shrink there to a row of stitches.
 return r.y<0.?.85*lamp(vH.x-.955+1.5*uGleam,.12)*lamp(vP.z+.5+.4*(r.x-.3),.6)*smoothstep(.705,.72,vP.x):0.;
}
void main(){
 vec4 A=uA[vM],Q=uQ[vM];
 if(A.y<-1.&&vM>${M.lid}&&vM!=${M.wood}){o=vec4(uC[vM],1.);return;} // plain ink
 vec3 N=normalize(vN),E=uEye-vP;float D=length(E);E/=D;if(dot(N,E)<0.)N=-N;
 float t,g=mix(D/uPx,gr(vH.x),Q.w>.5?.8:.5);
 if(vM<=${M.lid})t=room(reflect(-E,N));
 else if(vM==${M.wood})t=step(.012,vH.y); // ink, until the next key goes down
 else t=mix(A.z,A.w,smoothstep(A.x,A.y,dot(N,uKey)));
 // The line is bare paper until it leaves the piano; from there on it is a sheet with light and shadow on it.
 if(vM==${M.ribbon})t=mix(1.,t,smoothstep(uFree-.3,uFree,vH.x));
 float e=t<=0.?0.:t>=1.?1.:eng(vH.x+(Q.w>.5?uFlow:0.),g,t,uP*Q.y);
 if(vM==${M.ribbon}){
  // Five lines along it and an ink edge on both sides, of a fixed width on screen. Where the staff gets too small to read it thins out.
  float v=vH.y/vH.z,px=1./max(gr(v),1e-6),x=v/${GAP},w=.5*uDpr*smoothstep(1.7,3.6,px*${GAP}/uDpr);
  if(abs(x)<2.5)e*=1.-clamp(w-abs(x-floor(x+.5))*px*${GAP}+.5,0.,1.);
  e*=clamp((1.-abs(v))*px-uDpr+.5,0.,1.);
 }
 o=vec4(mix(uD[vM],uC[vM],e),1.);
}`;

/** One ink, no light on it. */
const plain = (light: Material["light"]): Material => ({ from: -3, full: -2, lo: 1, hi: 1, rim: 0, pitch: 1, cast: 0, flow: false, dark: INK, light });

// ---- The ribbon.

/** Write one vertex of the kit's layout into a buffer. */
function put(o: Float32Array, i: number, p: V3, n: V3, h: number, a: number, part: number, mat: number) {
  const k = i * VERTS;
  o[k] = p[0];
  o[k + 1] = p[1];
  o[k + 2] = p[2];
  o[k + 3] = n[0];
  o[k + 4] = n[1];
  o[k + 5] = n[2];
  o[k + 6] = h;
  o[k + 7] = a;
  o[k + 8] = part;
  o[k + 9] = mat;
}
type Frame = { p: V3; t: V3; u: V3; v: V3; w: number };
/** A point on the curve that leaves the first point toward the second and reaches the last from the third. */
const bezier = ([a, b, c, d]: V3[], t: number) => {
  const r = 1 - t;
  return v3.add(v3.add(v3.mul(a, r * r * r), v3.mul(b, 3 * r * r * t)), v3.add(v3.mul(c, 3 * r * t * t), v3.mul(d, t * t * t)));
};

/** Points across the ribbon's face. With more than two the staff stays smooth in a tight curl. */
const ACROSS = [-1, -0.5, 0, 0.5, 1];
/** Vertices a step: the face, the back, and two thin edges. */
const RING = ACROSS.length + 6;

/**
 * The line as a strip that is bent anew every frame. t runs along it, u is the
 * way its face looks, v goes across: up, on the staff.
 */
class Ribbon {
  /** The path at rest, in steps as long as `step` says. It hangs in the air from `free` on. */
  readonly S: number[] = [];
  readonly rest: { p: V3; u: V3; w: number }[];
  readonly n: number;
  readonly mesh: Mesh;
  /** Position, direction, normal and crosswise direction of every step, and half width, as they are now. */
  private P: Float32Array;
  private T: Float32Array;
  private U: Float32Array;
  private V: Float32Array;
  private W: Float32Array;
  private buf: Float32Array;
  /** Where it first touches the piano, and a point it comes from. */
  private dock: V3[];

  constructor(
    private g: Gfx,
    path: Laid,
    step: (s: number) => number,
    /** From here on it lies on the piano and moves with it. Before that the rim of the window holds it, all the more the nearer. */
    private lead: number,
    /** The way in from the rim. */
    private inward: V3,
    free: number,
  ) {
    const len = path.S[path.S.length - 1];
    for (let s = 0; s < len - 0.01; s += step(s)) this.S.push(s);
    this.S.push(len);
    // Knots leave small corners: iron them out where it hangs free, but not where its end is fitted to the note.
    const raw = this.S.map((s) => path.at(s));
    const soft = relax(
      raw.map(({ p, up }) => [...p, ...up]),
      40,
    );
    this.rest = raw.map(({ p, up, w }, i) => {
      const k = ss(free, free + 0.3, this.S[i]) * (1 - ss(len - 0.4, len - 0.1, this.S[i]));
      const q = soft[i];
      return { p: v3.mix(p, [q[0], q[1], q[2]], k), u: v3.norm(v3.mix(up, [q[3], q[4], q[5]], k)), w };
    });
    const { p, dir } = path.at(lead);
    this.dock = [v3.sub(p, v3.mul(dir, 0.6)), p];
    const n = (this.n = this.S.length);
    [this.P, this.T, this.U, this.V] = [0, 1, 2, 3].map(() => new Float32Array(n * 3));
    this.W = new Float32Array(n);
    this.buf = new Float32Array(n * RING * VERTS);
    const idx: number[] = [];
    const F = ACROSS.length;
    for (let i = 0; i + 1 < n; i++)
      for (const f of [...ACROSS.keys()].slice(0, -1).concat(F, F + 2, F + 4)) {
        const q = i * RING + f;
        idx.push(q, q + 1, q + RING, q + RING, q + 1, q + RING + 1);
      }
    this.mesh = g.mesh(this.buf, idx, [3, 3, 4], true);
  }

  /**
   * Bend it. `held` takes the piano's space at rest to its space now. Seen
   * from outside the window, `far` 1, the way it takes at rest would hide
   * behind the rim: there it runs from rim to piano in one open curve.
   * `shift` writes how far step i has moved and returns its half width there.
   */
  bend(held: M4, far: number, shift: (i: number, s: number, o: V3) => number) {
    const { P, T, U, V, W, S, buf, n, rest } = this;
    const [p, q, t, u, v, nu, nv, d] = Array.from({ length: 8 }, (): V3 => [1, 0, 0]);
    const hold = (i: number) => 1 - ss(0, this.lead, S[i]);
    const rim = m4.pt(held, rest[0].p);
    const arc = [rim, v3.add(rim, m4.dir(held, this.inward)), ...this.dock];
    for (let i = 0; i < n; i++) {
      d[0] = d[1] = d[2] = 0;
      W[i] = shift(i, S[i], d);
      const k = hold(i);
      let at = k ? v3.mix(rest[i].p, m4.pt(held, rest[i].p), k) : rest[i].p;
      if (k && far) at = v3.mix(at, bezier(arc, S[i] / this.lead), far);
      for (let c = 0; c < 3; c++) P[i * 3 + c] = at[c] + d[c];
    }
    for (let i = 0; i < n; i++) {
      const [a, b, j] = [Math.max(0, i - 1) * 3, Math.min(n - 1, i + 1) * 3, i * 3];
      const l = Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]);
      // Past the tip all steps lie on one point: keep the last direction there.
      if (l > 1e-6) for (let c = 0; c < 3; c++) t[c] = (P[b + c] - P[a + c]) / l;
      const h = hold(i);
      const o = h ? v3.norm(v3.mix(rest[i].u, m4.dir(held, rest[i].u), h)) : rest[i].u;
      const k = v3.dot(o, t);
      const m = Math.sqrt(Math.max(1e-9, 1 - k * k));
      for (let c = 0; c < 3; c++) u[c] = (o[c] - t[c] * k) / m;
      v[0] = t[1] * u[2] - t[2] * u[1];
      v[1] = t[2] * u[0] - t[0] * u[2];
      v[2] = t[0] * u[1] - t[1] * u[0];
      const [w, s] = [W[i], S[i]];
      const e = Math.min(w * 0.05, 0.003);
      for (let c = 0; c < 3; c++) {
        T[j + c] = t[c];
        U[j + c] = u[c];
        V[j + c] = v[c];
        nu[c] = -u[c];
      }
      let r = i * RING;
      for (const x of ACROSS) {
        for (let c = 0; c < 3; c++) p[c] = P[j + c] + v[c] * w * x + u[c] * e;
        put(buf, r++, p, u, s, x, w, M.ribbon);
      }
      for (const x of [-1, 1]) {
        for (let c = 0; c < 3; c++) q[c] = P[j + c] + v[c] * w * x - u[c] * e;
        put(buf, r++, q, nu, s, x, w, M.ribbon);
      }
      for (const x of [-1, 1]) {
        for (let c = 0; c < 3; c++) {
          p[c] = P[j + c] + v[c] * w * x + u[c] * e;
          q[c] = p[c] - 2 * u[c] * e;
          nv[c] = v[c] * x;
        }
        put(buf, r++, p, nv, s, x, w, M.ribbon);
        put(buf, r++, q, nv, s, x, w, M.ribbon);
      }
    }
    this.g.refill(this.mesh, buf);
  }

  /** The step at length s, with a fraction. */
  step(s: number) {
    const { S } = this;
    let i = 1;
    while (i < S.length - 1 && S[i] < s) i++;
    return i - 1 + clamp((s - S[i - 1]) / (S[i] - S[i - 1] || 1));
  }
  /** The frame at a step, as it is now. */
  at(q: number): Frame {
    const i = Math.min(this.n - 2, Math.floor(q));
    const k = q - i;
    const get = (A: Float32Array): V3 => [mix(A[i * 3], A[i * 3 + 3], k), mix(A[i * 3 + 1], A[i * 3 + 4], k), mix(A[i * 3 + 2], A[i * 3 + 5], k)];
    return { p: get(this.P), t: get(this.T), u: get(this.U), v: get(this.V), w: mix(this.W[i], this.W[i + 1], k) };
  }
}

/** How long a note's hop takes, in ticks. */
const AIR = 2.3;
/** Note k at a moment of the score: how high it is in its hop, its place on the staff on the way from the last bar's to this one's, and how long it has stood there. */
function hop(k: number, now: number, of: "y" | "top") {
  const at = (now - NOTES[k].tick + 2 * TICKS) % TICKS;
  const bar = at >> 4;
  const age = at % 16;
  const q = clamp(age / AIR);
  return { up: 4 * q * (1 - q), y: mix(STAFF[(bar || STAFF.length) - 1][of][k], STAFF[bar][of][k], ss(0.05, 0.9, q)), rest: age - AIR };
}

/** Beams bend like rubber when a note hops: this many steps from one stem to the next. */
const FLEX = 3;
/** How much each stem counts at every step of a beam over `of` of them: together a smooth curve through their ends. */
const rubber = (of: number) =>
  Array.from({ length: (of - 1) * FLEX + 1 }, (_, i) => {
    const s = Math.min(of - 2, Math.floor(i / FLEX));
    const r = i / FLEX - s;
    const w = Array<number>(of).fill(0);
    [-r * r * r + 2 * r * r - r, 3 * r * r * r - 5 * r * r + 2, -3 * r * r * r + 4 * r * r + r, r * r * r - r * r].forEach((k, c) => (w[clamp(s - 1 + c, 0, of - 1)] += k / 2));
    return w;
  });
/** Semiquavers carry two beams, quavers one: the first note of each, its place from the end of the stems, and its steps. */
const BEAMS = BEATS.flatMap((of, beat) => {
  const first = NOTES.findIndex((v) => v.beat === beat);
  return Array.from({ length: of / 2 }, (_, row) => ({ first, row, steps: rubber(of) }));
});
const BEAM_STEPS = BEAMS.reduce((n, b) => n + b.steps.length, 0);
/** A head's shadow is an oval of this many slices. */
const OVAL = 8;
/** Vertices of a stem with its shadow and the head's, and of one step of a beam with its shadow. */
const STEM = 16 + (OVAL + 1) * 2;
const STEP = 8;
/** The outer end of a stem, or of its shadow, and how much of it is there yet. */
type End = Omit<Frame, "t"> & { k: number };
const SIDES = [-1, 1];
const ENDS = [0, 1];
/** Where the faces of a beam meet, as side and depth: its front, its top, its underside. */
const PLANK = [
  [1, 0],
  [-1, 0],
  [1, 0],
  [1, 1],
  [-1, 0],
  [-1, 1],
];

/** A value that passes through these moments, values and speeds without a stop or a kink. */
function glide(rows: [at: number, value: number, speed: number][], t: number) {
  let i = 0;
  while (i < rows.length - 2 && t > rows[i + 1][0]) i++;
  const [[a, p, v], [b, q, w]] = [rows[i], rows[i + 1]];
  const k = clamp((t - a) / (b - a));
  return k === 1 ? q : p + (q - p) * k * k * (3 - 2 * k) + (b - a) * k * (1 - k) * (v * (1 - k) - w * k);
}

/** From this point of the arrival on the music counts from the moment we came in. */
const CUE = 0.6;

/** A concert grand that plays by itself. The line runs along its keys, goes in, and comes out as music. */
export class Piano extends World {
  detail: World["detail"] = [[0.06, 1.1, -0.42], 0.99];
  private body!: Mesh & { solid: number };
  private action!: Mesh;
  private ground: Mesh;
  private notes!: Mesh & { heads: number };
  /** Stems and beams, and the shadows of the notes on the ribbon, written anew every frame. */
  private beams: Mesh;
  private ink = new Float32Array((SLOTS * STEM + BEAM_STEPS * STEP) * VERTS);
  /** How many notes are large enough for an outline, counted from the piano. */
  private down = 0;
  private ribbon!: Ribbon;
  private paint: Prog;
  private mats: Packed;
  private floor!: Packed;
  private key: V3 = [0, 1, 0];
  private bones = new Float32Array(BONES * 16);
  private touch = new Float32Array(88 * 4);
  /** Ribbon steps the notes stand on. */
  private slots: number[] = [];
  /** Lengths along the line: where it reaches the keys, leaves them, comes out of the body, and ends. */
  private marks = { keys: 0, treble: 0, out: 0, end: 0 };
  /** The great note: its place at rest, and its opening now, in camera-aligned world space. */
  private home: V3 = [0, 0, 0];
  private coin: M4 = m4.id();
  /** The way the piano stands at rest, and how far from that it is turned and moved while we come in. */
  private still: M4 = m4.id();
  private yaw = 0;
  private pitch = 0;
  private turn = 0;
  private shift: V3 = [0, 0, 0];
  /** When we last came in. */
  private since = 0;
  private flow = 0;
  /** The lamps that shine in the lacquer drift slowly up and down. */
  private gleam = 0;
  /** How strongly the great note is outlined, for when it passes the black case. */
  private lit = 0;

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    // As far as the shadow ever falls: the rest of the floor is not seen.
    this.ground = new Geo().sheet([-0.64, FLOOR, 0.1], [1.64, 0, 0], [0, 0, -3.5], 0, 0, [1, 1]).mesh(g);
    const idx: number[] = [];
    const strip = (a: number, b: number) => idx.push(a, a + 1, b, b, a + 1, b + 1);
    for (let k = 0; k < SLOTS; k++) {
      for (let i = 0; i < 4; i++) strip(k * STEM + i * 4, k * STEM + i * 4 + 2);
      for (let i = 0; i < OVAL; i++) strip(k * STEM + 16 + i * 2, k * STEM + 18 + i * 2);
    }
    let from = SLOTS * STEM;
    for (const { steps } of BEAMS) {
      for (let j = 0; j + 1 < steps.length; j++) for (let f = 0; f < STEP; f += 2) strip(from + j * STEP + f, from + (j + 1) * STEP + f);
      from += steps.length * STEP;
    }
    this.beams = g.mesh(this.ink, idx, [3, 3, 4], true);
    this.paint = g.program(VERT, FRAG);
    for (let i = 0; i < BONES; i++) this.bones.set(m4.id(), i * 16);
    const pale: Material = { ...MAT.pale, rim: 0, cast: 0 };
    this.mats = k.pack([plain(CREAM), plain(CREAM), pale, plain(INK), pale, plain(CREAM), plain(INK), plain(CREAM), pale, { ...pale, from: -0.95, full: -0.25, lo: 0.55, pitch: 1.4, flow: true }, plain(ORANGE), plain(ORANGE)]);
  }

  *layout(env: Env) {
    this.body ??= yield* body(this.g);
    this.action ??= yield* action(this.g);
    this.notes ??= yield* notes(this.g);
    yield;
    const { W, H, phone, lines, words, ask } = env;
    // The eye stands a step behind the page turner, from where the whole lid is in sight. The lens is aimed left of the piano, near the last note, so the next world sits in the middle of its opening.
    const eye: V3 = [1.69, 1.825, 1.685];
    const D = 2.665;
    const yaw = (this.yaw = phone ? -0.92 : -1.19);
    /** Where a point is seen, in units from the middle of the lens. */
    const on = (p: V3): V2 => {
      const q = m4.pt(this.St, p);
      const z = this.X[2] - q[2];
      return [((q[0] - this.X[0]) * D) / z, ((this.X[1] - q[1]) * D) / z];
    };
    // The lid's highest corner stops just short of the bar at the top.
    const bar = phone ? 45 : 54;
    const peak: V3 = [-HALF + 1.56 * Math.cos(OPEN), RIM_Y + 0.05 + 1.56 * Math.sin(OPEN), -0.44];
    const fit = (pitch: number) => {
      this.pitch = pitch;
      const focus = v3.sub(eye, v3.mul(m4.dir(m4.rigidInv(m4.mul(m4.X(pitch), m4.Y(yaw))), [0, 0, 1]), D));
      // Making the picture larger does not change its perspective: measure it at one pixel per unit.
      this.rest(env, { focus, yaw, pitch, at: [0, 0], px: 1, f: D });
      // It reaches from the bass arm to the bulge of the case, and from the peak of the lid to the near caster.
      const left = Math.min(on([-HALF, LOW, 0.05])[0], on([-HALF, 0.9, 0])[0]);
      const right = Math.max(...plan(FRONT).map((p) => on([p[0], RIM_Y, p[1]])[0]));
      const foot = on([0.62, FLOOR, -0.15]);
      const top = on(peak)[1];
      // On a small screen on its side the button is large: keep to the left of it.
      const [x0, x1] = phone ? [0.07 * W, 0.975 * W] : [0.39 * W, Math.min(0.97 * W, ask.x0 + 0.25 * H)];
      // The near leg may come down beside a short title, but never onto a line of text.
      const under = x0 + ((foot[0] - left) / (right - left)) * (x1 - x0);
      const low = phone ? Math.min(H, ...lines.filter((l) => l.x1 > under - W * 0.16).map((l) => l.y0)) - 8 : H - 14;
      const px = Math.min((x1 - x0) / (right - left), (low - bar) / (foot[1] - top));
      const at: V2 = [(x0 + x1 - (left + right) * px) / 2, low - foot[1] * px];
      this.rest(env, { focus, yaw, pitch, at, px, f: D * px });
      return { px, at, left, spare: at[1] + top * px - bar };
    };
    const low = fit(0.21);
    // Where a tall screen leaves room above, the ribbon rises clear of the lid and shows its whole curve, and the lens looks up after the last note.
    const rise = phone && low.spare > 0.4 * low.px ? 0.6 : 0;
    const { px, at, left } = rise ? fit(0.03) : low;
    // The window we come in by is close behind the eye: once through, we are nearly there.
    const [cx, cy] = m4.pt(this.St, [0, 0.82, -0.85]);
    this.axis = [cx - (phone ? 0.27 : 0.3), cy];
    this.win = phone ? 1.35 : 1.75;
    this.e = 0.15;
    this.h0 = 0.14;
    this.lat0 = 0.3;
    // The eye comes from far to the right of where it ends up, and would look along the keys. So until we are in, the piano is turned to face it and stands in the middle of the window, on a phone a little nearer.
    this.aim = phone ? [0.19, -0.06] : [0.25, -0.04];
    this.still = this.St;
    this.turn = phone ? 0.16 : 0.5;
    this.shift = phone ? [-0.82, 0.2, 0.35] : [-1.15, 0.12, 0];
    this.floor = this.k.pack([floor(this.bg, 0.9)]);

    yield;

    // The great note: where it hangs, how large, how near. Units of the piano, from the middle of its body.
    const mid = on([0, RIM_Y, -0.7]);
    const near = 0.78;
    const R = (phone ? 0.056 * W : 0.047 * H) / px;
    const n: V2 = phone ? [-0.825, -0.33 - rise * 1.1] : [-1.24, -0.37];
    const at2 = (x: number, y: number): V2 => [at[0] + (mid[0] + x) * px, at[1] + (mid[1] + y) * px];
    this.hole = (R * px * this.dt * near) / this.f;
    this.home = this.seen(...at2(...n), near);
    this.pose(m4.pt(this.St, this.home), 0, 1);

    /**
     * The line. It lies on the piano: over the bass arm, along the back of
     * the keys where the red felt is, up the fallboard and over the strings.
     * There it widens into a staff, rises in an arch toward us and swings out
     * to the great note, which hangs elsewhere on every screen.
     */
    const cam = (v: V3) => v3.norm(m4.dir(this.Si, v));
    const u = (x: number, y: number, k: number, w: number, up: V3): Knot => ({ p: this.seen(...at2(x, y), k), w: w * k, up: cam(up) });
    const felt: V3 = [0, 0.2, 0.98];
    const toUs: V3 = [0.6, 0.34, 0.72];
    // It comes in from behind us, past our left shoulder, and enters the picture at its left edge, on a desktop above the words. Its face turns with it, like a wall that rounds a corner.
    const edge = -at[0] / px - mid[0];
    const past = (x: number, y: number, d: number, w: number): Knot => ({ p: m4.pt(this.Si, [this.X[0] + x, this.X[1] + y, this.X[2] - d]), w, up: cam([1, 0.1, 0.3]) });
    const start: Knot[] = phone
      ? [past(-0.85, -0.36, 0.8, 0.055), u(edge - 0.42, 0.52, 0.92, 0.044, [0.9, 0.15, 0.4]), u(edge - 0.08, 0.34, 1.1, 0.037, [0.6, 0.2, 0.75])]
      : [past(-0.8, -0.36, 0.4, 0.072), u(edge - 0.03, Math.min(0.53, (words.y0 - 12 - at[1]) / px - 0.08) - mid[1], 0.585, 0.072, [1, 0.1, 0.3]), u(mix(edge, left - mid[0], 0.5), Math.min(0.23, (words.y0 - 12 - at[1]) / px - 0.06 - mid[1]), 1.05, 0.037, [0.8, 0.2, 0.55])];
    const over: Knot[] = [
      { p: [-0.945, 0.9, 0.075], w: 0.036, up: [0.9, 0.25, 0.35] },
      { p: [-0.875, 0.945, -0.04], w: 0.034, up: [0.6, 0.35, 0.72] },
      { p: [-0.775, 0.95, -0.078], w: 0.032, up: [0.25, 0.35, 0.9] },
      { p: [-0.69, 0.897, -0.108], w: 0.029, up: [0.1, 0.28, 0.95] },
    ];
    // Its lower edge just clears the black keys.
    const keys: Knot[] = [-0.61, -0.52, -0.4, -0.15, 0.1, 0.35, 0.52].map((x) => ({ p: [x, x < -0.6 ? 0.822 : x < -0.5 ? 0.796 : 0.791, x < -0.6 ? -0.152 : -0.165], w: 0.026, up: felt }));
    const climb: Knot[] = [
      { p: [0.612, 0.822, -0.172], w: 0.029, up: felt },
      { p: [0.65, 0.885, -0.186], w: 0.031, up: felt },
      { p: [0.655, 0.955, -0.2], w: 0.033, up: [0, 0.35, 0.94] },
      { p: [0.652, 1.012, -0.236], w: 0.034, up: [0, 0.85, 0.5] },
      { p: [0.64, 1.014, -0.36], w: 0.036, up: [0, 1, 0] },
      { p: [0.6, 0.985, -0.5], w: 0.04, up: [0, 1, 0.1] },
      { p: [0.53, 0.95, -0.7], w: 0.046, up: [0, 1, 0.15] },
      { p: [0.44, 0.955, -0.95], w: 0.056, up: [0.1, 1, 0.25] },
    ];
    const arch: Knot[] = [
      { p: [0.36, 1.0, -1.25], w: 0.068, up: [0.2, 0.9, 0.5] },
      { p: [0.34, 1.131 + rise * 0.15, -1.41], w: 0.088, up: [0.6, 0.6, 0.53] },
      { p: [0.42, 1.356 + rise * 0.5, -1.395], w: 0.103, up: [0.6, 0.45, 0.66] },
      { p: [0.435, 1.55 + rise * 0.85, -1.22], w: 0.112, up: toUs },
      { p: [0.39, 1.657 + rise, -0.955], w: 0.121, up: toUs },
      { p: [0.34, 1.687 + rise, -0.65], w: 0.125, up: toUs },
      { p: [0.28, 1.676 + rise, -0.33], w: 0.122, up: toUs },
    ];
    // From the last of these it swings out to the note, dropping late, and narrows to a thread.
    const crown = on(arch[6].p);
    const from: V2 = [crown[0] - mid[0], crown[1] - mid[1]];
    const depth = (this.X[2] - m4.pt(this.St, arch[6].p)[2]) / D;
    const tip: V2 = [n[0] + R * 2.1, n[1] - R * 1.75];
    const swing = [0.3, 0.55, 0.8].map((t) => u(mix(from[0], tip[0], t), mix(from[1], tip[1], t ** 1.8), mix(depth, near * 1.03, t), mix(0.155, 0.135, t), [0, 0.3, 0.95]));
    const K = [...start, ...over, ...keys, ...climb, ...arch, ...swing, u(...tip, near * 1.03, 0.075, [0, 0.3, 0.95])];
    yield;
    const STEPS = 16;
    const path = this.lay(new Geo(), K, 0, M.ribbon, { steps: STEPS, smooth: 20, nv: 3 });
    // lay() puts two knots of its own in front.
    const knot = (k: Knot) => path.S[(K.indexOf(k) + 2) * STEPS];
    this.marks = { keys: knot(over[1]), treble: knot(climb[0]), out: knot(arch[0]), end: path.S[path.S.length - 1] };
    yield;
    if (this.ribbon) this.g.free(this.ribbon.mesh);
    // Short steps where it turns sharply, over the arm, up from the keys and round the curl; long ones where it lies straight along them.
    const steps: [until: number, step: number][] = [
      [knot(over[0]), 0.055],
      [knot(keys[1]), 0.02],
      [knot(keys[5]), 0.1],
      [knot(climb[5]), 0.016],
      [knot(arch[0]), 0.028],
      [knot(arch[4]), 0.014],
    ];
    const step = (s: number) => steps.find(([until]) => s < until)?.[1] ?? 0.028;
    this.ribbon = new Ribbon(this.g, path, step, knot(over[1]), m4.dir(this.Si, [0.1, -0.1, -0.9]), knot(climb[6]));

    yield;

    // The notes along it, from its end back toward the piano, as far apart as the gaps between its lines are wide. Both are measured where they are seen, so they stay even where it turns away.
    let s = this.marks.end - this.hole * 3.8;
    this.slots = NOTES.map(({ j, of }) => {
      const { p, dir, side, w } = path.at(s);
      const [o, a, b] = [p, v3.add(p, v3.mul(dir, w)), v3.add(p, v3.mul(side, w))].map(on);
      const slant = Math.hypot(b[0] - o[0], b[1] - o[1]) / Math.hypot(a[0] - o[0], a[1] - o[1]);
      const q = this.ribbon.step(s);
      s -= w * GAP * slant * (phone ? 1 : 1.15) * (of === 4 && j < 3 ? 2.15 : 3.1);
      return q;
    });
  }

  /** Turn the piano from the way it stands in the window to the way it stands at rest. The light stays where it is. */
  private stand(a: number) {
    const [x, y, z] = this.shift;
    const aside = 1 - ss(0.1, 0.42, a);
    const k = 1 - ss(0.5, 0.95, a);
    const heart = v3.add(m4.pt(this.still, HEART), [x * aside, y * aside, z * (1 - ss(0.6, 0.88, a))]);
    this.St = m4.all(m4.T(...heart), m4.X(mix(this.pitch, LOOK, k)), m4.Y(this.yaw + this.turn * k), m4.T(...v3.mul(HEART, -1)));
    this.Si = m4.rigidInv(this.St);
    this.key = m4.dir(this.Si, LIGHT);
  }

  /** Place the great note: its middle, how far it has nodded, in radians, and how far its face is turned from us. */
  private pose(at: V3, nod: number, turn: number) {
    const R = this.hole;
    const here = m4.mul(m4.T(...at), m4.Z(nod));
    this.coin = m4.all(here, m4.Z(0.42 * turn), m4.X(-0.6 * turn), m4.S(R));
    this.bones.set(m4.mul(this.Si, this.coin), B.coin * 16);
    this.bones.set(m4.all(this.Si, here, m4.S(R)), B.stem * 16);
  }

  update(t: number, dt: number) {
    const { arrive: a, leave, marks, ribbon, hole } = this;
    const { rest, n } = ribbon;
    const len = marks.end;
    const calm = 1 - ss(0.02, 0.28, leave);
    // Outside the window it plays by the clock of the page. While we come through, only the great note touches the keys, and the music is set to its pickup.
    if (a < CUE && dt) this.since = t; // without a dt it is only being tried out
    // That clock goes back when somebody turns the motion off.
    const now = (((a < CUE ? t / TICK : PICKUP + (t - this.since) / TICK) % TICKS) + TICKS) % TICKS;
    this.stand(a);
    this.flow = t * 0.06;
    this.gleam = 0.02 * Math.sin(t * 0.7);

    // How far the line has come: to the first key, along the keys, into the body and out into the air, in one sweep.
    const tip = glide(
      [
        [0.5, marks.keys, 0],
        [0.71, marks.treble, 10],
        [0.79, marks.out, 15],
        [0.965, len, 0],
      ],
      a,
    );
    const away = len - tip; // 0 when it is all there
    const q = ribbon.step(tip);
    const i = Math.min(n - 2, Math.floor(q));
    const end = v3.mix(rest[i].p, rest[i + 1].p, q - i);
    this.lit = ss(0, 0.3, away);
    // Far away the lid is up already, so that the smallest picture says grand piano, but it still has some way to go.
    this.lift(mix(0.6, OPEN, ss(0.34, 0.6, a)));
    // While the great note runs along the keys it is the only one to touch them.
    const live = calm * (1 - ss(0.46, 0.52, a) * (1 - ss(0.76, 0.86, a)));
    this.play(now, live, 0.6 + tip - marks.treble);

    // The great note goes ahead of the line's tip. It nods on every crotchet, quickly down and slowly back, and rides a little above the keys.
    const beat = (now / 4) % 1;
    const dip = live * (beat < 0.16 ? ss(0, 0.16, beat) : 1 - ss(0.16, 0.95, beat));
    const ride = ss(0, 0.5, away) * 1.25;
    const off = v3.add(v3.mul(m4.dir(this.Si, [0, 1, 0]), (ride - 0.16 * dip) * hole), [0, 0, ride * 0.8 * hole]);
    const dir = v3.norm(v3.sub(rest[Math.min(n - 1, i + 3)].p, rest[Math.max(0, i - 3)].p));
    const ahead = v3.add(end, v3.mul(dir, hole));
    this.pose(m4.pt(this.St, v3.add(v3.mix(this.home, ahead, ss(0, 0.2, away)), off)), -0.07 * dip + 0.36 * m4.dir(this.St, dir)[0] * ss(0, 0.6, away), 1 - ss(0, 0.3, leave));

    // The ribbon breathes where it is free, follows the note at its end, and stops at the tip.
    const taper = Math.min(mix(0.12, 0.5, ss(marks.treble, marks.out, tip)), away * 1.5);
    ribbon.bend(m4.mul(this.Si, this.still), 1 - ss(0.3, 0.5, a), (i, s, o) => {
      const { p, u, w } = rest[i];
      const free = ss(marks.out, marks.out + 0.7, s) * (1 - 0.8 * ss(len * 0.88, len, s)) * 0.03;
      const wave = free * (0.6 * Math.sin(s * 4.6 - t * 1.5) + 0.4 * Math.sin(s * 2.7 + t * 0.9 + 1));
      const hold = ss(tip - hole * 9, tip, s);
      const past = s > tip;
      for (let c = 0; c < 3; c++) o[c] = off[c] * hold + (past ? end[c] - p[c] : u[c] * wave);
      return past ? 0 : taper > 0.01 ? mix(hole * RIM, w, ss(0, taper, tip - s)) : w;
    });
    this.write(now, calm, a);
  }

  /** Open the lid. The stick stands on the treble side and leans on it wherever its length lets it. */
  private lift(open: number) {
    const foot: V3 = [HALF - 0.05, RIM_Y, -0.86];
    const [c, s] = [Math.cos(open), Math.sin(open)];
    const reach = foot[0] + HALF;
    const rho = reach * c - Math.sqrt(1.12 ** 2 - (reach * s) ** 2);
    const y = v3.sub([-HALF + rho * c, RIM_Y + rho * s, foot[2]], foot);
    this.bones.set(m4.all(m4.T(-HALF, RIM_Y, 0), m4.Z(open), m4.T(HALF, -RIM_Y, 0)), B.lid * 16);
    this.bones.set(m4.basis(v3.cross(v3.norm(y), [0, 0, 1]), y, [0, 0, 1], foot), B.stick * 16);
  }

  /** Keys, dampers, strings and the pedal at a moment of the score, in ticks. `run` is how far along the keyboard the line's tip has come, and it goes on beyond the last key. */
  private play(now: number, live: number, run: number) {
    const K = this.touch;
    K.fill(0);
    const bar = now % 16;
    const pedal = live * ss(0.5, 1.2, bar) * (1 - ss(15.4, 15.9, bar));
    this.bones.set(m4.mul(m4.T(0.075, FLOOR + 0.13, -0.09), m4.X(0.16 * pedal)), B.pedal * 16);
    const press = (key: number, down: number) => {
      K[key * 4] = Math.max(K[key * 4], down * (KEY[key].black ? 0.062 : 0.088));
      K[key * 4 + 1] = Math.max(K[key * 4 + 1], down * 0.03);
    };
    const n0 = Math.floor(now);
    for (let n = n0 + 1; n > n0 - 14; n--)
      for (const { key, hold, force } of STROKES[(n + TICKS) % TICKS]) {
        // Down in a twentieth of a second, up in three times that.
        const age = now - n;
        press(key, ss(-0.12, 0.16, age) * (1 - ss(hold, hold + 0.75, age)) * force * live);
        if (age > 0) K[(key & ~1) * 4 + 2] += live * Math.exp(-age * 0.16) * (1 - ss(hold + 1, hold + 5, age)) * 0.011 * Math.sin(age * TICK * (52 + key * 0.35));
      }
    // A hand that sweeps up the white keys: they go down under it, spring up a little behind it, and settle.
    const sweep = (i: number, past: number, k: number) => {
      press(i, 1.1 * k * ss(-0.05, 0.02, past) * (1 - ss(0.05, 0.14, past)));
      K[i * 4] -= 0.05 * k * ss(0.05, 0.18, past) * (1 - ss(0.18, 0.5, past));
    };
    // The glissando that ends a phrase: from below the lowest key it reaches the highest on the downbeat.
    const own = mix(-0.7, 0.62, ((now + SWEEP) % PHRASE) / SWEEP);
    KEY.forEach(({ x, black }, i) => {
      K[i * 4 + 1] = Math.max(K[i * 4 + 1], pedal * 0.012);
      if (black) return;
      sweep(i, run - x, 1);
      sweep(i, own - x, live);
    });
  }

  /** The notes at a moment of the score: heads, stems, beams, and their shadows on the ribbon. As we arrive they drop onto it, beam by beam. */
  private write(now: number, live: number, arrive: number) {
    const { ink: o, bones, key } = this;
    const spot: V3 = [0, 0, 0];
    const tops: End[] = [];
    const casts: End[] = [];
    let i = 0;
    /** A point by its place on the staff, in gaps: x along the music, y up, z off the paper. */
    const at = (f: Frame, x: number, y: number, z: number, p = spot) => {
      const g = f.w * GAP;
      for (let c = 0; c < 3; c++) p[c] = f.p[c] + (f.v[c] * y + f.u[c] * z - f.t[c] * x) * g;
      return p;
    };
    const add = (f: Frame, x: number, y: number, z: number, n: V3, mat: number) => put(o, i++, at(f, x, y, z), n, 0, 0, 0, mat);

    this.down = 0;
    for (let k = 0; k < SLOTS; k++) {
      const f = this.ribbon.at(this.slots[k]);
      const up = UP(k);
      // Dropping in, those nearest the piano first, each as soon as there is paper under it: it appears high above its place, falls, bounces once and stands.
      const { beat, j, of } = NOTES[k];
      const d = clamp((arrive - 0.864 - 0.0245 * (3 - beat) - 0.005 * (of - 1 - j)) / 0.045);
      const fall = d < 0.62 ? 4.4 * (1 - (d / 0.62) ** 2) : 0.8 * (1 - ((d - 0.81) / 0.19) ** 2);
      const size = ss(0, 0.2, d);
      const land = ss(0.2, 0.62, d);
      if (size > 0.5) this.down++;

      // The head hops, its stem follows a moment later.
      const head = hop(k, now, "y");
      const stem = hop(k, now - 0.28, "top");
      const y = head.y + 1.25 * live * head.up;
      const z = 0.34 + 1.5 * live * head.up;
      const top = stem.y + 1.05 * live * stem.up;
      const zt = 0.34 + 1.2 * live * stem.up;

      // Tall in the air, flat as it lands.
      const squash = 1 + live * (0.12 * head.up - (head.rest > 0 ? 0.3 * Math.exp(-head.rest * 2.2) * Math.cos(head.rest * 4) : 0));
      const g = f.w * GAP * size;
      const J = (B.heads + k) * 16;
      at(f, 0, y + fall, z + fall * 0.4);
      for (let c = 0; c < 3; c++) {
        bones[J + c] = (-f.t[c] * g) / Math.sqrt(squash);
        bones[J + 4 + c] = f.v[c] * g * squash;
        bones[J + 8 + c] = f.u[c] * g;
        bones[J + 12 + c] = spot[c];
      }

      // The stem, from the side of the head to the beam: its front and its two sides.
      const x = up * 0.64;
      const foot = y + up * 0.15;
      for (const q of ENDS) for (const s of SIDES) add(f, x + s * 0.12 * size, (q ? top : foot) + fall, (q ? zt : z) + fall * 0.4, f.u, M.ink);
      for (const s of SIDES) for (const q of ENDS) for (const back of ENDS) add(f, x + s * 0.12 * size, (q ? top : foot) + fall, (q ? zt : z) + fall * 0.4 - back * 0.2 * size, f.t, M.ink);

      // Where the light throws it on the paper: so far aside and so far down for every gap of height, but never past the paper's edge. While the note falls its shadow waits where it will land.
      // Where the paper turns edge-on to the light the shadow would run off across the picture: there the light is taken to be less slanted.
      const lit = Math.max(0.6, v3.dot(key, f.u));
      const [sx, sy] = [v3.dot(key, f.t) / lit, -v3.dot(key, f.v) / lit];
      const down = (h: number, off: number) => clamp(h + off * sy, -3.05, 3.05);
      for (const q of ENDS) for (const s of SIDES) add(f, x + s * 0.12 * land + (q ? zt : z) * sx, down(q ? top : foot, q ? zt : z), 0.1, f.u, M.shade);
      for (let slice = 0; slice <= OVAL; slice++)
        for (const s of SIDES) {
          const a = (Math.PI * slice) / OVAL;
          const [ex, ey] = [HEAD[0] * land * Math.cos(a), s * HEAD[1] * land * Math.sin(a)];
          add(f, ex * TILT[0] - ey * TILT[1] + z * sx, down(y + ex * TILT[1] + ey * TILT[0], z), 0.1, f.u, M.shade);
        }

      const { u, v, w } = f;
      tops.push({ p: at(f, x, top + fall, zt + fall * 0.4, [0, 0, 0]), u, v, w, k: size });
      casts.push({ p: at(f, x + zt * sx, down(top, zt), 0.1, [0, 0, 0]), u, v, w, k: land });
    }

    const mid: End = { p: [0, 0, 0], u: [0, 0, 0], v: [0, 0, 0], w: 0, k: 0 };
    const blend = (ends: End[], first: number, w: number[]) => {
      const { p, u, v } = mid;
      mid.w = mid.k = 0;
      for (let c = 0; c < 3; c++) p[c] = u[c] = v[c] = 0;
      for (let q = 0; q < w.length; q++) {
        const e = ends[first + q];
        const k = w[q];
        mid.w += e.w * k;
        mid.k += e.k * k;
        for (let c = 0; c < 3; c++) {
          p[c] += e.p[c] * k;
          u[c] += e.u[c] * k;
          v[c] += e.v[c] * k;
        }
      }
    };
    /** A vertex of the beam where it is now, by height and depth. */
    const plank = (y: number, z: number, mat: number) => {
      const g = mid.w * GAP;
      for (let c = 0; c < 3; c++) spot[c] = mid.p[c] + (mid.v[c] * y + mid.u[c] * z) * g;
      put(o, i++, spot, mid.u, 0, 0, 0, mat);
    };
    for (const { first, row, steps } of BEAMS) {
      const y = -UP(first) * (0.24 + 0.92 * row);
      for (const w of steps) {
        blend(tops, first, w);
        for (const [s, back] of PLANK) plank(y + s * 0.28 * mid.k, 0.06 - back * 0.1 * mid.k, M.ink);
        blend(casts, first, w);
        for (const s of SIDES) plank(y + s * 0.28 * mid.k, 0, M.shade);
      }
    }
    this.g.refill(this.beams, o);
  }

  shade(s: Shadow) {
    const { bones } = this;
    const { gl } = this.g;
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    this.k.shade(s, [{ m: this.body, bones }], this.key, [0, 0.8, -0.9], 2.2);
    gl.disable(gl.CULL_FACE);
  }
  portal(): Portal {
    const { coin } = this;
    return { p: [coin[12], coin[13], coin[14]], r: this.hole, M: coin };
  }
  draw(v: View) {
    const { g, k, bones } = this;
    const { gl } = g;
    const o = { ...this.scene(v), bones, key: this.key, mats: this.floor, pitch: g.pitch(3.4), shadow: v.shadow };
    g.use(this.paint, {
      ...this.mats,
      uB: bones,
      uK: this.touch,
      uVP: o.vp,
      uEye: o.eye,
      uKey: this.key,
      uP: o.pitch,
      uPx: o.px,
      uW: 0.5 * g.dpr,
      uDpr: g.dpr * (g.phone ? 1 : 1.3),
      uFlow: this.flow,
      uFree: this.marks.out,
      uGleam: this.gleam,
    });
    // What is in front first: what it hides is then never shaded.
    g.draw(this.ribbon.mesh);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    g.draw(this.body, 0, this.body.solid);
    g.draw(this.action);
    gl.disable(gl.CULL_FACE);
    g.draw(this.body, this.body.solid, this.body.n - this.body.solid);
    k.solid(this.ground, o);
    // A cream outline round the notes, laid down without depth so that it stays behind every one of them.
    const { heads, n } = this.notes;
    const there = (heads / SLOTS) * this.down;
    gl.depthMask(false);
    k.halo(this.notes, { ...o, first: heads - there, count: there }, 1.2 * g.dpr, CREAM);
    if (this.lit > 0.05) k.halo(this.notes, { ...o, first: heads, count: n - heads }, 1.6 * g.dpr * this.lit, CREAM);
    gl.depthMask(true);
    g.use(this.paint);
    g.draw(this.beams);
    g.draw(this.notes);
  }
}
