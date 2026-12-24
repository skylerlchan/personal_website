import { CREAM, ENG, flat, INK, MAT, SHADOW, type Kit, type Packed, type Shadow } from "../engrave";
import { Geo, LAYOUT } from "../geo";
import type { Gfx, Mesh, Prog } from "../gl";
import { clamp, m4, mix, spline, ss, TAU, v3, type M4, type V2, type V3 } from "../math";
import { RIM, World, type Env, type Portal, type View } from "../world";

/** Ship space: x forward, y up, z to its right, toward us. The envelope is two units long and hangs at the origin. */
const R = 0.385;
const GORES = 16;
/** Parts of the ship: each has its own matrix. */
const B = { hull: 0, nose: 1, tail: 2, frame: 3, sheave: 4, blade: 6, cable: 11, quad: 19, sling: 20 };
const PARTS = 22;
/** Materials, in the order the constructor packs them. */
const M = { cloth: 0, mech: 1, pale: 2, wood: 3, plank: 4, ink: 5, lip: 6, blade: 7 };
/** How far the nose is up at rest, and where we see the ship from: yaw and pitch. */
const TRIM = 0.11;
const VIEW: V2 = [-0.34, 0.16];
/** The fan in the tail fin: its middle and its radius. */
const FAN: V3 = [-0.8, 0.355, 0];
const FAN_R = 0.122;
const BLADES = 5;
/** Where the cables hold the envelope: along it, and round it from the top. */
const HOLD = [-0.48, -0.16, 0.16, 0.48];
const HOLD_A = 2.2;
/** The drone: its middle under the envelope, its motors from there, and the size of its rotors. The little one is QUAD times that. */
const FRAME: V3 = [-0.05, -0.525, 0];
const ARM: V3 = [0.4, 0.045, 0.27];
const ROTOR = 0.185;
const QUAD = 0.48;
/** How far under the little one its crate hangs. */
const SLING = 0.185;
/** Crates on each string of the rope: nineteen fill a honeycomb. It goes up the first string, down the second and so on, so their number is odd. */
const STRINGS = [3, 4, 5, 4, 3];
const CRATES = 19;
const LAST = STRINGS.length - 1;
const ROWS = Math.max(...STRINGS);
/** Half a crate, and the distance from one to the next, across and down: enough for them to turn on the rope and swing without touching. */
const BOX: V3 = [0.076, 0.051, 0.058];
const DX = 0.242;
const DY = 0.155;
/** Half the width of the rope, and the two sheaves it runs over: their radius and height. */
const ROPE = 0.023;
const SHEAVE = 0.045;
const SHEAVE_Y = FRAME[1] - 0.15;
/** Height of the top crate at its closest to the drone. */
const ROW_Y = SHEAVE_Y - SHEAVE - 0.012 - BOX[1];
/** How far aft the strings trail in the steady wind: across for one down. */
const TRAIL = 0.05;
const stringX = (c: number) => FRAME[0] + (c - LAST / 2) * DX;
const sheaveX = (i: number) => stringX(i * 2 + 0.5);

/** Radius of the envelope: WIDE is R over the greatest value of the rest. GIRTH is the same for the shaders, u going from tail to nose. */
const WIDE = R * 2.308;
const girth = (x: number) => {
  const u = clamp((x + 1) / 2, 1e-4, 0.9999);
  return WIDE * u ** 0.74 * Math.sqrt(1 - u);
};
const GIRTH = `float girth(float u){return ${WIDE.toFixed(5)}*pow(u,.74)*sqrt(1.-u);}`;
/** A point on the taut skin, or `off` outside it: x along the ship, a round it from the top toward us. */
const skin = (x: number, a: number, off = 0): V3 => [x, (girth(x) + off) * Math.cos(a), (girth(x) + off) * Math.sin(a)];
/** Where a point of the taut ship goes when gas is missing: the belly falls in and both ends hang. LIMP is the same for the shader. */
const HANG = 0.7;
const limp = ([x, y, z]: V3, slack: number): V3 => {
  const low = 0.5 - (0.5 * y) / Math.max(1e-4, Math.hypot(y, z));
  const k = 1 - slack * (0.35 + 0.6 * low * low);
  return [x, y * k - slack * HANG * x * x, z * k];
};
const LIMP = `vec3 limp(vec3 p,float s){float l=.5-.5*p.y/max(length(p.yz),1e-4);p.yz*=1.-s*(.35+.6*l*l);p.y-=s*${HANG}*p.x*p.x;return p;}`;

// ---- The wind. Everything that floats or hangs here answers one gust.

/** Complex numbers. One says how something moves with a pure tone: in step with it, and a quarter turn ahead. */
const cx = {
  add: (a: V2, b: V2): V2 => [a[0] + b[0], a[1] + b[1]],
  sub: (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]],
  scale: (a: V2, k: number): V2 => [a[0] * k, a[1] * k],
  mul: (a: V2, b: V2): V2 => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
  div: (a: V2, b: V2): V2 => cx.scale(cx.mul(a, [b[0], -b[1]]), 1 / (b[0] * b[0] + b[1] * b[1])),
  /** k long, at angle a. */
  turn: (k: number, a: number): V2 => [k * Math.cos(a), k * Math.sin(a)],
};
/** Seconds from one gust to the next, and the slowest tone in it. */
const ROUND = 11;
const SLOW = TAU / ROUND;
/** The gust as a sum of pure tones: radians a second, and how much of each. It comes up fast and dies down slowly, and halfway round a lighter one follows. */
const TONES = Array.from({ length: 8 }, (_, k) => {
  const puff = (s: number, rise: number) => (s > 0 ? (s / rise) ** 2 * Math.exp(2 - (2 * s) / rise) : 0);
  const w = SLOW * (k + 1);
  const n = 176; // steps in a round. Two rounds, because the lighter one dies down in the second.
  let amp: V2 = [0, 0];
  for (let s = 0; s < 2 * ROUND; s += ROUND / n) amp = cx.add(amp, cx.turn(((puff(s, 0.75) + 0.5 * puff(s - ROUND * 0.52, 0.6)) * 2) / n, -w * s));
  return { w, amp };
});
/** How something answers each tone. The answers are exact, so the motion is right at any moment and need not be played from the start. */
type Answer = V2[];
/** Something held by a spring, or hanging: its own pace (radians a second), its drag, how hard the gust pushes it and how late that reaches it. */
const spring = (pace: number, drag: number, push: number, late = 0): Answer => TONES.map(({ w }) => cx.div(cx.turn(push, -w * late), [pace * pace - w * w, w * drag]));

/**
 * How the ship and its load answer, together: the gust moves the ship and
 * each crate, the ship takes the strings along, and nineteen crates pull
 * back. `top` is how far the first crate of each string hangs below the
 * sheaves. Returned: the way of the ship, its pitch, and for each tone and
 * string where the sheaves and the crates are, seen from the ship.
 */
function carry(top: number[]) {
  const drag = 0.16; // on a crate
  const gust = -0.1; // the same. It blows from ahead.
  const mass = 60; // of the ship, in crates. Their weight is 1: that sets the pace.
  const slide: Answer = [];
  const pitch: Answer = [];
  const strings = TONES.map(({ w }) => {
    // Each string from its foot up: a crate moves `share` of what the one above it does, and `own` by the gust.
    const links = STRINGS.map((n, c) => {
      const push = cx.turn(gust, -w * (LAST - c) * 0.05);
      const chain: { share: V2; own: V2 }[] = [];
      let below: { share: V2; own: V2 } = { share: [0, 0], own: [0, 0] };
      for (let j = n; j >= 1; j--) {
        const over = (n - j + 1) / (j === 1 ? top[c] : DY);
        const under = (n - j) / DY;
        const stiff = cx.sub([over + under - w * w, w * drag], cx.scale(below.share, under));
        below = { share: cx.div([over, 0], stiff), own: cx.div(cx.add(push, cx.scale(below.own, under)), stiff) };
        chain.unshift(below);
      }
      return chain;
    });
    // The ship: its rotors hold it in its place like a spring, and it feels every string.
    let push: V2 = [-0.24 * mass, 0];
    let stiff: V2 = [mass * (1.2 - w * w), mass * 0.8 * w];
    links.forEach(([{ share, own }], c) => {
      const k = STRINGS[c] / top[c];
      push = cx.add(push, cx.scale(own, k));
      stiff = cx.add(stiff, cx.scale(cx.sub([1, 0], share), k));
    });
    const ship = cx.div(push, stiff);
    slide.push(ship);
    // The gust lifts its nose, and strings that swing out ahead do too.
    let lever: V2 = [3, 0];
    const at = links.map((chain, c) => {
      let x = ship;
      const rows = chain.map(({ share, own }) => cx.sub((x = cx.add(cx.mul(share, x), own)), ship));
      lever = cx.add(lever, cx.scale(rows[0], STRINGS[c] / top[c]));
      return [[0, 0] as V2, ...rows];
    });
    pitch.push(cx.div(cx.scale(lever, 0.03), [2.6 - w * w, 0.9 * w]));
    return at;
  });
  return { slide, pitch, strings };
}
/** The crates turn on the rope as the gust goes through them, from the front of the ship to the back and from the top down. */
const TWIST = STRINGS.flatMap((n, c) => Array.from({ length: n }, (_, j) => spring(2.5, 0.45, 0.85, (LAST - c) * 0.16 + (c % 2 ? j : n - 1 - j) * 0.13)));
/** The little drone: blown aside and dropped, and hard on the stick against it. It leans as far as it takes to do both, and its crate swings under it. */
const LITTLE = (() => {
  const slide = spring(1.7, 1.5, -0.2);
  const lean = TONES.map(({ w }, k) => cx.scale(cx.sub([0.2, 0], cx.scale(slide[k], w * w)), -1.7));
  const pull = 5.5; // on the crate: the square of its own pace
  const swing = TONES.map(({ w }, k) => {
    const crate = cx.div(cx.add(cx.scale(slide[k], pull), [-0.2, 0]), [pull - w * w, 0.5 * w]);
    return cx.scale(cx.sub(crate, slide[k]), 1 / SLING);
  });
  return { slide, sag: spring(1.5, 0.9, -0.3), lean, swing };
})();

