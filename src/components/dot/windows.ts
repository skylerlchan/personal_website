import type { Gfx, Prog } from "./gl";
import type { RGB } from "./math";

/** How wide a round window is in the row that rises from the bar, in CSS pixels. */
export const SIZE = 54;
/** Seconds for a picture to open in a window that had only its ground. */
const OPEN = 0.32;

/** A rounded box on the screen, in CSS pixels, and its corner radius. */
export type Box = { x: number; y: number; w: number; h: number; r: number };
/** One with a picture in it, or only a colour. `i`: the stop it shows. `in`: where alone it can be seen. */
export type Window = Box & { i?: number; bg?: RGB; rim: RGB; edge: number; a: number; in?: Box };

/**
 * The small round windows of the bar. Each holds a picture of its world, taken
 * by the world itself where nobody sees it (Stage.portray): so a new stop
 * brings its own, and thirty of them cost no more to show than five.
 */
export class Windows {
  readonly p: Prog;
  private made = new Map<number, { tex: WebGLTexture; since: number }>();
  /** Where they are taken: smoothed like the canvas, then copied into a texture. */
  private from: { fb: WebGLFramebuffer; to: WebGLFramebuffer; buffers: WebGLRenderbuffer[] };
  private size = 0;

  constructor(private g: Gfx) {
    const { gl } = g;
    this.from = { fb: gl.createFramebuffer()!, to: gl.createFramebuffer()!, buffers: [gl.createRenderbuffer()!, gl.createRenderbuffer()!] };
    this.p = g.program(
      `layout(location=0) in vec2 aP;uniform vec4 uR;uniform vec2 uS;out vec2 vP;void main(){vP=uR.xy+aP*(uR.zw*.5+1.);gl_Position=vec4(vP.x*uS.x-1.,1.-vP.y*uS.y,0.,1.);}`,
      `in vec2 vP;uniform vec4 uR,uI;uniform vec3 uBg,uRim;uniform float uRad,uIn,uEdge,uOpen,uA,uPx;uniform sampler2D uT;out vec4 o;
float box(vec2 p,vec2 s,float r){vec2 q=abs(p)-s*.5+r;return min(max(q.x,q.y),0.)+length(max(q,0.))-r;}
void main(){
 vec2 c=vP-uR.xy;float d=box(c,uR.zw,uRad);
 vec3 s=mix(uBg,texture(uT,c*vec2(1.,-1.)/uR.zw+.5).rgb,clamp((uOpen*uRad-length(c))*uPx+.5,0.,1.));
 s=mix(s,uRim,clamp((d+uEdge)*uPx+.5,0.,1.));
 o=vec4(s,uA*clamp(.5-d*uPx,0.,1.)*clamp(.5-box(vP-uI.xy,uI.zw,uIn)*uPx,0.,1.));
}`,
    );
  }

  /** From here on everything is drawn into a picture of our own: the lower left corner of a canvas as large as the one on the screen. */
  begin(bg: RGB) {
    const { gl, dpr, cv } = this.g;
    const size = Math.round(SIZE * dpr);
    const { fb, buffers } = this.from;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    if (this.size !== size)
      [gl.RGBA8, gl.DEPTH24_STENCIL8].forEach((format, k) => {
        gl.bindRenderbuffer(gl.RENDERBUFFER, buffers[k]);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, size, size);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, k ? gl.DEPTH_STENCIL_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, buffers[k]);
      });
    this.size = size;
    gl.viewport(0, 0, cv.width, cv.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(...bg, 1);
    gl.clearStencil(1);
    gl.stencilMask(255);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.STENCIL_TEST);
  }
  /** And this is the one of stop i. */
  end(i: number) {
    const { gl } = this.g;
    const { from, size } = this;
    const it = this.made.get(i) ?? { tex: gl.createTexture()!, since: performance.now() };
    this.made.set(i, it);
    this.g.tex(0, it.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, from.to);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, it.tex, 0);
    gl.disable(gl.SCISSOR_TEST);
    gl.blitFramebuffer(0, 0, size, size, 0, 0, size, size, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_STENCIL_ATTACHMENT]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  /** Lay them on the picture. */
  draw(list: Window[], ground: (i: number) => RGB) {
    const { g } = this;
    const { gl, W, H, dpr } = g;
    if (!list.length || !this.p.u) return;
    for (const what of [gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE]) gl.disable(what);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const mid = (b: Box) => [b.x + b.w / 2, b.y + b.h / 2, b.w, b.h];
    for (const o of list) {
      const it = this.made.get(o.i ?? -1);
      if (it) g.tex(0, it.tex);
      const open = it ? Math.min(1, (performance.now() - it.since) / 1000 / OPEN) : 0;
      const clip = o.in ?? o;
      g.use(this.p, { uT: 0, uS: [2 / W, 2 / H], uR: mid(o), uRad: o.r, uI: mid(clip), uIn: clip.r, uBg: o.bg ?? ground(o.i!), uRim: o.rim, uEdge: o.edge, uOpen: 1 - (1 - open) ** 3, uA: o.a, uPx: dpr });
      g.draw(g.quad);
    }
    gl.disable(gl.BLEND);
  }
}
