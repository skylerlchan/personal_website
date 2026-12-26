import { LOOK } from "./gl";
import { density, greeting, type Letters, type Opening } from "./greeting";
import { CREAM, INK, ORANGE } from "./inks";
import { relax, spline, type RGB, type V2 } from "./math";
import { PLAN } from "./plan";
import { WIDE } from "./track";
import { RIM } from "./world";
import { HI } from "./worlds/hello";

/**
 * The first moments, while the scene is still loading: the words of the stop
 * the page opens at, on their ground, and if that is the first one a pen that
 * writes the greeting, on the canvas the scene will be drawn on. When that is
 * up it stands in the same place, and the strokes fade from it (`pen` in
 * engine.ts).
 *
 * It goes into the page as text, with everything it needs handed to it, so
 * it must not use anything else from this file.
 */
function write(steps: Record<string, number[]>, lay: typeof greeting, curve: typeof spline, smooth: typeof relax, dense: typeof density, look: typeof LOOK, inks: Record<string, RGB>, shaders: string[], inA: number, outA: number, rim: number, wide: string, ms: number, files: Record<string, string[]>) {
  const root = document.documentElement;
  const stop = document.querySelector<HTMLElement>(`.dot-w[data-stop="${CSS.escape(root.dataset.opens ?? "")}"]`) ?? document.querySelector<HTMLElement>(".dot-w")!;
  const open: Opening = ((window as unknown as { __open: Opening }).__open = { at: stop.dataset.stop! });
  // Only the first picture is in the bundle of the scene. Any other is asked for now, not when that has come.
  for (const src of files[open.at] ?? []) document.head.append(Object.assign(document.createElement("script"), { type: "module", src }));
  stop.style.opacity = "1";
  root.dataset.ground = stop.dataset.ground;

  const cv = document.querySelector<HTMLCanvasElement>(".dot-canvas")!;
  const paper = inks[stop.dataset.ground!];
  let phone = true;
  let [W, H] = [0, 0];
  const size = () => {
    phone = !matchMedia(wide).matches;
    [W, H] = [cv.clientWidth, cv.clientHeight];
    const d = dense(W, H, phone);
    [cv.width, cv.height] = [Math.round(W * d), Math.round(H * d)];
  };
  /** The scene gets the same context later. Opening it takes a while on a phone, and now there is time. */
  const start = () => {
    size();
    const gl = cv.getContext("webgl2", look) as WebGL2RenderingContext | null;
    // Should the graphics card forget it: only who says this gets it back. The scene may not be here yet to say so.
    cv.addEventListener("webglcontextlost", (e) => e.preventDefault());
    gl?.clearColor(...paper, 1);
    gl?.clear(gl.COLOR_BUFFER_BIT); // an empty canvas is black
    return gl;
  };
  const pen = (land: () => void) => {
    const gl = start();
    if (!gl || !W) return land();
    // First of all something to do for the driver, while we work out the line.
    const p = gl.createProgram()!;
    shaders.forEach((src, i) => {
      const o = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!;
      gl.shaderSource(o, src);
      gl.compileShader(o);
      gl.attachShader(p, o);
    });
    gl.linkProgram(p);
    gl.flush();

    const P = Object.fromEntries(
      Object.entries(steps).map(([k, s]) => {
        let [x, y] = [0, 0];
        return [k, Array.from({ length: s.length / 2 }, (_, i) => [(x += s[2 * i]) / 1000, (y += s[2 * i + 1]) / 1000])];
      }),
    ) as Letters;
    const ease = (x: number) => x * x * (3 - 2 * x);
    /** The dot of the i on the screen and its radius, how many points there are, and how long the way is. */
    let [D, r, n, run] = [[0, 0], 0, 0, 0];
    const points = gl.createBuffer();
    /** Everything in one line of points: x, y, half width, and how far the pen has come by there. Where it was lifted before, the half width is negative. */
    const trace = () => {
      const f = phone ? 720 : 1100;
      const words = document.createRange();
      words.selectNodeContents(stop.querySelector("[data-line]")!);
      const g = lay(W, H, phone, Math.min(...Array.from(words.getClientRects(), (r) => r.top)), f, P, inA, outA, curve, smooth);
      const Q: number[] = [];
      run = 0;
      const line = (pts: number[][], w: (t: number) => number, on = false) =>
        pts.forEach(([x, y, z = 0], i) => {
          const k = f / (f - z);
          const [px, py] = [x * k, y * k];
          if (z > f * 0.5 || px < -g.D[0] - 60) return;
          const up = !Q.length || (!i && !on);
          if (!up) run += Math.hypot(px - Q[Q.length - 4], py - Q[Q.length - 3]);
          Q.push(px, py, w(i / (pts.length - 1)) * k * (up ? -1 : 1), run);
        });
      line(g.way, (t) => rim * g.win + (g.pen - rim * g.win) * ease(Math.min(1, t / 0.62)));
      line(g.lines.h, () => g.pen, true);
      for (const k of ["c", "I", "a", "m", "S", "k"] as const) line(g.lines[k], () => g.pen);
      line(g.sweep, (t) => g.pen * (1 - 0.64 * ease(t)), true);
      // And the dot, which is there from the start: a line without a length.
      [D, r] = [g.D, g.r * 1.09];
      Q.push(0, 0, -r, -1, 0, 0, r, -1);
      n = Q.length / 4;
      gl.bindBuffer(gl.ARRAY_BUFFER, points);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(Q), gl.STATIC_DRAW);
    };
    trace();

    const va = gl.createVertexArray();
    gl.bindVertexArray(va);
    for (const i of [0, 1]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 16, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    const [uS, uT] = ["uS", "uT"].map((k) => gl.getUniformLocation(p, k));

    let far = 0;
    // The scene is being made on the same canvas meanwhile, so everything is set anew, and its program given back.
    const ink = (open.ink = (k) => {
      const was = gl.getParameter(gl.CURRENT_PROGRAM);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cv.width, cv.height);
      for (const t of [gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE]) gl.disable(t);
      gl.colorMask(true, true, true, true);
      if (!open.off) {
        gl.clearColor(...paper, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      // The brighter one wins: strokes may cross, and what is fading shows no seams.
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      gl.useProgram(p);
      gl.uniform4f(uS, D[0], D[1], W, H);
      gl.uniform4f(uT, far, k, cv.width / W, r);
      gl.bindVertexArray(va);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n - 1);
      gl.bindVertexArray(null);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
      gl.useProgram(was);
    });

    let t = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0;
    let last = 0;
    const step = (now: number) => {
      // Until the scene draws, or there will be none.
      if (open.off || !cv.clientWidth) return land();
      requestAnimationFrame(step);
      // The page may get its true size only now: see `fit` in engine.ts.
      if (cv.clientWidth !== W || cv.clientHeight !== H) {
        size();
        trace();
      }
      // When the page is busy for a moment the pen waits. It does not leap.
      t = Math.min(1, t + (last && Math.max(0, Math.min(40, now - last))) / ms); // a frame may be older than the moment we began
      last = now;
      far = run * t * (1.3 - 0.3 * t);
      ink(1);
      if (t === 1) land();
    };
    step(performance.now());
  };
  // What there is to read goes first: the rest waits until that is painted.
  const soon = (f: () => void) => (performance.getEntriesByType("paint").length ? f() : requestAnimationFrame(() => setTimeout(f)));
  if (open.at !== "intro") soon(start);
  else
    open.done = new Promise((land, fail) =>
      soon(() => {
        try {
          pen(land);
        } catch (e) {
          fail(e);
        }
      }),
    );
}

