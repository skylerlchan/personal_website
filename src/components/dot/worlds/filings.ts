import { CREAM, ENG, flat, INK, line, MAT, ORANGE, SHADOW, type Kit, type Packed, type Shadow } from "../engrave";
import { Geo, LAYOUT } from "../geo";
import type { Gfx, Mesh, Prog, Uniforms } from "../gl";
import { letters } from "../letters";
import { clamp, m4, mix, rng, ss, TAU, v3, type M4, type V2, type V3 } from "../math";
import { RIM, World, type Env, type Knot, type Laid, type Portal, type Rect, type View } from "../world";

/**
 * Page space: one unit is the width of a page. x runs along its text, y up out
 * of the paper, z down the page, toward the reader. The top page lies at y = 0.
 */
const LONG = 1.294;
/** The punched hole in the margin, and its radius. */
const HOLE: V2 = [-0.285, 0.262];
const R = 0.15;
/** Height of one row of print, and how far above the middle of the page the number stands. */
const ROW = 0.0498;
const NUM = 0.13;

/**
 * The riffle: seconds from one sheet to the next. It gathers speed, eases off,
 * and the last sheet of all is caught by the air. Do not send them any closer
 * together: each one that passes turns a good part of the screen from dark to
 * light and back, several times with its print, and more than three of those a
 * second is a strobe. How fast one sheet flies matters far less.
 */
const BEATS = [1.3, 1.02, 0.82, 0.7, 0.66, 0.7, 0.86, 1.12, 3.1];
const [LATE, PHRASE] = BEATS.reduce<[number[], number]>(([late, t], b) => [[...late, t], t + b], [[], 0]);
const LAST = BEATS.length - 1;
/** When sheet n leaves the tall pile. */
const leaves = (n: number) => Math.floor(n / BEATS.length) * PHRASE + LATE[n % BEATS.length];
/** Seconds a sheet is in the air. When the last one is caught, for how long, and how nearly it then stands still. */
const AIR = 1.75;
const CAUGHT = 0.4;
const HANG = 2.4;
const STILL = 0.94;
/** Steps down the string in the hole. */
const DOWN = 80;
/** Sheets drawn: those in the air, and the last few to land, which hide the top of the second pile. */
const SHEETS = 12;
/** How far a pile moves for every sheet. Real paper is thinner, but then nobody would see it. */
const STEP = 0.016;

/** The camera's turn at rest. */
const YAW = 0.3;
/** Depth of the hole at rest, when you look in at an angle and want to see its floor, and when you fall down it. */
const SHALLOW = 0.055;
const DEEP = 3.2;
/** Half width of the string where it goes over the edge of the hole. */
const STRING = 0.0125;

/** The picture: where things are seen, in page widths from the hole, x right and y down. */
type Plan = {
  /** The middle of a sheet at the times of the rows of WIND, from the second to the last but two. */
  way: V2[];
  /** The middle of the second pile, and how far below the first it lies. */
  low: V2;
  drop: number;
  /** How far all of it reaches from the hole. */
  box: Rect;
  pitch: number;
  /** How far the scene leans, right and up, for every unit of depth: the upright edges of the piles run together below the middle of the picture, not below the hole the camera looks at. */
  lean: V2;
};
/** For a narrow room the sheets go up and away and come back down on the left. In a wide one they sail across. */
const NARROW: Plan = {
  way: [[-0.32, -0.49], [-0.61, -0.6], [-0.84, -0.51], [-0.89, -0.21], [-0.84, 0.12]],
  low: [-0.81, 0.3],
  drop: 2.1,
  box: { x0: -1.28, y0: -1, x1: 0.89, y1: 0.85 },
  pitch: 0.79,
  lean: [0.34, 0.1],
};
const WIDE: Plan = {
  way: [[-0.67, -0.28], [-1.2, -0.3], [-1.55, -0.19], [-1.46, 0.07], [-1.08, 0.4]],
  low: [-0.83, 0.65],
  drop: 2.1,
  box: { x0: -1.85, y0: -0.8, x1: 0.88, y1: 1.12 },
  pitch: 0.75,
  lean: [0.255, 0.085],
};

// ---- Paper that flies

/** Points along a sheet, and moments of its flight, in the table. */
const ALONG = 32;
const TIMES = 80;
/** How far a sheet falls, in lengths of itself. */
const FALL = 1.4;
/** Where the wind takes the middle of a sheet: time, way out from the edge of the pile, height, slope. */
const WIND = [
  [0, -0.5, 0, 0],
  [0.17, 0.42, 0.03, 0.1],
  [0.34, 1.15, -0.22, 0.36],
  [0.52, 1.8, -0.68, 0.05],
  [0.7, 2.4, -1.05, -0.42],
  [0.85, 2.85, -1.29, 0.12],
  [0.93, 3, -1.385, 0.1],
  [1, 3.05, -FALL, 0],
];
/** Column c of a table whose rows begin with a time, at time t: a smooth curve that begins and ends at rest. */
function glide(K: number[][], t: number, c: number) {
  let i = 0;
  while (i < K.length - 2 && K[i + 1][0] < t) i++;
  const [a, b] = [K[i], K[i + 1]];
  const h = b[0] - a[0];
  const s = clamp((t - a[0]) / h);
  const slope = (j: number) => (j && j < K.length - 1 ? ((K[j + 1][c] - K[j - 1][c]) / (K[j + 1][0] - K[j - 1][0])) * h : 0);
  const [q, w] = [s * s, s * s * s];
  return a[c] * (2 * w - 3 * q + 1) + slope(i) * (w - 2 * q + s) + b[c] * (3 * q - 2 * w) + slope(i + 1) * (w - q);
}

/**
 * The flight of one sheet, really simulated: a strip that bends but does not
 * stretch, seen from the side. The wind carries it out of the pile, holding it
 * by the middle; the air drags across its face, most at the end that leads,
 * with gusts running along it; near the second pile the wind lets go and it
 * settles on a cushion. So it lifts its nose, tips over, bellies out and rolls
 * flat.
 *
 * Returns, for TIMES + 1 moments, where ALONG + 1 points lie, seen from where
 * the wind has its middle, and which way they point. A sheet is 1 long. One
 * sheet flies here, once. All the others replay it.
 */
