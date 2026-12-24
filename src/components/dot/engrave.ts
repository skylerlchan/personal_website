import type { Gfx, Mesh, Prog } from "./gl";
import { m4, TAU, v3, type M4, type RGB, type V3 } from "./math";

/** Three inks. Every world is printed with these and nothing else. */
export const INK: RGB = [0.062, 0.055, 0.051];
export const CREAM: RGB = [0.957, 0.937, 0.902];
export const ORANGE: RGB = [0.91, 0.329, 0.169];

/**
 * The engraving: one function shades everything on the site.
 *
 * h is a coordinate painted on a surface, g its change per device pixel, t how
 * much light, P the line spacing wanted on screen. Lines sit at whole numbers
 * of a power of two that suits g; as you come closer the spacing halves and
 * new lines grow out of nothing between the old ones. So the picture is made
 * of lines at every scale, never fewer or more than the eye can hold, and the
 * tone stays exact.
 */
export const ENG = `
float eng(float h,float g,float t,float P){
  float l=log2(max(g*P,1e-9)),n=floor(l),f=l-n,s=exp2(n),x=h/s;
  float e=abs(x-2.*floor(x*.5+.5)),H=min(e,1.-e+f);
  float k=H<f?1.:2.,F=H<f?H:2.*H-f,w=k*g/s;
  t=t*(1.+w)-.5*w;
  return clamp((t-F)/w+.5,0.,1.);
}
float gr(float h){return length(vec2(dFdx(h),dFdy(h)));}
`;

/**
 * How much of the light reaches a point: 1 is lit. s is the point in light
 * space (shadow.L times the point), k the light on its surface, uTx one over
 * the size of the map. The nine nearest texels are compared by hand: asking
 * the sampler to do it is not supported everywhere iOS runs.
 */
export const SHADOW = `
uniform highp sampler2D uSh;uniform float uTx;
float shadow(vec4 s,float k){
 vec3 q=s.xyz/s.w*.5+.5;q.z-=.0012+.0022*(1.-k);if(any(greaterThan(abs(q.xy-.5),vec2(.5)))||q.z>1.)return 1.;
 vec2 p=q.xy/uTx,i=floor(p),f=p-i;ivec2 c=clamp(ivec2(i),ivec2(1),ivec2(1./uTx)-2);vec3 wx=vec3(1.-f.x,1.,f.x),wy=vec3(1.-f.y,1.,f.y);float r=0.;
 for(int y=0;y<3;y++)for(int x=0;x<3;x++)r+=wx[x]*wy[y]*step(q.z,texelFetch(uSh,c+ivec2(x-1,y-1),0).r);
 return r*.25;}
`;

/** One row of a world's material table. */
export type Material = {
  /** Light where the light lines begin, and where they have taken over. Light runs from -1 (facing away) to 1. */
  from: number;
  full: number;
  /** Tone in the dark and in full light: 0 is solid dark, 1 is bare light. */
  lo: number;
  hi: number;
  /** Light caught by edges that turn away from the eye. */
  rim: number;
  /** Line spacing against the world's own. */
  pitch: number;
  /** How much cast shadows count, 0 to 1. */
  cast: number;
  /** Lines move with the draw call's `flow`. */
  flow: boolean;
  dark: RGB;
  light: RGB;
  /** For ribbons: the other face, with its own ink and tones. */
  under?: { light: RGB; lo: number; hi: number };
};
const base = { rim: 0, pitch: 1, cast: 1, flow: false, dark: INK, light: CREAM };
/** Starting points. Spread them and change what you need. */
export const MAT = {
  /** Dark body, crisp light: machines on a coloured ground. */
  shell: { ...base, from: 0.1, full: 0.98, lo: 0, hi: 1, rim: 0.9 },
  /** Darker, for joints and frames. */
  mech: { ...base, from: 0.2, full: 1.25, lo: 0, hi: 0.8, rim: 0.5 },
  /** Light body, lines only where it turns from the light: paper, card, plaster. */
  pale: { ...base, from: -0.25, full: 0.62, lo: 0, hi: 1, rim: 0.7, cast: 0.65 },
  /** Nearly black. */
  rubber: { ...base, from: 0.5, full: 1.4, lo: 0, hi: 1, rim: 0.3 },
  /** Orange body. */
  accent: { ...base, from: -0.2, full: 0.35, lo: 0.13, hi: 0.95, pitch: 1.6, cast: 0.8, light: ORANGE },
} satisfies Record<string, Material>;
const face = (ink: RGB) => (ink === INK ? { light: CREAM, lo: 0, hi: 0.2 } : ink === CREAM ? { light: CREAM, lo: 0.1, hi: 0.9 } : { light: ORANGE, lo: 0.16, hi: 0.95 });
/**
 * The line, seen close: a ribbon with fine lines running across it that move
 * with `flow`. `under` is the ink of its other face, for a ribbon that turns
 * over to change colour. A black line keeps thin light cuts, so it still
 * reads as engraved.
 */
