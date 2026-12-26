import { CREAM, ENG, flat, INK, line, MAT, ORANGE, type Kit, type Packed, type Shadow } from "../engrave";
import { Geo, LAYOUT, triangulate } from "../geo";
import type { Gfx, Mesh, Prog } from "../gl";
import { letters } from "../letters";
import { clamp, m4, mix, rng, rot, ss, TAU, v3, type M4, type RGB, type V2, type V3 } from "../math";
import { RIM, World, type Env, type Portal, type View } from "../world";

/** The strategy's yearly return in the backtest, and so the slope of the line on screen: 16 up for every 100 across. */
const SLOPE = 0.16;

/*
 * The scene. The coin's radius is one unit. x runs along the line, uphill; y
 * is up from it; z is the coin's axis, toward us. The origin is on the line,
 * where the coin stands at rest.
 */
/** Half the coin's thickness, the radius of the opening in it, how far forward the opening sits, and behind it the plate that carries the sign. */
const THICK = 0.21;
const HOLE = 0.68;
const FACE = 0.12;
const PLATE = 0.108;
/** How tall the coin is on the screen, edge and all, as it stands at rest. */
const TALL = 2.15;
/** The line: half its width on the ground, and the height of the ink along its sides. */
const HALF = 0.36;
const LIP = 0.044;
/** Payments: how many there are, the coin's roll between two of them (half a turn), their radius. */
const PAYS = 18;
const GAP = Math.PI;
const PAY = 0.17;
/** How fast the coin rolls, radians a second. */
const SPIN = 0.85;
/** Its turn when the sign on it stands upright, and how far short of that the sign is as we set out for it, and as we come back to it: so it is upright soon after we land. */
const UP = 0.4;
const SET = 1.4;
const BACK = 0.6;
/** How far its face opens while the sign would be upside down, as a share of the whole opening. */
const AJAR = 0.78;
/** How far down the line the coin is when we first see it. */
const AWAY = 2.2;
/** How the scene stands to us at rest. */
const YAW = -0.5;
const PITCH = 0.38;
/** The light on things, and the one that throws the coin's shadow: from behind it, so that the shadow lies on the road before our eyes. */
const KEY = v3.norm([-0.45, 0.85, 0.5]);
const CAST = v3.norm([-0.3, 0.9, -0.3]);
/** Steps along the slack end of the line. */
const SLACK = 48;
/** The tape: steps along it and across it, and how far down the road it begins. */
const WRAP = 130;
const ACROSS = 6;
const LEAD = 1.5;

const B = { still: 0, coin: 1, road: 2, path: 3, tape: 4, pay: 5 };
/** From `line` on, the line comes out of the coin's shadow in steps, one row each, until it is `loose`, off the ground, and always light. */
const M = { rim: 0, reed: 1, dark: 2, plain: 3, line: 4, loose: 8 };

// ---------------------------------------------------------------- the price

/**
 * A price as heights from 0 to 1, `n` steps of `dx`, the end running into the
 * beginning. Legs up and legs down, wild spells and quiet ones, and on every
 * leg the same restlessness again at smaller and smaller scales.
 */
function price(n: number, dx: number, seed: number): Float64Array {
  const rnd = rng(seed);
  const len = n * dx;
  const legs: V2[] = [];
  let s = 0;
  let wild = true;
  let left = 5;
  while (s < len) {
    if (left-- <= 0) {
      wild = !wild;
      left = wild ? 3 + Math.floor(rnd() * 4) : 1 + Math.floor(rnd() * 2);
    }
    const top = wild ? mix(0.5, 1, rnd() ** 0.7) : mix(0.14, 0.3, rnd());
    // A deep low ends the mountain, a shallow one only gives it another summit.
    const low = top * (rnd() < 0.5 ? mix(0.08, 0.3, rnd()) : mix(0.5, 0.78, rnd()));
    const pace = () => mix(0.5, 1.5, rnd()) * (0.12 + 0.36 * (top - low));
    legs.push([s, low], [s + pace(), top]);
    s = legs[legs.length - 1][0] + pace();
  }
  const fit = len / s;
  legs.push([s, legs[0][1]]);
  // Straight-edged noise with this many corners to a unit, each finer one about two thirds as high.
  const rough = [2.6, 5.2, 10.4, 20].map((f, o) => {
    const m = Math.round(len * f);
    const v = Array.from({ length: m }, () => (rnd() - 0.5) * 0.46 * 0.66 ** o);
    return (x: number) => {
      const q = (x / len) * m;
      const i = Math.floor(q);
      return mix(v[i % m], v[(i + 1) % m], q - i);
    };
  });
  const H = new Float64Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const x = i * dx;
    while (legs[k + 1][0] * fit <= x) k++;
    const [a, b] = [legs[k], legs[k + 1]];
    const h = mix(a[1], b[1], (x / fit - a[0]) / (b[0] - a[0]));
    H[i] = Math.max(0.09, h + rough.reduce((q, r) => q + r(x), 0) * (0.25 + 0.75 * h));
  }
  // The layout counts on no mountain being higher than 1. One that is gets smaller as a whole, so that its summit stays sharp.
  for (let l = 1; l < legs.length; l += 2) {
    const [from, to] = [l - 1, l + 1].map((q) => Math.round((legs[q][0] * fit) / dx));
    let top = from;
    for (let i = from; i < to; i++) if (H[i] > H[top]) top = i;
    const over = 1 - 1 / Math.max(1, H[top]);
    for (let i = from; i < to; i++) H[i] *= 1 - over * (i < top ? (i - from) / (top - from) : (to - i) / (to - top));
  }
  return H;
}