function* fly(g: Gfx): Generator<void, WebGLTexture> {
  const N = 16;
  const h = 1 / N;
  const dt = 1 / 500;
  const steps = Math.round(AIR / dt);
  const stiff = 0.05 / h ** 4;
  const damp = 0.0006 / h ** 4;
  const [X, Y, U, V, px, py, fx, fy] = Array.from({ length: 8 }, () => new Float64Array(N + 1));
  for (let i = 0; i <= N; i++) X[i] = -1 + i * h;
  const mean = (A: Float64Array) => {
    let sum = 0;
    for (let i = 0; i <= N; i++) sum += A[i];
    return sum / (N + 1);
  };
  const out = new Float32Array((TIMES + 1) * (ALONG + 1) * 4);
  let row = 0;
  for (let s = 0; s <= steps; s++) {
    step(s);
    if (s % 25 === 24) yield;
  }
  const { gl } = g;
  const tex = gl.createTexture()!;
  g.tex(1, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, ALONG + 1, TIMES + 1, 0, gl.RGBA, gl.FLOAT, out);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return tex;

  /** One step. A function of its own, because a browser compiles what is called often much sooner than one long loop. */
  function step(s: number) {
    const t = s / steps;
    const [gx, gy, ga] = [glide(WIND, t, 1), glide(WIND, t, 2), glide(WIND, t, 3)];
    if (s >= (row * steps) / TIMES) note(row++, gx, gy);
    const pace = (c: number) => (glide(WIND, t + 1e-3, c) - glide(WIND, t - 1e-3, c)) / (2e-3 * AIR);
    // Bending: every three points in a row want to be straight.
    fx.fill(0);
    fy.fill(0);
    for (let j = 1; j < N; j++) {
      const mx = stiff * (X[j - 1] - 2 * X[j] + X[j + 1]) + damp * (U[j - 1] - 2 * U[j] + U[j + 1]);
      const my = stiff * (Y[j - 1] - 2 * Y[j] + Y[j + 1]) + damp * (V[j - 1] - 2 * V[j] + V[j + 1]);
      fx[j - 1] -= mx;
      fy[j - 1] -= my;
      fx[j] += 2 * mx;
      fy[j] += 2 * my;
      fx[j + 1] -= mx;
      fy[j + 1] -= my;
    }
    // The wind pulls the sheet as a whole toward its place, and turns it: that alone would not bend it.
    const [cx, cy, cu, cv] = [mean(X), mean(Y), mean(U), mean(V)];
    let [inertia, turning, sx, sy] = [0, 0, 0, 0];
    for (let i = 0; i <= N; i++) {
      const rx = X[i] - cx;
      const ry = Y[i] - cy;
      inertia += rx * rx + ry * ry;
      turning += rx * (V[i] - cv) - ry * (U[i] - cu);
      sx += rx * (i - N / 2);
      sy += ry * (i - N / 2);
    }
    const hold = 1 - ss(0.8, 0.93, t);
    const ax = 260 * (gx - cx) + 28 * (pace(1) - cu);
    const ay = (260 * (gy - cy) + 28 * (pace(2) - cv)) * hold - 9 * (1 - hold);
    const spin = (220 * (ga - Math.atan2(sy, sx)) + 24 * (pace(3) - turning / inertia)) * hold;
    for (let i = 0; i <= N; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(N, i + 1);
      let tx = X[b] - X[a];
      let ty = Y[b] - Y[a];
      const l = Math.sqrt(tx * tx + ty * ty) || 1;
      tx /= l;
      ty /= l;
      const free = X[i] > 0 ? 1 : 0;
      const u = U[i] + (fx[i] + ax - spin * (Y[i] - cy) * free) * dt;
      const v = V[i] + (fy[i] + (ay + spin * (X[i] - cx)) * free) * dt;
      const gust = 1.1 * Math.sin(6 * (X[i] - gx) + 14 * t * AIR) * ss(0.1, 0.3, t) * (1 - ss(0.75, 0.9, t)) * tx;
      const k = 2.2 * mix(0.5, 1.4, i / N) * (1 + 0.06 / Math.max(0.004, Y[i] + FALL));
      const across = v * tx - u * ty - gust;
      const vn = across / (1 + k * Math.abs(across) * dt) + gust;
      const vt = u * tx + v * ty;
      px[i] = X[i];
      py[i] = Y[i];
      X[i] += (vt * tx - vn * ty) * dt;
      Y[i] += (vt * ty + vn * tx) * dt;
    }
    // Keep its length. What is still in the pile stays flat.
    for (let q = 0; q < 4; q++) {
      for (let r = 0; r < N; r++) {
        const i = q % 2 ? N - 1 - r : r;
        const dx = X[i + 1] - X[i];
        const dy = Y[i + 1] - Y[i];
        const l = Math.sqrt(dx * dx + dy * dy);
        const e = (l - h) / l / 2;
        X[i] += dx * e;
        Y[i] += dy * e;
        X[i + 1] -= dx * e;
        Y[i + 1] -= dy * e;
      }
      for (let i = 0; i <= N; i++) Y[i] = X[i] < 0 ? 0 : Math.max(Y[i], -FALL);
    }
    for (let i = 0; i <= N; i++) {
      U[i] = (X[i] - px[i]) / dt;
      V[i] = (Y[i] - py[i]) / dt;
      if (Y[i] < -FALL + 1e-6) U[i] /= 1 + 8 * dt;
    }
  }

  /** Write down one moment, on a smooth curve through the points. */
  function note(m: number, gx: number, gy: number) {
    for (let j = 0; j <= ALONG; j++) {
      const s = (j / ALONG) * N;
      const i = Math.min(N - 1, Math.floor(s));
      const t = s - i;
      const at = (A: Float64Array): V2 => {
        const d0 = i ? (A[i + 1] - A[i - 1]) / 2 : A[1] - A[0];
        const d1 = i < N - 1 ? (A[i + 2] - A[i]) / 2 : A[N] - A[N - 1];
        const a = 2 * A[i] - 2 * A[i + 1] + d0 + d1;
        const b = 3 * A[i + 1] - 3 * A[i] - 2 * d0 - d1;
        return [((a * t + b) * t + d0) * t + A[i], (3 * a * t + 2 * b) * t + d0];
      };
      const [x, dx] = at(X);
      const [y, dy] = at(Y);
      const l = Math.hypot(dx, dy) || 1;
      out.set([x - gx, y - gy, dx / l, dy / l], (m * (ALONG + 1) + j) * 4);
    }
  }
}

// ---- Paper that lies

/** A pile repeats after this height, so one piece of it is enough for any pile, and it can rise or sink for ever. */
const LOOP = 1.2;

/**
 * One repeat of a pile: a few sheets at a time as one slab, slabs in bundles,
 * each laid down a little carelessly, and a hole punched through them all.
 * Vertex: place in a perfectly square pile, normal, then the coordinate the
 * engraving follows, the tone of the slab (negative on the wall of the hole)
 * and how far it lies out of line. The outside comes first, `sides` indices,
 * then the wall of the hole, slab by slab. `feet` is how far down each slab
 * ends.
 */
