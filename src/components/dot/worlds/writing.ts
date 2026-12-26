import { ENG } from "../engrave";
import type { Gfx, Mesh, Prog } from "../gl";
import { clamp, mix, ss, TAU, v3, type RGB, type V2, type V3 } from "../math";
import type { View } from "../world";
import { PEN } from "./data";

/**
 * What the two written pages share, the first and the last: his handwriting
 * as ink in space.
 *
 * Both pages use CSS pixels as units, y up, with the dot of the "i" at the
 * origin and the paper at z = 0. The strokes float above the paper: every
 * point has slid along its own ray toward the resting eye, so from there, and
 * only from there, they read as flat writing.
 */

/** Pen strokes in ems, in writing order. `gap` opens the space between the h and the i of "hi" so the dot has room. */
export function strokes(gap = 0): Record<keyof typeof PEN, V2[]> {
  const o = {} as Record<keyof typeof PEN, V2[]>;
  for (const k of Object.keys(PEN) as (keyof typeof PEN)[]) {
    let x = 0;
    let y = 0;
    o[k] = PEN[k].split(" ").map((d) => {
      const [a, b] = d.split(",").map(Number);
      x += a;
      y += b;
      return [x / 1000, y / 1000];
    });
  }
  if (gap) {
    o.h = o.h.map(([x, y], i) => [x + gap * (i < 144 ? 0 : ss(0.73, 0.88, x)), y]);
    for (const k of ["c", "I", "a", "m"] as const) o[k] = o[k].map(([x, y]) => [x + gap, y]);
  }
  return o;
}

export type Stroke = {
  /** Page points, or space points when `free`. */
  pts: V2[] | V3[];
  free?: boolean;
  /** This stroke starts with the line flying in; the writing begins at this point of it. */
  lead?: number;
  /** Radius along the stroke, px. */
  r: (t: number) => number;
  /** Where along its ray to the eye the ink floats: 1 is on the paper, less is nearer the eye. */
  lam?: (t: number) => number;
};
/** `run` is how long the line is, `lead` where the writing begins, `end` how far the pen has come when all of it is written: the skin of the tube is a little longer than the line in it. */
export type Ink = Mesh & { run: number; lead: number; end: number };

/** Farthest a stroke may stray from its curve, px. */
const TOL = 0.04;
/** Points around a stroke, the numbers in one ring of them, and rings from pole to pole of a bead. */
const NV = 14;
const ROW = (NV + 1) * 9;
const BEAD = 12;
/** Rings of the round end of a stroke: how far out along it, in radii. */
const CAP = [1, 0.92, 0.7, 0.38];
const COS = Array.from({ length: NV + 1 }, (_, j) => Math.cos((TAU * j) / NV));
const SIN = Array.from({ length: NV + 1 }, (_, j) => Math.sin((TAU * j) / NV));