/** Rows of a rock face: how far down, which turns of the price are left out by then, how much of its moving average still shows. */
const ROWS: V3[] = [
  [0, 0, 1],
  [0.045, 0.025, 0.95],
  [0.1, 0.05, 0.85],
  [0.17, 0.08, 0.75],
  [0.26, 0.12, 0.65],
  [0.37, 0.16, 0.55],
  [0.5, 0.21, 0.45],
  [0.65, 0.27, 0.35],
  [0.82, 0.36, 0.2],
  [1, 0.5, 0],
];
/** Indices per column of a range. */
const COL = (ROWS.length - 1) * 6;
type Range = { mesh: Mesh; n: number; dx: number };

/**
 * Rock from a price. The skyline is the price itself. Going down the face it
 * is averaged over longer and longer times, and smaller and then larger turns
 * are left out: every peak sends a spur down as far as its move was big, and
 * between the spurs lie clean planes. Moves up face the light, moves down are
 * in the dark.
 */
function* rock(g: Gfx, n: number, dx: number, seed: number) {
  const H = price(n, dx, seed);
  const rows = ROWS.length;
  const rnd = rng(seed + 1);
  // Smooth noise that bends the spurs, closed around the loop.
  const cells = Math.round(n * dx * 1.6);
  const bend = ROWS.map(() => Array.from({ length: cells }, () => rnd() - 0.5));
  const noise = (r: number, x: number) => {
    const i = Math.floor(x);
    return mix(bend[r][i % cells], bend[r][(i + 1) % cells], ss(0, 1, x - i));
  };
  let turn: number[] = [];
  for (let i = 0; i < n; i++) if ((H[i] - H[(i + n - 1) % n]) * (H[(i + 1) % n] - H[i]) <= 0) turn.push(i);
  const plain = new Float64Array(n);
  let mean = H;
  const last = new Float64Array(n).fill(9);
  const P = new Float32Array((n + 1) * rows * 3);
  const I = new Uint32Array(n * COL);
  const row = ([down, min, rest]: V3, r: number) => {
    // Leave out the smallest swing, again and again, until all that is left is big enough.
    for (;;) {
      let k = -1;
      let d = min;
      for (let q = 0; q < turn.length; q++) {
        const e = Math.abs(H[turn[(q + 1) % turn.length]] - H[turn[q]]);
        if (e < d) {
          d = e;
          k = q;
        }
      }
      if (k < 0 || turn.length < 6) break;
      const j = (k + 1) % turn.length;
      turn = turn.filter((_, q) => q !== k && q !== j);
    }
    turn.forEach((a, q) => {
      const b = turn[(q + 1) % turn.length];
      const run = (b - a + n) % n || n;
      for (let i = 0; i < run; i++) plain[(a + i) % n] = mix(H[a], H[b], i / run);
    });
    for (let q = 0; q < r; q++) {
      const was = mean;
      mean = new Float64Array(n);
      for (let i = 0; i < n; i++) mean[i] = (was[(i + n - 1) % n] + 2 * was[i] + was[(i + 1) % n]) / 4;
    }
    for (let i = 0; i <= n; i++) {
      const k = i % n;
      const h = plain[k] + rest * (mean[k] - plain[k]);
      // The rows waver, or they would show as level bands.
      const v = Math.min(1, down * (1 + (r < rows - 1 ? 0.3 * noise(rows - 1 - r, (k / n) * cells) : 0)));
      if (i < n) last[k] = Math.min(last[k] * 0.99, h * (1 - v) ** 1.15);
      const q = (i * rows + r) * 3;
      P[q] = i * dx + 0.27 * down * noise(r, (k / n) * cells);
      P[q + 1] = last[k];
      P[q + 2] = 0.55 * v * (0.45 + 0.9 * h);
      if (i === n || r === rows - 1) continue;
      const a = i * rows + r;
      const b = a + rows;
      const o = (a - i) * 6;
      I[o] = a;
      I[o + 1] = I[o + 4] = a + 1;
      I[o + 2] = I[o + 3] = b;
      I[o + 5] = b + 1;
    }
  };
  for (let r = 0; r < rows; r++) {
    yield;
    row(ROWS[r], r);
  }
  yield;
  return { mesh: g.mesh(P, I, [3]), n, dx };
}

/**
 * The range runs along a logarithmic spiral about the eye. So on screen every
 * peak keeps its proportions and only grows or shrinks as it streams past.
 * The spiral lies in one plane with the eye and the line, so the picture folds
 * exactly along the line. uFlip -1 draws the other half, uDeep longer toward
 * the right. uGrow is the wave that raises the mountains: where it is, how
 * steep, and how high they are before it comes; its crest is higher than what
 * it leaves behind. A range is a backdrop: uZ keeps all of it behind the road,
 * which runs off into the distance faster than the range does. uFlip 0 is no
 * mountain at all but the sign on the coin.
 */