type Pile = { m: Mesh; sides: number; feet: number[] };
function* pile(g: Gfx): Generator<void, Pile> {
  const r = rng(11);
  const slabs: { top: number; foot: number; dx: number; dz: number; turn: number; tone: number }[] = [];
  let bundle = { x: 0, z: 0, a: 0, tone: 1, left: 0 };
  for (let y = 0; y < LOOP - 1e-6; ) {
    if (!bundle.left) bundle = { x: (r() - 0.5) * 0.05, z: (r() - 0.5) * 0.05, a: (r() - 0.5) * 0.05, tone: 0.72 + 0.4 * r(), left: 3 + Math.floor(r() * 6) };
    bundle.left--;
    let h = 0.012 + 0.03 * r() * r();
    if (LOOP - y - h < 0.012) h = LOOP - y;
    const stray = r() < 0.12 ? 0.05 : 0.008;
    const dx = bundle.x + (r() - 0.5) * stray;
    const dz = bundle.z + (r() - 0.5) * stray;
    const turn = bundle.a + (r() - 0.5) * stray * 0.6;
    slabs.push({ top: -y, foot: -y - h, dx, dz, turn, tone: bundle.tone * (0.86 + 0.2 * r()) });
    y += h;
  }
  const X = 0.5;
  const Z = LONG / 2;
  const faces: [V2, V2, V3][] = [
    [[-X, Z], [X, Z], [0, 0, 1]],
    [[X, Z], [X, -Z], [1, 0, 0]],
    [[X, -Z], [-X, -Z], [0, 0, -1]],
    [[-X, -Z], [-X, Z], [-1, 0, 0]],
  ];
  const up: V3 = [0, 1, 0];
  const SEG = 96;
  // Four faces and a rim on the outside, two rings of faces in the hole.
  const v = new Float32Array(slabs.length * (4 * 8 + (SEG + 1) * 4) * 10);
  const sides = slabs.length * 4 * 12;
  const idx = new Uint32Array(sides + slabs.length * SEG * 12);
  let n = 0;
  let outside = 0;
  let wall = sides;
  const quad = (at: number, a: number, b: number, c: number, d: number) => {
    idx[at] = a;
    idx[at + 1] = idx[at + 4] = b;
    idx[at + 2] = idx[at + 3] = c;
    idx[at + 5] = d;
  };
  const slab = ({ top, foot, dx, dz, turn, tone }: (typeof slabs)[number]) => {
    const put = (x: number, at: number, z: number, m: V3, follow: number, k = 1) => {
      const q = n * 10;
      v[q] = x;
      v[q + 1] = at;
      v[q + 2] = z;
      v[q + 3] = m[0];
      v[q + 4] = m[1];
      v[q + 5] = m[2];
      v[q + 6] = follow;
      v[q + 7] = k < 1 ? -tone : tone;
      v[q + 8] = (dx - z * turn) * k;
      v[q + 9] = (dz + x * turn) * k;
      return n++;
    };
    // Its edges, and the rim of its upper side, seen where the slab above does not cover it.
    const RIMMED = 0.045;
    const inset = (c: V2) => put(c[0] - Math.sign(c[0]) * RIMMED, top, c[1] - Math.sign(c[1]) * RIMMED, up, top + RIMMED);
    for (const [p, q, m] of faces) {
      quad(outside, put(p[0], top, p[1], m, top), put(q[0], top, q[1], m, top), put(p[0], foot, p[1], m, foot), put(q[0], foot, q[1], m, foot));
      quad(outside + 6, put(p[0], top, p[1], up, top), put(q[0], top, q[1], up, top), inset(p), inset(q));
      outside += 12;
    }
    // The same in the hole, where they lie a little closer together.
    for (let i = 0; i <= SEG; i++) {
      const c = Math.cos((i / SEG) * TAU);
      const s = Math.sin((i / SEG) * TAU);
      const ring = (k: number, at: number, m: V3, follow: number) => put(HOLE[0] + k * c, at, HOLE[1] + k * s, m, follow, 0.5);
      const a = ring(R, top, [-c, 0, -s], top);
      ring(R, foot, [-c, 0, -s], foot);
      ring(R, top, up, top);
      ring(R + 0.03, top, up, top + 0.03);
      if (i < SEG)
        for (const q of [a, a + 2]) {
          quad(wall, q, q + 1, q + 4, q + 5);
          wall += 6;
        }
    }
  };
  for (let i = 0; i < slabs.length; i++) {
    if (i % 7 === 0) yield;
    slab(slabs[i]);
  }
  yield;
  return { m: g.mesh(v, idx, [3, 3, 4]), sides, feet: slabs.map((q) => -q.foot) };
}

/** The sheets. Every one is the same grid; the last one lies on top and never leaves. */
function sheets(g: Gfx): Mesh {
  const v: number[] = [];
  const idx: number[] = [];
  const [NX, NZ] = [14, 18];
  for (let s = 0; s <= SHEETS; s++)
    for (let x = 0; x <= NX; x++)
      for (let z = 0; z <= NZ; z++) {
        const q = v.length / 3;
        v.push(x / NX - 0.5, (z / NZ - 0.5) * LONG, s);
        if (x < NX && z < NZ) idx.push(q, q + 1, q + NZ + 1, q + NZ + 1, q + 1, q + NZ + 2);
      }
  return g.mesh(v, idx, [3]);
}

type Cord = { m: Mesh; v: Float32Array };
/** The string: a band of colour between two of ink, and the same from behind. Where it runs is worked out in hang(). */
function string(g: Gfx): Cord {
  const v: number[] = [];
  const idx: number[] = [];
  const cell = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, c, b, d);
  for (let i = 0; i < DOWN; i++) {
    const q = i * 8;
    for (let j = 0; j < 8; j++) v.push(0, 0, 0, 0, 1, 0, 0, j < 6 ? 0 : 1, 0, j < 4 ? 0 : 3);
    if (i < DOWN - 1) {
      for (const a of [q, q + 2, q + 4]) cell(a, a + 1, a + 8, a + 9);
      for (const a of [q, q + 2, q + 6]) cell(a, a + 8, a + 1, a + 9);
    }
  }
  const all = new Float32Array(v);
  return { m: g.mesh(all, idx, LAYOUT, true), v: all };
}

/** What all the reading was for, and a paper ring round the hole. */
function* print(g: Gfx): Generator<void, Mesh> {
  const o = new Geo();
  const up = m4.X(-Math.PI / 2);
  const M = m4.mul(m4.T(0.022, 0.012, 0.098 - NUM), up);
  const all = letters("$208K", 0.275, { center: true, steps: 4 }).c;
  yield;
  o.extrude(all, 0.004, 0, 0, { M });
  yield;
  for (const [r, h, mat] of [[1.4, 0.002, 0], [1.35, 0.003, 1]]) {
    o.lathe([[0, R * r], [h, R * r, 1], [h, R]], m4.mul(m4.T(HOLE[0], 0.001, HOLE[1]), up), 0, mat, 96);
    yield;
  }
  return o.mesh(g);
}

/** A light matrix that puts everything outside the shadow map: lit. */
const AWAY = m4.T(9, 9, 0);
/** A shadow map for one pile. The common ones have four times the pixels, and take as long to clear as this whole world to draw. */
function umbra({ gl }: Gfx): Shadow {
  const size = 768;
  const tex = gl.createTexture()!;
  const fb = gl.createFramebuffer()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT16, size, size);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fb, size, L: AWAY };
}