// ---- Things to build.

/** A box with sharp edges: middle and half sizes. Its lines run along axis `grain`. */
function slab(o: Geo, c: V3, h: V3, part: number, mat: number, grain: number) {
  for (let n = 0; n < 3; n++)
    for (const s of [-1, 1]) {
      const i = (n + 1) % 3;
      const j = (n + 2) % 3;
      const across = i === grain ? j : i;
      const nn: V3 = [0, 0, 0];
      nn[n] = s;
      const b = o.n;
      for (const [a, e] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const p: V3 = [...c];
        p[n] += h[n] * s;
        p[i] += h[i] * a;
        p[j] += h[j] * e;
        o.v.push(...p, ...nn, p[across], 0, part, mat);
        o.n++;
      }
      o.i.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
    }
}

/** A crate: a closed box in a frame of twelve boards, slats front and back, and a hole at both ends for the rope. */
function crate(o: Geo, part: number, threaded: boolean) {
  const [w, h, d] = BOX;
  const b = 0.0105; // half a board
  const r = 0.008; // how far the planks are set back
  slab(o, [0, 0, 0], [w - r, h - 0.001, d - r], part, M.plank, 0);
  for (const s of [-1, 1]) {
    slab(o, [0, s * (h - b), 0], [w, b, d], part, M.wood, 0);
    for (const e of [-1, 1]) slab(o, [s * (w - b), 0, e * (d - b)], [b, h - 2 * b, b], part, M.wood, 1);
    if (threaded) o.drum(ROPE * 1.5, 0.001, 0, m4.all(m4.T(0, s * h, 0), m4.X(Math.PI / 2)), part, M.ink, 18);
  }
  slab(o, [0, 0, 0], [w - r - 0.001, 0.0105, d - 0.002], part, M.wood, 0);
}

/** What gives a crate its outline: a plain box that grows from its corners. The boards themselves would come apart, each face growing its own way. */
function husk(o: Geo, part: number) {
  for (let i = 0; i < 8; i++) {
    const s: V3 = [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1];
    o.v.push(s[0] * BOX[0], s[1] * BOX[1], s[2] * BOX[2], ...v3.norm(s), 0, 0, part, M.ink);
  }
  for (const [a, b, c, d] of [[1, 0, 3, 2], [4, 5, 6, 7], [0, 1, 4, 5], [3, 2, 7, 6], [0, 4, 2, 6], [5, 1, 7, 3]]) o.i.push(o.n + a, o.n + b, o.n + c, o.n + c, o.n + b, o.n + d);
  o.n += 8;
}

/**
 * eng() with the ink in each pixel measured exactly. Its lines split in two
 * as you come closer, and where two are less than a pixel apart eng() sees
 * one: on the hull, which fills the screen as we fall past it, that swims.
 */
const FINE = `float ink(float d,float r,float w){return max(0.,min(d+.5*w,r)-max(d-.5*w,-r))/w;}
float fine(float h,float g,float t,float P){
 float l=log2(max(g*P,1e-9)),n=floor(l),s=exp2(n),x=h/s,w=gr(h)/s,d=abs(x-2.*floor(x*.5)-1.),a=max(0.,(t-l+n)*.5),b=1.-t+a;
 return clamp(1.-ink(d,b,w)+ink(d,a,w)-ink(2.-d,b,w)+ink(2.-d,a,w),0.,1.);}`;

/** An outline with its corners rounded by about r. */
function soft(poly: V2[], r: number): V2[] {
  return poly.flatMap((p, i) => {
    const toward = (q: V2): V2 => {
      const k = Math.min(0.5, r / Math.hypot(q[0] - p[0], q[1] - p[1]));
      return [mix(p[0], q[0], k), mix(p[1], q[1], k)];
    };
    const a = toward(poly[(i + poly.length - 1) % poly.length]);
    const b = toward(poly[(i + 1) % poly.length]);
    return Array.from({ length: 7 }, (_, k): V2 => {
      const t = k / 6;
      const u = 1 - t;
      return [u * u * a[0] + 2 * u * t * p[0] + t * t * b[0], u * u * a[1] + 2 * u * t * p[1] + t * t * b[1]];
    });
  });
}

/**
 * A fin: an outline in x and y, all of it in view from c, thicker by the
 * middle than at the edge, with a round hole of radius r at c (or none). Its
 * lines are ripples that spread from the hole and end as the outline.
 */
function vane(o: Geo, outline: V2[], c: V2, r: number, thick: V2, T: M4, part: number) {
  const rays = Array.from({ length: 96 }, (_, j): V3 => {
    const a = (TAU * j) / 96;
    const [dx, dy] = [Math.cos(a), Math.sin(a)];
    let far = 0;
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length];
      const [ex, ey] = [q[0] - p[0], q[1] - p[1]];
      const [px, py] = [p[0] - c[0], p[1] - c[1]];
      const det = ex * dy - ey * dx;
      if (Math.abs(det) < 1e-9) return;
      const s = (dx * py - dy * px) / det;
      if (s >= -1e-6 && s <= 1 + 1e-6) far = Math.max(far, (ex * py - ey * px) / det);
    });
    return [dx, dy, far];
  });
  const S = 6;
  const ring = (k: number, side: number) => rays.map(([x, y, d]) => m4.pt(T, [c[0] + x * mix(r, d, k), c[1] + y * mix(r, d, k), side * mix(thick[0], thick[1], k)]));
  const rings: V3[][] = [];
  for (let i = 0; i <= S; i++) rings.push(ring(i / S, -1));
  for (let i = S; i >= 0; i--) rings.push(ring(i / S, 1));
  o.loft(rings, part, M.cloth, [S, S + 1]);
}

/** The quadcopter, k times full size. */
function drone(o: Geo, part: number, k: number) {
  const at = (x: number, y: number, z: number) => (p: V3): V3 => [p[0] + x * k, p[1] + y * k, p[2] + z * k];
  o.sq([0.17 * k, 0.045 * k, 0.1 * k], 3.6, 3.4, part, M.mech, (p) => p, 22, 40);
  o.sq([0.1 * k, 0.02 * k, 0.066 * k], 5, 4, part, M.pale, at(-0.02, 0.052, 0), 14, 32);
  o.sq([0.034 * k, 0.034 * k, 0.034 * k], 2, 2, part, M.pale, at(0.165, -0.012, 0), 12, 24);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const [x, y, z] = [ARM[0] * sx * k, ARM[1] * k, ARM[2] * sz * k];
      o.tube([[0.11 * sx * k, 0, 0.06 * sz * k], [x * 0.7, y * 0.3, z * 0.7], [x, y * 0.35, z]], (t) => (0.021 - 0.005 * t) * k, part, M.mech, 14);
      const up = m4.mul(m4.T(x, 0, z), m4.X(-Math.PI / 2));
      o.lathe([[-0.02 * k, 0], [-0.02 * k, 0.026 * k, 1], [-0.012 * k, 0.036 * k, 1], [0.028 * k, 0.036 * k, 1], [0.034 * k, 0.03 * k, 1], [0.034 * k, 0]], up, part, M.mech, 28);
      o.lathe([[0.034 * k, 0.02 * k], [0.05 * k, 0.018 * k, 1], [0.058 * k, 0.01 * k], [0.06 * k, 0]], up, part, M.pale, 20);
    }
}