/** Strokes to tubes, in steps. f is the height of the resting eye. */
export function* inkMesh(g: Gfx, list: Stroke[], f: number, em: number): Generator<void, Ink> {
  /** The vertices, with room to grow, how many rings of them there are, and the ring each tube or bead begins with. */
  let v = new Float32Array(1 << 18);
  let rings = 0;
  const parts: number[] = [];
  /** A ring around c, square to the axis T. lean is how far its normals tip along the axis, end and at what the shader needs: how round, and the length of line so far. */
  const ring = (c: V3, T: V3, N: V3, r: number, lean: number, end: number, at: number) => {
    const B = v3.cross(T, N);
    const up = Math.sqrt(1 - lean * lean);
    let q = rings++ * ROW;
    if (q + ROW > v.length) {
      const more = new Float32Array(v.length * 2);
      more.set(v);
      v = more;
    }
    for (let j = 0; j <= NV; j++) {
      const x = N[0] * COS[j] + B[0] * SIN[j];
      const y = N[1] * COS[j] + B[1] * SIN[j];
      const z = N[2] * COS[j] + B[2] * SIN[j];
      v[q++] = c[0] + x * r;
      v[q++] = c[1] + y * r;
      v[q++] = c[2] + z * r;
      v[q++] = x * up + T[0] * lean;
      v[q++] = y * up + T[1] * lean;
      v[q++] = z * up + T[2] * lean;
      v[q++] = j / NV;
      v[q++] = end;
      v[q++] = at;
    }
  };
  let run = 0;
  let lead = 0;
  let end = 0;
  for (const s of list) {
    const n = s.pts.length - 1;
    const P: V3[] = [];
    const R: number[] = [];
    const S = [0];
    for (let i = 0; i <= n; i++) {
      const p = s.pts[i];
      const l = s.free ? 1 : (s.lam?.(i / n) ?? 1);
      P.push(s.free ? (p as V3) : [p[0] * l, p[1] * l, f * (1 - l)]);
      R.push(s.r(i / n) * l);
      if (i) S.push(S[i - 1] + v3.len(v3.sub(P[i], P[i - 1])));
    }
    if (s.lead) lead = run + S[s.lead];
    const T = P.map((_, i) => v3.norm(v3.sub(P[Math.min(n, i + 1)], P[Math.max(0, i - 1)])));
    let N = v3.norm(v3.cross(T[0], Math.abs(T[0][2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]));
    parts.push(rings);
    // The pen is timed by the skin of the tube, which in a tight turn is longer than the line inside it.
    let at = run + 1.55 * R[0];
    for (const a of CAP) ring(v3.sub(P[0], v3.mul(T[0], R[0] * a)), T[0], N, R[0] * Math.sqrt(1 - a * a), -a, a, at - 1.55 * R[0] * a);
    let kept = 0;
    const next = (i: number) => {
      const was = N;
      N = v3.norm(v3.sub(N, v3.mul(T[i], v3.dot(N, T[i]))));
      if (i) at += skinned(v3.sub(P[i], P[i - 1]), T[i - 1], was, R[i - 1], T[i], N, R[i]);
      if (i && i < n && i !== s.lead && fits(P, R, kept, i + 1, f, em)) return;
      ring(P[i], T[i], N, R[i], 0, 0, at);
      kept = i;
    };
    for (let i = 0; i <= n; i++) {
      if (i % 200 === 0) yield;
      next(i);
    }
    for (const a of [...CAP].reverse()) ring(v3.add(P[n], v3.mul(T[n], R[n] * a)), T[n], N, R[n] * Math.sqrt(1 - a * a), a, a, at + 1.55 * R[n] * a);
    end = at + 1.55 * R[n];
    // A bead where the pen turns back on itself, so the tube does not pinch.
    let last = -9;
    for (let i = 3; i < n - 3; i++) {
      if (i - last <= 5 || v3.dot(v3.norm(v3.sub(P[i], P[i - 3])), v3.norm(v3.sub(P[i + 3], P[i]))) >= 0.1) continue;
      last = i;
      let m = i;
      let best = 2;
      for (let k = i - 2; k <= i + 4 && k < n - 1; k++) {
        const q = v3.dot(v3.norm(v3.sub(P[k], P[k - 1])), v3.norm(v3.sub(P[k + 1], P[k])));
        if (q < best) {
          best = q;
          m = k;
        }
      }
      const r = R[m] * 1.02;
      parts.push(rings);
      for (let k = 0; k <= BEAD; k++) {
        const x = -Math.cos((Math.PI * k) / BEAD);
        ring([P[m][0] + r * x, P[m][1], P[m][2]], [1, 0, 0], [0, 1, 0], r * Math.sqrt(1 - x * x), x, 1, run + (S[n] * m) / n + r * x);
      }
    }
    run += S[n];
  }
  yield;
  return Object.assign(g.mesh(v.subarray(0, rings * ROW), skin(parts, rings), [3, 3, 3]), { run, lead, end });
}

/** The triangles between the rings of every part, facing out. */
function skin(parts: number[], rings: number) {
  const e = new Uint32Array((rings - parts.length) * NV * 6);
  let q = 0;
  parts.forEach((from, k) => {
    for (let i = from; i + 1 < (parts[k + 1] ?? rings); i++)
      for (let j = 0; j < NV; j++) {
        const p = i * (NV + 1) + j;
        const o = p + NV + 1;
        e[q++] = p;
        e[q++] = p + 1;
        e[q++] = o;
        e[q++] = p + 1;
        e[q++] = o + 1;
        e[q++] = o;
      }
  });
  return e;
}

/** Mean way from a ring to the next one, d apart, over the skin between them. */
function skinned(d: V3, T0: V3, N0: V3, r0: number, T1: V3, N1: V3, r1: number) {
  const B0 = v3.cross(T0, N0);
  const B1 = v3.cross(T1, N1);
  let sum = 0;
  for (let j = 0; j < NV; j += 2) {
    const c = COS[j];
    const s = SIN[j];
    const x = d[0] + (N1[0] * c + B1[0] * s) * r1 - (N0[0] * c + B0[0] * s) * r0;
    const y = d[1] + (N1[1] * c + B1[1] * s) * r1 - (N0[1] * c + B0[1] * s) * r0;
    const z = d[2] + (N1[2] * c + B1[2] * s) * r1 - (N0[2] * c + B0[2] * s) * r0;
    sum += Math.sqrt(x * x + y * y + z * z);
  }
  return (sum * 2) / NV;
}

/** Whether the line can go straight from point a to point b without anyone seeing it. We come close to what is near the eye and near the dot, so it has to be truer there. */
function fits(P: V3[], R: number[], a: number, b: number, f: number, em: number) {
  if (b - a > 24) return false;
  const [x, y, z] = P[a];
  const [dx, dy, dz] = v3.sub(P[b], P[a]);
  const l = dx * dx + dy * dy + dz * dz || 1;
  const near = Math.min(1 - z / f, Math.hypot(x, y) / em);
  const most = TOL * clamp(near, 0.1, 1);
  for (let i = a + 1; i < b; i++) {
    const p = P[i];
    const k = clamp(((p[0] - x) * dx + (p[1] - y) * dy + (p[2] - z) * dz) / l);
    const ex = p[0] - x - dx * k;
    const ey = p[1] - y - dy * k;
    const ez = p[2] - z - dz * k;
    if (Math.abs(R[i] - mix(R[a], R[b], k)) > most || Math.sqrt(ex * ex + ey * ey + ez * ez) > most) return false;
  }
  return true;
}

/** The last stroke of the pen: from the end of the word, along `path`, over the rim of the dot and down behind the paper. u is the side it comes in from. */
export function flourish(path: V2[], r: number, f: number, pw: number, near: number, u: V2, thin = 0.36): Stroke {
  const pts = [...path];
  const n0 = pts.length;
  const dive = 14;
  for (let i = 1; i <= dive; i++) {
    const q = i / dive;
    const k = r * (0.86 + 0.5 * q * q);
    pts.push([u[0] * k, u[1] * k]);
  }
  const te = (n0 - 1) / (pts.length - 1);
  return {
    pts,
    r: (t) => pw * mix(1, thin, ss(0, te, t)),
    lam: (t) => (t < te ? mix(near, 1, ss(0, 1, t / te)) - ((0.16 * r) / f) * (1 - ss(0, 1, Math.abs(t / te - 0.955) / 0.045)) : 1 + ((0.9 * r) / f) * ((t - te) / (1 - te))),
  };
}

/** Several strokes written without lifting the pen, as one. */
export function joined(list: Stroke[], f: number, lead?: number): Stroke {
  const pts: V3[] = [];
  const R: number[] = [];
  for (const s of list) {
    const n = s.pts.length - 1;
    const lam = s.lam ?? (() => 1);
    for (let i = pts.length ? 1 : 0; i <= n; i++) {
      const p = s.pts[i];
      const l = s.free ? 1 : lam(i / n);
      pts.push(s.free ? (p as V3) : [p[0] * l, p[1] * l, f * (1 - l)]);
      R.push(s.r(i / n) * l);
    }
  }
  return { free: true, lead, pts, r: (t) => R[Math.round(t * (R.length - 1))] };
}

/** A pulse runs through the writing in the order it was written and falls into the dot: the way in. */
export function gleam(t: number, ink: Ink, em: number) {
  const u = ((t % 6.4) + 6.4) % 6.4;
  return { at: u < 0.6 ? -1e4 : mix(Math.max(0, ink.lead - em), ink.run * 1.03, clamp((u - 0.6) / 2.9)), fall: u < 3.35 ? 9 : 2.9 - (u - 3.35) * 2.2 };
}
/** The dot swallows the pulse. Multiply its radius by this. */
export const gulp = (t: number, still: number) => {
  const u = ((((t % 6.4) + 6.4) % 6.4) - 4.55) / 0.5;
  return 1 + 0.11 * Math.exp(-u * u) * still;
};

/**
 * A logarithmic spiral of eight arms around the origin, engraved. The same
 * lines as eng() draws, but for a spiral the line spacing on screen follows
 * from log r alone, which it needs anyway: one logarithm instead of two, no
 * lengths and no divisions. uC is that spacing at r = 1, uP the pitch.
 */
const SPIRAL = `
uniform float uC,uP,uFlow;
float spiral(vec2 q,float t,float lift){
 float L=.5*log2(max(dot(q,q),1e-8)),l=uC-L,n=floor(l),f=l-n;
 float x=(2.7725887*L+atan(q.y,q.x)*1.2732395+uFlow)*exp2(-n)+lift; // 4 ln 2 and 8 / 2 pi
 float e=abs(x-2.*floor(x*.5+.5)),H=min(e,1.-e+f);
 float k=H<f?1.:2.,F=H<f?H:2.*H-f,w=k*exp2(f)/uP;
 return clamp((t*(1.+w)-.5*w-F)/w+.5,0.,1.);
}
`;
/** The part of the paper that has rings on it, as a mesh: spokes, and circles from just inside the rim of the dot outwards. */
const SPOKES = 64;
const CIRCLES = 40;

type Programs = { tube: Prog; paper: Prog; rings: Mesh };
const made = new WeakMap<Gfx, Programs>();
/** What it takes to draw a written page. The first and the last page share it. */
export function pagePrograms(g: Gfx): Programs {
  const got = made.get(g);
  if (got) return got;
  /**
   * Round strokes, engraved along their length; near the lens they thin out
   * to nothing. The line is written as far as uReach; before uTurn it still
   * has the ink it came in with.
   */
  const tube = g.program(
    `
layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec3 aH;
uniform mat4 uVP;out vec3 vP,vN;out float vA,vC,vS;void main(){vP=aP;vN=aN;vA=aH.x;vC=aH.y;vS=aH.z;gl_Position=uVP*vec4(aP,1.);}`,
    ENG +
      `
in vec3 vP,vN;in float vA,vC,vS;uniform vec3 uEye,uKey,uGround,uLine,uFirst;uniform float uP,uNear,uW,uGl,uReach,uTurn;out vec4 o;
void main(){if(vS>uReach)discard;vec3 N=normalize(vN),E=uEye-vP;float D=length(E);E/=D;float nv=dot(N,E);
 if(vP.z<-.02)discard; // behind the paper
 float k=dot(N,uKey),h=vA*16.,g=gr(h),big=smoothstep(.55,.06,g);float t=smoothstep(mix(-.35,-.55,big),mix(.45,.98,big),k);t=mix(t,1.,smoothstep(0.,.5,vC)*(1.-big));
 float gz=(vS-uGl)/uW;t-=(gz>0.?exp(-gz*gz*9.):exp(-gz*gz))*mix(.62,.3,big);
 if(vS<uTurn*2.)t=max(t,.6); // as it comes in we see its dark side: it must not be lost there
 float c=eng(h,g,t,uP);
 float bl=1.-smoothstep(.0,1.,D/uNear),al=smoothstep(0.,.02+bl*1.1,nv)*smoothstep(.02,.18,D/uNear);if(al<.004)discard;
 o=vec4(mix(uGround,vS<uTurn?uFirst:uLine,c),al);}`,
  );
  /**
   * The paper where it is more than its ground. With uL the shadow of the
   * strokes, slid down the light onto it: the higher the line, the fainter.
   * Without, the spiral around the dot, as far out as it shows. How strongly
   * that shows changes slowly, so it is worked out per vertex. vT is the
   * height and the length of the line, or the tone of the spiral.
   */
  const paper = g.program(
    `layout(location=0) in vec3 aP;layout(location=2) in vec3 aH;uniform mat4 uVP;uniform vec3 uL;uniform float uR,uFar,uK,uPulse,uPk;out vec2 vQ,vT;
void main(){
 if(uL.z>0.){vT=vec2(aP.z/uL.z,aH.z);vQ=aP.xy*uL.z/max(uL.z-aP.z,uL.z*.4)+uL.xy*aP.z;}
 else{
  float lx=mix(-.03,uFar,aP.y),x=exp(lx),pu=(lx-uPulse)/.34;vQ=uR*x*vec2(cos(aP.x),sin(aP.x));
  vT=vec2(0.,uK*exp(-pow(max(x-1.,0.)/3.2,.9))*(.55+.45*cos(aP.x-2.2))+uPk*exp(-pu*pu-max(lx,0.)*.95));}
 gl_Position=uVP*vec4(vQ,0.,1.);
}`,
    SPIRAL +
      `in vec2 vQ,vT;uniform vec3 uL,uGround,uLine;uniform float uTone,uReach;out vec4 o;
void main(){bool dark=uL.z>0.;if(dark&&(vT.x<0.||vT.x>.42||vT.y>uReach))discard;
 o=vec4(mix(uGround,uLine,spiral(vQ,dark?uTone*(1.-smoothstep(.1,.42,vT.x)):vT.y,dark?.5:0.)),1.);}`,
  );
  const v: number[] = [];
  const e: number[] = [];
  for (let c = 0; c <= CIRCLES; c++) for (let a = 0; a <= SPOKES; a++) v.push((a / SPOKES) * TAU, c / CIRCLES);
  for (let c = 0; c < CIRCLES; c++)
    for (let a = 0; a < SPOKES; a++) {
      const i = c * (SPOKES + 1) + a;
      const o = i + SPOKES + 1;
      e.push(i, o, i + 1, i + 1, o, o + 1);
    }
  const all = { tube, paper, rings: g.mesh(v, e, [2]) };
  made.set(g, all);
  return all;
}

/** Strength of the pulse on the paper. */
const PULSE = 0.34;
/** Tone below which no line would show. */
const FAINT = 4e-4;
/** How far out rings of strength k can be seen, as the log of the distance in radii of the dot. */
const seen = (k: number) => (k > FAINT ? Math.log(1 + 3.2 * Math.log(k / FAINT) ** (1 / 0.9)) : 0);
/** The same for the pulse at p, of strength k. */
const seenPulse = (k: number, p: number) => (p < 3.4 ? p + 0.34 * Math.sqrt(Math.max(0, Math.log(k / FAINT) - 0.95 * Math.max(0, p))) : 0);

export type Sheet = {
  ink: Ink;
  ground: RGB;
  /** Ink of the writing, of the line as it arrives, and of the rings around the dot. */
  line: RGB;
  first: RGB;
  rings: RGB;
  /** Rings, 0 to 1. */
  speed: number;
  /** How much is written, in pixels of line. */
  reach: number;
  /** Seconds, for the pulse. */
  t: number;
  em: number;
  dot: number;
  /** Tone and slide of the shadow on the paper. */
  shadow: number;
  fall: V2;
  key: V3;
};
/** Draw a written page. The ground is already there. */
export function drawSheet(g: Gfx, p: Programs, v: View, f: number, s: Sheet) {
  const { gl } = g;
  const G = gleam(s.t, s.ink, s.em);
  const far = Math.max(0, seen(s.speed), seenPulse(PULSE, G.fall));
  /** Line spacing of the spiral at distance 1 from the dot, against the pitch, in powers of two. */
  const spacing = (pitch: number) => Math.log2((Math.hypot(4, 8 / TAU) * pitch * v.cam.X[2]) / (v.cam.f * g.dpr));
  const P = g.pitch(3.4);
  gl.disable(gl.DEPTH_TEST);
  // At rest nothing shows. When it is only tried out it is drawn all the same, so that its program is ready when the fall begins.
  const rings = far > 0 || g.trial !== null;
  if ((rings || s.shadow) && g.has(p.paper)) {
    const Q = g.pitch(4.4);
    g.use(p.paper, { uVP: v.vp, uGround: s.ground, uLine: s.rings, uL: [0, 0, 0], uC: spacing(Q), uP: Q, uR: s.dot, uFar: far, uK: s.speed, uFlow: s.t * 0.045, uPulse: G.fall, uPk: G.fall < 3.4 ? PULSE : 0 });
    if (rings) g.draw(p.rings);
    // Even without a tone of its own the shadow keeps the rings off the writing.
    g.set(p.paper, { uL: [...s.fall, f], uC: spacing(P), uP: P, uFlow: 0, uTone: s.shadow, uReach: s.reach });
    g.draw(s.ink);
  }
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.CULL_FACE);
  g.use(p.tube, { uVP: v.vp, uEye: v.cam.X, uKey: s.key, uGround: s.ground, uLine: s.line, uFirst: s.first, uP: P, uNear: f * 0.3, uW: s.em * 0.42, uGl: G.at, uReach: s.reach, uTurn: s.ink.lead * 0.5 });
  g.draw(s.ink);
  gl.disable(gl.CULL_FACE);
  gl.disable(gl.BLEND);
}