export const line = (ink: RGB, under?: RGB): Material => ({ ...base, from: 0, full: 0.5, pitch: 1.25, cast: 0.88, flow: true, ...face(ink), ...(under && { under: face(under) }) });
/** One plain ink, no lines, no light: marks, letters, signs. */
export const flat = (ink: RGB): Material => ({ ...base, from: -3, full: -2, lo: 1, hi: 1, cast: 0, light: ink });
/** A ground you cannot see except where a shadow falls on it. */
export const floor = (bg: RGB, cast = 0.75): Material => ({ ...base, from: -3, full: -2, lo: 1, hi: 1, cast, light: bg });

export const MAX_BONES = 32;
export const MAX_MATS = 12;

/** A shadow map and the light it was drawn with. */
export type Shadow = { tex: WebGLTexture; fb: WebGLFramebuffer; size: number; L: M4 };
const NOWHERE = m4.T(9, 9, 0);

export type SolidOpts = {
  /** Scene to clip space. */
  vp: M4;
  /** The eye, in scene space. */
  eye: V3;
  /** Focal length in device pixels. */
  px: number;
  /** One matrix per part, flattened. */
  bones: ArrayLike<number>;
  /** Unit vectors toward the main light and the edge light, in scene space. */
  key: V3;
  rim?: V3;
  mats: Packed;
  /** Line spacing in device pixels (use gfx.pitch). */
  pitch: number;
  shadow?: Shadow | null;
  flow?: number;
  /** Height over which light grows from the ground up; 0 for none. */
  ao?: number;
  first?: number;
  count?: number;
};
export type Packed = Record<"uA" | "uQ" | "uD" | "uC" | "uU" | "uV", Float32Array>;

export class Kit {
  private solidP: Prog;
  private depthP: Prog;
  private haloP: Prog;
  private fillP: Prog;
  private discP: Prog;
  private round: Mesh;
  private slots: Shadow[] = [];
  readonly ids: number[];