// ---- Shaders

/** Light on paper: uTone is the light where it begins and where it is full, then the tone at each. crisp() drops lines thinner than a pixel or so, which would break up into dots: shade ends in solid ink and light in bare paper. */
const LIT =
  ENG +
  `
in vec3 vP,vN;in vec4 vH;out vec4 o;
uniform vec3 uEye,uKey,uInk,uPaper;uniform vec4 uTone;uniform float uP,uPx;
float lit(vec3 N){return mix(uTone.z,uTone.w,smoothstep(uTone.x,uTone.y,dot(N,uKey)));}
float crisp(float t){float m=1.15/uP;return t+.3*(smoothstep(.96-m,1.04-m,t)-1.+smoothstep(m-.04,m+.04,t));}
`;
/** A pile, uSize times as large as it is made: uAt is the middle of its top, uY its foot, how far its pattern has moved up, and how untidy it is. It is neat at its foot, so the hole ends in a clean circle. */
const PILE_V = `
layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec4 aH;
uniform mat4 uVP;uniform vec3 uAt,uY;uniform float uSize;out vec3 vP,vN;out vec4 vH;
void main(){vec3 p=aP;p.y=clamp(p.y+uY.y,uY.x,0.);p.xz+=aH.zw*uY.z*smoothstep(0.,.35,p.y-uY.x)*smoothstep(0.,.08,-p.y);vH=vec4(aH.xy,-p.y,0.);p=p*uSize+uAt;vP=p;vN=aN;gl_Position=uVP*vec4(p,1.);}`;
const PILE_F =
  LIT +
  `uniform vec2 uDark;uniform vec3 uY;
void main(){
 float D=distance(uEye,vP),t;
 if(vH.y>0.){ // what sticks out and faces up is bare paper, or it would be too thin to shade; further down it is dark
  t=1.-smoothstep(uDark.x,uDark.y,vH.z);t=vN.y<.5?crisp(lit(vN)*vH.y*t):uY.z>0.?t*3.-1.6:-1.;}
 else{ // the wall of the hole: dark at rest; as we fall every slab has its own tone, bright near its mouth and near us, dark far below. Slivers of paper that stick out are too thin to shade: they are lit or not
  t=vN.y>.5?smoothstep(.066,.12,-uY.x):mix(.3,1.,smoothstep(-.5,.5,dot(vN,uKey)))*smoothstep(.55,1.15,-vH.y)*mix(.3,1.,smoothstep(.07,.45,-uY.x));
  t*=mix(1.,.16,smoothstep(.34,2.,min(D,vH.z)));}
 o=vec4(t<0.?uInk:mix(uInk,uPaper,eng(vH.x,mix(D/uPx,gr(vH.x),.5),t,uP)),1.);}`;
/**
 * A page. aP says how far along it, how far across, and which one. Of every
 * page: uC the place of its middle and its length the way it flies, uH that
 * way and its moment in the flight, uN what is up to it and whether it has
 * landed, uE the way it flies as seen from the page. It bends along that way
 * and is straight across it, like any flat paper: nothing stretches. uSize is
 * how large it is, against one that has unfolded. uGrow
 * draws it that many pixels larger and a little further from the eye, for an
 * outline. uUmbra draws it as large as its shadow, which grows as it comes down.
 */
const PAGE_V = `
layout(location=0) in vec3 aP;
uniform mat4 uVP,uL;uniform highp sampler2D uFly;uniform vec4 uC[${SHEETS + 1}],uH[${SHEETS + 1}],uN[${SHEETS + 1}];uniform vec2 uE[${SHEETS + 1}];uniform vec3 uEye;uniform float uSize,uGrow,uPx,uUmbra;
out vec3 vP,vN;out vec4 vS,vH;
vec4 row(int m,float l){float c=l*${ALONG}.;int i=int(min(c,${ALONG - 1}.));return mix(texelFetch(uFly,ivec2(i,m),0),texelFetch(uFly,ivec2(i+1,m),0),c-float(i));}
void main(){
 int i=int(aP.z+.5);vec4 C=uC[i],H=uH[i];vec3 N=uN[i].xyz,B=cross(H.xyz,N);vec2 e=uE[i],r=vec2(-e.y,e.x),q=aP.xy*uSize*mix(1.,min(uN[i].w*1.6,1.04),uUmbra);
 float l=.5+dot(q,e)/C.w,c=clamp(l,0.,1.),f=min(floor(H.w),${TIMES - 1}.);
 vec4 b=mix(row(int(f),c),row(int(f)+1,c),H.w-f);vec2 t=normalize(b.zw),p=(b.xy+t*(l-c))*C.w;
 vP=C.xyz+H.xyz*p.x+N*p.y+B*dot(q,r);vN=N*t.x-H.xyz*t.y;
 if(uGrow>0.){q=uGrow*distance(uEye,vP)/uPx*sign(q)*step(vec2(.499,${(LONG / 2 - 0.001).toFixed(4)}),abs(aP.xy));vP+=(H.xyz*t.x+N*t.y)*dot(q,e)+B*dot(q,r);vP+=normalize(vP-uEye)*(i==${SHEETS}?.003:.014);}
 vS=uL*vec4(vP,1.);vH=vec4(aP.xy,uN[i].w,step(${SHEETS - 0.5},aP.z));gl_Position=uVP*vec4(vP,1.);}`;
/**
 * The face of a page, under an engraving that follows the bend. The page on
 * top is full of rows of print, the others have a title and a few lines, high
 * up: what one sheet covers of the next is then plain paper. A sheet in the
 * dark keeps a light edge, or it would run into the ground. Only sheets that
 * come down on the second pile take a shadow, all black: it is where the next
 * one will lie. An outline or a shadow is the same page, uInked all over: that
 * costs nothing. With SHADED it can draw every sheet, and does so until the
 * two quicker ones are there. On phones a shader is a third slower if it only
 * has the code to look up a shadow, and also if it throws pixels away: then a
 * sheet does not hide those under it before they are worked out. So those that
 * have LANDED, where no paper is missing, have a shader that does not.
 */
