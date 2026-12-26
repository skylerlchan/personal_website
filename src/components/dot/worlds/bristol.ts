import { CREAM, flat, INK, MAT, type Kit, type Material, type Packed } from "../engrave";
import { Geo, LAYOUT } from "../geo";
import type { Gfx, Mesh, Prog } from "../gl";
import { back, clamp, m4, mix, spline, ss, TAU, v3, type M4, type RGB, type V2, type V3 } from "../math";
import { RIM, World, type Cam, type Env, type Knot, type Portal, type Rect, type View } from "../world";

/*
 * Two missionaries walk over the Clifton Suspension Bridge in a sudden shower.
 * The line is the scarf of the one with his umbrella over his shoulder, and
 * that umbrella is the way out.
 *
 * In metres: x to the right across the deck, y up from it, z toward us. We
 * walk behind them, our eyes at x = 0. The way out is at z = 0, NEAR in front
 * of us, and the tower far behind it. The two stay where they are, and the
 * bridge comes toward us at their pace.
 *
 * Two clocks move it. Time drives the walk, the rain, and a wind that blows
 * in rounds: see ROUND. The scroll drives the rest: the shower comes over us
 * as we arrive (COMES), and as we leave the wind takes one umbrella (GOES).
 */

/** Height of our eyes, and how far in front of them the way out is. */
const EYE = 1.62;
const NEAR = 6;
/** The middle of the road: we walk a little to the right of it. */
const MIDDLE = -0.5;
/** The bridge begins so far in front of our eyes, where it is long out of sight. What is to grow from there begins behind us. */
const AT_US = 0.8;
const BEHIND = -5;
/** Bar and button take up so much at the lower right of a wide screen, in CSS pixels. */
const BAR = 500;
/** So much stays clear between the picture and the words, in CSS pixels. */
const CLEAR = 12;
const SIDES = [-1, 1];
const US: V3 = [0, 0, 1];

/** The light, from the upper left, and a direction square to it that looks at us. */
const KEY = v3.norm([-0.45, 0.85, 0.5]);
const PLAIN = v3.norm(v3.sub(US, v3.mul(KEY, KEY[2])));
/** The light at which something painted is bare. Not all there is, or its normal would turn its back on us. */
const BARE = 0.8;
/** How much light gives this tone, 0 to 1: the shader's soft step from 0 to BARE, backwards. */
const lit = (tone: number) => BARE * (0.5 - Math.sin(Math.asin(1 - 2 * clamp(tone)) / 3));
/** The normal that gives something flat this tone. */
const paint = (tone: number): V3 => v3.add(v3.mul(KEY, lit(tone)), v3.mul(PLAIN, Math.sqrt(1 - lit(tone) ** 2)));

const M = { ink: 0, cream: 1, pale: 2, cloth: 3, shirt: 4, brolly: 5, scarf: 6, cloud: 7 };
/** Bones of one person. The second one has no bag: that bone holds the shaft of his umbrella. After both of them come the frame of the way out, what is written in place already, the tower, the far and the near end of the road, and the cloud. */
const P = { seat: 0, chest: 1, head: 2, foot: 3, bag: 5, brolly: 6 };
const EACH = 7;
const FRAMED = 2 * EACH;
const FREE = FRAMED + 1;
const STONE = FREE + 1;
const ROAD = STONE + 1;
const SKY = ROAD + 2;
/** Numbers per vertex in the kit's layout. */
const VERTS = LAYOUT.reduce((a, c) => a + c);

// ---- The tower: black, with light cut into it. Its own space: y up from the road, z = 0 is the face we see.

const TOP = 26;
/** Up to here it is rough stone, in courses of this height. Above it is smooth. */
const BODY = 21.4;
const COURSE = BODY / 12;
/** Half its width at height y. */
const half = (y: number) => mix(5.5, 4.25, y / BODY);
/** The two openings: foot, spring of the arch, its top, and half the width at foot and spring. Then how deep they are. */
const ARCHES = [
  [0, 7.9, 10.5, 2.65, 2.5],
  [12.7, 16.6, 20, 2.3, 2.1],
];
const DEEP = 6.2;
const RING = 0.5; // width of the ring of cut stones round each
const JOINT = 0.15; // width of the joints between the other stones
const LINE = 0.12; // width of the outline round what is light at the top
const EDGE = 0.5; // so much ink always stays along the left edge of the tower
const SHADE = 1.25; // and so much along the right one, which is in the shade
/** Where the stones of each course meet, from the ground up. */
const STONES = [[-4.1, 3.7], [3.4], [-4.3, 3.9], [3.5], [-4, 3.8], [-3.7, 3.1], [], [-3.6, 3.2], [2.9], [-3.4, 3], [2.8], [-2.9, 2.2]];
/** The few that catch the light, all on its side: their course, and how wide they are. */
const LIT = [[1, 1.3], [3, 1.2], [5, 1.5], [8, 1], [10, 1]];
/** Half the width of what is left out for them at height y, their rings included: the joints begin there. */
function opening(y: number) {
  for (const [a, b, c, w, v] of ARCHES) {
    if (y >= a && y <= b) return mix(w, v, (y - a) / (b - a)) + RING;
    if (y > b && y < c + RING) return (v + RING) * Math.sqrt(1 - ((y - b) / (c + RING - b)) ** 2);
  }
  return 0;
}
/** Profile of the smooth part over it: heights, and how far it stands out there. It flares out into a cornice. */
const CORNICE: V2[] = [[BODY, 0], [BODY, 0.18], [21.9, 0.18], [21.9, 0.02], [23.7, 0.02], [23.7, 0.2], [24, 0.2], [24.3, 0.28], [24.65, 0.5], [24.95, 0.8], [25.1, 1]];

/** Four corners in a plane. Its lines run level. Without a normal, which plain ink does not need, a gap around it grows to both sides. */
function quad(o: Geo, p: V3[], n: V3 | null, mat: number, part = STONE) {
  o.i.push(o.n, o.n + 1, o.n + 2, o.n, o.n + 2, o.n + 3);
  for (const q of p) o.v.push(...q, ...(n ?? [Math.sign(q[0]), 0, 0]), q[1] + q[2], 0, part, mat);
  o.n += 4;
}
/** An upright one that looks at us. */
const tile = (o: Geo, x0: number, x1: number, y0: number, y1: number, z: number, mat: number, part = STONE) => quad(o, [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], US, mat, part);

/** The tower, and the road from it to us. `body`: so much of the two, the first of it, is its black body. */
function tower(g: Gfx) {
  const o = new Geo();
  const rest: [V3[], number][] = [];
  const wall = (y0: number, y1: number) => quad(o, [[-half(y0), y0, 0], [half(y0), y0, 0], [half(y1), y1, 0], [-half(y1), y1, 0]], null, M.ink);
  // The body in ink, and in it the openings, each with a ring of cut stones: up on both sides, and over the arch to the middle.
  let up = 0;
  for (const [a, b, c, w, v] of ARCHES) {
    if (a > up) wall(up, a);
    up = c;
    const at = (s: number, i: number, out: number, z: number): V3 => {
      const t = (Math.max(0, i - 6) / 12) * (Math.PI / 2);
      return i < 6 ? [s * (mix(w, v, i / 6) + out), mix(a, b, i / 6), z] : [s * (v + out) * Math.cos(t), b + (c + out - b) * Math.sin(t), z];
    };
    for (const s of SIDES)
      for (let i = 0; i < 18; i++) {
        const [p, q] = [at(s, i, 0, 0), at(s, i + 1, 0, 0)];
        quad(o, [p, [s * half(p[1]), p[1], 0], [s * half(q[1]), q[1], 0], q], null, M.ink);
        rest.push([[p, at(s, i, 0, -DEEP), at(s, i + 1, 0, -DEEP), q], M.ink]);
        rest.push([[at(s, i + 0.09, 0, 0.06), at(s, i + 0.09, RING, 0.06), at(s, i + 0.91, RING, 0.06), at(s, i + 0.91, 0, 0.06)], M.cream]);
      }
  }
  wall(up, BODY);
  const body = o.i.length;
  for (const [p, mat] of rest) quad(o, p, US, mat);
  // The joints between its stones, the few of those that are bare, and between the openings a belt, which covers a joint.
  STONES.forEach((X, r) => {
    const y = r * COURSE;
    if (r) for (const s of SIDES) tile(o, s * opening(y), s * (half(y) - (s < 0 ? EDGE : SHADE)), y - JOINT / 2, y + JOINT / 2, 0.03, M.cream);
    for (const x of X) tile(o, x - JOINT / 2, x + JOINT / 2, y, y + COURSE, 0.03, M.cream);
  });
  for (const [r, w] of LIT) tile(o, EDGE - half((r + 1) * COURSE), EDGE - half((r + 1) * COURSE) + w, r * COURSE, (r + 1) * COURSE, 0.03, M.cream);
  tile(o, EDGE - half(12), half(12) - SHADE, 11.6, 12.56, 0.22, M.cream);
  // The smooth part, where the chains go in, and on it a slab, whose shadow is a black line. All of it on a larger one in ink, its outline.
  for (let i = 1; i < CORNICE.length; i++) {
    const [[y0, a], [y1, b]] = [CORNICE[i - 1], CORNICE[i]];
    for (const l of y1 > y0 ? [LINE, 0] : [LINE]) quad(o, [[-4.2 - a - l, y0, a - l / 4], [4.2 + a + l, y0, a - l / 4], [4.2 + b + l, y1, b - l / 4], [-4.2 - b - l, y1, b - l / 4]], v3.norm([0, a - b, y1 - y0]), l ? M.ink : M.pale);
  }
  for (const [x, r] of [[0, 1.15], [-3.05, 0.62], [3.05, 0.62]]) tile(o, x - r, x + r, 22.15, 23.45, 0.05, M.ink);
  tile(o, -5.34 - LINE, 5.34 + LINE, 25.1, TOP + LINE, 1.1, M.ink);
  tile(o, -5.34, 5.34, 25.36, TOP, 1.14, M.cream);
  // The road is a metre wide until its two ends are put in place.
  o.i.push(...[0, 1, 2, 2, 1, 3].map((k) => o.n + k));
  for (const end of [0, 1]) for (const x of SIDES) o.v.push(x / 2, 0, 0, 0, 1, 0, 0, 0, ROAD + end, M.ink);
  o.n += 4;
  return Object.assign(o.mesh(g), { body });
}

// ---- Marks: thin straight strokes. All of the bridge but the tower is drawn with them, and so is the water.