  constructor(readonly g: Gfx) {
    this.ids = ([] as number[]).concat(...Array.from({ length: MAX_BONES }, m4.id));
    // Light is worked out at the corners, not in every pixel: the triangles are so small that nobody can tell. Which side we see (vK.w) is still asked in every pixel, or thin edges would smear.
    this.solidP = g.program(
      `
layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec4 aH;
uniform mat4 uB[${MAX_BONES}],uVP,uL;uniform vec3 uEye,uKey,uRim;uniform float uAo;out vec3 vS,vE;out vec4 vK;out vec2 vH;flat out int vM;
void main(){mat4 b=uB[int(aH.z+.5)];vec4 p=b*vec4(aP,1.);vS=(uL*p).xyz;vE=uEye-p.xyz;vH=aH.xy;vM=int(aH.w+.5);gl_Position=uVP*p;
 vec3 N=normalize(mat3(b)*aN),E=normalize(vE);float f=dot(N,E);
 vK=vec4(dot(N,uKey),uAo>0.?.65+.35*smoothstep(0.,1.,p.y/uAo):1.,smoothstep(.45,.95,1.-abs(f))*smoothstep(-.1,.6,dot(f<0.?-N:N,uRim)),f);}`,
      ENG +
        SHADOW +
        `
in vec3 vS,vE;in vec4 vK;in vec2 vH;flat in int vM;out vec4 o;
uniform float uP,uPx,uFlow;
uniform vec4 uA[${MAX_MATS}],uQ[${MAX_MATS}],uU[${MAX_MATS}];uniform vec2 uV[${MAX_MATS}];uniform vec3 uD[${MAX_MATS}],uC[${MAX_MATS}];
void main(){
 vec4 A=uA[vM],Q=uQ[vM];bool un=uU[vM].w>.5&&vH.y>.5;if(un)A.zw=uV[vM];
 float k=vK.w<0.?-vK.x:vK.x,sh=Q.z>0.&&uTx>0.&&(k>A.x||A.z>0.)?shadow(vec4(vS,1.),max(k,0.)):1.,s=mix(1.,sh,Q.z);
 float t=mix(A.z,A.w,smoothstep(A.x,A.y,min(k,k*s*vK.y)))*mix(1.-.6*Q.z,1.,sh);
 t=min(1.,t+Q.x*vK.z);
 float g=mix(length(vE)/uPx,gr(vH.x),Q.w>.5?.8:.5);
 vec3 c=un?uU[vM].rgb:uC[vM];
 o=vec4(mix(uD[vM],c,eng(vH.x+(Q.w>.5?uFlow:0.),g,t,uP*Q.y)),1.);
}`,
    );
    this.haloP = g.program(
      `
layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec4 aH;
uniform mat4 uB[${MAX_BONES}],uVP;uniform vec3 uEye;uniform float uPx,uW;
void main(){mat4 b=uB[int(aH.z+.5)];vec4 p=b*vec4(aP,1.),q=uVP*p;p.xyz+=normalize(mat3(b)*aN)*uW*distance(uEye,p.xyz)/uPx;gl_Position=uVP*p;gl_Position.z=q.z/q.w*gl_Position.w;}`, // grown on screen, but as deep as the shape itself
      `uniform vec3 uCol;out vec4 o;void main(){o=vec4(uCol,1.);}`,
    );
    this.depthP = g.program(
      `
layout(location=0) in vec3 aP;layout(location=2) in vec4 aH;uniform mat4 uB[${MAX_BONES}],uL;
void main(){gl_Position=uL*uB[int(aH.z+.5)]*vec4(aP,1.);}`,
      `out vec4 o;void main(){o=vec4(1.);}`,
    );
    this.fillP = g.program(`layout(location=0) in vec2 aP;uniform vec4 uBox;uniform float uZ;void main(){gl_Position=vec4(mix(uBox.xy,uBox.zw,aP*.5+.5),uZ,1.);}`, `uniform vec3 uCol;out vec4 o;void main(){o=vec4(uCol,1.);}`);
    this.discP = g.program(`layout(location=0) in vec2 aP;uniform mat4 uM;void main(){gl_Position=uM*vec4(aP,0.,1.);}`, `out vec4 o;void main(){o=vec4(0.);}`);
    // Cut as a shape, not by throwing pixels away: only then is its edge smoothed.
    const n = 180;
    const rim = Array.from({ length: n }, (_, i) => [Math.cos((i / n) * TAU), Math.sin((i / n) * TAU)]).flat();
    this.round = g.mesh([0, 0, ...rim], Array.from({ length: n }, (_, i) => [0, 1 + i, 1 + ((i + 1) % n)]).flat(), [2]);
  }