const PAGE_F =
  LIT +
  `
#ifdef SHADED
in vec4 vS;` +
  SHADOW +
  `
#endif
uniform float uInked;
// Where there is no paper: a sheet still in the pile, and the punched hole of the page on top (vH.w is 1 there), whose edge is under the ring. Sheets in the air show none: one hole in the picture is the way on.
bool gone(){return vH.w<.5?max(abs(vP.x)-.47,abs(vP.z)-.617)<0.&&abs(vP.y)<.1:distance(vH.xy,vec2(${HOLE[0]},${HOLE[1]}))<${R * 1.05};}
#ifdef LANDED
#define TOP false
#else
#define TOP vH.w>.5
#endif
// How much of a pixel at x, w wide, lies between a and b.
float span(float x,float a,float b,float w){return clamp((x-a)/w+.5,0.,1.)*clamp((b-x)/w+.5,0.,1.);}
void main(){
#ifndef LANDED
 if(gone())discard;
 if(uInked>0.){o=vec4(uInk,1.);return;}
#endif
 vec3 N=normalize(vN),E=uEye-vP;float D=length(E),f=dot(N,E)/D;if(f<0.){N=-N;f=-f;}
 vec2 dx=dFdx(vH.xy),dy=dFdy(vH.xy),w=abs(dx)+abs(dy),g=sqrt(dx*dx+dy*dy); // how much of the page a pixel covers
 vec2 e=(vec2(.5,${LONG / 2})-abs(vH.xy))/g;float k=dot(N,uKey);
 float edge=step(min(min(e.x,e.y),.5*f/max(gr(f),1e-6)),.6*uP),t=max(max(crisp(mix(uTone.z,uTone.w,smoothstep(uTone.x,uTone.y,k))),.5*smoothstep(0.,.8,-k)),edge),s=1.;
#ifdef SHADED
 if(uTx>0.){s=shadow(vS,1.);s=max(edge,mix(1.,clamp((s-.5)/max(fwidth(s),.02)+.5,0.,1.),vH.z));}
#endif
 // Print: on the top page three blocks of rows, on the others a title and one block. The last row of a block is short.
 float r=vH.y/${ROW},i=floor(r),wr=w.y/${ROW};bool top=TOP;
 vec2 rows=top?i<-6.?vec2(-11,-7):i<7.?vec2(1,7):vec2(8,11):vec2(-8,-4);float from=top?-.05:-.36;
 float print=span(vH.x,from,i<rows.y-1.?.41+.03*sin(i*9.):mix(from,.41,.45),w.x)*span(r,rows.x,rows.y,wr)*clamp((.18-abs(fract(r)-.5))/wr+.5,0.,1.);
 if(!top)print+=span(vH.x,-.36,.02,w.x)*span(vH.y,-.53,-.46,w.y);
 o=vec4(mix(uInk,uPaper,min(eng(vH.y,mix(D/uPx,g.y,.5),t,uP)*s,1.-print)),1.);
}`;
/**
 * A tower of filings, read at inhuman speed, and the one number in it worth
 * finding. The line is the highlighter, then the string through the punched
 * hole. The hole goes down through the whole pile: that is the way on.
 */
export class Filings extends World {
  detail: World["detail"] = [[-0.05, 0.19, 0.13], 0.56];
  private p: Record<"pile" | "shaded" | "page" | "landed", Prog>;
  private pile!: Pile;
  private pages!: Mesh;
  private flight!: WebGLTexture;
  private umbra: Shadow;
  private print!: Mesh;
  private string!: Cord;
  /** How it hung when it was last worked out, and from where we looked. */
  private hung: number[] = [];
  private marker: Mesh | null = null;
  private laid!: Laid;
  private mats!: Packed;
  private print2!: Packed;
  /** Where along it the marker comes down on the page. */
  private lands = 0;
  private shine: Packed[] = [];
  private key: V3 = v3.norm([-0.3, 0.92, 0.36]);

  private plan = NARROW;
  /** Middle of the top of the second pile. */
  private low: V3 = [0, 0, 0];
  /** The way of the sheets over the ground: time, x, z. */
  private way: number[][] = [];
  /** How far down each pile is lit: as far as the words leave room. */
  private reach: V2 = [3, 0.6];
  /** How fast time goes for the sheets. */
  private tempo = 1;