const ROCK_VS = `
layout(location=0) in vec3 aP;uniform mat4 uVP;uniform float uX,uFlip,uEye,uZ,uDeep;uniform vec3 uGrow;uniform vec4 uA;out vec3 vP;out float vX;
void main(){
 vP=aP;if(uFlip==0.){gl_Position=uVP*vec4(aP,1.);return;}
 float x=aP.x+uX,e=exp(uA.x*x),X=uA.y*(e-1.)/uA.x;
 float t=1.-clamp((uGrow.x-X)*uGrow.y,0.,1.),g=mix(uGrow.z,1.,1.-t*t*(8.*t-7.));
 vec3 p=vec3(X,${SLOPE}*X,-1.)*(uA.z/e-.4*aP.z*uA.w);
 p.y+=aP.y*g*uA.w*(uFlip>0.?1.:-1.-uDeep*max(X,0.));p.z+=uEye;vX=x;gl_Position=uVP*vec4(p,1.);gl_Position.z=uZ*gl_Position.w;
}`;
/**
 * Rock is cut along its slopes. Its reflection has the same light, cut level,
 * like water. The sign goes out in lines, from the edge of the opening
 * outward. uCut: how far from the middle nothing is left of it, and how far
 * all of it still is.
 */
const ROCK_FS =
  ENG +
  `
in vec3 vP;in float vX;uniform vec3 uInk,uLight;uniform vec2 uTone,uCut;uniform float uP,uFlip,uT;out vec4 o;
void main(){
 vec3 N=normalize(cross(dFdx(vP),dFdy(vP)));if(N.z<0.)N=-N;
 float k=smoothstep(.3,.93,dot(N,vec3(-.815,.298,.497))),y=vP.y,t=mix(uTone.x,uTone.y,k),h;
 if(uFlip==0.){t=uTone.y*clamp((length(vP.xy)-uCut.x)/(uCut.y-uCut.x),0.,1.);h=y;}
 else if(uFlip>0.){t*=smoothstep(.02,.66,y+.1*k);h=vP.x+(N.x<0.?-.5:.5)*y;}
 else{t*=smoothstep(.02,.4,y);h=y+.012*sin(vX*9.+uT*.9)+.008*sin(vX*23.-uT*1.3);}
 o=vec4(mix(uInk,uLight,eng(h,gr(h),t,uP)),1.);
}`;

// ---------------------------------------------------------------- the coin

/**
 * What fn adds, `count` times over: each copy turned one step further around
 * z or, if `own`, left where it is and given the next bone. Copying numbers is
 * many times faster than building each one.
 */
function copies(o: Geo, count: number, fn: () => void, own = false) {
  const [v0, i0, n0] = [o.v.length, o.i.length, o.n];
  fn();
  const { v, i } = o;
  const [v1, i1] = [v.length, i.length];
  const n = o.n - n0;
  for (let q = 1; q < count; q++) {
    const a = own ? 0 : (TAU * q) / count;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const bone = own ? q : 0;
    for (let k = v0; k < v1; k += 10) v.push(c * v[k] - s * v[k + 1], s * v[k] + c * v[k + 1], v[k + 2], c * v[k + 3] - s * v[k + 4], s * v[k + 3] + c * v[k + 4], v[k + 5], v[k + 6], v[k + 7], v[k + 8] + bone, v[k + 9]);
    for (let k = i0; k < i1; k++) i.push(i[k] + q * n);
    o.n += n;
  }
}

/** The big coin: a raised round rim, a ring of beads, a reeded edge, and a plate of ink where its sign goes. */
function* mint(g: Gfx) {
  const o = new Geo();
  const w = THICK;
  const id = m4.id();
  const rim: [number, number][] = [];
  for (let i = 0; i <= 10; i++) {
    const a = (Math.PI * i) / 10;
    rim.push([w - 0.035 + 0.05 * Math.sin(a) ** 0.8, 0.932 + 0.062 * Math.cos(a)]);
  }
  o.lathe(rim, id, B.coin, M.rim, 128);
  yield;
  o.lathe([[w - 0.03, 0.87], [FACE - 0.02, 0.865, 1], [FACE - 0.02, HOLE + 0.03]], id, B.coin, M.dark, 96);
  o.lathe([[FACE, HOLE + 0.03], [FACE, HOLE]], id, B.coin, M.plain, 128);
  o.lathe([[FACE, HOLE], [PLATE, HOLE, 1], [PLATE, 0]], id, B.coin, M.dark, 128);
  yield;
  const ball = [0, 0.6, 1.1, Math.PI / 2].map((a) => [0.038 * Math.sin(a), 0.038 * Math.cos(a)] as const);
  copies(o, 44, () => o.lathe(ball, m4.T((HOLE + 0.9) / 2, 0, FACE - 0.02), B.coin, M.plain, 16));
  yield;
  // Reeds are lines cut across the edge, so they thin out as it turns from the light. Six units around: the lines meet where the ring closes.
  const n = 128;
  for (let i = 0; i <= n; i++) {
    const [x, y] = rot((TAU * i) / n, 1, 0);
    for (const z of [w - 0.03, -w]) o.v.push(x, y, z, x, y, 0, (6 * i) / n, 0, B.coin, M.reed);
    if (i < n) o.i.push(...[0, 1, 2, 2, 1, 3].map((q) => o.n + q));
    o.n += 2;
  }
  return o.mesh(g);
}

