import { ENG } from "../engrave";
import { Geo, LAYOUT } from "../geo";
import type { Gfx, Mesh } from "../gl";
import { clamp, mix, relax, spline, ss, v3, type RGB, type V2, type V3 } from "../math";
import type { Cam, View } from "../world";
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
export type Ink = Mesh & { run: number; lead: number };

/** Strokes to tubes. f is the height of the resting eye. */
export function inkMesh(g: Gfx, list: Stroke[], f: number, nv = 14): Ink {
  const geo = new Geo();
  let run = 0;
  let lead = 0;
  for (const s of list) {
    const n = s.pts.length - 1;
    const lam = s.lam ?? (() => 1);
    const P: V3[] = s.free
      ? (s.pts as V3[])
      : (s.pts as V2[]).map(([x, y], i) => {
          const l = lam(i / n);
          return [x * l, y * l, f * (1 - l)];
        });
    const from = geo.n;
    geo.tube(P, (t) => s.r(t) * (s.free ? 1 : lam(t)), 0, 0, nv);
    // Per vertex: how round the end is there, and how much line was written before it.
    for (let i = from; i < geo.n; i++) {
      const q = Math.floor((i - from) / (nv + 1));
      const e = Math.min(q, n + 8 - q);
      geo.v[i * 10 + 8] = e < 4 ? [1, 0.92, 0.7, 0.38][Math.max(0, e)] : 0;
      geo.v[i * 10 + 9] = run;
    }
    const at = run;
    for (let i = 1; i <= n; i++) {
      run += v3.len(v3.sub(P[i], P[i - 1]));
      if (i === s.lead) lead = run;
    }
    // A bead where the pen turns back on itself, so the tube does not pinch.
    let last = -9;
    for (let i = 3; i < n - 3; i++) {
      const a = v3.norm(v3.sub(P[i], P[i - 3]));
      const b = v3.norm(v3.sub(P[i + 3], P[i]));
      if (v3.dot(a, b) >= 0.1 || i - last <= 5) continue;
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
      const r = s.r(m / n) * (s.free ? 1 : lam(m / n)) * 1.02;
      const b1 = geo.n;
      geo.sq([r, r, r], 2, 2, 0, 0, (p) => v3.add(P[m], p), 12, nv);
      for (let i = b1; i < geo.n; i++) {
        geo.v[i * 10 + 8] = 1;
        geo.v[i * 10 + 9] = at + ((run - at) * m) / n - r;
      }
    }
  }
  return Object.assign(g.mesh(geo.v, geo.i, LAYOUT), { run, lead });
}