/** Where a mark is cut across: more often near its ends, where pointed ones bend most. */
const CUTS = [0, 0.03, 0.13, 0.3, 0.5, 0.7, 0.87, 0.97, 1];
/** Numbers per mark: two ends with a half width each, how pointed it is, and whether it is light. */
const EACH_MARK = 10;
/** A mark runs from one point to another, each given as x, y, and how far it is in front of our eyes. It has a half width at both: in metres, or, if below zero, in CSS pixels. Its ends are blunt or pointed, and a pointed one that is as wide as it is long is a dot. */
class Marks {
  private strip: Mesh;
  private b: WebGLBuffer;
  private v: Float32Array;
  private p: Prog;
  n = 0;

  constructor(
    private g: Gfx,
    max: number,
  ) {
    const { gl } = g;
    this.v = new Float32Array(max * EACH_MARK);
    this.p = g.program(
      `
layout(location=0) in vec3 aT;layout(location=1) in vec4 aA;layout(location=2) in vec4 aB;layout(location=3) in vec2 aC;
uniform mat4 uVP;uniform vec2 uRes;uniform float uPx,uDpr,uZ;flat out float vL;
void main(){vec4 a=uVP*vec4(aA.xyz,1.),b=uVP*vec4(aB.xyz,1.),p=mix(a,b,aT.x);vec2 d=(b.xy/b.w-a.xy/a.w)*uRes;d/=max(length(d),1e-6);
 float m=mix(aA.w,aB.w,aT.x),w=(m<0.?-m*uDpr:m*uPx/p.w)*mix(1.,aT.z,aC.x);p.xy+=vec2(-d.y,d.x)*aT.y*w/uRes*2.*p.w;
 if(uZ>0.)p.z=uZ*p.w;gl_Position=p;vL=aC.y;}`,
      `flat in float vL;uniform vec3 uInk,uLight;out vec4 o;void main(){o=vec4(vL>.5?uLight:uInk,1.);}`,
    );
    // One strip, drawn once for every mark. Its points: share along the mark, side, and how wide it is there if it is pointed.
    const points = CUTS.flatMap((t) => SIDES.flatMap((s) => [t, s, Math.sqrt(1 - (2 * t - 1) ** 2)]));
    this.strip = g.mesh(points, CUTS.slice(1).flatMap((_, i) => [0, 1, 2, 2, 1, 3].map((k) => k + i * 2)), [3]);
    this.b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.b);
    gl.bufferData(gl.ARRAY_BUFFER, this.v.byteLength, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(this.strip.va);
    for (const i of [1, 2, 3]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
  }

  add(ax: number, ay: number, ad: number, aw: number, bx: number, by: number, bd: number, bw: number, point = 0, light = 0) {
    const { v } = this;
    const k = this.n * EACH_MARK;
    if (k >= v.length) return;
    this.n++;
    v[k] = ax;
    v[k + 1] = ay;
    v[k + 2] = NEAR - ad;
    v[k + 3] = aw;
    v[k + 4] = bx;
    v[k + 5] = by;
    v[k + 6] = NEAR - bd;
    v[k + 7] = bw;
    v[k + 8] = point;
    v[k + 9] = light;
  }
  send() {
    const { gl } = this.g;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.b);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.v, 0, this.n * EACH_MARK);
  }
  /** Draw marks a to b. With z they all lie at that depth, and all have the ink given. */
  draw(vp: M4, px: number, a: number, b: number, z = 0, ink = INK) {
    const { gl, cv, dpr } = this.g;
    if (b <= a) return;
    this.g.use(this.p, { uVP: vp, uRes: [cv.width, cv.height], uPx: px, uDpr: dpr, uZ: z, uInk: ink, uLight: z ? ink : CREAM });
    if (!this.g.may()) return;
    gl.bindVertexArray(this.strip.va);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.b);
    for (const i of [1, 2, 3]) gl.vertexAttribPointer(i, i < 3 ? 4 : 2, gl.FLOAT, false, EACH_MARK * 4, a * EACH_MARK * 4 + (i - 1) * 16);
    gl.drawElementsInstanced(gl.TRIANGLES, this.strip.n, gl.UNSIGNED_SHORT, 0, b - a);
  }
}

// ---- Sheets: what bends, written anew when it does. Limbs, the cloth of the umbrellas, the scarf.

/** Steps down and across a sheet, its material, the bone it moves with, and whether it closes to a tube. */
type Sheet = [rows: number, cols: number, mat: number, part: number, tube?: boolean];
class Sheets {
  readonly mesh: Mesh;
  /** Where the triangles of each sheet begin, and where the last one ends. */
  readonly tri: number[];
  private v: Float32Array;
  private first: number[];
  /** The part of v that bends: before it the same mesh may hold a shape that does not. */
  private moving: Float32Array;

  constructor(
    private g: Gfx,
    private list: Sheet[],
    shape = new Geo(),
  ) {
    const idx = shape.i.slice();
    let { n } = shape;
    this.first = [n];
    this.tri = [idx.length];
    for (const [rows, cols] of list) {
      for (let i = 0; i < rows; i++)
        for (let j = 0; j < cols; j++) {
          const q = n + i * (cols + 1) + j;
          idx.push(q, q + 1, q + cols + 1, q + cols + 1, q + 1, q + cols + 2);
        }
      n += (rows + 1) * (cols + 1);
      this.first.push(n);
      this.tri.push(idx.length);
    }
    this.v = new Float32Array(n * VERTS);
    this.v.set(shape.v);
    this.moving = this.v.subarray(shape.n * VERTS);
    list.forEach(([, , mat, part], s) => {
      for (let k = this.first[s]; k < this.first[s + 1]; k++) this.v.set([part, mat], k * VERTS + 8);
    });
    this.mesh = g.mesh(this.v, idx, LAYOUT, true);
  }
  /** Point j of row i: its place, the coordinate its lines follow, and which face of a ribbon it is on. */
  set(sheet: number, i: number, j: number, x: number, y: number, z: number, h = 0, a = 0) {
    const { v } = this;
    const k = (this.first[sheet] + i * (this.list[sheet][1] + 1) + j) * VERTS;
    v[k] = x;
    v[k + 1] = y;
    v[k + 2] = z;
    v[k + 6] = h;
    v[k + 7] = a;
  }
  /** Bring them to the card. Each point looks the way its neighbours say: down the sheet times across it. */
  send() {
    const { v, first, list } = this;
    const { gl } = this.g;
    for (let s = 0; s < list.length; s++) {
      const [rows, cols, , , tube] = list[s];
      const row = (cols + 1) * VERTS;
      for (let i = 0; i <= rows; i++)
        for (let j = 0; j <= cols; j++) {
          const o = first[s] * VERTS + i * row + j * VERTS;
          const p = i ? o - row : o;
          const q = i < rows ? o + row : o;
          const l = j ? o - VERTS : tube ? o + (cols - 1) * VERTS : o;
          const r = j < cols ? o + VERTS : tube ? o - (cols - 1) * VERTS : o;
          for (let c = 0, d = 1, e = 2; c < 3; c++, d = e, e = (e + 1) % 3) v[o + 3 + c] = (v[q + d] - v[p + d]) * (v[r + e] - v[l + e]) - (v[q + e] - v[p + e]) * (v[r + d] - v[l + d]);
          unit(v, o + 3);
        }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh.b);
    gl.bufferSubData(gl.ARRAY_BUFFER, this.moving.byteOffset, this.moving);
  }
}

// ---- Places. There are dozens in every frame, so nothing new is made on the way: all is worked out in arrays that stay.

/** Make the three numbers from o[i] on one long. */
function unit(o: Float32Array, i = 0) {
  const l = Math.sqrt(o[i] * o[i] + o[i + 1] * o[i + 1] + o[i + 2] * o[i + 2]) || 1;
  for (let c = 0; c < 3; c++) o[i + c] /= l;
}

/** A place in space, found step by step, each move and turn about its own axes. It writes itself straight into a table of bones. */
class Pose {
  readonly m: Float32Array;
  constructor(table: Float32Array, i: number) {
    this.m = table.subarray(i * 16, i * 16 + 16);
    this.at(0, 0, 0);
  }
  at(x: number, y: number, z: number) {
    const { m } = this;
    m.fill(0);
    m[0] = m[5] = m[10] = m[15] = 1;
    m[12] = x;
    m[13] = y;
    m[14] = z;
    return this;
  }
  as(o: Pose) {
    this.m.set(o.m);
    return this;
  }
  move(x: number, y: number, z: number) {
    const { m } = this;
    for (let c = 0; c < 3; c++) m[12 + c] += m[c] * x + m[4 + c] * y + m[8 + c] * z;
    return this;
  }
  size(k: number) {
    for (let c = 0; c < 11; c++) this.m[c] *= k;
    return this;
  }
  X = (a: number) => this.turn(4, 8, a);
  Y = (a: number) => this.turn(8, 0, a);
  Z = (a: number) => this.turn(0, 4, a);
  private turn(p: number, q: number, a: number) {
    const { m } = this;
    const c = Math.cos(a);
    const s = Math.sin(a);
    for (let k = 0; k < 3; k++) {
      const u = m[p + k];
      const v = m[q + k];
      m[p + k] = u * c + v * s;
      m[q + k] = v * c - u * s;
    }
    return this;
  }
  /** Where its point (x, y, z) is in the scene. Goes into o, from place i on. */
  to(x: number, y: number, z: number, o: Float32Array, i = 0) {
    const { m } = this;
    for (let c = 0; c < 3; c++) o[i + c] = m[c] * x + m[4 + c] * y + m[8 + c] * z + m[12 + c];
  }
}

// ---- Two people.

/** Length of thigh and of shin, the height of the hip, and how far the waist is over it. */
const LEG = 0.45;
const HIP = 0.93;
const WAIST = 0.09;
/** How fast they walk, in metres a second. Each takes strides of his own, but the bridge comes toward both at this one pace, or their feet would slide. */
const PACE = 1.15;
/** A foot through one stride of STRIDE metres, from the moment its heel comes down, in even steps: how far the ankle is behind the hip, its height, and how far the toes point down. For the first five it stands on the ground. */
const STRIDE = 1.4;
const GAIT: V3[] = [[-0.42, 0.095, -0.36], [-0.303, 0.079, 0.018], [-0.187, 0.079, 0.019], [-0.07, 0.079, 0], [0.047, 0.079, -0.01], [0.161, 0.089, 0.103], [0.262, 0.125, 0.42], [0.339, 0.182, 0.864], [0.304, 0.243, 1.129], [0.126, 0.236, 0.915], [-0.122, 0.175, 0.419], [-0.341, 0.117, -0.065]];
const STEPS = spline([...GAIT, GAIT[0]], 8);
/** Column c of it at share p of the stride. */
function gait(p: number, c: number) {
  const q = p * (STEPS.length - 1);
  const i = Math.floor(q);
  return mix(STEPS[i][c], STEPS[i + 1][c], q - i);
}