/** The bitcoin sign, flat: a B and four bars, grown out of its outline so that nothing overlaps. */
function sign(g: Gfx): Mesh {
  const size = (1.3 * HOLE) / 0.71;
  const k = size / 1000;
  const [B0, ...holes] = letters("B", size).c.map((r) => r.map(([x, y]): V2 => [x - 363 * k, y - 355 * k]));
  const top = 355 * k;
  let C = B0;
  // The bars' sides are in the letter's own units, from its middle.
  for (const s of [1, -1])
    for (const bar of [[-185, -92], [-2, 91]]) {
      const [a, b] = s > 0 ? [bar[0] * k, bar[1] * k] : [bar[1] * k, bar[0] * k];
      const out: V2[] = [];
      C.forEach((p, i) => {
        const q = C[(i + 1) % C.length];
        const along = p[1] * s > top * 0.93 && q[1] * s > top * 0.93 && (q[0] - p[0]) * s > 0;
        const y = (x: number) => mix(p[1], q[1], (x - p[0]) / (q[0] - p[0]));
        const cuts = (x: number) => along && (p[0] - x) * s <= 0 && (q[0] - x) * s > 0;
        const under = p[1] * s > top * 0.93 && p[1] * s < top * 1.01 && (p[0] - a) * s > 0 && (p[0] - b) * s < 0;
        if (!under) out.push(p);
        if (cuts(a)) out.push([a, y(a)], [a, s * top * 1.34], [b, s * top * 1.34]);
        if (cuts(b)) out.push([b, y(b)]);
      });
      C = out;
    }
  const { pts, tri } = triangulate([C, ...holes]);
  return g.mesh(pts.flat(), tri, [2]);
}

// ---------------------------------------------------------------- the tape

/** How far forward the tape lies at a distance r from the coin's middle: against the rim, then in a soft bend over the beads to the edge of the opening. */
const lie = (r: number) => mix(FACE + 0.006, 0.23, ss(HOLE, 0.9, r));

/** A sheet through rows of points, each row straight across it. Its cuts run along the rows and count on from h. */
function skin(o: Geo, rows: V3[][], h: number, mat: (i: number) => number) {
  const [n, m] = [rows.length - 1, rows[0].length - 1];
  const at = (i: number, k: number) => rows[clamp(i, 0, n)][clamp(k, 0, m)];
  rows.forEach((row, i) => {
    if (i) h += v3.len(v3.sub(row[m >> 1], rows[i - 1][m >> 1]));
    row.forEach((p, k) => {
      const N = v3.norm(v3.cross(v3.sub(at(i + 1, k), at(i - 1, k)), v3.sub(at(i, k + 1), at(i, k - 1))));
      o.v.push(...p, ...N, h, 0, B.tape, mat(i));
      if (i < n && k < m) o.i.push(...[0, 1, m + 1, m + 1, 1, m + 2].map((q) => o.n + q));
      o.n++;
    });
  });
}

/**
 * The end of the line. The road runs under the coin, and what sticks out in
 * front of it turns up, follows the rim, and goes over it to the opening. In
 * the coin's own frame; `end` is where it gets there, as an angle past the
 * point the coin stands on, and h the length of the line up to here.
 */
function* tape(o: Geo, end: number, h: number) {
  const turn = 0.75; // up to here it follows the rim, then a quarter of an ellipse to the opening
  const top: V3[][] = [];
  const edges: V3[][][] = [[], []];
  const row = (i: number) => {
    const t = i / WRAP;
    const p = (Math.PI / 2) * clamp((t - 0.55) / 0.45);
    const q = p ? mix(turn, end, Math.sin(p)) : mix(-LEAD, turn, t / 0.55);
    const wide = mix(0.028, 0.085, ss(-0.1, turn, q));
    const w = mix(wide, HOLE * RIM, ss(0, 1.3, p));
    const r = mix(HOLE, 1 + wide, Math.cos(p));
    const [dr, dq] = [(HOLE - 1 - wide) * Math.sin(p), r * (end - turn) * Math.cos(p)];
    const d = Math.hypot(dr, dq);
    // How far it has turned up to face us, and where its far side runs on the ground: it narrows as it goes under the coin.
    const up = ss(-0.25, 0.4, q);
    const back = mix(-HALF, 0.1, ss(-1.1, -0.1, q));
    const at = (u: number, lift: number): V3 => {
      const [x, y] = [r + (u * w * dq) / d, (-u * w * dr) / d];
      const on = q < 0 ? [q, -x] : rot(q - Math.PI / 2, x, y);
      return v3.mix([q, lift - 1, mix(back, HALF, (u + 1) / 2)], [on[0], on[1], lie(Math.hypot(x, y)) + lift], up);
    };
    top.push(Array.from({ length: ACROSS + 1 }, (_, k) => at(1 - (2 * k) / ACROSS, 0.01 * up)));
    // The ink along its sides starts on the very same points. It stands upright on the ground, like the road's, and lies around it on the coin.
    const lip = LIP * (1 - ss(-0.6, 0.45, q));
    [1, -1].forEach((s, k) => edges[k].push([at(s, 0.01 * up), v3.add(at(s * (1 + (0.016 * up) / w), 0.002 * up), [0, -s * lip, 0])]));
  };
  for (let i = 0; i <= WRAP; i++) {
    if (i % 33 === 0) yield;
    row(i);
  }
  yield;
  skin(o, top, h, (i) => Math.floor(mix(M.line, M.loose, clamp((i / WRAP - 0.27) / 0.15))));
  for (const e of edges) {
    yield;
    skin(o, e, 0, () => M.dark);
  }
  yield;
}