/** Everything solid but the skin, the crates and the rope. The little drone comes first; the ship starts at index `little`, the fan's blades at `still`, and at `solid` a plain hull, for its shadow only. */
function model(g: Gfx): { mesh: Mesh; little: number; still: number; solid: number } {
  const o = new Geo();
  const xAxis = m4.Y(Math.PI / 2);
  drone(o, B.quad, QUAD);
  for (let i = 0; i < 2; i++) o.tube([[0, 0, 0], [0, 1, 0]], () => 0.0042, B.sling + i, M.ink, 8);
  const little = o.i.length;
  // Nose cone with its mooring spindle, and the cap at the stern.
  o.lathe([[0.925, girth(0.925) - 0.003, 1], [0.925, girth(0.925) + 0.006, 1], [0.944, girth(0.944) + 0.007, 1], [0.944, girth(0.944) - 0.003, 1]], xAxis, B.nose, M.lip, 64);
  o.lathe([...[0.94, 0.952, 0.964, 0.975, 0.985, 0.993, 0.9985].map((x) => [x, girth(x) + 0.001] as const), [1.002, 0]], xAxis, B.nose, M.mech, 64);
  o.lathe([[0.98, 0.03, 1], [1.02, 0.026, 1], [1.024, 0.016, 1], [1.055, 0.014, 1], [1.057, 0.022, 1], [1.07, 0.022, 1], [1.075, 0]], xAxis, B.nose, M.pale, 24);
  o.lathe([[-1.045, 0], [-1.04, 0.012], [-1.02, 0.03], [-0.985, 0.05], [-0.93, girth(-0.93) + 0.006, 1], [-0.92, girth(-0.92) - 0.004]], xAxis, B.tail, M.mech, 40);
  // Fins: the big one carries the fan.
  vane(o, soft([[-0.3, 0.14], [-0.58, 0.6], [-0.96, 0.62], [-1, 0.02]], 0.08), [FAN[0], FAN[1]], FAN_R * 1.16, [0.036, 0.012], m4.id(), B.tail);
  vane(o, soft([[-0.4, -0.13], [-0.66, -0.5], [-0.93, -0.52], [-1, -0.03]], 0.06), [-0.78, -0.3], 0, [0.02, 0.011], m4.id(), B.tail);
  for (const s of [-1, 1]) vane(o, soft([[-0.36, 0.12 * s], [-0.7, 0.44 * s], [-0.96, 0.46 * s], [-1, 0.03 * s]], 0.06), [-0.8, 0.26 * s], 0, [0.02, 0.011], m4.X(-Math.PI / 2), B.tail);
  // The duct: a round lip that runs on into the barrel.
  o.lathe([[0.02, FAN_R * 1.27, 1], [0.05, FAN_R * 1.25, 1], [0.062, FAN_R * 1.18], [0.062, FAN_R * 1.1], [0.054, FAN_R * 1.03], [0.04, FAN_R * 1.01, 1], [0, FAN_R]], m4.T(...FAN), B.tail, M.lip, 72);
  for (let i = 0; i < 20; i++) {
    const a = ((i + 0.5) / 20) * TAU;
    o.lathe([[0, 0.0046, 1], [0.0035, 0.0038, 1], [0.0035, 0]], m4.T(FAN[0] + FAN_R * 1.14 * Math.cos(a), FAN[1] + FAN_R * 1.14 * Math.sin(a), 0.061), B.tail, M.mech, 10);
  }
  // The drone under the ship, and its sheaves.
  drone(o, B.frame, 1);
  for (let i = 0; i < 2; i++) {
    // The strap runs down in front, over rope and wheel, to the axle. A bare wheel would look like an eye.
    slab(o, [sheaveX(i) - FRAME[0], (SHEAVE_Y - FRAME[1]) / 2, 0.031], [0.0125, (FRAME[1] - SHEAVE_Y) / 2, 0.004], B.frame, M.ink, 1);
    o.lathe([[-0.014, 0], [-0.014, SHEAVE, 1], [-0.004, SHEAVE * 0.86], [0.004, SHEAVE * 0.86], [0.014, SHEAVE, 1], [0.014, 0]], m4.id(), B.sheave + i, M.ink, 32);
    o.drum(SHEAVE * 0.72, 0.016, 0.001, m4.id(), B.sheave + i, M.pale, 28);
    o.drum(0.0125, 0.035, 0.001, m4.id(), B.sheave + i, M.ink, 16);
  }
  for (let i = 0; i < 8; i++) o.tube([[0, 0, 0], [0, 1, 0]], () => 0.0055, B.cable + i, M.ink, 8);
  const still = o.i.length;
  // Its blades grow from the rim and leave the middle open: that is the way through.
  for (let i = 0; i < BLADES; i++) {
    const rings = Array.from({ length: 11 }, (_, j) => {
      const q = j / 10;
      const c = 0.2 * (1 - 0.25 * q) * Math.sqrt(1 - q ** 8);
      return Array.from({ length: 12 }, (_, n): V3 => {
        const a = (TAU * n) / 12;
        return [mix(1, 0.2, q) * FAN_R, (0.36 * q * q + c * Math.cos(a)) * FAN_R, 0.022 * Math.sin(a) * FAN_R];
      });
    });
    o.loft(rings, B.blade + i, M.blade);
  }
  const solid = o.i.length;
  o.lathe(Array.from({ length: 21 }, (_, i) => -Math.cos((Math.PI * i) / 20)).map((x) => [x, girth(x) * 0.985] as const), xAxis, B.hull, M.cloth, 28);
  return { mesh: o.mesh(g), little, still, solid };
}

/** Two clouds, each of five round heads (x, y, radius) on one flat foot, the nearest last. */
const CLOUDS: V3[][] = [
  [[-0.02, 0.33, 0.44], [0.5, 0.2, 0.34], [-0.52, 0.14, 0.31], [0.92, 0.03, 0.2], [-0.9, 0.01, 0.17]],
  [[0.22, 0.26, 0.38], [-0.24, 0.18, 0.33], [0.66, 0.07, 0.25], [-0.68, 0.03, 0.23], [0.98, -0.02, 0.14]],
];
/** Those we fall past on the way in: across from the middle in screens, above the screen or under it, how far off (the ship is at 1), size in screens, and which. At rest all of them are out of sight. */
const PAST: [number, number, number, number, number][] = [
  [-0.5, -0.14, 0.42, 0.42, 0],
  [0.62, -0.3, 0.5, 0.36, 1],
  [-0.45, 0.42, 0.45, 0.4, 1],
  [0.5, 0.5, 0.36, 0.46, 0],
];
/** A cloud in its place, and which of the two it is. */
type Cloud = { m: M4; shape: number };

/** What a part of the rope is tied to: the world, the drone, the envelope or the tail. */
type Tie = 0 | 1 | 2 | 3;
/** A place the rope goes through: where, which way its front looks, half width, what it is tied to and how firmly, and how round it is. */
type Hitch = { p: V3; up: V3; w: number; tie: Tie; firm?: number; round?: number };
/** The rope at rest, point by point: how much each is tied to what, how it answers the wind, and half of one over how deep it hangs. */
type Rope = { at: Float32Array; up: Float32Array; w: Float32Array; round: Float32Array; tie: Float32Array; swing: Float32Array; deep: Float32Array };
/** Points along the rope and round it, and steps between two hitches when it is laid. */
const POINTS = 360;
const AROUND = 10;
const STEPS = 14;
/** The ring round each point. It closes at the back. */
const RING = Array.from({ length: AROUND + 1 }, (_, j): V2 => [Math.sin((TAU * j) / AROUND), -Math.cos((TAU * j) / AROUND)]);

/** Half a blimp and half a drone carry nineteen crates on one rope. Beside them a drone of the same make struggles with one. */
export class Airship extends World {
  readonly id = "hoverloon";
  private ship: ReturnType<typeof model>;
  private crates: Mesh;
  private husks: number;
  private skinM: Mesh;
  private skinP: Prog;
  private ropeM: Mesh | null = null;
  private ropeP: Prog;
  private discP: Prog;
  private cloudP: Prog;
  private mats: Packed;
  private key: V3 = v3.norm([-0.5, 0.68, 0.62]);

  private rope!: Rope;
  private pts = new Float32Array(0);
  private verts = new Float32Array(0);
  /** Places along the rope, counted in its points: how far it reaches in before it grows, and where each crate belongs, in the order the rope meets them. */
  private reach = 0;
  private slots: number[] = [];
  /** The part of its mesh that throws a shadow. */
  private cast = { first: 0, count: 0 };
  private rowY = ROW_Y;
  private quadAt: V3 = [0, 0, 0];
  private load!: ReturnType<typeof carry>;
  /** Clouds we fall past, clouds that drift by behind the ship, and where those are put at time t. */
  private past: Cloud[] = [];
  private sky: Cloud[] = [];
  private blow: (t: number) => Cloud[] = () => [];