  /** Seconds of reading. It begins somewhere in the middle, with one sheet high up and the next one leaving: a clear picture, for those who see only one. */
  private clock = 40 * PHRASE + 0.2;
  /** Sheets that have left the first pile, and landed on the second. */
  private dealt = 0;
  private landed = 0;
  private uC = new Float32Array((SHEETS + 1) * 4);
  private uH = new Float32Array((SHEETS + 1) * 4);
  private uN = new Float32Array((SHEETS + 1) * 4);
  private uE = new Float32Array((SHEETS + 1) * 2);
  private deep = SHALLOW;
  /** Height of the tall pile against its full height. */
  private grown = 1;
  /** From afar there is only the tall pile, a clear picture for a small window. How far the other one and the sheets in the air have unfolded. */
  private open = 1;
  /** How much of the marker and of the string is there, and how far the string is wound round the hole, 0 to 1. */
  private drawn = 1;
  private strung = 1;
  private wound = 0;
  /** Where along the marker the light is. */
  private glint = 9;
  private go = 0;

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.p = {
      pile: g.program(PILE_V, PILE_F),
      shaded: g.program(PAGE_V, "#define SHADED\n" + PAGE_F),
      page: g.program(PAGE_V, PAGE_F),
      landed: g.program(PAGE_V, "#define SHADED\n#define LANDED\n" + PAGE_F),
    };
    // A driver that works beside us has the quicker ones as soon, and a large one would hold it up at its first use.
    if (!g.aside) this.first = [this.p.pile, this.p.shaded, k.flatP, k.solidP];
    this.umbra = umbra(g);
    this.pose(SHEETS, [0, 0, 0], 0, [0, 0], 0, 0, 0);
  }

  *layout(env: Env) {
    this.flight ??= yield* fly(this.g);
    yield;
    this.pile ??= yield* pile(this.g);
    yield;
    this.pages ??= sheets(this.g);
    yield;
    this.string ??= string(this.g);
    this.print ??= yield* print(this.g);
    yield;
    const { W, H, phone } = env;
    const plan = (this.plan = phone ? NARROW : WIDE);
    const { box } = plan;
    const free: Rect = phone ? env.free : { x0: 0, y0: 54, x1: W - 26, y1: H - 10 };
    const wide = (free.x1 - free.x0 - 10) / (box.x1 - box.x0);
    const high = (free.y1 - free.y0) / (box.y1 - box.y0);
    // px is the width of a page. A tall phone has height to spare: there the sheets fly higher too.
    const fits = phone ? Math.min(wide, high) : Math.min(wide, high, W * 0.26, H * 0.43, (free.x1 - env.words.x1 - 16) / 2.35);
    const px = Math.min(fits, 470); // on a page any larger every line of print that flies past is a flash of its own
    const tall = phone ? clamp(high / px, 1, 1.25) : 1;
    const spare = phone ? (high - tall * px) * (box.y1 - box.y0) : 0;
    const at: V2 = [free.x1 - 4 - box.x1 * px, free.y0 - box.y0 * tall * px + spare * 0.4 + (fits - px) * 0.8];
    // A short lens: a tower wants to be looked down on, and to make you dizzy.
    this.rest(env, { focus: [HOLE[0], 0, HOLE[1]], at, px, yaw: YAW, pitch: plan.pitch, f: px * 2.12 });
    this.hole = R;
    this.turn(0);
    // We come in by the middle of the picture, from far enough back to see all of it at once.
    this.axis = [this.X[0] + (box.x0 + box.x1) / 2, this.X[1] - tall * mix(box.y0, box.y1, 0.55)];
    this.win = (phone ? W * 0.62 : H * 0.56) / px;
    this.e = this.dt * 0.4;
    // From afar there is only the tall pile: its middle, as high as it then is.
    this.centre([0, -0.3, 0.2]);
    // A bigger sheet takes longer to fall the same number of its own lengths. It also covers more of the screen, and must not flash.
    this.tempo = Math.min(0.9, (150 / px) ** 0.75);

    // Where a point of the picture lies in the scene, h up from the top page.
    const eye = m4.pt(this.Si, this.X);
    const place = ([x, y]: V2, h: number) => {
      const p = this.seen(at[0] + x * px, at[1] + y * tall * px);
      return v3.mix(eye, p, (h - eye[1]) / (p[1] - eye[1]));
    };
    const low = (this.low = place(plan.low, -plan.drop));
    const between = plan.way.map((q, i) => {
      const [t, , h] = WIND[i + 1];
      const p = place(q, (h * plan.drop) / FALL);
      return [t, p[0], p[2]];
    });
    this.way = [[0, 0, 0], ...between, [1, low[0], low[2]]];
    this.reach = [this.room(env, -0.5, 0, 0.2), Math.min(1.2, this.room(env, low[0] - 0.5, low[2], plan.drop) - plan.drop)];

    // For the print, the ring, the marker and the string.
    const even = { lo: 0.93, hi: 0.93 };
    this.mats = this.k.pack([flat(INK), { ...MAT.pale, from: -0.3, full: 0.4, cast: 0 }, { ...line(this.lineIn), cast: 0 }, { ...line(ORANGE), ...even, cast: 0, under: { light: this.lineOut, ...even } }]);
    this.hung.length = 0;
    // Where it lies on the page it prints: a highlighter behind the number.
    this.print2 = this.k.pack(Array(3).fill({ ...line(ORANGE), cast: 0 }));
    this.shine = [0.25, 0.55, 0.9].map((v) => this.k.pack(Array(3).fill({ ...line(ORANGE), dark: ORANGE, light: CREAM, lo: v, hi: v, cast: 0 })));
    yield;
    this.mark();
  }

  /** How deep the front of a pile can be seen before it comes too near the words or the chat button. x0 is its left edge, z how far down the page it stands. */
  private room(env: Env, x0: number, z: number, from: number) {
    // Letters begin a quarter down their line. Leave them 12 pixels of air.
    const busy = [...env.lines.map((r) => ({ ...r, y0: r.y0 + (r.y1 - r.y0) / 4 })), env.ask];
    const see = (x: number, y: number): V2 => {
      const p = m4.pt(this.St, [x, y, LONG / 2 + z + 0.04]);
      const k = this.f / (this.X[2] - p[2]);
      return [this.c[0] + (p[0] - this.X[0]) * k, this.c[1] - (p[1] - this.X[1]) * k];
    };
    for (let d = from; d < 3; d += 0.05) {
      const a = see(x0 - 0.035, -d);
      const b = see(x0 + 1.035, -d);
      for (let i = 0; i <= 12; i++) {
        const [x, y] = [mix(a[0], b[0], i / 12), mix(a[1], b[1], i / 12)];
        if (busy.some((r) => x > r.x0 - 12 && x < r.x1 + 12 && y > r.y0 - 12 && y < r.y1)) return d;
      }
    }
    return 3;
  }

  /** A point k radii from the middle of the hole, at angle a as seen by the camera, y up. */
  private rim(a: number, k: number, y: number): V3 {
    return [HOLE[0] + R * k * Math.cos(a - YAW), y, HOLE[1] - R * k * Math.sin(a - YAW)];
  }

  /** The marker: in from the right, facing us, a broad stroke behind the number, and round to the edge of the hole. */
  private mark() {
    const up: V3 = [0, 1, 0];
    const eye = m4.pt(this.Si, this.X);
    const air = (p: V3, w: number, turn = 1): Knot => ({ p, w, up: v3.mix(up, v3.norm(v3.sub(eye, p)), turn) });
    const page = (x: number, z: number, w: number): Knot => ({ p: [x, 0.006, z - NUM], w, up });
    const o = new Geo();
    this.laid = this.lay(
      o,
      [
        air(v3.mix([2.1, 0.1, -0.3 - NUM], eye, 0.42), 0.1),
        air([1.12, 0.2, -0.06 - NUM], 0.098),
        air([0.72, 0.06, -0.005 - NUM], 0.104, 0.4),
        page(0.4, 0, 0.112),
        page(0, 0, 0.114),
        page(-0.2, 0.002, 0.11),
        page(-0.345, 0.03, 0.078),
        page(-0.415, 0.115, 0.042),
        page(-0.42, 0.18, 0.022),
        { p: this.rim(this.outA, 1.12, 0.009), w: STRING, up },
        { p: this.rim(this.outA, 0.98, 0.0045), w: STRING, up },
      ],
      0,
      2,
      { to: false, thick: 0.012, smooth: 6 },
    );
    const { P, S } = this.laid;
    const edge = P.findIndex((q) => q[0] < 0.5 && q[1] < 0.03);
    this.lands = S[edge] / S[S.length - 1];
    this.g.free(this.marker);
    this.marker = o.mesh(this.g);
  }

  /** The piece of the marker between two shares of its length. */
  private stretch(a: number, b: number) {
    const { S } = this.laid;
    const n = S.length - 1;
    const at = (k: number) => {
      const i = S.findIndex((s) => s >= k * S[n]);
      return i < 0 ? n : i;
    };
    const ring = this.marker!.n / n;
    return { first: at(a) * ring, count: Math.max(0, at(b) - at(a)) * ring };
  }

  /**
   * The string in the hole. It begins under the end of the marker and goes
   * over the edge with it. At rest it drops straight to the floor; as the hole
   * gets deeper it winds once round the wall, hanging clear of it, and turns
   * over on its way: its two faces have different inks. Its ink border begins
   * `edge` wide for every unit of distance from the eye.
   */
  private hang(eye: V3, edge: number) {
    const { deep, wound, strung, hung, string } = this;
    if (hung[0] === deep && hung[1] === wound && hung[2] === strung && Math.hypot(eye[0] - hung[3], eye[1] - hung[4], eye[2] - hung[5]) < 0.03) return;
    this.hung = [deep, wound, strung, ...eye];
    const long = Math.hypot(deep, wound * TAU * R);
    const loose = (t: number) => Math.sin(Math.PI * t) * ss(SHALLOW, 0.5, deep);
    const turn = (t: number) => this.outA - YAW + wound * TAU * ss(0, 1, t);
    const at = (t: number): V3 => {
      const over = Math.min(t / 0.08, 1);
      const fall = Math.max(0, t - 0.08);
      const r = R * (mix(1.06, 0.93, 1 - (1 - over) ** 2) + 0.06 * fall - 0.36 * loose(t));
      return [HOLE[0] + r * Math.cos(turn(t)), mix(0.0052, -0.004, over ** 3) - ((deep - 0.004) * fall) / 0.92, HOLE[1] - r * Math.sin(turn(t))];
    };
    for (let i = 0; i < DOWN; i++) {
      const t = Math.min(i / (DOWN - 1), strung);
      const p = at(t);
      const ahead = v3.norm(v3.sub(at(t + 0.002), at(t - 0.002)));
      const side = v3.norm(v3.cross(ahead, v3.mix([0, 1, 0], [-Math.cos(turn(t)), 0, Math.sin(turn(t))], ss(0, 0.08, t))));
      const over = Math.PI * ss(0.3, 0.62, t);
      const across = v3.add(v3.mul(side, Math.cos(over)), v3.mul(v3.cross(ahead, side), Math.sin(over)));
      const w = mix(STRING, RIM * R, ss(0, 0.8, t)) + 0.009 * loose(t);
      const rim = w + mix(edge * v3.len(v3.sub(p, eye)), 0.35 * w, ss(0.08, 0.5, t));
      [-rim, -w, w, rim, -w, w, -w, w].forEach((k, j) => {
        const q = (i * 8 + j) * 10;
        for (const c of [0, 1, 2]) string.v[q + c] = p[c] + across[c] * k;
        string.v[q + 6] = t * long;
      });
    }
    this.g.refill(string.m, string.v);
  }

  /** Turn the scene about the hole: k = 0 is three quarters from above, 1 is straight down. */
  private turn(k: number) {
    const { pitch, lean } = this.plan;
    const spin = m4.mul(m4.X(mix(pitch, Math.PI / 2, k)), m4.Y(YAW));
    const at: V3 = [this.X[0], this.X[1], this.X[2] - this.dt];
    const tip = (q: number): M4 => [1, 0, 0, 0, 0, 1, 0, 0, -lean[0] * q, -lean[1] * q, 1, 0, 0, 0, 0, 1];
    this.St = m4.all(m4.T(...at), tip(1 - k), spin, m4.T(-HOLE[0], 0, -HOLE[1]));
    this.Si = m4.all(m4.T(HOLE[0], 0, HOLE[1]), m4.rigidInv(spin), tip(k - 1), m4.T(-at[0], -at[1], -at[2]));
  }

  update(t: number, dt: number) {
    const { leave, arrive } = this;
    this.umbra.L = AWAY;
    this.turn(ss(0, 0.2, leave));
    this.deep = mix(SHALLOW, DEEP, ss(0.04, 0.44, leave));
    this.wound = ss(0.04, 0.24, leave);
    this.grown = mix(0.4, 1, ss(0.56, 0.95, arrive));
    this.open = ss(0.19, 0.44, arrive);
    this.drawn = Math.min(1, 0.1 + 0.6 * ss(0, 0.46, arrive) + 0.31 * ss(0.46, 0.78, arrive));
    this.strung = ss(0.79, 0.92, arrive);
    this.glint = 0.55 + 0.5 * (t % 5.2);
    this.go -= dt * 0.05;
    // As we leave, the sheets hang in the air.
    this.clock += dt * this.tempo * mix(1, 0.1, ss(0, 0.12, leave));
    let n = Math.floor(this.clock / PHRASE) * BEATS.length;
    while (leaves(n + 1) <= this.clock) n++;
    this.dealt = n + ss(0, 0.3, this.clock - leaves(n));
    this.landed = 0;
    for (let i = 0; i < SHEETS; i++) this.landed += this.send(i, n - i, this.landed);
    this.landed += n - SHEETS;
  }

  /** Put sheet n where it is by now; `above` have landed on it. Returns how far it has landed itself, 0 to 1. */
  private send(i: number, n: number, above: number) {
    const r = rng(1 + (n % 9973) * 7919);
    const odd = (by: number) => (r() - 0.5) * by;
    const { way, low } = this;

    // The last of a phrase is caught by the air: time nearly stands still for it, and it rocks like a leaf.
    const late = this.clock - leaves(n);
    const since = late - CAUGHT;
    const [slow, end] = [0.35, HANG / STILL];
    const past = (x: number) => (x <= 0 ? 0 : x < 1 ? x * x * x - (x * x * x * x) / 2 : x - 0.5); // the area under a smooth step
    const caught = n % BEATS.length === LAST;
    const rock = caught ? ss(0, 0.6, since) * (1 - ss(end - 0.4, end + 0.3, since)) : 0;
    const u = clamp((late - (caught ? STILL * slow * (past(since / slow) - past((since - end) / slow)) : 0)) / AIR);
    const swing = rock * Math.sin(since * 4);

    // Which way it flies, and how much that is turning: it leans into the turn, as anything that flies does.
    const free = ss(0.16, 0.42, u) * (1 - ss(0.7, 0.95, u));
    const pace = (v: number): V2 => [glide(way, v + 0.02, 1) - glide(way, v - 0.02, 1), glide(way, v + 0.02, 2) - glide(way, v - 0.02, 2)];
    const v = clamp(u, 0.04, 0.92);
    const [a, b] = [pace(v), pace(v + 0.04)];
    const turn = (a[0] * b[1] - a[1] * b[0]) / (a[0] ** 2 + a[1] ** 2) / 0.04;
    const bank = (free * turn) / (6 + Math.abs(turn)) / Math.hypot(...a);
    const course = Math.atan2(a[1], a[0]) + odd(0.5) * free;
    const yaw = odd(0.7) * free + odd(0.06) + 0.3 * swing;
    const size = Math.abs(Math.cos(course - yaw)) + Math.abs(Math.sin(course - yaw)) * LONG;

    // High up it follows the picture. Lower down its height over the pile is that of the simulation, so that it touches where it should.
    const drop = -low[1];
    const h = glide(WIND, u, 2);
    const y = mix((h * drop) / FALL, (h + FALL) * size - drop, ss(0.55, 0.85, u)) + (n % 2 ? 0.07 : -0.05) * free + rock * (0.02 + 0.04 * Math.cos(since * 8));
    const side: V2 = [Math.cos(YAW), Math.sin(YAW)]; // to the right, as we see it
    const drift = 0.2 * swing + 0.05 * rock;
    const p: V3 = [glide(way, u, 1) + drift * side[0], y - 0.008 * (1 - u) - STEP * above, glide(way, u, 2) + drift * side[1]];
    const tilt: V2 = [-a[1] * bank - 0.45 * swing * side[0], a[0] * bank - 0.45 * swing * side[1]];
    const landed = ss(0.72, 0.9, u);
    this.pose(i, p, course, tilt, yaw, u * TIMES + 5 * swing, landed, this.open);
    return landed;
  }

  /** Set the numbers a sheet is drawn from. course is the way it flies, tilt which way what is up to it leans, yaw how far it has turned on the spot, moment its shape. */
  private pose(i: number, p: V3, course: number, tilt: V2, yaw: number, moment: number, landed: number, size = 1) {
    const N = v3.norm([tilt[0], 1, tilt[1]]);
    const ahead: V3 = [Math.cos(course), 0, Math.sin(course)];
    const H = v3.norm(v3.sub(ahead, v3.mul(N, v3.dot(ahead, N))));
    const e: V2 = [Math.cos(course - yaw), Math.sin(course - yaw)];
    this.uC.set([...p, (Math.abs(e[0]) + Math.abs(e[1]) * LONG) * size], i * 4);
    this.uH.set([...H, moment], i * 4);
    this.uN.set([...N, landed], i * 4);
    this.uE.set(e, i * 2);
  }

  /** The only shadows: of sheets coming down, on the second pile. */
  shade() {
    const s = this.umbra;
    this.k.shade(s, [], this.key, this.low, 0.95);
    this.paper({ uVP: s.L, uGrow: 0, uUmbra: 1, uInked: 1 }, 0, SHEETS);
  }

  /**
   * The tall pile is pushed up from below as sheets leave its top, and grows
   * by pages that come in under the first. The low one sinks as sheets land,
   * so it never grows. `hole` is how deep to draw the hole's wall, `eye` how
   * high we are: what is above us we do not see.
   */
  private piles(u: Uniforms, hole: number, eye: number) {
    const { reach, low } = this;
    const tall = reach[0] * 1.02 * this.grown;
    this.g.use(this.p.pile, u);
    this.heap([0, -0.012, 0], 1, [reach[0] * 0.55, reach[0]], tall, this.dealt * STEP - tall, 1, hole, eye);
    if (this.open) this.heap([low[0], low[1] - STEP * 4.5 * this.open, low[2]], this.open, [reach[1] * 0.3, reach[1]], 1.2, -this.landed * STEP, 0, -1, eye);
  }
  private heap(uAt: V3, uSize: number, uDark: V2, tall: number, moved: number, untidy: number, hole: number, eye: number) {
    const { g, p } = this;
    const { m, sides, feet } = this.pile;
    const ring = (m.n - sides) / feet.length;
    const top = Math.min(0, eye);
    g.use(p.pile, { uAt, uSize, uDark });
    for (let y = moved - Math.floor(moved / LOOP) * LOOP; y > -Math.max(tall, hole); y -= LOOP) {
      if (y > -tall) {
        g.use(p.pile, { uY: [-tall, y, untidy] });
        g.draw(m, 0, sides);
      }
      if (y > -hole) {
        g.use(p.pile, { uY: [-hole, y, untidy] });
        // Only the slabs between us and the floor.
        let a = 0;
        while (a < feet.length && y - feet[a] > top) a++;
        let b = a;
        while (b < feet.length && y - (b ? feet[b - 1] : 0) > -hole) b++;
        g.draw(m, sides + a * ring, (b - a) * ring);
      }
    }
  }
  /** Sheets `from` to `to`, newest first; the last one is the page on top of the tall pile. `shaded`: with the shadow of those above them. */
  private paper(u: Uniforms, from: number, to: number, shaded = false) {
    const uSize = from < SHEETS ? this.open : 1;
    if (from >= to || !uSize) return;
    const { g, p, umbra } = this;
    g.tex(1, this.flight);
    if (shaded) g.tex(0, umbra.tex);
    g.gl.activeTexture(g.gl.TEXTURE0); // what everyone else expects to be active
    // Without a shadow uSh is any other picture: the map may be what is being drawn into.
    const quick = shaded ? p.landed : p.page;
    g.use(g.has(quick) ? quick : p.shaded, { ...u, uL: umbra.L, uSh: shaded ? 0 : 1, uTx: shaded ? 1 / umbra.size : 0, uFly: 1, uSize, uC: this.uC, uH: this.uH, uN: this.uN, uE: this.uE });
    const one = this.pages.n / (SHEETS + 1);
    g.draw(this.pages, from * one, (to - from) * one);
  }

  portal(): Portal {
    const M = m4.all(this.St, m4.T(HOLE[0], -this.deep, HOLE[1]), m4.Y(-YAW), m4.X(-Math.PI / 2), m4.S(R));
    return { p: [M[12], M[13], M[14]], r: R, M };
  }

  draw(v: View) {
    const { g, k } = this;
    const { vp, eye, px } = this.scene(v);
    const pitch = g.pitch(3.4);
    const marker = this.marker!;
    const o = { vp, eye, px, bones: k.ids, key: this.key, mats: this.mats, pitch, flow: this.go };
    k.solid(this.print, o);
    // Once it is whole, its outline stops at the hole, where the string goes on.
    k.halo(marker, { ...o, ...this.stretch(0, this.drawn < 1 ? this.drawn : 0.994) }, 1.2 * g.dpr, INK);
    k.solid(marker, { ...o, ...this.stretch(0, Math.min(this.drawn, this.lands)) });
    if (this.drawn > this.lands) k.solid(marker, { ...o, mats: this.print2, ...this.stretch(this.lands, this.drawn) });
    // Now and then light runs along it: three pieces, each shorter and brighter than the last.
    if (this.drawn === 1 && this.glint < 1.06) [0.055, 0.035, 0.016].forEach((w, i) => k.solid(marker, { ...o, ...this.stretch(this.glint - w, this.glint + w), mats: this.shine[i] }));

    if (this.strung > 0) {
      this.hang(eye, (1.2 * g.dpr) / px);
      g.gl.enable(g.gl.CULL_FACE);
      k.solid(this.string.m, o);
      g.gl.disable(g.gl.CULL_FACE);
    }
    const u = { uVP: vp, uEye: eye, uKey: this.key, uPx: px, uP: pitch, uInk: INK, uPaper: CREAM };
    // Every sheet has a black outline, just behind itself but before the next one.
    const edge = { ...u, uGrow: 2.5 * g.dpr, uUmbra: 0, uInked: 1 };
    this.paper(edge, 0, SHEETS);
    this.paper(edge, SHEETS, SHEETS + 1);
    const page = { ...u, uGrow: 0, uUmbra: 0, uInked: 0, uTone: [-0.1, 0.95, 0.03, 1.02] };
    let down = 0;
    while (down < SHEETS && !this.uN[down * 4 + 3]) down++;
    this.paper(page, 0, down);
    this.paper(page, down, SHEETS, true);
    this.paper(page, SHEETS, SHEETS + 1);
    // The wall of the hole goes on a little past the floor, which cuts it off clean.
    this.piles({ ...u, uTone: [-0.35, 0.6, 0.02, 1.02] }, this.deep + 0.01, eye[1]);
  }
}