/** The payments: little coins, all in one mesh, each with its own bone. Both sides read the right way up as they lie on the line. */
function change(g: Gfx): Mesh {
  const o = new Geo();
  const h = 0.03;
  const size = (1.15 * PAY) / 0.71;
  const { c, w } = letters("$", size, { steps: 3 });
  const { pts, tri } = triangulate(c);
  copies(
    o,
    PAYS,
    () => {
      for (const s of [1, -1]) {
        for (const [r0, r1, mat] of [[0, 0.82, M.plain], [0.82, 0.88, M.dark], [0.88, 1, M.plain]]) o.lathe([[h, r0 * PAY], [h, r1 * PAY]], m4.S(1, 1, s), B.pay, mat, 28);
        for (const k of tri) o.i.push(o.n + k);
        for (const [x, y] of pts) o.v.push(x - w / 2, s * (y - 0.355 * size), s * (h + 0.001), 0, 0, s, 0, 0, B.pay, M.dark);
        o.n += pts.length;
      }
      o.lathe([[h, PAY], [-h, PAY]], m4.id(), B.pay, M.dark, 28);
    },
    true,
  );
  return o.mesh(g);
}

/** A mesh that bends, with the numbers it was last given and what they were made from. */
type Bend = { mesh: Mesh; v: Float32Array; at: number };
/** A range in place. A: growth along x, size as an angle, distance, size. z: its depth in clip space. */
type Layer = { range: Range; A: number[]; z: number; light: RGB; tone: V2; wet: V2; speed: number; x0: number; x1: number };