  // This moment. wave: the tones of the gust. calm: how much it still blows, not at all when we fall in. slack: gas missing. kick: extra swing left from the arrival.
  private wave: number[] = [];
  private time = 0;
  private calm = 0;
  private slack = 0;
  private kick = 0;
  private turn = 0;
  private spin = 0;
  private bones: number[] = [];
  private boxes: number[] = [];
  private discs: { m: M4; a: number; wake: number }[] = [];
  private face: M4 = m4.id();
  private hull: M4 = m4.id();
  private tail: M4 = m4.id();
  private little: M4 = m4.id();
  private way: V3 = [0, 0, 0];

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.pan = [0.03, 0.55];
    this.ship = model(g);
    const c = new Geo();
    for (let i = 0; i <= CRATES; i++) husk(c, i);
    this.husks = c.i.length;
    for (let i = 0; i <= CRATES; i++) crate(c, i, i < CRATES);
    this.crates = c.mesh(g);
    const wood = { ...MAT.pale, from: -0.35, full: 0.45, rim: 0, cast: 0 };
    this.mats = k.pack([
      { ...MAT.pale, from: -0.1, full: 0.72, rim: 0, pitch: 1.5 },
      { ...MAT.mech, rim: 0.15 },
      { ...MAT.pale, rim: 0 },
      wood,
      { ...wood, from: 0, full: 2.6 },
      flat(INK),
      { ...MAT.pale, rim: 0, cast: 0 },
      { ...MAT.accent, from: -1.2, full: 0.3, cast: 0 },
    ]);

    // The skin: each vertex only says where on it it is (share of the length, share of a turn, length of the profile). The shader puts it in space, taut or not.
    const [nu, nv] = [84, 128];
    const v: number[] = [];
    const ix: number[] = [];
    let h = 0;
    for (let i = 0; i <= nu; i++) {
      const at = (q: number) => clamp(0.5 - 0.5 * Math.cos((Math.PI * q) / nu), 0.002, 0.998);
      const u = at(i);
      const was = at(Math.max(0, i - 1));
      h += Math.hypot(2 * (u - was), girth(2 * u - 1) - girth(2 * was - 1));
      for (let j = 0; j <= nv; j++) {
        v.push(u, j / nv, h);
        const p = i * (nv + 1) + j;
        if (i < nu && j < nv) ix.push(p, p + 1, p + nv + 1, p + 1, p + nv + 2, p + nv + 1);
      }
    }
    this.skinM = g.mesh(v, ix, [3]);
    this.skinP = g.program(
      `layout(location=0) in vec3 aU;uniform mat4 uB,uVP,uL;uniform vec3 uEye;uniform float uSlack,uGrow,uPx;out vec3 vP,vN,vT,vD,vU;out vec4 vS;
${GIRTH}${LIMP}
vec3 skin(float u,float a){float r=girth(u),l=.5-.5*cos(a);
 r*=1.+uSlack*(l*(.07*sin(a*8.+u*9.)+.06*sin(u*38.+a*2.))+.05*sin(u*17.));return limp(vec3(2.*u-1.,r*cos(a),r*sin(a)),uSlack);}
void main(){float u=aU.x,a=aU.y*${TAU.toFixed(6)},e=.0015;vec3 p=skin(u,a),du=skin(u+e,a)-skin(u-e,a),da=skin(u,a+.02)-skin(u,a-.02);
 mat3 r=mat3(uB);vN=r*normalize(cross(da,du));vT=r*normalize(da);vD=r*normalize(du);vec4 q=uB*vec4(p,1.);vP=q.xyz;vS=uL*q;vU=aU;gl_Position=uVP*q;
 if(uGrow>0.){q.xyz+=vN*uGrow*distance(uEye,q.xyz)/uPx;vec4 g=uVP*q;g.z=gl_Position.z/gl_Position.w*g.w;gl_Position=g;}}`,
      ENG +
        SHADOW +
        `in vec3 vP,vN,vT,vD,vU;in vec4 vS;out vec4 o;uniform vec3 uEye,uKey,uInk,uCream;uniform float uP,uPx,uGrow,uSlack,uT,uClose;
${GIRTH}
${FINE}
void main(){if(uGrow>0.){o=vec4(uInk,1.);return;}
 vec3 E=uEye-vP;float D=length(E);E/=D;
 float q=vU.y*${GORES}.,s=abs(fract(q+.5)-.5),w=fwidth(q);
 // Each gore bulges between its seams, and wind runs along the skin from nose to tail.
 float gust=.05*sin(vU.x*21.+uT*1.9)*sin(vU.x*6.+vU.y*9.+uT*.5);
 vec3 N=normalize(normalize(vN)+normalize(vT)*(fract(q)*2.-1.)*(.16+.4*uSlack)+normalize(vD)*gust);
 // Where a cable takes hold, a sewn patch spreads its pull over the skin, and the skin dimples.
 float a=vU.y*${TAU.toFixed(5)},side=a<3.1416?-1.:1.,grip=9.;
 vec2 m=vec2(mod(2.*vU.x-.36,.32)-.16,(${HOLD_A}-min(a,${TAU.toFixed(5)}-a))*girth(vU.x));
 if(abs(vU.x-.5)<.32&&abs(m.y-.05)<.17){
  vec2 q=vec2(abs(m.x),m.y);float n=dot(q,vec2(.37,.929));grip=n<0.?length(q)-.007:n>.065?length(q-vec2(0.,.07))-.033:dot(q,vec2(.929,-.37))-.007;
  vec2 g=(m-vec2(0.,.05))/.09;N=normalize(N-(normalize(vD)*g.x+normalize(vT)*side*g.y)*.55*exp(-dot(g,g)));}
 // What throws shadows here is a taut hull, so a limp one takes none. From close by the light never burns out: a blank wall would hide how fast we fall.
 float k=dot(N,uKey),sh=mix(shadow(vS,max(k,0.)),1.,smoothstep(0.,.05,uSlack)),t=min(smoothstep(.14,.96,min(k,k*sh))*mix(.4,1.,sh),1.-.1*uClose);
 float c=fine(vU.z,mix(D/uPx,gr(vU.z),.5),t,uP),d=s/w;
 // Seams: ink where it is light, cream where it is dark. From close by they show two rows of stitches.
 float row=.0075*uPx/D,thread=smoothstep(4.5,9.,row)*step(.4,fract(vU.z*80.))*1.7-abs(d-row);
 float seam=clamp(max(1.7-d,thread),0.,1.);c=t>.3?min(c,1.-seam):max(c,seam*step(d,row+2.)*.99);
 // Battens that stiffen the nose, laid on the seams.
 float b=(.14*smoothstep(.875,.905,vU.x)-s)/w;if(vU.x>.875)c=mix(c,smoothstep(1.2,2.2,b),clamp(b+.5,0.,1.));
 b=-grip*uPx/D;c=mix(c,smoothstep(1.2,2.2,b)*(1.-clamp(1.2-abs(b-.009*uPx/D),0.,1.)),clamp(b+.5,0.,1.));
 o=vec4(mix(uInk,uCream,c),1.);}`,
    );

    // The rope: three strands laid round each other. aH is 0, share of a turn round it, how far it is lit whatever its angle (up to a half: the shadow pass reads a part number here), and turns of the lay.
    this.ropeP = g.program(
      `layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec4 aH;uniform mat4 uVP;out vec3 vP,vN,vH;
void main(){vP=aP;vN=aN;vH=vec3((aH.w+aH.y)*3.,aH.z*2.,aH.y);gl_Position=uVP*vec4(aP,1.);}`,
      ENG +
        `in vec3 vP,vN,vH;out vec4 o;uniform vec3 uEye,uKey,uInk,uCol;uniform float uP,uW;
void main(){vec3 N=normalize(vN),E=normalize(uEye-vP);float e=dot(N,E);if(e<0.)N=-N;
 // Each strand bulges between its grooves, and its lines run along it: they divide it in halves and quarters.
 float q=vH.x,b=fract(q)*2.-1.;N=normalize(N+normalize(dFdx(vP)*dFdx(q)+dFdy(vP)*dFdy(q))*b*.45);
 float t=max(mix(.6,1.,smoothstep(-.95,-.4,dot(N,uKey))),vH.y*(.95+.1*b));
 float c=eng(q/32.,gr(q/32.),t,uP),d=(.5-abs(fract(q)-.5))/fwidth(q);
 // Its outline: how far it still turns from us tells how near its edge is. Its rings have corners, so the edge comes a little before it has turned all the way. Where the rope runs at us all of it turns away, so there that little is less.
 float end=dot(normalize(dFdx(vP)*dFdy(vH.z)-dFdy(vP)*dFdx(vH.z)),E);e*=e;
 c=min(c,min(clamp(d-.6,0.,1.),clamp((e-.045*(1.-end*end))/max(gr(e),1e-6)-uW+.5,0.,1.)));
 o=vec4(mix(uInk,uCol,c),1.);}`,
    );