/** The shirt: height above the waist, half width, half depth. */
const SHIRT: V3[] = [[-0.07, 0.15, 0.108], [-0.015, 0.17, 0.126], [0.03, 0.182, 0.136], [0.12, 0.184, 0.134], [0.24, 0.196, 0.134], [0.33, 0.21, 0.132], [0.395, 0.212, 0.124], [0.44, 0.19, 0.11], [0.475, 0.14, 0.09], [0.5, 0.082, 0.072], [0.53, 0.066, 0.064]];
/** What is light about a person: shirt, neck, ears. The shirt is neither round nor square. */
function light(o: Geo, b: number) {
  const side = (a: number) => Math.sign(a) * Math.abs(a) ** 0.78;
  const ring = Array.from({ length: 30 }, (_, j) => (TAU * (j + 0.5)) / 30);
  o.loft(SHIRT.map(([y, w, d]) => ring.map((a): V3 => [w * side(Math.cos(a)), y, d * side(Math.sin(a))])), b + P.chest, M.shirt);
  o.tube([[0, 0, 0], [0, 0.12, 0]], () => 0.052, b + P.head, M.shirt, 14);
  o.sq([0.074, 0.105, 0.09], 2.2, 2.2, b + P.head, M.shirt, ([x, y, z]) => [x, y + 0.155, z - 0.012], 14, 20);
  for (const s of SIDES) o.sq([0.012, 0.024, 0.016], 2, 2, b + P.head, M.shirt, ([x, y, z]) => [x + s * 0.076, y + 0.135, z], 8, 10);
}
/** The strap of the satchel, from the left shoulder down across the back: places over the waist. */
const STRAP: V3[] = [[-0.115, 0.485, 0.06], [-0.1, 0.44, 0.115], [-0.055, 0.33, 0.143], [0.01, 0.2, 0.146], [0.08, 0.075, 0.15], [0.135, -0.02, 0.15]];
/** The shaft of an umbrella: from its tip through the crown, at 0, down to the crook of its handle. A hand holds it at GRIP under the crown. */
const GRIP = 0.88;
const SHAFT: V3[] = [[0, 0, 0.085], [0, 0, -0.4], [0, 0, -0.94], ...Array.from({ length: 7 }, (_, i): V3 => [0.05 - 0.05 * Math.cos((i / 6) * Math.PI), 0, -0.94 - 0.055 * Math.sin((i / 6) * Math.PI)]), [0.1, 0, -0.91]];
/** And what is dark: hair, trousers, shoes, umbrella, and a satchel. */
function dark(o: Geo, b: number, bag: boolean) {
  o.sq([0.172, 0.14, 0.132], 3, 2.6, b + P.seat, M.cloth, ([x, y, z]) => [x, y + 0.03, z + 0.01], 12, 22);
  // Short hair, down to the nape: any shorter and it looks like a cap.
  o.sq([0.081, 0.092, 0.1], 2.3, 2.2, b + P.head, M.ink, ([x, y, z]) => [x, (y < 0 ? 1.4 * y : y) + 0.192, z + 0.002], 16, 22);
  // Shoes, the ankle at the origin, toes ahead. Under each are two worn patches that show when it lifts.
  for (const i of [0, 1]) {
    const part = b + P.foot + i;
    o.sq([0.05, 0.05, 0.142], 3, 2.8, part, M.ink, ([x, y, z]) => [x * (1 + 0.12 * ss(0, -0.1, z)), y * mix(1, 0.62, ss(0.02, -0.14, z)) - 0.034 - 0.016 * ss(0.02, -0.14, z), z - 0.07], 14, 18);
    for (const [z, l, w] of [[-0.124, 0.047, 0.031], [0.026, 0.024, 0.027]]) o.lathe([[0, 1], [0, 0]], m4.all(m4.T(0, -0.0855, z), m4.X(Math.PI / 2), m4.S(w, l, 1)), part, M.cream, 20);
  }
  o.tube(SHAFT, () => 0.014, b + (bag ? P.brolly : P.bag), M.ink, 8);
  if (!bag) return;
  // A light edge keeps the satchel off the trousers, which are as black as it is.
  o.box(0.28, 0.22, 0.06, b + P.bag, M.cream, { r: 0.03, M: m4.T(0, -0.205, 0) });
  o.box(0.25, 0.19, 0.075, b + P.bag, M.ink, { r: 0.02, bevel: 0.012, M: m4.T(0, -0.19, 0) });
  tile(o, -0.105, 0.105, -0.115, -0.105, 0.0385, M.cream, b + P.bag);
  tile(o, -0.014, 0.014, -0.135, -0.09, 0.039, M.cream, b + P.bag);
  o.band(STRAP, () => 0.021, () => 0.004, STRAP.map((q): V3 => [q[0] * 0.5, 0.2, 1]), 0, b + P.chest, M.ink, 8);
}
/** n steps around a circle. */
const circle = (n: number) => Array.from({ length: n + 1 }, (_, j): V2 => [Math.cos((TAU * j) / n), Math.sin((TAU * j) / n)]);
/** The limbs of both, arms first: the first of each kind, and how finely it is made, down and around. */
const ARMS = { first: 0, rows: 12, ring: circle(9) };
const LEGS = { first: 4, rows: 12, ring: circle(10) };
/** Along an arm and a leg: half width across and in depth. The arm ends in a cuff and a fist. */
const SLEEVE: V3[] = [[0, 0.024, 0.026], [0.1, 0.058, 0.06], [0.5, 0.05, 0.052], [0.75, 0.047, 0.047], [0.83, 0.03, 0.03], [0.92, 0.046, 0.04], [1, 0.012, 0.012]];
const TROUSER: V3[] = [[0, 0.092, 0.105], [0.18, 0.09, 0.1], [0.5, 0.072, 0.08], [0.72, 0.071, 0.084], [1, 0.077, 0.09]];
/** So far to both sides of a joint a limb is round. */
const BEND = 0.09;
/** A place on a limb, through its three joints: coordinate c at share t of it. */
const along = (J: Float32Array, t: number, c: number) => (t < 0.5 ? mix(J[c], J[3 + c], t * 2) : mix(J[3 + c], J[6 + c], t * 2 - 1));
/** The place of the hand and of the elbow on the chest. His left arm hangs, holds the umbrella up, pulls at it, is pulled up by it, and lies on the back of his head. The right one of the other holds his before him. */
const HANDS = {
  hang: [-0.27, -0.17, -0.06, -0.26, 0.15, 0.03],
  hold: [-0.06, 0.24, -0.24, -0.31, 0.17, 0.02],
  pull: [-0.06, 0.1, -0.24, -0.33, 0.15, 0.03],
  reach: [-0.08, 1, -0.1, -0.23, 0.71, -0.03],
  head: [-0.03, 0.735, 0.085, -0.4, 0.6, 0.07],
  other: [0.1, 0.24, -0.24, 0.31, 0.17, 0.02],
};
/** The one with the satchel, and the one with the way out. ahead: how far in front of that they walk. rate: strides a second. */
const WHO = [
  { x: -2.76, ahead: 1.15, size: 1, rate: 0.82, phase: 0.1 },
  { x: -1.39, ahead: 0.52, size: 0.985, rate: 0.87, phase: 0.62 },
];

// ---- Umbrellas. In their own space the crown is at the origin and the shaft runs along -z.

const RIBS = 8;
/** Length of a rib, steps along it, and steps across the cloth between two of them. */
const RIB = 0.64;
const ALONG = 7;
const ACROSS = 8;
/** The angle between an open rib and the shaft, at the crown and at its tip. Between the two it changes evenly. */
const FLAT = 1.54;
const DOWN = 0.8;
/** Radius of an open one. */
const SPAN = 0.58;
/** Radius of the way out, and of the round frame it is set in. */
const HOLE = 0.3;
const FRAME = 0.335;
/** The share of a rib that lies under that frame. */
const SEAT = (FLAT - Math.acos(Math.cos(FLAT) + ((FLAT - DOWN) * FRAME) / RIB)) / (FLAT - DOWN);
/** However large the screen, the way out is no larger there than this, in CSS pixels. */
const LARGEST = 49.5;
/** Its middle, and how far the umbrella around it looks up. */
const OUT: V3 = [-1.33, 1.5, 0];
const TILT = 0.24;

/** A place on a rib, at share s of it: how far from the shaft and how deep under the crown. open: 0 shut, 1 open, 2 blown inside out. */
function rib(open: number, s: number, o: Float32Array) {
  const u = Math.min(open, 1);
  const a = mix(0.12, FLAT, u);
  const b = mix(mix(0.02, DOWN, u), 2.55, Math.max(open - 1, 0));
  // It is an arc, so it lies at the end of a chord.
  const h = ((b - a) * s) / 2 || 1e-6;
  const chord = (RIB * s * Math.sin(h)) / h;
  o[0] = chord * Math.sin(a + h);
  o[1] = chord * Math.cos(a + h);
}
/** From 0 to 1, over the top and back: how an umbrella opens. */
const pop = (p: number) => 1 + (clamp(p) - 1) ** 2 * (2.9 * clamp(p) - 1);

// ---- The bridge from the tower to us.

/** Rails, rods and chains are so far from the middle of the road beside us, and beside the tower. */
const WIDE = 5.6;
const NARROW = 3.1;
/** A rod every so far, and at every third of them the bars of the chain are pinned together. */
const STEP = 2.4;
const LINK = 3 * STEP;
/** There are three bars, one over the other: half the height of one, and how far apart they are. */
const IRON = 0.085;
const ROWS = 0.36;
/** Heights of the two rails, half their thickness and that of a post, and the middle between them. */
const RAILS = [1.12, 0.12];
const RAIL = 0.063;
const POST = 0.05;
const BETWEEN = 0.62;
/** The line along the kerb is so far from the edge of the road, and all that lies on the deck this much above it. */
const KERB = 0.28;
const FILM = 0.006;
/** The strokes the road ends in, in CSS pixels on a phone: how far under the last of the black each lies, how thick it is, and how much later it begins. On a wide screen all is larger, and where the road is short smaller. */
const FRAY = [[3.6, 4.4, 1], [10, 3.5, 9], [16.2, 2.7, 4], [22, 2, 20], [27.4, 1.4, 12], [32.4, 0.9, 38]];
const COARSE = 1.6;
/** The light of the arch on it: so many strokes. */
const SHINE = 13;

/** The scarf: steps along it, and the points around it, half a column of stitches apart: how far to the side, and how thick the wool is there. First its face, from border to border, then its back. */
const LINKS = 96;
const KNIT = SIDES.flatMap((s) => [3, 2, 1, 0, -1, -2].map((k) => ({ side: (s * k) / 3, wool: s * Math.sqrt(1 - (k / 3) ** 4) })));

// ---- What happens when.

