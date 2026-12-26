import type { Gfx, Prog } from "./gl";
import { clamp } from "./math";
import type { RGB } from "./math";

/** A piece of glass lying on the picture: a rounded box in CSS pixels. */
export type Pane = {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Corner radius. */
  r: number;
  /** What it is tinted with, and how much. */
  tint: RGB;
  mix: number;
  /** How milky it is: 0 is a clear lens, 1 is frosted. */
  frost: number;
  /** How far its edge bends what lies under it, in CSS pixels. */
  bend: number;
  /** How far it stands off the page: 0 to 1, for its shadow. */
  lift: number;
  /** How much of it there is. */
  a: number;
};

/** Room around a pane for what it bends in, and for its shadow. */
const AIR = 26;

/**
 * Liquid glass, over the finished picture. What lies under the panes is
 * copied out of the frame and drawn again through them: milky in the middle,
 * bent and split into colours at the rim, with light along the edge. It is
 * done here and not in CSS because no iPhone lets a page bend what is behind
 * it, and because blurring a moving canvas in CSS costs a phone far more.
 */
export class Glass {
  readonly p: Prog;
  private tex: WebGLTexture;
  private size = [0, 0];
  private there?: boolean;

  constructor(private g: Gfx) {
    const { gl } = g;
    this.tex = gl.createTexture()!;
    this.p = g.program(
      `layout(location=0) in vec2 aP;uniform vec4 uQ,uR;out vec2 vP;void main(){vP=uR.xy+aP*.5*(uR.zw+${2 * AIR}.);gl_Position=vec4(mix(uQ.xy,uQ.zw,aP*.5+.5),0.,1.);}`,
      `in vec2 vP;uniform vec4 uR,uC;uniform vec3 uTint;uniform float uRad,uMix,uFrost,uBend,uLift,uA,uPx;uniform sampler2D uT;out vec4 o;
float box(vec2 p){vec2 q=abs(p)-uR.zw*.5+uRad;return min(max(q.x,q.y),0.)+length(max(q,0.))-uRad;}
vec3 at(vec2 p,float l){return textureLod(uT,(p-uC.xy)/uC.zw,l).rgb;}
void main(){
 vec2 c=vP-uR.xy;float d=box(c);
 float ds=max(box(c-vec2(0.,5.)),0.),sh=uLift*.17*exp(-ds*ds/150.)*step(0.,d);
 float in_=clamp(.5-d*uPx,0.,1.);
 vec2 n=normalize(vec2(box(c+vec2(.5,0.))-box(c-vec2(.5,0.)),box(c+vec2(0.,.5))-box(c-vec2(0.,.5)))+1e-5);
 // The rim is a quarter round: flat inside, steep at the edge.
 float w=min(16.,uR.w*.42),e=clamp(1.+d/w,0.,1.),k=1.-sqrt(max(0.,1.-e*e));
 vec2 off=-n*k*uBend-c*.045*(1.-uFrost);
 float l=mix(.6,4.1,uFrost)*(1.-.55*e*e)+log2(max(uPx,1.))*.4;
 vec3 s=vec3(0.);float R=mix(.8,8.5,uFrost)*(1.-.5*e);
 for(int i=0;i<8;i++){float a=float(i)*2.39996+.6;vec2 q=vP+off+vec2(cos(a),sin(a))*R*sqrt((float(i)+.5)/8.);vec2 z=n*k*uBend*.16;s+=vec3(at(q-z,l).r,at(q,l).g,at(q+z,l).b);}
 s/=8.;
 s=mix(s,uTint,uMix*(1.-.35*k));
 // Light from the upper left runs along the rim, and leaves again on the other side.
 float rim=smoothstep(-2.1,-.55,d)*(1.-smoothstep(-.35,.25,d)),q=dot(n,normalize(vec2(-.55,-.83)));
 s+=rim*(.62*pow(max(q,0.),1.6)+.34*pow(max(-q,0.),2.2)+.1)+.07*k*max(q,0.);
 float a=uA*(in_+(1.-in_)*sh);
 o=vec4(mix(vec3(0.),s,in_/max(in_+(1.-in_)*sh,1e-4)),a);
}`,
    );
  }

  draw(panes: Pane[]) {
    const { g } = this;
    const { gl, W, H, dpr } = g;
    // The first picture does not wait for it. So long the button keeps its outline: see dot.css.
    const there = !!this.p.u;
    if (there !== this.there) document.documentElement.dataset.glass = (this.there = there) ? "" : "soon";
    if (!there) return;
    const on = panes.filter((p) => p.a > 0.01 && p.w > 2);
    if (!on.length) return;
    // The part of the frame they lie on, once, whole pixels.
    const x0 = clamp(Math.floor((Math.min(...on.map((p) => p.x)) - AIR) * dpr), 0, g.cv.width);
    const x1 = clamp(Math.ceil((Math.max(...on.map((p) => p.x + p.w)) + AIR) * dpr), 0, g.cv.width);
    const y0 = clamp(Math.floor((Math.min(...on.map((p) => p.y)) - AIR) * dpr), 0, g.cv.height);
    const y1 = clamp(Math.ceil((Math.max(...on.map((p) => p.y + p.h)) + AIR) * dpr), 0, g.cv.height);
    const [w, h] = [x1 - x0, y1 - y0];
    if (w < 2 || h < 2) return;
    g.tex(0, this.tex);
    if (w !== this.size[0] || h !== this.size[1]) {
      this.size = [w, h];
      gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, x0, g.cv.height - y1, w, h, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    } else gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, x0, g.cv.height - y1, w, h);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const H1 = g.cv.height / dpr;
    for (const p of on) {
      const c = [p.x + p.w / 2, p.y + p.h / 2];
      const q = [((c[0] - p.w / 2 - AIR) / W) * 2 - 1, 1 - ((c[1] - p.h / 2 - AIR) / H) * 2, ((c[0] + p.w / 2 + AIR) / W) * 2 - 1, 1 - ((c[1] + p.h / 2 + AIR) / H) * 2];
      g.use(this.p, {
        uT: 0,
        uQ: q,
        uR: [c[0], c[1], p.w, p.h],
        // Where the copy lies: its rows run upward, ours down.
        uC: [x0 / dpr, H1 - (g.cv.height - y1) / dpr, w / dpr, -h / dpr],
        uTint: p.tint,
        uRad: Math.min(p.r, p.w / 2, p.h / 2),
        uMix: p.mix,
        uFrost: p.frost,
        uBend: p.bend,
        uLift: p.lift,
        uA: p.a,
        uPx: dpr,
      });
      g.draw(g.quad);
    }
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
  }
}