  /** Turn a material table into uniforms. Do it once, when the world is built. */
  pack(rows: Material[]): Packed {
    const n = MAX_MATS;
    const p: Packed = { uA: new Float32Array(n * 4), uQ: new Float32Array(n * 4), uD: new Float32Array(n * 3), uC: new Float32Array(n * 3), uU: new Float32Array(n * 4), uV: new Float32Array(n * 2) };
    rows.forEach((r, i) => {
      p.uA.set([r.from, r.full, r.lo, r.hi], i * 4);
      p.uQ.set([r.rim, r.pitch, r.cast, r.flow ? 1 : 0], i * 4);
      p.uD.set(r.dark, i * 3);
      p.uC.set(r.light, i * 3);
      if (r.under) {
        p.uU.set([...r.under.light, 1], i * 4);
        p.uV.set([r.under.lo, r.under.hi], i * 2);
      }
    });
    return p;
  }

  /** Engraved, lit, shadowed. */
  solid(m: Mesh, o: SolidOpts) {
    const { g } = this;
    const s = o.shadow;
    if (s) g.tex(0, s.tex);
    g.use(this.solidP, {
      ...o.mats,
      uB: o.bones as number[],
      uVP: o.vp,
      uL: s ? s.L : NOWHERE,
      uEye: o.eye,
      uKey: o.key,
      uRim: o.rim ?? [0.45, 0.32, -0.83],
      uP: o.pitch,
      uPx: o.px,
      uFlow: o.flow ?? 0,
      uAo: o.ao ?? 0,
      uTx: s ? 1 / s.size : 0,
      uSh: 0,
    });
    g.draw(m, o.first, o.count);
  }

  /**
   * The same shape grown by `width` device pixels in one flat colour, just
   * behind itself. Drawn before the solid it gives a clean gap (in the ground
   * colour) or an outline (in ink) around every part. A thin thing lying
   * flat on another needs more `bias`, or the other pokes through.
   */
  halo(m: Mesh, o: SolidOpts, width: number, col: RGB, bias = 1) {
    const { g } = this;
    const { gl } = g;
    g.use(this.haloP, { uB: o.bones as number[], uVP: o.vp, uEye: o.eye, uPx: o.px, uW: width, uCol: col });
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset((width + 1) * bias, 8 * bias);
    g.draw(m, o.first, o.count);
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  /** The shadow map kept for a nesting depth: 0 is the world we are in, 1 the one in its window. */
  slot(i: number): Shadow {
    if (this.slots[i]) return this.slots[i];
    const { gl } = this.g;
    const size = i === 0 ? 1536 : i === 1 ? 1024 : 512;
    const tex = gl.createTexture()!;
    const fb = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
      [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return (this.slots[i] = { tex, fb, size, L: NOWHERE });
  }

  /**
   * Draw meshes into a shadow map, lit from `dir` (unit vector toward the
   * light), covering a ball of `radius` around `center`. Scene space.
   */
  shade(s: Shadow, casters: { m: Mesh; bones: ArrayLike<number>; first?: number; count?: number }[], dir: V3, center: V3, radius: number) {
    const { g } = this;
    const { gl } = g;
    const x = v3.norm(v3.cross(Math.abs(dir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0], dir));
    const y = v3.cross(dir, x);
    const k = 1 / radius;
    s.L = m4.mul([k, 0, 0, 0, 0, k, 0, 0, 0, 0, -k * 0.5, 0, 0, 0, 0, 1], m4.rigidInv(m4.basis(x, y, dir, center)));
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.fb);
    gl.viewport(0, 0, s.size, s.size);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2);
    for (const c of casters) {
      g.use(this.depthP, { uB: c.bones as number[], uL: s.L });
      g.draw(c.m, c.first, c.count);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  /** Lay one flat colour over a box in clip space, at depth z. */
  fill(box: number[], z: number, col: RGB) {
    this.g.use(this.fillP, { uBox: box, uZ: z, uCol: col });
    this.g.draw(this.g.quad);
  }
  /** A round hole, for the stencil. */
  disc(m: M4) {
    this.g.use(this.discP, { uM: m });
    this.g.draw(this.round);
  }
}