/** On the way in, and over which part of it: the cloud comes down, the deck makes room for the words, it rains; he raises his umbrella and opens it, the other swings his over his shoulder and opens it too. */
const COMES = { cloud: [0.24, 0.6], words: [0.42, 0.78], kerb: [0.3, 0.42], rain: [0.5, 0.86], raise: [0.46, 0.58], first: [0.56, 0.66], swing: [0.58, 0.69], second: [0.66, 0.78] };
/** On the way out: the wind turns his umbrella inside out, pulls his arm up with it and at `tear` takes it, and the deck takes the room of the words. That hand goes to the back of his head, he looks after it, and at `gone` it has left the picture. */
const GOES = { flip: [0.012, 0.026], reach: [0.024, 0.045], tear: 0.045, head: [0.058, 0.084], look: [0.05, 0.16], gone: 0.2, words: [0.024, 0.09], rain: [0.02, 0.22], cloud: [0.04, 0.3] };
/** Seconds from one round of the wind to the next, and its gusts: when each rises, is full, drops and is over, and how strong it is. */
const ROUND = 9;
const GUSTS = [[0.4, 1.15, 3.4, 4.7, 1], [5.2, 5.9, 6.5, 7.5, 0.45]];
/** When the strong one turns the umbrella inside out and when it is back, when he pulls at it, when the gust runs down the scarf, and when the other twirls his. */
const FLIP = [1.2, 3.2];
const TUGS = [2.1, 2.58, 3.02];
const HUMP = [1.35, 2.45];
const TWIRL = [6.9, 8.5];
/** How far we are through one of these. */
const over = (span: number[], x: number) => ss(span[0], span[1], x);
/** A wobble that dies down, `t` seconds after a blow. */
const wobble = (t: number) => (t > 0 ? Math.exp(-6 * t) * Math.sin(30 * t) : 0);
/** Numbers that look like chance, the same every time. */
const chance = (i: number, k: number, turn = 0) => Math.abs(Math.sin((i + 1) * (12.9898 + k * 7.13) + turn * 78.233) * 43758.5453) % 1;

/** So many sheets, all alike. */
const many = (n: number, ...sheet: Sheet) => Array.from({ length: n }, () => sheet);
/** The two of them: what keeps its shape, then their limbs. `black`: so much of it is black, and has no outline. */
function* pair(g: Gfx) {
  const o = new Geo();
  dark(o, 0, true);
  yield;
  dark(o, EACH, false);
  yield;
  // The frame of the way out, one unit in radius. As long as nothing is to be seen in it, it is black.
  o.lathe([[-0.05, 1], [0, 1, 1], [0, FRAME / HOLE, 1], [-0.1, FRAME / HOLE + 0.02]], m4.id(), FRAMED, M.cream, 96);
  o.lathe([[-0.05, 1], [-0.05, 0]], m4.id(), FRAMED, M.ink, 40);
  // The scarf round his neck, for as long as we see that. All of it is the face that has the colour it leaves in.
  const neck = o.n;
  o.tube(circle(24).map(([x, z]): V3 => [0.074 * x, 0.03, 0.074 * z]), () => 0.05, EACH + P.head, M.scarf, 10);
  for (let i = neck; i < o.n; i++) o.v[i * VERTS + 7] = 0;
  const black = o.i.length;
  for (const b of [0, EACH]) light(o, b);
  yield;
  return Object.assign(new Sheets(g, [...many(4, ARMS.rows, ARMS.ring.length - 1, M.shirt, FREE, true), ...many(4, LEGS.rows, LEGS.ring.length - 1, M.cloth, FREE, true)], o), { black });
}

/** Two missionaries in a sudden shower on the Clifton Suspension Bridge. */
export class Bristol extends World {
  detail: World["detail"] = [[-0.49, 2.17, 0], 1.47];
  private tower!: ReturnType<typeof tower>;
  private sky: Mesh | null = null;
  private people!: Sheets & { black: number };
  private cloths!: Sheets[];
  private scarf!: Sheets;
  private marks: Marks;
  /** Where each kind of mark ends in the list: what is drawn behind the rain, the rain, and what is drawn over it. */
  private ends = { deck: 0, rain: 0, air: 0 };
  private mats!: Packed;
  /** All bones, and the same a little larger, for the gap around the umbrellas. */
  private bones = new Float32Array(16 * (SKY + 1));
  private pose = Array.from({ length: SKY + 1 }, (_, i) => new Pose(this.bones, i));
  private grown = new Float32Array(this.bones.length);

  // The picture at rest.
  /** Distance to the tower. */
  private away = 54;
  /** What the picture has to stay clear of: the lines of the words, and the bar. */
  private words: Rect[] = [];
  /** So far under the horizon the road ends, and the line of its kerb, in CSS pixels. */
  private foot: V2 = [1, 1];
  /** Half of a CSS pixel, in metres at the way out. */
  private thin = 0.006;
  /** The scarf: points, half widths, and how far along it they are. */
  private way = { at: new Float32Array(LINKS * 3 + 3), w: new Float32Array(LINKS + 1), s: new Float32Array(LINKS + 1) };

  // This moment.
  private time = 0;
  /** When the wind began its rounds, and how many seconds it is into this one. How much still moves as we leave, how much wind there is as we come and leave, how hard it blows now, and how hard he pulls. */
  private since = 0;
  private beat = 0;
  private calm = 1;
  private wind = 0;
  private gust = 0;
  private tug = 0;
  /** How far they have walked. */
  private walked = 0;
  /** Both umbrellas: how far they are open, and for how far their cloth was last stretched. */
  private open = [1, 1];
  private stretched = [NaN, NaN];
  /** How flat the picture is, 0 to 1, and what presses it. */
  private pressed = 0;
  private stage: M4 = m4.id();
  /** The three joints of every limb, and the place of a hand and its elbow on the chest. */
  private joints = Array.from({ length: 8 }, () => new Float32Array(9));
  private hand = new Float32Array(6);
  private bend = new Float32Array(LINKS * 3 + 3); // the points of the scarf as the wind has bent it
  /** Places to work things out in. */
  private spot = new Float32Array(3);
  private axes = [0, 1, 2].map(() => new Float32Array(3));
  private gate: Portal = { p: [0, 0, 0], r: HOLE, M: m4.id(), shut: false };

  constructor(g: Gfx, k: Kit) {
    super(g, k);
    this.pan = [0.04, 0.6];
    this.hole = HOLE;
    this.marks = new Marks(g, 640);
  }

  // ---- The picture at rest.