/** Long bitcoin, short its future: the price and its mirror image cancel, and what is left is a straight line, going up. */
export class Carry extends World {
  detail: World["detail"] = [[-0.27, 1.13, -0.37], 0.98];
  private coin!: Mesh;
  /** The coin in the rough, for its outline and its shadow. */
  private drum!: Mesh;
  private pays!: Mesh;
  private b!: Mesh;
  private crags!: Range;
  private hills!: Range;
  private rockP: Prog;
  /** The line in three pieces: from the window's rim to the road, the road with the path ahead, and the end that goes up onto the coin. */
  private slack: Bend;
  private road: Mesh | null = null;
  private tape: Mesh | null = null;
  private mats!: Packed;
  private layers: Layer[] = [];
  /** How much of the road is laid when the coin is home, and how far the path runs ahead. */
  private laid = 5;
  private ahead = 5;
  /** How much longer the reflection grows toward the right. */
  private deep = 0;
  /** How far the coin has rolled. */
  private go = UP;
  private rolls = false;
  /** The turn of the sign on it, from upright: all that shows how far the coin has turned, so it can be set while it is out of sight. `fix` is what is made up for on the way here. */
  private tip = 0;
  private fix = 0;
  /** How far the coin is from home, and how far its face has opened, 0 to 1. */
  private off = 0;
  private open = 0;
  private t = 0;
  private bones = new Float32Array((B.pay + PAYS) * 16);
  /** The coin a little off the ground: the gap around it stays above the line. */
  private gap = new Float32Array(32);

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.rockP = g.program(ROCK_VS, ROCK_FS);
    // Three strips side by side: ink, line, ink.
    const v = new Float32Array((SLACK + 1) * 6 * 10);
    const I = Array.from({ length: SLACK * 3 }, (_, i) => [0, 1, 6, 6, 1, 7].map((q) => i * 2 + q)).flat();
    this.slack = { mesh: g.mesh(v, I, LAYOUT, true), v, at: NaN };
  }

  /** Turn the scene until the coin faces us, by k. The line keeps its slope on the screen. */
  private turn(k: number) {
    const tilt = m4.mul(m4.X(PITCH * (1 - k)), m4.Y(YAW * (1 - k)));
    const a = m4.dir(tilt, [1, 0, 0]);
    this.St = m4.mul(m4.Z(Math.atan(SLOPE) - Math.atan2(a[1], a[0])), tilt);
    this.Si = m4.rigidInv(this.St);
  }

  *layout(env: Env) {
    this.coin ??= yield* mint(this.g);
    yield;
    this.drum ??= new Geo().lathe([[0, 0], [0, 0.9], [THICK, 0.9], [THICK, 1], [-THICK, 1], [-THICK, 0]], m4.id(), B.coin, M.dark, 96).mesh(this.g);
    this.pays ??= change(this.g);
    yield;
    this.b ??= sign(this.g);
    yield;
    this.crags ??= yield* rock(this.g, 600, 0.045, 7);
    this.hills ??= yield* rock(this.g, 480, 0.06, 41);
    yield;
    const { W, H, phone, words } = env;
    // The road runs away from us to the left, so the lens goes with the width: else on a wide screen it would vanish before the edge.
    const f = W * (phone ? 1.436 : 0.625);
    // Under the bar stands the coin, on the line; under the line hangs the reflection, down to the words. px: pixels to a unit. left: height of
    // the line at the screen's left edge. room, more: how far peaks may reach from the line there, and how much farther with every pixel to the right.
    const bar = phone ? 56 : 48;
    const low = words.y0 - 17;
    let cx = W * (phone ? 0.52 : 0.645);
    let px: number;
    let left: number;
    let room: number;
    let more: number;
    if (phone) {
      px = Math.min(W * 0.3, (low - bar - SLOPE * cx) / (TALL + 0.72));
      const top = bar + TALL * px + SLOPE * cx;
      room = Math.min(low - top, px);
      left = mix(top, low - room, 0.55); // what is left over on a tall phone goes above and below
      more = SLOPE; // the reflection ends level, just above the words
    } else {
      room = H * 0.055;
      more = Math.max(0.09, (low - SLOPE * W - 2 * room + 0.07 * H) / W);
      left = low - room - (more > SLOPE ? (more - SLOPE) * words.x1 : (more - SLOPE) * words.x0);
      // Where there is little height, the coin stands further down the line, so that it can be large.
      px = H * 0.125;
      cx = clamp((left - bar - 0.9 * TALL * px) / SLOPE, 0.2 * W, cx);
      px = Math.min(px, (left - bar - SLOPE * cx) / TALL);
    }
    const d = f / px;
    // On a wide screen the water draws the reflection out toward the right, down into the empty corner above the button.
    this.deep = phone ? 0 : clamp((((env.ask.y0 - 30 - left + SLOPE * W) / (room + more * W) - 1) * f) / (W - cx), 0, 0.9);

    // Look straight at the place where the coin stands.
    this.rest(env, { focus: [0, 0, 0], at: [cx, left - SLOPE * cx], px, f });
    this.turn(0);
    this.hole = HOLE;
    // Eye level is the line itself, all the way in.
    const mid = (W / 2 - cx) / px;
    this.axis = [mid, SLOPE * mid];
    this.centre([-AWAY, 1, 0], -0.3, 0.12);

    // The ranges. size: against the room there is. far: how many times as far off as the coin. persp: how much of the room's growth they follow.
    const unit = room + more * cx;
    const end = Math.max(2.1, 1 + (1.25 * more * (W - cx)) / unit); // as large as they get, a little beyond the right edge
    const layer = (range: Range, size: number, far: number, persp: number, light: RGB, tone: V2, wet: V2): Layer => {
      const A = unit * size;
      const K = more * size * persp;
      const D = d * far;
      return { range, A: [K, A / f, D, (A * D) / f], z: 1 - 1e-4 / far, light, tone, wet, speed: px / far / A, x0: Math.log(0.12) / K, x1: Math.log(end) / K };
    };
    this.layers = [layer(this.crags, 1, 1 + 3.2 / d, 1, CREAM, [0, 1.05], [0.12, 0.8]), layer(this.hills, 0.9, 2.1, 0.95, ORANGE, [0.2, 0.75], [0.3, 0.8])];

    const road = { ...line(this.lineIn), from: 0.05, full: 0.62, lo: 0.4, hi: 0.88, cast: 0.65 };
    this.mats = this.k.pack([
      { ...MAT.pale, from: -0.1, full: 0.5, rim: 0, cast: 0 },
      { ...MAT.shell, from: 0.2, full: 1.05, hi: 0.72, rim: 0, pitch: 1.7, cast: 0 },
      flat(INK),
      flat(this.lineIn),
      ...[0, 0.3, 0.55, 0.8].map((k) => ({ ...road, cast: 0.65 * (1 - k) })),
      { ...road, lo: 0.86, cast: 0 },
    ]);
    yield* this.pave(cx);
  }

  /** The road, dead straight across the screen; the path ahead; and the tape, from under the coin up its side to the opening. */
  private *pave(cx: number) {
    const { g, f, dt: d } = this;
    // The road ends out of sight, at a point as many pixels from the coin as this.
    const x = -1.25 * cx;
    const a = m4.dir(this.St, [1, 0, 0]);
    this.laid = (-x * d) / (f * a[0] + x * a[2]);
    this.ahead = (0.75 * d) / a[2];
    this.slack.at = NaN;

    const L = this.laid - LEAD;
    const o = new Geo();
    o.sheet([-L, 0, HALF], [L, 0, 0], [0, 0, -2 * HALF], B.road, M.line, [1, 0]);
    // Ink lips along both sides.
    o.sheet([-L, -LIP, HALF], [L, 0, 0], [0, LIP, 0], B.road, M.dark);
    o.sheet([-L, 0, -HALF], [L, 0, 0], [0, LIP, 0], B.road, M.dark);
    // The path is one unit long and its bone stretches it. In steps, because its far end passes behind the eye.
    o.sheet([0, 0, 0.022], [1, 0, 0], [0, 0, -0.044], B.path, M.plain, [1, 0], 24);
    o.sheet([0, -0.004, 0.06], [1, 0, 0], [0, 0, -0.12], B.path, M.dark, [1, 0], 24);
    g.free(this.road);
    this.road = o.mesh(g);

    const e = new Geo();
    yield* tape(e, this.outA - Math.atan(SLOPE) + Math.PI / 2, L);
    g.free(this.tape);
    this.tape = e.mesh(g);
  }

  /**
   * The line from the window's rim to the road, which it meets `end` down the
   * line from the coin's resting place. It hangs in a wide bend; as we arrive
   * it is pulled tight, and only the straight line is left.
   */
  private pull(end: number, tight: number) {
    const s = this.slack;
    if (tight === s.at) return;
    s.at = tight;
    const { axis, win, inA, Si } = this;
    const rim = this.entry();
    const z: V3 = [-end, 0, 0];
    const far = v3.len(v3.sub(z, rim.p));
    const wide = win * mix(1.3, 4, tight);
    const K = [
      rim.p,
      m4.pt(Si, [axis[0] + wide * Math.cos(inA + 0.3), axis[1] + wide * Math.sin(inA + 0.3), this.X[2] + this.e - 0.36 * far]),
      v3.add(z, [-far * mix(0.3, 0.1, tight), 0, 0]),
      z,
    ];
    const sum = (w: number[]) => K.reduce<V3>((q, p, i) => v3.add(q, v3.mul(p, w[i])), [0, 0, 0]);
    const P: V3[] = [];
    const T: V3[] = [];
    for (let i = 0; i <= SLACK; i++) {
      const t = i / SLACK;
      const u = 1 - t;
      P.push(sum([u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]));
      T.push(v3.norm(sum([-u * u, u * u - 2 * u * t, 2 * u * t - t * t, t * t])));
    }
    // It faces us, a little way behind the window, and turns flat only where it becomes the road: we never see just its edge.
    const eye = m4.pt(Si, [axis[0], axis[1], this.X[2] + this.e + 0.6 * this.dt]);
    const facing = (i: number): V3 => {
      const v = v3.sub(eye, P[i]);
      return v3.norm(v3.sub(v, v3.mul(T[i], v3.dot(v, T[i]))));
    };
    const last = facing(SLACK);
    const lay = -Math.atan2(last[2], last[1]);
    // It begins along the rim, flush with the end of the line in the world before.
    const along = m4.dir(Si, [-Math.sin(inA), Math.cos(inA), 0]);
    for (let i = SLACK, h = 0; i >= 0; i--) {
      const t = i / SLACK;
      const a = facing(i);
      const b = v3.mix(along, v3.cross(T[i], a), ss(0, 0.35, t));
      const [c, d] = rot(lay * ss(0.5, 1, t), 1, 0);
      const n = v3.add(v3.mul(a, c), v3.mul(b, d));
      const side = v3.mul(v3.sub(v3.mul(b, c), v3.mul(a, d)), mix(rim.w, HALF, ss(0, 0.9, t)));
      const out = v3.add(side, v3.mul(b, LIP)); // the ink stays square to our view, so it always looks as wide as the road's
      if (i < SLACK) h -= v3.len(v3.sub(P[i + 1], P[i]));
      const row = (e: V3, mat: number) => [...e, ...n, h, 0, B.still, mat];
      const [p, q] = [v3.add(P[i], side), v3.sub(P[i], side)];
      s.v.set([...row(v3.add(P[i], out), M.dark), ...row(p, M.dark), ...row(p, M.loose), ...row(q, M.loose), ...row(q, M.dark), ...row(v3.sub(P[i], out), M.dark)], i * 60);
    }
    this.g.refill(s.mesh, s.v);
  }

  update(t: number, dt: number) {
    const { arrive, leave } = this;
    this.t = t;
    // Falling out, the coin rolls to a halt and turns to face us.
    const roll = dt * SPIN * (1 - ss(0.02, 0.2, leave));
    this.go += roll;
    this.tip += roll;
    this.turn(ss(0, 0.28, leave));
    const off = (this.off = AWAY * (1 - ss(0.42, 0.84, arrive)));
    // Where nothing moves, the sign stands upright. Where it does, it is about to.
    if (dt) {
      if (!this.rolls) this.tip = -SET;
      this.rolls = true;
      if (arrive < 0.02) this.fix = Math.atan2(Math.sin(-SET - this.tip), Math.cos(-SET - this.tip));
      if (leave > 0.2) [this.tip, this.fix] = [-BACK, 0];
    }
    // There is a whole world in it. Its face opens as we fall, and also while it rolls: whenever the sign would be upside down, we look through it instead.
    const down = 0.5 - 0.5 * Math.cos(this.sign());
    this.open = Math.max(clamp((leave - 0.035) / 0.135) ** 1.2, ss(0.02, 0.98, this.ajar), AJAR * ss(0.35, 0.75, down) * ss(0.9, 1, arrive));
    const tight = ss(0.47, 0.7, arrive);
    const from = mix(AWAY + 1.8, this.laid, tight);
    this.pull(from, tight);

    const put = (i: number, m: M4) => this.bones.set(m, i * 16);
    put(B.still, m4.id());
    put(B.coin, m4.mul(m4.T(-off, 1, 0), m4.Z(off - this.go)));
    put(B.tape, m4.T(-off, 1, 0));
    this.gap.set(m4.T(0.03 - off, 1.065, 0), B.coin * 16);
    put(B.road, m4.mul(m4.T(-off - LEAD, 0, 0), m4.S((from - off - LEAD) / (this.laid - LEAD), 1, 1)));
    put(B.path, m4.mul(m4.T(-off, 0, 0), m4.S(Math.max(0.01, (this.ahead + off) * ss(0.4, 0.62, arrive)), 1, 1)));

    // Payments lie on the path. Each does one flip as the coin comes up, lands flat, and is pressed into the line.
    const seen = Math.max(1e-3, ss(0.5, 0.7, arrive));
    const m = this.go % GAP;
    const head = Math.floor((this.ahead - 2.8 + m) / GAP) * GAP + 2.8 - m;
    for (let i = 0; i < PAYS; i++) {
      const x = head - i * GAP;
      const u = clamp((2.45 - x - off) / 1.2);
      put(B.pay + i, m4.all(m4.T(x, 0.012 + 3.4 * u * (1 - u), 0), m4.X(-Math.PI / 2 + 3 * Math.PI * u), m4.S(seen)));
    }
  }

  shade(s: Shadow) {
    this.k.shade(s, [{ m: this.drum, bones: this.bones }], CAST, [0.4 - this.off, 0.6, 0], 2.3);
  }

  portal(): Portal {
    // The full opening for whoever taps it, and through M only as much of it as has opened.
    const m = m4.mul(this.St, m4.T(-this.off, 1, FACE));
    return { p: [m[12], m[13], m[14]], r: HOLE, M: m4.mul(m, m4.S(HOLE * this.open)), shut: !this.open };
  }

  /** How far the sign is from upright. */
  private sign() {
    return this.tip + this.fix * ss(0.02, 0.5, this.arrive);
  }

  /** The payments that can be seen, as a run of their mesh. They lie in one long row, and most of it is off the screen or behind us. */
  private inSight(vp: M4) {
    const { bones: b, pays } = this;
    const r = 1.6 * PAY; // with room for the outline
    const wide = 1 + Math.hypot(vp[0], vp[4], vp[8]);
    let from = PAYS;
    let to = 0;
    for (let i = 0; i < PAYS; i++) {
      const o = (B.pay + i) * 16 + 12;
      const at = (row: number) => vp[row] * b[o] + vp[row + 4] * b[o + 1] + vp[row + 8] * b[o + 2] + vp[row + 12];
      const w = at(3);
      if (w < -r || Math.abs(at(0)) > w + r * wide) continue;
      from = Math.min(from, i);
      to = i + 1;
    }
    const each = pays.n / PAYS;
    return to ? { first: from * each, count: (to - from) * each } : null;
  }

  draw(v: View) {
    const { g, k, open } = this;
    const { dpr } = g;
    const spin = this.off - this.go;
    const o = { ...this.scene(v), bones: this.bones, key: KEY, mats: this.mats, pitch: g.pitch(3.4), flow: -spin, shadow: v.shadow };
    k.solid(this.coin, o);
    const cut = HOLE * open;
    g.use(this.rockP, { uFlip: 0, uVP: m4.all(o.vp, m4.T(-this.off, 1, (PLATE + FACE) / 2), m4.Z(this.off - UP - this.sign())), uInk: INK, uLight: CREAM, uP: o.pitch, uTone: [0, 1.04 * (1 - ss(0.45, 0.74, open))], uCut: [cut - 1e-3, cut * 2] });
    g.draw(this.b);
    k.solid(this.tape!, o);
    k.halo(this.drum, o, 2.5 * dpr, INK);
    const some = this.inSight(o.vp);
    if (some) {
      k.solid(this.pays, { ...o, ...some });
      k.halo(this.pays, { ...o, ...some }, 1.5 * dpr, INK);
    }
    k.solid(this.road!, o);
    if (this.arrive < 1) k.solid(this.slack.mesh, o);
    // A line of bare ground around the coin, so that black never runs into black. It lies just before the ranges.
    const back = o.vp.map((x, i, m) => (i % 4 === 2 ? m[i + 1] * (1 - 2e-4) : x));
    k.halo(this.drum, { ...o, vp: back, bones: this.gap }, 5.5 * dpr, this.bg);
    for (const l of this.layers) for (const flip of [1, -1]) this.stream(v, l, flip);
  }

  /** One range, or its reflection, moved on by as much as the coin has rolled. */
  private stream(v: View, l: Layer, flip: number) {
    const { g, arrive } = this;
    const { n, dx, mesh } = l.range;
    const go = this.go * l.speed;
    // From afar they are hills. As the coin rolls home a wave runs up the line with it and raises them into mountains.
    const wide = g.W / this.f;
    const grow = [mix(-0.7, 1.2, ss(0.4, 0.95, arrive)) * wide, 1.6 / wide, 0.5];
    g.use(this.rockP, { uVP: v.vp, uA: l.A, uEye: this.dt, uZ: l.z, uFlip: flip, uDeep: this.deep, uInk: INK, uLight: l.light, uTone: flip > 0 ? l.tone : l.wet, uP: g.pitch(flip > 0 ? 4.6 : 4.8), uT: this.t, uGrow: grow });
    const to = Math.ceil((l.x1 + go) / dx);
    for (let c = Math.floor((l.x0 + go) / dx); c < to; ) {
      const i = ((c % n) + n) % n;
      const run = Math.min(n - i, to - c);
      g.set(this.rockP, { uX: (c - i) * dx - go });
      g.draw(mesh, i * COL, run * COL);
      c += run;
    }
  }
}