/** The last stroke of the pen: from the end of the word, along P, over the rim of the dot and down behind the paper. u is the side it comes in from. */
export function flourish(P: V2[], r: number, f: number, pw: number, near: number, u: V2, thin = 0.36): Stroke {
  const pts = relax(spline(P, 26), 420) as V2[];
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

/** Programs for the written pages. */
export function pagePrograms(g: Gfx) {
  /** The paper, with the rings of a logarithmic spiral around the dot where uK lets them show. */
  const paper = g.program(
    `layout(location=0) in vec2 aP;uniform vec4 uBox;void main(){gl_Position=vec4(mix(uBox.xy,uBox.zw,aP*.5+.5),.99999,1.);}`,
    ENG +
      `
uniform vec4 uMap;uniform vec2 uCen,uX;uniform vec3 uGround,uLine;uniform float uP,uR,uK,uFlow,uPulse,uPk;out vec4 o;
void main(){
 vec2 q=(gl_FragCoord.xy-uCen)*uMap.z;q=vec2(uMap.x*q.x-uMap.y*q.y,uMap.y*q.x+uMap.x*q.y)+uX;
 float r=length(q),a=atan(q.y,q.x);
 float A=4.,h=A*log(max(r,1e-4))+a*8./6.2831853+uFlow,g=length(vec2(A,8./6.2831853))/max(r,1e-4)*uMap.z;
 float x=r/uR,lx=log(max(x,1.));float t=uK*exp(-pow(max(x-1.,0.)/3.2,.9))*(.55+.45*cos(a-2.2));
 float pu=(lx-uPulse)/.34;t+=uPk*exp(-pu*pu)*exp(-lx*.95)*step(uPulse,3.4);
 o=vec4(mix(uGround,uLine,eng(h,g,t,uP)),1.);
}`,
  );
  /**
   * Round strokes, engraved along their length; near the lens they thin out
   * to nothing. The line is written as far as uReach; before uTurn it still
   * has the ink it came in with.
   */
  const tube = g.program(
    `
layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec4 aH;
uniform mat4 uVP;out vec3 vP,vN;out vec2 vH;out float vS,vC;void main(){vP=aP;vN=aN;vH=aH.xy;vC=aH.z;vS=aH.w+aH.x;gl_Position=uVP*vec4(aP,1.);}`,
    ENG +
      `
in vec3 vP,vN;in vec2 vH;in float vS,vC;uniform vec3 uEye,uKey,uGround,uLine,uFirst;uniform float uP,uNear,uW,uGl,uReach,uTurn;out vec4 o;
void main(){if(vS>uReach)discard;vec3 N=normalize(vN),E=uEye-vP;float D=length(E);E/=D;float nv=dot(N,E);
 if(vP.z<-.02)discard; // behind the paper
 float k=dot(N,uKey),h=vH.y*16.,g=gr(h),big=smoothstep(.55,.06,g);float t=smoothstep(mix(-.35,-.55,big),mix(.45,.98,big),k);t=mix(t,1.,smoothstep(0.,.5,vC)*(1.-big));
 float gz=(vS-uGl)/uW;t-=(gz>0.?exp(-gz*gz*9.):exp(-gz*gz))*mix(.62,.3,big);
 float c=eng(h,g,t,uP);
 float bl=1.-smoothstep(.0,1.,D/uNear),al=smoothstep(0.,.02+bl*1.1,nv)*smoothstep(.02,.18,D/uNear);if(al<.004)discard;
 o=vec4(mix(uGround,vS<uTurn?uFirst:uLine,c),al);}`,
  );
  /** Their shadow, slid down the light onto the paper. */
  const cast = g.program(
    `layout(location=0) in vec3 aP;layout(location=2) in vec4 aH;uniform mat4 uVP;uniform vec3 uL;out float vZ,vS;void main(){vS=aH.w+aH.x;vec4 p=vec4(aP,1.);vZ=p.z/uL.z;p.xy=p.xy*uL.z/max(uL.z-p.z,uL.z*.4)+uL.xy*p.z;p.z=0.;gl_Position=uVP*p;}`,
    ENG +
      `
uniform vec4 uMap;uniform vec2 uCen,uX;uniform vec3 uGround,uLine;uniform float uP,uTone,uReach;in float vZ,vS;out vec4 o;
void main(){if(vZ<0.||vZ>.42||vS>uReach)discard;vec2 q=(gl_FragCoord.xy-uCen)*uMap.z;q=vec2(uMap.x*q.x-uMap.y*q.y,uMap.y*q.x+uMap.x*q.y)+uX;
 float r=length(q),h=4.*log(max(r,1e-4))+atan(q.y,q.x)*8./6.2831853,g=length(vec2(4.,8./6.2831853))/max(r,1e-4)*uMap.z;
 o=vec4(mix(uGround,uLine,eng(h+.5*exp2(floor(log2(g*uP))),g,uTone*(1.-smoothstep(.1,.42,vZ)),uP)),1.);}`, // the higher the line, the fainter
  );
  return { paper, tube, cast };
}

/** Screen pixel to paper point, for the shaders above. */
const pageMap = (g: Gfx, cam: Cam) => ({
  uMap: [Math.cos(cam.psi), Math.sin(cam.psi), cam.X[2] / cam.f / g.dpr, 0],
  uCen: [cam.c[0] * g.dpr, (g.H - cam.c[1]) * g.dpr],
  uX: [cam.X[0], cam.X[1]],
});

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
/** Draw a written page. */
export function drawSheet(g: Gfx, p: ReturnType<typeof pagePrograms>, v: View, f: number, s: Sheet) {
  const { gl } = g;
  const map = pageMap(g, v.cam);
  const G = gleam(s.t, s.ink, s.em);
  gl.depthFunc(gl.ALWAYS);
  g.use(p.paper, { ...map, uBox: v.box, uGround: s.ground, uLine: s.rings, uP: g.pitch(4.4), uR: s.dot, uK: s.speed, uFlow: s.t * 0.045, uPulse: G.fall, uPk: 0.34 });
  g.draw(g.quad);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.DEPTH_TEST);
  g.use(p.cast, { ...map, uVP: v.vp, uL: [...s.fall, f], uGround: s.ground, uLine: s.rings, uP: g.pitch(3.4), uTone: s.shadow, uReach: s.reach });
  g.draw(s.ink);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  g.use(p.tube, { uVP: v.vp, uEye: v.cam.X, uKey: s.key, uGround: s.ground, uLine: s.line, uFirst: s.first, uP: g.pitch(3.4), uNear: f * 0.3, uW: s.em * 0.42, uGl: G.at, uReach: s.reach, uTurn: s.ink.lead * 0.5 });
  g.draw(s.ink);
  gl.disable(gl.BLEND);
}