/** Each stretch of the line is a box around it, and in there what is closer than its half width. uS: the dot of the i on the screen, and the screen. uT: how far the pen has come, how bright, device pixels to one of ours, and the radius of the dot, under which the line ends. */
const SHADERS = [
  `layout(location=0) in vec4 a;layout(location=1) in vec4 b;uniform vec4 uS,uT;out vec2 vP;flat out vec4 vL;flat out vec2 vR;
void main(){float dot=step(b.w,-.5),t=max(dot,clamp((uT.x-a.w)/max(b.w-a.w,1e-4),0.,1.));vec2 e=mix(a.xy,b.xy,t),d=e-a.xy;d=length(d)>1e-4?normalize(d):vec2(1,0);
vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vP=(c.x<0.?a.xy:e)+(d*c.x+vec2(-d.y,d.x)*c.y)*(b.z+1.);vL=vec4(a.xy,e);vR=vec2(b.z,dot);
gl_Position=b.z<0.||a.w>uT.x?vec4(2):vec4((vP.x+uS.x)/uS.z*2.-1.,1.-(uS.y-vP.y)/uS.w*2.,0,1);}`,
  `in vec2 vP;flat in vec4 vL;flat in vec2 vR;uniform vec4 uT;out vec4 o;
void main(){vec2 d=vL.zw-vL.xy;float t=clamp(dot(vP-vL.xy,d)/max(dot(d,d),1e-6),0.,1.),e=vR.x-length(vP-vL.xy-d*t);if(vR.y<.5)e=min(e,length(vP)-uT.w);
o=vec4(vR.y<.5?vec3(${CREAM}):vec3(${ORANGE}),1)*clamp(e*uT.z+.5,0.,1.)*uT.y;}`,
].map((s) => "#version 300 es\nprecision highp float;" + s);

/** Without the points nobody would miss: closer than `most` to the line between those that stay. */
function thin(P: V2[], most: number): V2[] {
  const [a, b] = [P[0], P[P.length - 1]];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let far = 0;
  let at = 0;
  P.forEach((q, i) => {
    const d = l > 1e-6 ? Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / l : Math.hypot(q[0] - a[0], q[1] - a[1]);
    if (d > far) [far, at] = [d, i];
  });
  return far <= most ? [a, b] : [...thin(P.slice(0, at + 1), most).slice(0, -1), ...thin(P.slice(at), most)];
}

/** The strokes as steps from point to point, x and y in thousandths of an em: half the bytes, and nobody reads before they are here. */
const steps = Object.fromEntries(
  Object.entries(HI).map(([k, P]) => {
    const Q = [[0, 0], ...thin(P, 0.0007).map((q) => q.map((v) => Math.round(v * 1000)))];
    return [k, Q.slice(1).flatMap((q, i) => [q[0] - Q[i][0], q[1] - Q[i][1]])];
  }),
);
const args = [JSON.stringify(steps), greeting, spline, relax, density, JSON.stringify(LOOK), JSON.stringify({ ink: INK, cream: CREAM, orange: ORANGE }), JSON.stringify(SHADERS), PLAN[0].inA, PLAN[0].outA, RIM, JSON.stringify(WIDE), 550];
/** Belongs right after the page it writes on. `files`: those of each picture, by the id of its stop. */
export default function Pen({ files = {} }: { files?: Record<string, string[]> }) {
  return <script dangerouslySetInnerHTML={{ __html: `try{(${write})(${[...args, JSON.stringify(files)].join(",")})}catch(e){console.error(e)}` }} />;
}