  *layout(env: Env) {
    const { g } = this;
    this.tower ??= tower(g);
    yield;
    this.people ??= yield* pair(g);
    yield;
    this.cloths ??= [P.brolly, EACH + P.brolly].map((b) => new Sheets(g, [...many(RIBS, ALONG, ACROSS, M.brolly, b), ...many(2 * RIBS, ALONG, 1, M.cream, b)]));
    this.scarf ??= new Sheets(g, [[LINKS, KNIT.length, M.scarf, FREE, true]]);
    yield;
    const { W, H, phone, lines, words, ask } = env;
    // On the screen: a metre at the way out, the height of the tower, and the point the bridge runs to. The two men come first, and the tower takes the height they leave.
    const top = phone ? 32 : H * 0.05;
    const low = phone ? words.y0 : ask.y0 - 26;
    const px = Math.min(phone ? W * 0.226 : H * 0.183, LARGEST / HOLE, (low - top) * 0.264);
    const above = (TOP - EYE) / TOP; // so much of the tower stands over that point, and their feet are so far below it
    const under = ((EYE * NEAR) / (NEAR + WHO[1].ahead)) * px;
    const room = low - (phone ? 0.32 * px : 0) - top - under;
    const high = Math.min(phone ? W * 0.8 : H * 0.572, room / above);
    const to: V2 = [W * (phone ? 0.7 : 0.715), top + above * high + (phone ? (room - above * high) / 2 : 0)];
    this.thin = 0.5 / px;
    this.stretched.fill(NaN); // as wide are the seams of the umbrellas
    // The window we come in by just takes in the two of them and the tower.
    const box: Rect = { x0: to[0] + ((WHO[0].x - SPAN) * NEAR * px) / (NEAR + WHO[0].ahead), y0: to[1] - above * high, x1: to[0] + (5.4 * high) / TOP, y1: to[1] + under };
    this.rest(env, { focus: [0, EYE, 0], at: to, px, f: px * NEAR, win: Math.hypot(box.x1 - box.x0, box.y1 - box.y0) / 2 / px });
    this.centre(this.seen((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2));
    this.away = (TOP * this.f) / high;
    this.pose[STONE].at(MIDDLE, 0, NEAR - this.away);
    this.pose[FRAMED].at(...OUT).size(HOLE);
    // The road runs down to the first line of words, or the bar, that reaches under it, and the line of its kerb to where it would come too near to one.
    this.words = [...lines.map((r) => ({ ...r, x0: -W })), { x0: phone ? 0 : W - BAR, y0: ask.y0, x1: W, y1: H }];
    const end = (aside: number) => {
      const left = (y: number) => to[0] + ((this.kerb((EYE * this.f) / y) - aside) * y) / EYE;
      return Math.min(...this.words.filter((r) => r.y0 > to[1] + 40 && r.x1 + CLEAR > left(r.y1 - to[1])).map((r) => r.y0)) - CLEAR - to[1];
    };
    this.foot = [end(0), end(KERB)];

    const pale: Material = { ...MAT.pale, rim: 0, cast: 0 };
    const wool = (ink: RGB) => (ink === INK ? { light: CREAM, lo: 0.13, hi: 0.3 } : { light: ink, lo: 0.6, hi: 0.78 });
    const rows: Record<keyof typeof M, Material> = {
      ink: flat(INK),
      cream: flat(CREAM),
      pale: { ...pale, from: -0.55, full: 0.12 },
      cloth: { ...pale, from: 0.45, full: 1.3, lo: -0.1, hi: 0.6 },
      shirt: { ...pale, from: -0.45, full: 0.55 },
      brolly: { ...pale, from: 0.56, full: 1.3, lo: -0.35, hi: 0.85 },
      scarf: { ...pale, from: -0.2, full: 0.5, pitch: 1.45, ...wool(this.lineOut), under: wool(this.lineIn) },
      // Its tones run a little past black and past bare light: a line then ends before it is too thin to print.
      cloud: { ...pale, from: 0, full: BARE, lo: -0.12, hi: 1.4, pitch: phone ? 3.2 : 4.4 },
    };
    this.mats = this.k.pack((Object.keys(M) as (keyof typeof M)[]).map((name) => rows[name]));
    yield;
    this.gather(W, to[0]);
    yield;
    this.knit(W, px, to);
  }

  /** The cloud: black above, and below only the lines are left. It is drawn for a distance of 58 metres, and wider than the screen, for we also see it from outside. */
  private gather(W: number, middle: number) {
    const o = new Geo();
    const [NX, NY] = [180, 16];
    const d = this.away + 4;
    const m = d / 58;
    // Coming in we stand to one side, and see more of it on the right than at rest.
    const x1 = ((Math.max(middle, W - middle) * 58) / this.f) * 2 + 14;
    // Where the tower is taller on the screen its edge goes up with it, or the chains would be lost in it. Higher on a phone: there we see no more of them than the part that it would touch.
    const hem = 18.6;
    const lift = m * Math.max(1, ((this.g.phone ? 0.84 : 0.7) * (TOP - EYE) * 58) / this.away / hem);
    const hang = (x: number, at: number, wide: number) => Math.exp(-(((x - at) / wide) ** 2));
    for (let j = 0; j <= NY; j++)
      for (let i = 0; i <= NX; i++) {
        const x = mix(-x1, x1, i / NX);
        const y = 11 + (j / NY) ** 1.7 * 90;
        // The wind has blown its lower edge over. It hangs low on both sides of the tower, and rises where the chains come toward us.
        const b = x + 2.2 * Math.min(y - 18, 9);
        const waves = 1.6 * Math.sin(b * 0.19 + 0.8) + 0.6 * Math.sin(b * 0.41 + 2) + 0.15 * Math.sin(b * 0.9);
        const low = hem + waves + 1.1 * hang(x, 2, 8) - 2.4 * hang(x, -27, 10) - 2 * hang(x, 24, 8) + 0.09 * Math.max(0, -34 - x);
        const lines = y + 0.5 * Math.sin(x * 0.12 + y * 0.2) + 0.2 * Math.sin(x * 0.31 + 1);
        o.v.push(x * m, y * lift, NEAR - d, ...paint(1.05 - (y - low + 2) / 5), lines * lift, 0, SKY, M.cloud);
        const a = j * (NX + 1) + i;
        if (i < NX && j < NY) o.i.push(a, a + 1, a + NX + 1, a + NX + 1, a + 1, a + NX + 2);
      }
    o.n = (NX + 1) * (NY + 1);
    this.g.free(this.sky);
    this.sky = o.mesh(this.g);
  }

  /** The way the scarf takes at rest: over the rim behind us, past our right shoulder, down across the road and up to the umbrella. Which way its face looks is decided later, in blow(). */
  private knit(W: number, px: number, to: V2) {
    const [hx, hy] = [to[0] + OUT[0] * px, to[1] + (EYE - OUT[1]) * px]; // the way out
    const right = mix(W, hx + 3.2 * px, 0.4);
    const knot = (p: V3, w: number): Knot => ({ p, w, up: [0, 1, 0] });
    const at = (x: number, y: number, k: number, w: number) => knot(this.seen(x, y, k), w);
    // Up to our shoulder it is out of sight at rest. But as we come in we see it from outside, so it hangs from the rim in one bow and never doubles back. It begins a little outside the window, or its end would show.
    const rim = this.entry(1.05);
    const shoulder = at(Math.max(right + 3.6 * px, W + 2 * px), hy - 1.6 * px, 0.25, 0.11);
    const K = [
      knot(rim.p, rim.w),
      knot(v3.add(this.entry(0.98).p, v3.mul(rim.dir, this.e * 0.55)), rim.w),
      knot(v3.add(v3.mix(rim.p, shoulder.p, 0.6), [0.35, 0, 0]), 0.12),
      shoulder,
      at(right + 1.2 * px, hy - 0.05 * px, 0.48, 0.115),
      at(right, hy + 0.56 * px, 0.68, 0.122),
      at(mix(hx, right, 0.66), hy + 0.7 * px, 0.82, 0.14),
      at(mix(hx, right, 0.42), hy + 0.58 * px, 0.92, 0.129),
    ];
    // It tapers to the rim of the way out: k radii from the middle of that, z in front.
    for (const [k, z, w] of [[3, 0.6, 0.075], [2, 0.5, 0.042], [1.25, 0.16, 0.021], [0.99, 0.01, HOLE * RIM]]) K.push(knot([OUT[0] + HOLE * k * Math.cos(this.outA), OUT[1] + HOLE * k * Math.sin(this.outA), HOLE * z], w));
    const laid = this.lay(new Geo(), K, 0, 0, { from: false, to: false, smooth: 24 });
    for (let i = 0; i <= LINKS; i++) {
      // The steps are shorter at both ends, where we come near them.
      const s = laid.S[laid.S.length - 1] * mix(i / LINKS, ss(0, LINKS, i), 0.35);
      const { p, w } = laid.at(s);
      this.way.at.set(p, i * 3);
      this.way.w[i] = w;
      this.way.s[i] = s;
    }
  }

  // ---- This moment.

  update(t: number, dt: number) {
    const { arrive, leave, open, stage, pose } = this;
    // From far away the picture is pressed flat toward the plane of the way out, as on a stage, or the tower would be all there is to see in a small window. From where we stand at rest it looks the same.
    const pressed = (this.pressed = mix(0.97, 0.4, ss(0.12, 0.95, arrive)));
    stage[9] = (-EYE * pressed) / NEAR;
    stage[10] = 1 - pressed;
    stage[11] = -pressed / NEAR;

    // The wind has its clock held at zero until we land, and dies down whichever way we leave. Going back that clock runs on until there is no wind left, and a twirl has come to its end. Without a dt this is a still, or only tried out: then nothing blows.
    this.time = t;
    this.calm = 1 - ss(0, 0.2, leave);
    const wind = (this.wind = this.calm * ss(0.86, 0.97, arrive));
    if (dt && arrive < (this.beat ? 0.86 : 0.97) && over(TWIRL, this.beat) % 1 === 0) this.since = t;
    const beat = (this.beat = dt ? (t - this.since) % ROUND : 0);
    const torn = over(GOES.flip, leave);
    this.gust = this.tug = 0;
    for (const [a, b, c, d, k] of GUSTS) this.gust += wind * k * ss(a, b, beat) * (1 - ss(c, d, beat));
    for (const s of TUGS) this.tug = Math.max(this.tug, wind * (1 - torn) * ss(s, s + 0.16, beat) * (1 - ss(s + 0.18, s + 0.42, beat)));
    this.walked = PACE * t + 12 * arrive;

    // The cloud hangs over the bridge from the start, sinks, and lifts as we leave. Both open their umbrellas, and one is blown over.
    pose[SKY].at(7 * Math.sin(t * 0.07), 3 * (1 - over(COMES.cloud, arrive)) + 70 * over(GOES.cloud, leave), 0);
    const due = ([from, to]: number[]) => pop((arrive - from) / (to - from));
    let flipped = 0.12 * wobble(beat - FLIP[0]) + 0.16 * wobble(beat - FLIP[1]);
    if (beat > FLIP[0] && beat < FLIP[1]) flipped += ss(FLIP[0], FLIP[0] + 0.09, beat) + 0.03 * Math.sin(t * 24) - 0.12 * this.tug;
    open[0] = mix(due(COMES.first) + wind * flipped, 2, torn);
    open[1] = due(COMES.second);

    for (const who of [0, 1]) this.walk(who);
    this.people.send();
    this.hold();
    this.shoulder();
  }

  // ---- The two of them.

  /** Put a person where he is in his stride. */
  private walk(who: number) {
    const { pose, joints, hand, gust, arrive, leave } = this;
    const { x, ahead, size: k, rate, phase } = WHO[who];
    const b = who * EACH;
    const p = rate * this.time + phase;
    const a = TAU * p;
    // The one with the satchel leans into the wind, pulls at his umbrella, and looks up at what has become of it, and after it.
    const tug = who ? 0 : this.tug;
    const lean = (who ? 0.03 : 0.17) * gust + 0.07 * tug;
    const nod = who ? -0.04 : 0.36 * clamp(this.open[0] - 1) - 0.04;
    const after = who ? 0 : -0.5 * over(GOES.look, leave);
    const hx = x - 0.022 * Math.cos(a - 1.9) + 0.3 * lean;
    const hy = (HIP - 0.02 * Math.cos(2 * a) - 0.05 * tug) * k;
    const seat = pose[b + P.seat].at(hx, hy, -ahead).Y(0.11 * Math.cos(a)).Z(-0.055 * Math.cos(a - 1.9)).size(k);
    const chest = pose[b + P.chest].at(hx, hy + WAIST * k, -ahead).Z(lean).X(-0.05 - 0.1 * gust - 0.12 * tug).Y(-0.09 * Math.cos(a)).size(k);
    pose[b + P.head].as(chest).move(0, 0.5, 0).X(nod).Z(-0.8 * lean).Y(after + 0.05 * Math.sin(a / 2));
    if (!who) pose[P.bag].as(chest).move(0.15, 0.03, 0.165).Y(0.45).Z(0.06 * Math.sin(a + 0.6)).X(0.05 * Math.sin(2 * a));

    for (const i of [0, 1]) {
      const s = SIDES[i];
      const leg = LEGS.first + who * 2 + i;
      const step = p + i * 0.5 - Math.floor(p + i * 0.5);
      const foot = pose[b + P.foot + i].at(x + s * 0.075 * k, gait(step, 1) * k, (gait(step, 0) * PACE) / (rate * STRIDE) - ahead);
      seat.to(s * 0.088, -0.02, 0, joints[leg]);
      foot.to(0, 0, 0, joints[leg], 6);
      foot.Y(-s * 0.12).X(-gait(step, 2)).size(k);
      this.knee(joints[leg], LEG * k);
      this.limb(leg, LEGS, TROUSER, k);

      const arm = ARMS.first + who * 2 + i;
      const A = joints[arm];
      chest.to(s * 0.195, 0.41, 0, A);
      if (who === i) {
        // It holds an umbrella. Of the one who loses his, all that he does with it.
        const { hang, hold, pull, reach, head, other } = HANDS;
        const [up, pulled, lost] = [over(COMES.raise, arrive), over(GOES.reach, leave), over(GOES.head, leave)];
        for (let c = 0; c < 6; c++) hand[c] = who ? other[c] : mix(mix(mix(mix(hang[c], hold[c], up), pull[c], tug), reach[c], pulled), head[c], lost);
        chest.to(hand[3], hand[4], hand[5], A, 3);
        chest.to(hand[0], hand[1], hand[2], A, 6);
      } else {
        // It swings against its leg. The one beside the way out stays bent, or a cuff would look out from under the umbrella.
        const swing = -0.42 * Math.cos(a) * s;
        const bent = swing - (who ? 1.2 : 0.35);
        A[3] = A[0] + s * 0.05;
        A[4] = A[1] - 0.27 * k * Math.cos(swing);
        A[5] = A[2] + 0.27 * k * Math.sin(swing) + 0.02;
        A[6] = A[3] - s * 0.01;
        A[7] = A[4] - 0.3 * k * Math.cos(bent);
        A[8] = A[5] + 0.3 * k * Math.sin(bent);
      }
      this.limb(arm, ARMS, SLEEVE, k);
    }
  }

  /** Put the knee, J[3], where thigh and shin meet: straight ahead of the line from the hip, J[0], to the ankle, J[6]. */
  private knee(J: Float32Array, long: number) {
    const [D] = this.axes;
    for (let c = 0; c < 3; c++) D[c] = J[6 + c] - J[c];
    const middle = Math.hypot(D[0], D[1], D[2]) / 2;
    unit(D);
    const out = Math.sqrt(Math.max(0, long * long - middle * middle) / (1 - D[2] * D[2]));
    for (let c = 0; c < 3; c++) J[3 + c] = J[c] + D[c] * (middle + D[2] * out) - (c === 2 ? out : 0);
  }

  /** Skin limb i along its three joints, with its lines running down it. sec: share along it, half width across and in depth. */
  private limb(i: number, { rows, ring }: typeof ARMS, sec: V3[], k: number) {
    const J = this.joints[i];
    const [at, dir] = this.axes;
    for (let r = 0, q = 0; r <= rows; r++) {
      const t = r / rows;
      for (let c = 0; c < 3; c++) {
        const a = along(J, t - BEND, c);
        const b = along(J, t + BEND, c);
        at[c] = (a + 2 * along(J, t, c) + b) / 4;
        dir[c] = b - a;
      }
      unit(dir);
      while (q < sec.length - 2 && sec[q + 1][0] < t) q++;
      const h = clamp((t - sec[q][0]) / (sec[q + 1][0] - sec[q][0]));
      // Around it: x lies level across it, y runs from its front to its back.
      const l = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1]) || 1;
      const xx = -dir[1] / l;
      const xy = dir[0] / l;
      const w = mix(sec[q][1], sec[q + 1][1], h) * k;
      const deep = mix(sec[q][2], sec[q + 1][2], h) * k;
      for (let j = 0; j < ring.length; j++) {
        const x = ring[j][0] * w;
        const y = ring[j][1] * deep;
        this.people.set(i, r, j, at[0] + xx * x + xy * dir[2] * y, at[1] + xy * x - xx * dir[2] * y, at[2] + (xx * dir[1] - xy * dir[0]) * y, j / 20);
      }
    }
  }

  // ---- Their umbrellas, and the scarf.

  /** The first one, in his hand. It hangs there until the rain comes, then it swings up at his side and leans into the wind, and a gust pushes it over. */
  private hold() {
    const { spot, pose, joints } = this;
    const up = over(COMES.raise, this.arrive);
    // Once it is torn away his hand goes on without it: it starts from where that was.
    if (this.leave > GOES.tear) pose[P.chest].to(HANDS.reach[0], HANDS.reach[1], HANDS.reach[2], spot);
    else for (let c = 0; c < 3; c++) spot[c] = joints[ARMS.first][6 + c];
    pose[P.brolly].at(spot[0], spot[1], spot[2]).Z(mix(2.9, this.tilt(), up)).X(0.36 * up - Math.PI / 2 + 0.05 * Math.sin(this.time * 1.3)).move(0, 0, GRIP);
    this.stretch(0);
  }
  /** How far to the left it leans: into the wind, but a gust pushes it over, and so does the one that takes it. */
  private tilt = () => mix(0.15 - 0.36 * this.gust + 0.12 * this.tug, -0.26, over(GOES.flip, this.leave)) + 0.03 * Math.sin(this.time * 1.7);

  /** The other lies on a shoulder and looks at us. Shut, he carries it before him, where we do not see it, and swings it over. As we fall into the way out it turns to face us, and spins. */
  private shoulder() {
    const { pose, joints, open, spot, calm, time: t } = this;
    this.stretch(1);
    const down = 1 - over(COMES.swing, this.arrive);
    const frame = pose[FRAMED].at(OUT[0] + 0.012 * calm * Math.sin(t * 2.7), OUT[1] + 0.012 * calm * Math.cos(t * 5.4), OUT[2]);
    const hand = joints[ARMS.first + 3];
    if (down) frame.at(hand[6], hand[7], hand[8]).X(-4.3 * down).move(OUT[0] - hand[6], OUT[1] - hand[7], OUT[2] - hand[8]);
    frame.X(-TILT * (1 - ss(0.02, 0.3, this.leave)));
    rib(open[1], SEAT, spot);
    pose[EACH + P.brolly].as(frame).move(0, 0, spot[1]).Z(t * 0.25 + TAU * over(TWIRL, this.beat) + 1.8 * this.leave);
    // Open, its tip would stand in front of the way out.
    pose[EACH + P.bag].as(pose[EACH + P.brolly]).move(0, 0, -0.5 * ss(0, 0.12, open[1]));
    frame.move(0, 0, 0.012).size(HOLE * Math.max((clamp(open[1] * 8) * spot[0]) / FRAME, 1e-3));
  }

  /** Stretch the cloth of umbrella i over its ribs, if it has opened or shut since. */
  private stretch(i: number) {
    const { spot } = this;
    const [cloth, open] = [this.cloths[i], this.open[i]];
    if (Math.abs(open - this.stretched[i]) < 1e-4) return;
    this.stretched[i] = open;
    // The second one has the way out in its middle, and no cloth there.
    const from = i ? SEAT : 0;
    const seam = 1.3 * this.thin * clamp(open * 1.5 - 0.3);
    for (let r = 0; r < RIBS; r++)
      for (let k = 0; k <= ALONG; k++) {
        const s = mix(from, 1, k / ALONG);
        for (let c = 0; c <= ACROSS; c++) {
          // Between two ribs the cloth is pulled in, and its hem runs in an arc.
          const u = c / ACROSS;
          const bow = 4 * u * (1 - u);
          rib(open, s - 0.12 * bow * s * s, spot);
          const a = ((r + u) / RIBS) * TAU;
          const out = spot[0] * (1 - 0.095 * bow);
          cloth.set(r, k, c, Math.cos(a) * out, Math.sin(a) * out, -spot[1], s * RIB);
        }
        // The seam over the rib, narrow at the crown, and the rib's tip: once outside and once inside, for blown over we look into it.
        rib(open, s, spot);
        const [ca, sa] = [Math.cos((r / RIBS) * TAU), Math.sin((r / RIBS) * TAU)];
        const out = spot[0] + (k === ALONG ? 0.022 : 0);
        const w = seam * Math.min(1, out / 0.1);
        for (let c = 0; c < 4; c++) cloth.set(RIBS * (c < 2 ? 1 : 2) + r, k, c % 2, out * ca - SIDES[c % 2] * w * sa, out * sa + SIDES[c % 2] * w * ca, (c < 2 ? 0.006 : -0.006) - spot[1]);
      }
    cloth.send();
  }

  // ---- What depends on where we look from: the scarf, whose face follows us, the umbrella that flies away, and the deck, which must stay above the words.

  /** Bend the scarf in the wind. Its end is on the rim of the way out, or round his neck as long as that is shut. */
  private blow({ X }: Cam) {
    const { way, scarf, pose, spot, bend: q, gust, calm, time: t } = this;
    // T runs along it, U is the way its face looks, V goes across.
    const [T, U, V] = this.axes;
    const long = way.s[LINKS];
    const shut = 1 - clamp(this.open[1]);
    pose[EACH + P.head].to(0.03, 0.02, 0.085, T);
    pose[FRAMED].to(Math.cos(this.outA), Math.sin(this.outA), 0.013, spot);
    // The scarf is not pressed flat as he is, so his neck has to be looked for where it is seen.
    const small = 1 - (this.pressed * T[2]) / NEAR;
    T[1] -= EYE * (1 - small);
    T[2] *= 1 - this.pressed;
    for (let c = 0; c < 3; c++) spot[c] = mix(spot[c], T[c] / small, shut) - way.at[LINKS * 3 + c];
    // The gust that has turned the one umbrella runs down the scarf as a single hump.
    const run = (this.beat - HUMP[0]) / (HUMP[1] - HUMP[0]);
    const hump = 0.42 * this.wind * ss(0, 0.12, run) * ss(1.1, 0.85, run);
    for (let i = 0; i <= LINKS; i++) {
      const x = way.s[i] / long;
      const left = long - way.s[i];
      const free = ss(0, 0.35, x) * ss(1, 0.75, x) * mix(0.35, 1, calm) * (1 + 0.9 * gust);
      for (let c = 0; c < 3; c++) q[i * 3 + c] = way.at[i * 3 + c] + spot[c] * ss(0.55, 1, x);
      q[i * 3 + 1] += free * (0.075 * Math.sin(left * 2.4 - t * 3.1) + 0.03 * (1 + gust) * Math.sin(left * 4.1 - t * 5.3 + 1));
      if (hump) q[i * 3 + 1] += hump * Math.exp(-(((x - mix(1.02, 0.3, run)) / 0.09) ** 2)) * ss(1, 0.86, x);
    }
    for (let i = 0; i <= LINKS; i++) {
      const [o, a, b] = [i * 3, Math.max(0, i - 1) * 3, Math.min(LINKS, i + 1) * 3];
      const x = way.s[i] / long;
      const w = mix(way.w[i], 0.075, shut * ss(0.7, 1, x));
      // Its face looks at us from wherever we see it, or it would pinch to a thread where it shows us its edge.
      for (let c = 0; c < 3; c++) {
        T[c] = q[b + c] - q[a + c];
        U[c] = X[c] - q[o + c];
      }
      unit(T);
      const dot = U[0] * T[0] + U[1] * T[1] + U[2] * T[2];
      for (let c = 0; c < 3; c++) U[c] -= T[c] * dot;
      unit(U);
      for (let c = 0; c < 3; c++) V[c] = T[(c + 1) % 3] * U[(c + 2) % 3] - T[(c + 2) % 3] * U[(c + 1) % 3];
      // It turns over once on its way, and that changes its colour. There the wool is thick, for the same reason.
      const turn = Math.PI * (1 - ss(0.1, 0.36, x));
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      const thick = w * mix(0.1, 0.5, sin);
      for (let j = 0; j <= KNIT.length; j++) {
        const { side, wool } = KNIT[j % KNIT.length];
        const u = wool * thick * cos - side * w * sin;
        const v = wool * thick * sin + side * w * cos;
        // The stitches run in zigzags.
        scarf.set(0, i, j, q[o] + U[0] * u + V[0] * v, q[o + 1] + U[1] * u + V[1] * v, q[o + 2] + U[2] * u + V[2] * v, way.s[i] + (j % 2) * w * 0.33, 0.5 - 0.25 * Math.sign(wool));
      }
    }
    scarf.send();
  }

  /** Where a point of the scene is on the screen now, and how large a metre is there. Goes into `spot`. */
  private locate({ X, f, c, psi }: Cam, x: number, y: number, z: number) {
    const { spot, pressed: k } = this;
    const w = 1 - (k * z) / NEAR;
    const [dx, dy] = [x / w - X[0], EYE + (y - EYE) / w - X[1]];
    const far = X[2] - (z * (1 - k)) / w;
    spot[0] = c[0] + ((Math.cos(psi) * dx + Math.sin(psi) * dy) * f) / far;
    spot[1] = c[1] - ((Math.cos(psi) * dy - Math.sin(psi) * dx) * f) / far;
    spot[2] = f / (far * w);
  }

  /** The umbrella that the wind has taken. Its way is laid out on the screen, for the picture grows all the while: up over his head, over the other umbrella, clear of it, and out over the right edge in front of the tower. */
  private fly(cam: Cam) {
    const go = clamp((this.leave - GOES.tear) / (GOES.gone - GOES.tear));
    if (!go) return;
    const { spot, pressed: k } = this;
    const at = this.pose[P.brolly];
    const away = NEAR + WHO[0].ahead;
    this.locate(cam, OUT[0], OUT[1], OUT[2]);
    const roof = spot[1] - spot[2] * SPAN - CLEAR;
    this.locate(cam, at.m[12], at.m[13], at.m[14]);
    const size = mix(spot[2], (1.5 * this.f) / away, go);
    const x = mix(spot[0], this.g.W + 1.4 * SPAN * size, go ** 1.45) - cam.c[0];
    const y = mix(spot[1], roof - SPAN * size, ss(0, 0.45, go)) - cam.c[1];
    // Back into the scene, in front of everything there.
    const z = NEAR - mix(away, 5, ss(0, 0.3, go));
    const w = 1 - (k * z) / NEAR;
    const m = (cam.X[2] - (z * (1 - k)) / w) / cam.f;
    const [c, s] = [Math.cos(cam.psi) * m, Math.sin(cam.psi) * m];
    at.at((cam.X[0] + c * x + s * y) * w, EYE + (cam.X[1] + s * x - c * y - EYE) * w, z).size(size * m * w);
    // It turns, and what flies there is the middle of the cloth, no longer the crown.
    at.Z(this.tilt() - 3.4 * go + 0.08 * Math.sin(this.time * 2.3) * go).X(0.36 - Math.PI / 2 + 0.7 * go).move(0, 0, -0.17 * ss(0, 0.3, go));
  }

  /** Everything on and over the deck that is drawn with marks, and the road. */
  private deck(cam: Cam) {
    const { marks, ends, foot, f, spot, g } = this;
    // As we come closer everything runs down the screen, and must not run into the words: so much of its length at rest may the deck have now. When there are no words it runs on to our feet.
    this.locate(cam, 0, 0, NEAR - (EYE * f) / foot[0]);
    const alone = Math.max(over(GOES.words, this.leave), 1 - over(COMES.words, this.arrive));
    const room = mix(foot[0] / Math.max(foot[0], spot[1] - this.c[1]), 10, alone ** 2);
    const far = (EYE * f) / this.away;
    const size = Math.min(g.phone ? 1 : COARSE, (foot[0] - far) * 0.008) * Math.max(room, 1);
    const end = foot[0] * room - FRAY[FRAY.length - 1][0] * size;
    // On a wide screen what is left of the first man belongs to the words: the railing begins behind his back, at the distance where both are seen at the same place.
    this.locate(cam, WHO[0].x, EYE, -WHO[0].ahead);
    const man = spot[0];
    let hidden = AT_US;
    for (let more = g.phone ? 0 : 32; more > 0.01; more /= 2) {
      this.locate(cam, this.beside(-1, hidden + more), EYE, NEAR - hidden - more);
      if (spot[0] < man) hidden += more;
    }
    marks.n = 0;
    this.pave(far, end, size);
    this.railing(-1, mix(hidden, BEHIND, alone));
    this.railing(1, BEHIND);
    for (const s of SIDES) this.chains(s);
    this.kerbstones((EYE * f) / (Math.min(...foot) * room), (EYE * f) / end);
    this.gleam(far, end, room);
    ends.deck = marks.n;
    this.rain(Math.min(room, 1));
    ends.rain = marks.n;
    this.spray();
    ends.air = marks.n;
    marks.send();
  }

  /** Where the chains, the rods and the railing of side s are, at distance d from the eye. */
  private beside = (s: number, d: number) => MIDDLE + s * mix(WIDE, NARROW, d / this.away);
  /** The left edge of the road, and the right one: the footway goes on beyond it. */
  private kerb = (d: number) => mix(-0.7, -3.15, (d - 6.5) / (this.away - 6.5));
  private verge = (d: number) => this.beside(1, d) - 1.05;
  /** Height of the lowest bar of the chain. The bars are straight from joint to joint. */
  private chain = (d: number) => 1.62 + 21 * ((d + 8) / (this.away + 8)) ** 2;
  /** How far under the horizon the picture may go at x, in CSS pixels at rest: down to the words, or to the bar. What leans comes from the left, over them. */
  private low(x: number, lean = 0) {
    let y = this.g.H - 24;
    for (const r of this.words) if (x > r.x0 - CLEAR && x < r.x1 + CLEAR + lean * (this.g.H - r.y0)) y = Math.min(y, r.y0 - CLEAR);
    return y - this.c[1];
  }

  /** The road is black from y0 to y1 under the horizon. Then it thins out into level strokes, as the cloud does over it. */
  private pave(y0: number, y1: number, size: number) {
    const { pose, marks, f } = this;
    for (const [y, thick, late] of FRAY) {
      const m = EYE / (y1 + y * size); // a CSS pixel there, in metres
      const drift = 2 * Math.sin(this.time * 0.9 + y);
      const d = f * m;
      marks.add(this.kerb(d) + (drift + late * size) * m, FILM, d, (thick / 2) * size * m, this.verge(d) + (drift - late * size) * m, FILM, d, (thick / 2) * size * m, 1);
    }
    for (let i = 0; i < 2; i++) {
      const d = (EYE * f) / (i ? y1 : y0);
      pose[ROAD + i].at((this.kerb(d) + this.verge(d)) / 2, FILM, NEAR - d).m[0] = this.verge(d) - this.kerb(d);
    }
  }

  /** The line along the kerb, thinner toward us, as near as d0. Its joints come toward us as they walk, up to where the road is black, d1. */
  private kerbstones(d0: number, d1: number) {
    const { marks, away, thin, walked } = this;
    const line = ((thin * 1.9) / NEAR) * over(COMES.kerb, this.arrive);
    const x = (d: number) => this.kerb(d) - KERB;
    marks.add(x(d0), FILM, d0, 0, x(d0 + 1.2), FILM, d0 + 1.2, line * (d0 + 1.2));
    marks.add(x(d0 + 1.2), FILM, d0 + 1.2, line * (d0 + 1.2), x(away), FILM, away, line * away * 0.6);
    for (let n = Math.ceil((walked + Math.max(d0 + 0.4, d1)) / STEP); n * STEP - walked < 30; n++) {
      const d = n * STEP - walked;
      marks.add(x(d), FILM, d, line * d, x(d) + KERB, FILM, d, line * d);
    }
  }

  /** The railing on side s from distance `front` on, and the rods over it. Where we see it begin it does so with a post. */
  private railing(s: number, front: number) {
    const { marks, away: D, walked } = this;
    const x = (d: number) => this.beside(s, d);
    const near = Math.max(AT_US, front);
    if (near > AT_US) marks.add(x(near), 0, near, POST, x(near), RAILS[0] + 0.12, near, POST);
    for (const y of RAILS) marks.add(x(near), y, near, RAIL, x(D), y, D, RAIL);
    for (let n = Math.floor(((walked + near) * 2) / STEP); (n * STEP) / 2 - walked < 36; n++) {
      const a = (n * STEP) / 2 - walked;
      const c = Math.max(a, near);
      const d = a + STEP / 2;
      const w = mix(0.022, 0.1, ss(14, 30, a));
      for (const e of SIDES) marks.add(x(c), BETWEEN + 0.47 * e * (1 - ((d - c) * 4) / STEP), c, w, x(d), BETWEEN + 0.47 * e, d, w);
    }
    // Far away on the right it runs together into black, which grows in from both rails. On the left that would tie the umbrella to the tower.
    if (s > 0) {
      for (const e of SIDES) marks.add(x(17), BETWEEN + e * 0.5, 17, 0, x(36), BETWEEN + e * 0.25, 36, 0.27);
      marks.add(x(36), BETWEEN, 36, 0.52, x(D), BETWEEN, D, 0.52);
    }
    // Where rods would run together every other one goes, and farther off every other one again. None stands before the tower.
    for (let n = Math.ceil((walked + near) / STEP); n * STEP - walked < D - 1.5; n++) {
      const d = n * STEP - walked;
      const aside = (x(d) - MIDDLE) * s;
      let own = (aside * this.f * STEP) / (d * d);
      for (let q = n; q % 2 === 0 && own < 95; q /= 2) own *= 2;
      const there = near > AT_US ? ss(near, near + 3, d) : 1;
      const thin = (this.thin * d * (this.g.phone ? 1.9 : 2.6)) / NEAR;
      const w = Math.max(0.03, thin) * ss(15, 24, own) * ss(5.3, 5.8, (aside * D) / d) * there;
      if (w < 0.4 * thin) continue;
      const joint = Math.floor(n / 3) * LINK - walked;
      const y = mix(this.chain(joint), this.chain(joint + LINK), (d - joint) / LINK);
      marks.add(x(d), y, d, w, x(d), mix(y, RAILS[0], there), d, w);
    }
  }

  /** The chain of side s: three bars from joint to joint, and pins that go through all three there. Each lies on a gap of light. */
  private chains(s: number) {
    const { marks, away: D, walked } = this;
    const gap = 1.2 / this.f;
    for (let n = Math.floor((walked + AT_US) / LINK); n * LINK - walked < D - 1; n++) {
      const a = n * LINK - walked;
      const slope = (this.chain(a + LINK) - this.chain(a)) / LINK;
      const x = this.beside(s, a);
      for (let r = 0; r < 3; r++) {
        const y = this.chain(a) + r * ROWS;
        for (const light of [1, 0]) {
          // The gap lies behind the bar, as seen from the road, and leaves out the pins.
          const c = Math.max(a + 0.2 * light, AT_US);
          const b = Math.min(D, a + LINK - 0.2 * light);
          const out = 0.05 * s * light;
          marks.add(this.beside(s, c) + out, y + slope * (c - a), c, IRON + gap * c * light, this.beside(s, b) + out, y + slope * (b - a), b, IRON + gap * b * light, 0, light);
        }
        if (a < AT_US + 0.3) continue;
        for (const light of [1, 0]) marks.add(x - 0.13, y, a, 0.16 + gap * a * light, x + 0.13, y, a, 0.16 + gap * a * light, 0, light);
        // Near us we see the light end of the pin.
        if (a < 13) marks.add(x - s * 0.13, y, a - 0.2, 0.085, x - s * 0.13, y, a - 0.03, 0.085, 1, 1);
      }
    }
  }

  /** What the wet deck shows upside down, in broken strokes: the light of the arch on the road, and their legs on the footway. */
  private gleam(y0: number, y1: number, room: number) {
    const { marks, away, f, g, time: t } = this;
    const wet = 1.4 * over(COMES.rain, this.arrive);
    for (let k = 0; k < SHINE && k < wet * SHINE; k++) {
      const y = y0 + 4 + k * (0.45 + k * 0.06) * Math.min(g.phone ? 9.2 : 21, this.foot[0] / 10);
      if (y > y1 - 8) break;
      const m = EYE / y;
      // As wide as the arch only at its foot. Farther on the ripples break it: each stroke is as long as chance has it, and lies to one side.
      const full = (ARCHES[0][4] * f * m) / away;
      const w = k ? full * mix(0.3, 1.05, chance(k, 13)) * mix(1, 0.6, k / SHINE) : full;
      const x = (MIDDLE * f * m) / away + (full - w) * mix(-0.9, 0.9, chance(k, 14)) + 3 * m * Math.sin(k * 2.1 + t * 1.3);
      const thick = (g.phone ? 1.5 : 3.1) * mix(1, 0.7, k / SHINE) * m;
      marks.add(x - w, 2 * FILM, f * m, thick, x + w, 2 * FILM, f * m, thick, 1, 1);
    }
    for (let i = 0; i < 4; i++) {
      const J = this.joints[LEGS.first + i];
      const d = NEAR - J[8];
      const low = this.low(this.c[0] + (J[6] * f) / d) * room;
      for (let k = 0; k < 9; k++) {
        const y = 0.075 + k * 0.042;
        const w = mix(0.05, 0.13, chance(k, i)) * ss(0, 0.4, Math.max(wet, 0.8) - k / 8) * clamp((low - ((EYE + y) * f) / d) / 6);
        if (w < 0.03) break;
        const x = along(J, 1 - k * 0.05, 0) + 0.05 * (chance(k, 5 + i) - 0.5) + 0.012 * k * Math.sin(k * 1.9 + t * 2.3 + i);
        marks.add(x - w, -y, d, mix(0.017, 0.006, k / 8), x + w, -y, d, mix(0.017, 0.006, k / 8), 1);
      }
    }
  }

  /** Straight lines from the cloud to the deck, all in one slant: that of the wind. */
  private rain(room: number) {
    const { marks, f, g, time: t } = this;
    // More on a large screen, and bolder.
    const n = Math.round(clamp(0.058 * Math.sqrt(g.W * g.H), 30, 66) * over(COMES.rain, this.arrive) * (1 - over(GOES.rain, this.leave)));
    const bold = clamp(0.45 + f / 960, 0.85, 1.5);
    const top = (0.72 * TOP * f) / this.away; // the edge of the cloud
    const slant = Math.tan(0.16 + 0.2 * this.gust);
    for (let i = 0; i < n; i++) {
      const c = t / mix(0.55, 0.85, chance(i, 1)) + chance(i, 2);
      const turn = Math.floor(c);
      // Where on the screen it lands, and how far away from us that is. By the golden ratio they are spread evenly, however many there are.
      const place = i * 0.618034 + 0.01 * chance(i, 3, turn);
      const x = mix(-0.1, 1.25, place - Math.floor(place)) * g.W;
      const y = mix(16, Math.max(24, Math.min(this.low(x, 0.4), this.foot[0]) * room), chance(i, 4, turn) ** 1.3);
      const m = EYE / y;
      // How far its two ends still are above the ground, on the screen.
      const long = mix(0.42, 0.8, chance(i, 5)) * (y + top);
      const hi = (1 - c + turn) * (y + top + long);
      const lo = Math.max(0, hi - long);
      const w = hi < long / 4 ? 0 : -(i % 2 ? 1.05 : 0.85) * bold; // the last bit of one would only look like dirt
      marks.add((x - this.c[0] - lo * slant) * m, lo * m, f * m, w, (x - this.c[0] - hi * slant) * m, hi * m, f * m, w * 0.6);
    }
  }

  /** Water in the air: the hem of an umbrella throws it off, when the one snaps back and when the other is twirled, and the shoes throw it up. */
  private spray() {
    const { beat, open, pose, spot, time: t } = this;
    if (this.arrive < 0.9 || this.leave > 0.04) return;
    for (let i = 0; i < 36; i++) {
      const who = i % 2;
      const { m } = pose[who * EACH + P.brolly];
      rib(open[who], 1, spot);
      pose[who * EACH + P.brolly].to(spot[0] * Math.cos(i * 2.4), spot[0] * Math.sin(i * 2.4), -spot[1], spot);
      // Away from the middle of the one, and from a place under the crown of the other.
      this.drop(Math.atan2(spot[1] - m[13] + (who ? 0 : 0.4), spot[0] - m[12]), mix(1.4, 2.4, chance(i, 1)), beat - (who ? TWIRL[0] + 0.3 : FLIP[1]), 0.45);
    }
    for (let i = 0; i < 20; i++) {
      const who = i % 4 >> 1;
      const p = WHO[who].rate * t + WHO[who].phase + (i % 2) / 2;
      pose[who * EACH + P.foot + (i % 2)].to(0, -0.07, 0, spot);
      this.drop(mix(0.2, 2.9, chance(i, 6)), 1.1, (p - Math.floor(p)) / WHO[who].rate, 0.2);
    }
  }
  /** One drop that left `spot` at angle a, `age` seconds ago: a short stroke along its way. After `life` it is gone, or where it meets the deck or the words. */
  private drop(a: number, speed: number, age: number, life: number) {
    if (age < 0 || age > life) return;
    const { spot, f } = this;
    const d = NEAR - 0.02 - spot[2];
    const w = -(this.g.phone ? 0.8 : 1.2) * (1 - ss(0.5, 1, age / life));
    const x = (t: number) => spot[0] + speed * Math.cos(a) * t;
    const y = (t: number) => spot[1] + speed * Math.sin(a) * t - 4.9 * t * t;
    const end = age + 0.05;
    if (y(end) > Math.max(0, EYE - (this.low(this.c[0] + (x(end) * f) / d) * d) / f)) this.marks.add(x(age), y(age), d, w * 0.6, x(end), y(end), d, w, 0.6);
  }

  /** The way out, as it lies on the picture that is pressed flat. */
  portal(): Portal {
    const { gate, stage: S } = this;
    const { m } = this.pose[FRAMED];
    const to = gate.M!;
    for (let c = 0; c < 16; c += 4) for (let r = 0; r < 4; r++) to[c + r] = S[r] * m[c] + S[4 + r] * m[c + 1] + S[8 + r] * m[c + 2] + S[12 + r] * m[c + 3];
    for (let c = 0; c < 3; c++) gate.p[c] = to[12 + c] / to[15];
    gate.r = Math.hypot(m[0], m[1], m[2]);
    gate.shut = this.open[1] < 0.12;
    return gate;
  }

  draw(v: View) {
    const { g, k, marks, ends, people, cloths, bones, grown } = this;
    const { gl } = g;
    this.fly(v.cam);
    this.blow(v.cam);
    this.deck(v.cam);
    const s = this.scene(v);
    const vp = m4.mul(s.vp, this.stage);
    const o = { ...s, vp, bones, key: KEY, mats: this.mats, pitch: g.pitch(3.4), shadow: null };
    const gap = (g.phone ? 1.8 : 2.4) * g.dpr;
    const outline = (g.phone ? 1.1 : 1.5) * g.dpr;

    // The cloud, the tower, the road and the bridge, from the back.
    gl.depthMask(false);
    k.solid(this.sky!, o);
    gl.depthMask(true);
    k.halo(this.tower, { ...o, count: this.tower.body }, gap, CREAM);
    k.solid(this.tower, o);
    marks.draw(vp, s.px, 0, ends.deck);

    // Rain: ink on the empty sky, and cut in light into all that is dark. Behind everything the first time, and just before that the second.
    marks.draw(vp, s.px, ends.deck, ends.rain, 0.9999, INK);
    gl.depthFunc(gl.GREATER);
    gl.depthMask(false);
    marks.draw(vp, s.px, ends.deck, ends.rain, 0.9998, CREAM);
    gl.depthMask(true);
    gl.depthFunc(gl.LEQUAL);

    // The two of them, with a gap to all that is behind them, and until we are close another between their legs. Only what is light has an outline.
    const { mesh, tri } = people;
    const [legs, all] = [tri[LEGS.first], tri[tri.length - 1]];
    const metre = depth(vp, -1.6) - depth(vp, -0.6);
    const apart = gap * 0.7 * (1 - ss(0, 0.16, this.leave));
    k.halo(mesh, { ...o, vp: back(vp, metre) }, gap + outline, CREAM);
    if (apart) k.halo(mesh, { ...o, first: legs, count: all - legs }, apart, CREAM);
    k.halo(mesh, { ...o, first: people.black, count: legs - people.black }, outline, INK);
    k.solid(mesh, o);
    // The cloth is too thin to be grown: the gap around the umbrellas is a larger copy of each. Blown over, the first has its outside inside.
    const grow = 1 + (2 * gap * this.thin) / g.dpr / SPAN;
    for (let i = 0; i < bones.length; i++) grown[i] = bones[i] * (i % 16 < 12 ? grow : 1);
    const larger = { ...o, vp: back(vp, 0.15 * metre), bones: grown };
    for (const i of [0, 1]) k.halo(cloths[i].mesh, larger, i || this.open[0] < 1.2 ? gap : -gap, CREAM);
    for (const c of cloths) k.solid(c.mesh, o);
    marks.draw(vp, s.px, ends.rain, ends.air);

    // The scarf keeps its depth: it comes from behind us. The gap around it leaves none, or it would lie over the scarf itself where that runs away from us.
    const F = { ...o, vp: s.vp };
    gl.depthMask(false);
    k.halo(this.scarf.mesh, F, gap, CREAM);
    gl.depthMask(true);
    k.solid(this.scarf.mesh, F);
  }
}

/** How deep in the picture something at z is, in the middle of the two men. */
const depth = (m: M4, z: number) => (m[6] + m[10] * z + m[14] - 1.9 * m[2]) / (m[7] + m[11] * z + m[15] - 1.9 * m[3]);