    // A turning rotor: each of its two blades leaves a wake that is broad behind it and runs out to a point along the rim.
    this.discP = g.program(
      `layout(location=0) in vec2 aP;uniform mat4 uM;out vec2 vP;void main(){vP=aP;gl_Position=uM*vec4(aP,0.,1.);}`,
      `in vec2 vP;out vec4 o;uniform vec3 uInk;uniform float uA,uF;
void main(){float r=length(vP),w=fwidth(r),a=(uA-atan(vP.y,vP.x))/3.14159265,q=fract(a),v=max(w*.33,1e-4)/max(r,.05);
 float wake=clamp((r-mix(.1,1.,pow(min(q/uF,1.),.55)))/w+.5,0.,1.)*clamp(q/v,0.,1.);
 float ring=clamp((r-1.+max(.03,1.4*w))/w,0.,1.);
 float c=max(wake,ring)*clamp((1.-r)/w+.5,0.,1.);if(c<.01)discard;o=vec4(uInk,c);}`,
    );

    // A cloud, all in level lines: thin on the lit heads, running together in a black belly, and no outline.
    this.cloudP = g.program(
      `layout(location=0) in vec2 aP;uniform mat4 uM;out vec2 vP;void main(){vP=vec2(aP.x*1.5,aP.y*.45+.35);gl_Position=uM*vec4(vP,0.,1.);}`,
      ENG +
        `in vec2 vP;out vec4 o;uniform vec3 uH[5],uInk,uCream;uniform float uP;
void main(){float f=fwidth(vP.y),t=0.,body=0.;
 for(int i=0;i<5;i++){vec2 q=(vP-uH[i].xy)/uH[i].z;float s=1.-dot(q,q),cover=clamp(s/fwidth(s)+.5,0.,1.);s=max(s,0.);
  // Lit as one body more than as heads, or it is a heap of stones.
  vec3 N=normalize(mix(vec3(q,sqrt(s)),vec3(vP.x*.8,vP.y*1.6-.4,.6),.6));
  t=mix(t,min(smoothstep(-.2,.9,dot(N,vec3(-.497,.746,.447))),.92)*mix(.7,1.,smoothstep(0.,.25,s)),cover);body=max(body,cover);}
 float c=eng(vP.y,f,t*smoothstep(-.03,.3,vP.y),uP);
 // Its foot runs out to both sides in a long point.
 float foot=clamp((.05*(1.-vP.x*vP.x/1.9)-abs(vP.y))/f+.5,0.,1.),a=max(body*clamp(vP.y/f+.5,0.,1.),foot);
 if(a<.01)discard;o=vec4(mix(uInk,uCream,c*(1.-foot)),a);}`,
    );
  }

  layout(env: Env) {
    const { W, H, phone, free, words, ask } = env;
    const top = phone ? free.y0 + 4 : 76;
    let low = phone ? free.y1 : H - 34;
    // What the picture needs, in units above and below the middle of the envelope.
    const above = 0.545;
    const below = -ROW_Y + (ROWS - 1) * DY + BOX[1] + 0.14;
    let px = Math.min((low - top) / (above + below), W * (phone ? 0.415 : 0.31));
    // On a wide screen the crates hang between the words and the Ask button. In a small window there can be more room over both.
    const roof = Math.min(words.y0, ask.y0) - 14;
    const beside = Math.min(px, (ask.x0 - words.x1 - 58) / 1.28);
    const upon = Math.min((roof - top) / (above + below), W * 0.4);
    const over = !phone && upon > beside;
    if (!phone) px = Math.max(beside, upon);
    if (over) low = roof;
    // Height to spare goes into longer ropes, and into air above and below.
    const spare = (low - top) / px - above - below;
    this.rowY = ROW_Y - Math.min(0.24, spare * 0.35);
    // In the middle of a phone. On a wide screen drawn toward the middle of what the words leave, with the crates clear of the Ask button.
    const mid = (words.x1 + W) / 2;
    const at: V2 = [phone ? W / 2 + px * 0.03 : over ? Math.min(W * 0.55, W * 0.966 - px * 1.095) : Math.min(mix(mid, W * 0.966 - px * 1.095, 0.5), ask.x0 - 18 - px * 0.64), top + px * (above + Math.min(0.3, spare * 0.25))];
    // Never so close that a big screen would bend the ship.
    const f = Math.max(phone ? 720 : 1050, px * (phone ? 4 : 2.7));
    this.rest(env, { focus: [0, 0, 0], at, px, yaw: VIEW[0], pitch: VIEW[1], f });
    this.hole = FAN_R;
    // The little one flies behind the tail where there is room. On a phone it flies beside the crates, low enough for its rotors to stay clear of the rope however both swing.
    this.quadAt = phone ? this.seen(W * 0.872, at[1] + px * (0.8 + (ROW_Y - this.rowY) / 2)) : this.seen(mix(words.x0 + px * 0.26, at[0] - px * 1.4, 0.8), at[1] + px * 0.09);
    // Clouds drift by where there is room: high over the words on a wide screen, under the crates on a tall phone.
    const size = px * (phone ? 0.5 : 0.44);
    const y = phone ? low - 6 : mix(top, low, 0.2);
    const way = W + 3.2 * size;
    this.blow = phone && spare < 0.5 ? () => [] : (t) => CLOUDS.map((_, i) => ({ m: this.billow(W + 1.6 * size - ((t * size * 0.13 + (0.72 + i * 0.5) * way) % way), y - i * size * 0.16, 2, size * (1 - 0.18 * i)), shape: i }));
    this.past = PAST.map(([x, y, k, size, shape]) => ({ m: this.billow(W * (0.5 + x), y < 0 ? y * H : H + y * H, k, size * Math.min(W, H)), shape }));
    this.load = carry(STRINGS.map((_, c) => SHEAVE_Y - this.crateY(c, 0)));
    this.lace(env);
  }

  /** Where to put a cloud whose foot is at (x, y) on the screen, one unit of it px pixels wide. */
  private billow(x: number, y: number, k: number, px: number) {
    const s = (px * this.dt * k) / this.f;
    return m4.all(m4.T(...this.seen(x, y, k)), m4.rigidInv(this.St), m4.S(s));
  }

  /** Height of crate j of string c, counted from the top. */
  private crateY(c: number, j: number) {
    return this.rowY - ((ROWS - STRINGS[c]) / 2 + j) * DY;
  }

  /** Lay the rope: in from the left, up and down through the strings of crates, up to the flank, aft along it, and round into the fan. */
  private lace(env: Env) {
    const { W, H, phone, words, lines } = env;
    const F: V3 = [0, 0, 1];
    const K: Hitch[] = [];
    const hung = (x: number, y: number): V3 => [x - TRAIL * Math.max(0, SHEAVE_Y - y), y, 0];
    const footY = (c: number) => this.crateY(c, STRINGS[c] - 1) - BOX[1];

    // One sweep from the left edge of the screen, bowed as much as the words leave room for, and a round bend up into the first string.
    const [x0, y0] = hung(stringX(0), footY(0));
    const bend = DX / 2;
    const turn = (a: number): V3 => [x0 - bend + bend * Math.sin(a), y0 - 0.02 - bend * Math.cos(a), 0];
    const [sx, sy] = [-W * 0.03, phone ? this.shot([x0, y0 + 0.57, 0])[1] : H * 0.235];
    let [bow, steep, dip, ex, ey, ek] = [0.92, 1, 0, 0, 0, 1];
    for (let i = 0; i < 4; i++) {
      [ex, ey, ek] = this.shot(turn(-dip));
      if (!phone) {
        // Over the whole block of words. Where that is too tight, over each of its lines. Where even that is, level above them and down beside them.
        const at = (x: number, y: number): V2 => [(x + W * 0.02 - sx) / (ex - sx), (y - H * 0.042 - sy) / (ey - sy)];
        const sag = ([u, v]: V2) => (u < 1 ? (v - u) / (u - u * u) : 1);
        const each = lines.map((r) => at(r.x1, r.y0));
        bow = clamp(sag(at(words.x1, words.y0)), 0, 0.92) || clamp(Math.min(1, ...each.map(sag)), 0, 0.92);
        steep = bow ? 1 : clamp(Math.max(1, ...each.map(([u, v]) => (u < 1 ? Math.log(Math.max(v, 0.05)) / Math.log(u) : 1))), 1, 7);
      }
      dip = Math.atan(((steep - bow) * (ey - sy)) / (ex - sx));
    }
    // Over the rim of the window behind us it comes in, and bends once, all the way, into the line of the sweep. That begins about as far to our left as the rim is, or the rope would seem to break there.
    const rim = this.entry();
    const close = clamp((this.f * (this.X[0] - m4.pt(this.St, rim.p)[0])) / (this.c[0] - sx) / this.dt, 0.6, 0.91);
    const near = (u: number) => mix(1, close, (1 - u) ** 2);
    const sweep = (u: number) => this.seen(mix(sx, ex, u), mix(sy, ey, u ** steep + bow * (u - u * u)), ek * near(u));
    const inward = v3.norm(m4.dir(this.Si, [-Math.cos(this.inA), -Math.sin(this.inA), 0.25]));
    const start = sweep(0);
    const far = v3.len(v3.sub(start, rim.p));
    const from = v3.add(rim.p, v3.mul(rim.dir, far * 0.4));
    const to = v3.sub(start, v3.mul(v3.norm(v3.sub(sweep(0.02), start)), far * 0.25));
    K.push({ p: rim.p, up: inward, w: rim.w, tie: 0, round: 0.25 });
    for (const u of [0.12, 0.28, 0.44, 0.6, 0.76, 0.9]) {
      const [a, b, c] = [v3.mix(rim.p, from, u), v3.mix(from, to, u), v3.mix(to, start, u)];
      K.push({ p: v3.mix(v3.mix(a, b, u), v3.mix(b, c, u), u), up: inward, w: mix(rim.w * 0.95, 0.042 * close, u), tie: 0, round: mix(0.3, 1, u) });
    }
    const gate = K.length;
    // The sweep swings with the crates, more and more toward its end.
    for (const u of [0, 0.16, 0.36, 0.57, 0.75, 0.87, 0.94]) K.push({ p: sweep(u), up: F, w: mix(0.042, 0.028, u) * near(u), tie: 1, firm: ss(0.05, 1, u) });
    for (const u of [0, 0.25, 0.5, 0.75]) K.push({ p: turn(mix(-dip, Math.PI / 2, u)), up: F, w: mix(0.0265, ROPE, u), tie: 1 });

    const hooks: number[] = []; // the hitches that hold a crate
    const hang = (p: V3) => K.push({ p, up: F, w: ROPE, tie: 1 });
    // Up through one string, over a sheave, down through the next, and round underneath.
    STRINGS.forEach((n, c) => {
      const x = stringX(c);
      const up = c % 2 === 0;
      const ys = [footY(c) - 0.012, ...Array.from({ length: n }, (_, j) => this.crateY(c, n - 1 - j)), this.crateY(c, 0) + BOX[1] + 0.012];
      (up ? ys : ys.reverse()).forEach((y, i) => {
        if (i > 0 && i <= n) hooks.push(K.length);
        hang(hung(x, y));
      });
      if (c === LAST) return;
      const m = x + bend;
      const r = SHEAVE + ROPE * 0.7;
      if (up) for (const a of [2.85, 2.2, Math.PI / 2, 0.94, 0.29]) hang([m + r * Math.cos(a), SHEAVE_Y + r * Math.sin(a), 0]);
      else {
        const lo = Math.min(footY(c), footY(c + 1)) - 0.03;
        for (const a of [3.6, 4.15, 4.71, 5.27, 5.82]) hang(v3.add(hung(m, lo), [bend * Math.cos(a), bend * 0.86 * Math.sin(a), 0]));
      }
    });
    // Out of the last string it runs straight and taut, clear of the rotors, until it touches the flank. There it turns in a round bend, and runs aft.
    const lie = (x: number, a: number): Hitch => ({ p: skin(x, a, ROPE * 0.8), up: [0, Math.cos(a), Math.sin(a)], w: ROPE, tie: 2 });
    const round = (t: number) => lie(0.56 + 0.115 * Math.cos(t), 1.99 - 0.33 * Math.sin(t));
    const last = K[K.length - 1].p;
    for (const u of [0.35, 0.7, 0.88, 0.95]) hang(v3.mix(last, round(-0.26).p, u)); // closer and closer: a spline kinks where a long span meets a short one
    const flank = K.length;
    K.push(...[-0.26, 0.12, 0.5, 0.88, 1.24].map(round));
    for (const [x, a] of [[0.48, 1.59], [0.35, 1.48], [0.2, 1.36], [0.03, 1.23], [-0.12, 1.11], [-0.24, 0.99], [-0.325, 0.85], [-0.385, 0.7]]) K.push(lie(x, a));
    // Over the fin and round into the fan, where the next world picks it up. It rolls over the lip, so its front turns from us to the middle of the fan, as the next line's does.
    const phi = this.outA - TRIM;
    const byFan = (k: number, a: number, z: number, w: number, roll = 0, round = 1) => {
      const [c, s] = [Math.cos(phi + a), Math.sin(phi + a)];
      K.push({ p: [FAN[0] + FAN_R * k * c, FAN[1] + FAN_R * k * s, z], up: v3.mix([c * 0.3, s * 0.3, 1], [-c, -s, 0.25], roll), w, tie: 3, round });
    };
    const fin = K.length;
    byFan(2.62, -0.78, 0.07, 0.0175);
    byFan(2.1, -0.32, 0.058, 0.0145);
    byFan(1.62, -0.05, 0.062, 0.0115);
    byFan(1.28, 0, 0.076, 0.0092);
    byFan(1.12, 0, 0.076, 0.0082, 0.2);
    byFan(1.0, 0, 0.062, 0.0076, 0.6);
    byFan(0.955, 0, 0.036, 0.0071, 1, 0.8);
    byFan(0.985, 0, 0, FAN_R * RIM, 1, 0.4);

    const V = spline(
      K.map(({ p, up, w, tie, firm = 1, round = 1 }) => [...p, ...up, Math.log(w), round, ...[1, 2, 3].map((i) => (tie === i ? firm : 0))]),
      STEPS,
    );
    // Its points gather where it bends: evenly spaced ones would be wasted on straight rope.
    const seg = V.slice(1).map((q, i) => v3.sub([q[0], q[1], q[2]], [V[i][0], V[i][1], V[i][2]]));
    const cost = [0];
    seg.forEach((d, i) => cost.push(cost[i] + v3.len(d) + 0.36 * (i ? v3.len(v3.sub(v3.norm(d), v3.norm(seg[i - 1]))) : 0)));
    const step = cost[cost.length - 1] / (POINTS - 1);
    const point = (hitch: number) => cost[hitch * STEPS] / step;
    this.reach = point(gate + 2);
    this.slots = hooks.map(point);
    // It throws a shadow only on the flank: what hangs would darken itself.
    const [on, off] = [flank - 1, fin].map((h) => Math.round(point(h)) * AROUND * 6);
    this.cast = { first: on, count: off - on };

    const n = POINTS;
    const T = TONES.length;
    const r: Rope = (this.rope = { at: new Float32Array(n * 3), up: new Float32Array(n * 3), w: new Float32Array(n), round: new Float32Array(n), tie: new Float32Array(n * 3), swing: new Float32Array(n * T * 2), deep: new Float32Array(n) });
    let i = 0;
    for (let q = 0; q < n; q++) {
      const s = q * step;
      while (i < cost.length - 2 && cost[i + 1] < s) i++;
      const k = clamp((s - cost[i]) / (cost[i + 1] - cost[i] || 1));
      const p = V[i].map((a, j) => mix(a, V[i + 1][j], k));
      r.at.set(p.slice(0, 3), q * 3);
      r.up.set(v3.norm([p[3], p[4], p[5]]), q * 3);
      r.w[q] = Math.exp(p[6]);
      r.round[q] = p[7];
      r.tie.set(p.slice(8, 11).map((a) => clamp(a)), q * 3);
      const down = SHEAVE_Y - p[1];
      if (down <= 0 || p[8] <= 0) continue;
      // It swings like the strings on both sides of it do at this depth. Below its last crate a string goes on the way that one points. All strings are one rope and pull on each other a little, or crates would touch on a tall phone, where they hang longest.
      r.deep[q] = 0.5 / Math.max(0.12, down);
      const x = clamp((p[0] + TRAIL * down - stringX(0)) / DX, 0, LAST);
      const side = Math.min(LAST - 1, Math.floor(x));
      const of = (c: number, rows: V2[], im: number) => {
        const top = SHEAVE_Y - this.crateY(c, 0);
        const j = Math.min(down < top ? down / top : 1 + (down - top) / DY, rows.length - 0.5);
        const a = Math.min(rows.length - 2, Math.floor(j));
        return mix(rows[a][im], rows[a + 1][im], j - a);
      };
      this.load.strings.forEach((S, f) => {
        for (const im of [0, 1]) {
          const own = mix(of(side, S[side], im), of(side + 1, S[side + 1], im), ss(0.15, 0.85, x - side));
          const all = S.reduce((a, rows, c) => a + of(c, rows, im), 0) / S.length;
          r.swing[(q * T + f) * 2 + im] = mix(own, all, 0.35) * clamp(p[8]);
        }
      });
    }

    // Its mesh: rings that coil() moves. The strands are laid evenly as we see them, and against a rope that does not turn, or they would crowd wherever it comes at us or its front swings round.
    const N = AROUND + 1;
    this.pts = new Float32Array(n * 3);
    this.verts = new Float32Array(n * N * 10);
    const ix: number[] = [];
    const get = (a: Float32Array, q: number): V3 => [a[q * 3], a[q * 3 + 1], a[q * 3 + 2]];
    const eye = m4.pt(this.Si, this.X);
    let lay = 0;
    let was: V3 = get(r.up, 0);
    for (let q = 0; q < n; q++) {
      const dir = v3.norm(v3.sub(get(r.at, Math.min(n - 1, q + 1)), get(r.at, Math.max(0, q - 1))));
      const square = (u: V3) => v3.norm(v3.sub(u, v3.mul(dir, v3.dot(u, dir))));
      const [u, old] = [square(get(r.up, q)), square(was)];
      const go = v3.sub(get(r.at, q), get(r.at, Math.max(0, q - 1)));
      const across = v3.len(v3.cross(go, v3.norm(v3.sub(get(r.at, q), eye))));
      if (q) lay += across / (r.w[q] * 11) - Math.atan2(v3.dot(v3.cross(old, u), dir), v3.dot(old, u)) / TAU;
      was = u;
      for (let j = 0; j < N; j++) {
        const k = q * N + j;
        this.verts.set([0, j / AROUND, 0.45 * (1 - ss(0, 1, r.tie[q * 3] + r.tie[q * 3 + 1] + r.tie[q * 3 + 2])), lay], k * 10 + 6);
        if (q < n - 1 && j < AROUND) ix.push(k, k + 1, k + N, k + 1, k + N + 1, k + N);
      }
    }
    this.g.free(this.ropeM);
    this.ropeM = this.g.mesh(this.verts, ix, LAYOUT, true);
  }

  update(t: number, dt: number) {
    const { leave, arrive } = this;
    this.time = t;
    this.calm = 1 - ss(0, 0.26, leave);
    this.wave = TONES.flatMap(({ w, amp }) => {
      const [re, im] = cx.mul(amp, [Math.cos(w * t), Math.sin(w * t)]);
      return [re * this.calm, -im * this.calm];
    });
    // It swells as the crates come on, a touch too far, and settles.
    this.slack = 0.36 * (1 - ss(0.52, 0.9, arrive)) - 0.05 * Math.sin(Math.PI * clamp((arrive - 0.82) / 0.18));
    // The crates land with a swing that dies away by itself. It must not hang on reaching 1: a page at rest stops a hair before or after a stop.
    const landing = ss(0.5, 0.8, arrive) * (1 - ss(0.88, 0.99, arrive));
    this.kick = Math.max(landing, this.kick * Math.exp(-dt / 2.6));
    this.turn += dt * mix(2.6, 0.7, ss(0, 0.25, leave));
    this.spin += dt * 9;
    this.pose(t);
    this.coil();
    this.sky = this.blow(t);
  }

  /** What the wind does now to something that answers it so. */
  private feel(answer: Answer) {
    let s = 0;
    for (let k = 0; k < answer.length; k++) s += answer[k][0] * this.wave[k * 2] + answer[k][1] * this.wave[k * 2 + 1];
    return s;
  }

  /** Put every part of the ship where it is at time t. */
  private pose(t: number) {
    const { slack, calm, leave, arrive } = this;
    const surge = this.feel(this.load.slide);
    // Loaded, it sinks; swollen, it lifts them all.
    const lift = -0.1 * ss(0.5, 0.62, arrive) * (1 - ss(0.76, 0.96, arrive));
    const heave = (0.024 * Math.sin(SLOW * t + 0.6) + 0.012 * Math.sin(2 * SLOW * t)) * calm + lift;
    const pitch = this.feel(this.load.pitch);
    // As we leave, the whole ship turns about the fan until it faces us squarely.
    const look = ss(0.02, 0.36, leave);
    const c = m4.pt(m4.Z(TRIM), FAN);
    const G = (this.face = m4.all(m4.T(...c), m4.Y(-VIEW[0] * look), m4.X(-VIEW[1] * look), m4.T(-c[0], -c[1], -c[2])));
    // The drone is the heavy end: the envelope leans about it.
    const F = m4.all(G, m4.T(FRAME[0] + surge, FRAME[1] + heave, 0), m4.Z(pitch));
    const E = (this.hull = m4.all(F, m4.T(-FRAME[0], -FRAME[1], 0), m4.Z(TRIM), m4.X(0.03 * Math.sin(SLOW * t + 1) * calm)));
    this.way = [surge, heave, pitch];
    // A limp envelope hangs at both ends: the nose cone and the tail go with it.
    const end = (x: number) => m4.all(E, m4.T(x, limp([x, 0, 0], slack)[1], 0), m4.Z(Math.atan(-2 * HANG * slack * x)), m4.T(-x, 0, 0));
    const o: M4[] = [];
    o[B.hull] = m4.mul(E, m4.S(1, 1 - slack * 0.75, 1 - slack * 0.75));
    o[B.nose] = end(0.93);
    o[B.tail] = this.tail = end(-0.7);
    o[B.frame] = F;
    for (let i = 0; i < 2; i++) o[B.sheave + i] = m4.mul(F, m4.T(sheaveX(i) - FRAME[0], SHEAVE_Y - FRAME[1], 0));
    // The blades slow down, turn their edges to us and draw back into the rim: we fall between them.
    const thin = ss(0.05, 0.3, leave);
    const back = ss(0.2, 0.34, leave);
    for (let i = 0; i < BLADES; i++)
      o[B.blade + i] = m4.all(this.tail, m4.T(FAN[0], FAN[1], 0.028), m4.Z(this.turn + leave * 5 + (i / BLADES) * TAU), m4.T(FAN_R, 0, 0), m4.S(1 - back, 1 - back ** 4, 1 - back ** 4), m4.X(mix(0.6, 1.45, thin)), m4.T(-FAN_R, 0, 0));
    // Cables, from the corners of the drone to the envelope.
    const rod = (a: V3, b: V3): M4 => {
      const y = v3.sub(b, a);
      const x = v3.norm(v3.cross(y, [0, 0, 1]));
      return m4.basis(x, y, v3.norm(v3.cross(x, y)), a);
    };
    for (let i = 0; i < 8; i++) {
      const s = i < 4 ? 1 : -1;
      o[B.cable + i] = rod(m4.pt(F, [i % 4 < 2 ? -0.13 : 0.13, 0.03, 0.07 * s]), m4.pt(E, limp(skin(HOLD[i % 4], HOLD_A * s), slack)));
    }
    // The little one trembles, sags, and claws its way back up. It is turned so that all four rotors show.
    const sag = Math.sin(2 * SLOW * t) + 0.45 * Math.sin(4 * SLOW * t + 0.7);
    const at = v3.add(this.quadAt, [this.feel(LITTLE.slide) + 0.0035 * Math.sin(47 * t), 0.022 * sag + this.feel(LITTLE.sag) + 0.0035 * Math.sin(53 * t + 1), 0]);
    const L = m4.all(m4.T(...at), m4.Z(this.feel(LITTLE.lean) + 0.03 * Math.sin(3 * SLOW * t)), m4.X(0.08 * Math.sin(5 * SLOW * t + 1)));
    const C = (this.little = m4.all(m4.T(...at), m4.Z(this.feel(LITTLE.swing)), m4.T(0, -SLING, 0), m4.Y(0.2 * Math.sin(SLOW * t))));
    const Q = (o[B.quad] = m4.mul(L, m4.Y(-1.63)));
    for (let i = 0; i < 2; i++) o[B.sling + i] = rod(m4.pt(C, [i ? 0.05 : -0.05, BOX[1], 0]), m4.pt(L, [i ? 0.03 : -0.03, -0.02, 0]));
    this.bones = Array.from({ length: PARTS }, (_, i) => o[i]).flat();

    this.discs = [];
    // The harder a rotor has to push, the longer its wake: front and back in turn on the ship, all four on the little one.
    for (const [T, k, rate, even, tip] of [[F, 1, 1, 0.55, pitch * 3.2], [Q, QUAD, 1.7, 0.78, 0]] as const)
      for (let i = 0; i < 4; i++) {
        const sx = i < 2 ? -1 : 1;
        const sz = i % 2 ? -1 : 1;
        this.discs.push({ m: m4.all(T, m4.T(ARM[0] * sx * k, 0.056 * k, ARM[2] * sz * k), m4.X(-Math.PI / 2), m4.S(ROTOR * k)), a: this.spin * rate * sx * sz + i, wake: clamp(even - sx * tip, 0.25, 0.92) });
      }
  }

  /** Bend the rope to this moment and hang the crates on it. Its rings are worked out without arrays: there are thousands of points a frame. */
  private coil() {
    const { rope: r, pts: P, verts: V, slack, hull, tail, way, face: G, arrive, wave } = this;
    const big = 1 + 0.5 * this.kick;
    const F = wave.length;
    // Where each point is: a blend of where the things it is tied to would take it.
    const pull = (o: number, k: number, M: M4, x: number, y: number, z: number) => {
      for (let c = 0; c < 3; c++) P[o + c] += k * (M[c] * x + M[c + 4] * y + M[c + 8] * z + M[c + 12]);
    };
    for (let q = 0; q < POINTS; q++) {
      const o = q * 3;
      const x = r.at[o];
      const y = r.at[o + 1];
      const z = r.at[o + 2];
      const drone = r.tie[o];
      const skin = r.tie[o + 1];
      const fin = r.tie[o + 2];
      for (let c = 0; c < 3; c++) P[o + c] = r.at[o + c] * (1 - drone - skin - fin);
      if (drone > 0) {
        let s = 0;
        for (let f = 0; f < F; f++) s += r.swing[q * F + f] * wave[f];
        s *= big;
        // A string that swings out rises.
        pull(o, drone, G, x + way[0], y + way[1] + way[2] * (x - FRAME[0]) + s * (s - 2 * TRAIL * (SHEAVE_Y - y)) * r.deep[q], z);
        P[o] += s;
      }
      if (skin > 0) {
        const p = limp([x, y, z], slack);
        pull(o, skin, hull, p[0], p[1], p[2]);
      }
      if (fin > 0) pull(o, fin, tail, x, y, z);
    }
    // As we arrive its tip runs through the scene. Beyond the tip there is no rope yet.
    const out = ss(0.42, 0.72, arrive);
    const tip = mix(this.reach, POINTS - 1, out);
    const taper = Math.max(1e-3, 6 * (1 - ss(0.8, 1, out)));
    const end = Math.min(POINTS - 2, Math.floor(tip)) * 3;
    for (let c = 0; c < 3; c++) P[end + 3 + c] = mix(P[end + c], P[end + 3 + c], Math.min(1, tip - end / 3));
    for (let o = end + 6; o < POINTS * 3; o++) P[o] = P[o - 3];
    for (let q = 0; q < POINTS; q++) {
      const o = q * 3;
      const a = Math.max(0, o - 3);
      const b = Math.min(POINTS * 3 - 3, o + 3);
      let tx = P[b] - P[a];
      let ty = P[b + 1] - P[a + 1];
      let tz = P[b + 2] - P[a + 2];
      let l = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
      tx /= l;
      ty /= l;
      tz /= l;
      // Its front, square to its way, and its side.
      const d = r.up[o] * tx + r.up[o + 1] * ty + r.up[o + 2] * tz;
      let ux = r.up[o] - tx * d;
      let uy = r.up[o + 1] - ty * d;
      let uz = r.up[o + 2] - tz * d;
      l = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
      ux /= l;
      uy /= l;
      uz /= l;
      const sx = ty * uz - tz * uy;
      const sy = tz * ux - tx * uz;
      const sz = tx * uy - ty * ux;
      const w = r.w[q] * clamp((tip - q) / taper + (out < 1 ? 0 : 1), 1e-3, 1);
      const oval = r.round[q];
      for (let j = 0; j <= AROUND; j++) {
        const co = RING[j][0];
        const si = RING[j][1];
        const k = (q * (AROUND + 1) + j) * 10;
        const e = w * oval * si;
        V[k] = P[o] + sx * w * co + ux * e;
        V[k + 1] = P[o + 1] + sy * w * co + uy * e;
        V[k + 2] = P[o + 2] + sz * w * co + uz * e;
        const m = 1 / Math.sqrt(oval * oval * co * co + si * si);
        const n = oval * co * m;
        V[k + 3] = sx * n + ux * si * m;
        V[k + 4] = sy * n + uy * si * m;
        V[k + 5] = sz * n + uz * si * m;
      }
    }
    this.g.refill(this.ropeM!, V);

    const at = (s: number): V3 => {
      const e = clamp(s, 0, POINTS - 1.001);
      const i = Math.floor(e) * 3;
      return v3.mix([P[i], P[i + 1], P[i + 2]], [P[i + 3], P[i + 4], P[i + 5]], e % 1);
    };
    const front = m4.dir(G, [0, 0, 1]);
    this.boxes = this.slots.flatMap((to, i) => {
      // One after another they ride the rope in from behind us, the one with the farthest to go first.
      const go = clamp((arrive - 0.52 - 0.25 * (1 - i / (CRATES - 1))) / 0.16);
      const s = to * (1 - (1 - go) ** 2.2);
      const y = v3.norm(v3.sub(at(s + 1), at(s - 1)));
      const x = v3.norm(v3.cross(y, front));
      return m4.all(m4.basis(x, y, v3.cross(x, y), at(s)), m4.Y(this.feel(TWIST[i])), m4.S(ss(0, 0.1, go)));
    });
    this.boxes.push(...this.little);
  }

  shade(s: Shadow) {
    // The shadow map closes in on the fan as we do, so shadows stay sharp.
    const near = ss(0.04, 0.34, this.leave);
    // The little one throws none: it would fall on the tail, and read as a stain.
    const { mesh, little } = this.ship;
    const casters = [
      { m: mesh, bones: this.bones, first: little, count: mesh.n - little },
      { m: this.ropeM!, bones: this.k.ids, ...this.cast },
    ];
    this.k.shade(s, casters, this.key, v3.mix([0, -0.42, 0], m4.pt(this.tail, FAN), near), 1.5 * 0.24 ** near);
  }

  portal(): Portal {
    const m = m4.all(this.St, this.tail, m4.T(...FAN), m4.S(FAN_R));
    return { p: [m[12], m[13], m[14]], r: FAN_R, M: m };
  }

  private drift(vp: M4, clouds: Cloud[]) {
    const { g } = this;
    const { gl } = g;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const { m, shape } of clouds) {
      g.use(this.cloudP, { uM: m4.mul(vp, m), uH: CLOUDS[shape].flat(), uInk: INK, uCream: CREAM, uP: g.pitch(5) });
      g.draw(g.quad);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  draw(v: View) {
    const { g, k, husks } = this;
    const { gl } = g;
    const s = this.scene(v);
    const o = { ...s, bones: this.bones, key: this.key, mats: this.mats, pitch: g.pitch(3.4), shadow: v.shadow, count: this.leave < 0.34 ? this.ship.solid : this.ship.still };
    const load = { ...o, bones: this.boxes, count: undefined };
    this.drift(s.vp, this.sky);
    // Outlines, until we are so close that they would cross the way out.
    const ink = (g.phone ? 1.1 : 1.4) * g.dpr * (1 - ss(0.2, 0.33, this.leave));
    if (ink) k.halo(this.ship.mesh, o, ink, INK);
    k.solid(this.ship.mesh, o);
    const skin = { uB: this.hull, uVP: s.vp, uL: v.shadow.L, uEye: s.eye, uPx: s.px, uSlack: this.slack, uKey: this.key, uInk: INK, uCream: CREAM, uP: o.pitch, uTx: 1 / v.shadow.size, uSh: 0, uT: this.time, uClose: ss(0.06, 0.24, this.leave) };
    g.tex(0, v.shadow.tex);
    g.use(this.skinP, { ...skin, uGrow: 0 });
    g.draw(this.skinM);
    if (ink) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(ink + 1, 8);
      g.use(this.skinP, { uGrow: ink });
      g.draw(this.skinM);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (ink) {
      // Only the far sides of the husks: the near ones would hide the planks.
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.FRONT);
      k.halo(this.crates, { ...load, count: husks }, ink * 1.7, INK);
      gl.cullFace(gl.BACK);
      gl.disable(gl.CULL_FACE);
    }
    k.solid(this.crates, { ...load, first: husks, count: this.crates.n - husks });
    g.use(this.ropeP, { uVP: s.vp, uEye: s.eye, uKey: this.key, uInk: INK, uCol: this.lineIn, uP: o.pitch, uW: (g.phone ? 1 : 1.4) * g.dpr });
    g.draw(this.ropeM!);
    // The rotors are only lines, so what is behind them shows.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const d of this.discs) {
      g.use(this.discP, { uM: m4.mul(s.vp, d.m), uInk: INK, uA: d.a, uF: d.wake });
      g.draw(g.quad);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    if (!this.leave) this.drift(s.vp, this.past);
  }
}
