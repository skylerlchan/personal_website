import { type M4 } from "./math";

/**
 * A thin layer over WebGL2: programs that compile side by side, meshes with
 * interleaved floats, and uniforms set by name from plain objects.
 */
export type Prog = {
  src: [vertex: string, fragment: string];
  /** Those the driver has. */
  sh: WebGLShader[];
  /** null until the driver has all of it. */
  p: WebGLProgram | null;
  /** null until the driver is done with it. */
  u: Record<string, [WebGLUniformLocation, number, number]> | null;
  /** Drawn with before: on the screen, and into a picture of our own. */
  hot?: boolean;
  off?: boolean;
};
export type Mesh = { va: WebGLVertexArrayObject; n: number; b: WebGLBuffer; e: WebGLBuffer; short: boolean };
export type Uniforms = Record<string, number | number[] | Float32Array>;

/** Whoever asks for the context of a canvas first decides what it is like: that may be the script in the page (Pen.tsx). */
export const LOOK: WebGLContextAttributes = { antialias: true, stencil: true, depth: true, alpha: false, powerPreference: "high-performance" };

export class Gfx {
  readonly gl: WebGL2RenderingContext;
  /** Device pixels per CSS pixel actually used. */
  dpr = 1;
  /** Stage size in CSS pixels. */
  W = 0;
  H = 0;
  phone = true;
  /** A unit square, two triangles, corners at -1 and 1. */
  readonly quad: Mesh;
  private cur: Prog | null = null;
  /** Every program so far, in the order they were asked for. */
  readonly made: Prog[] = [];
  /** Lets us ask whether the driver has finished a program, instead of standing still until it has. Many Android phones cannot say: see compiled(). */
  readonly aside: { COMPLETION_STATUS_KHR: number } | null;
  /**
   * While something is only tried out, where nobody sees it: how many programs
   * may still be drawn with for the first time in this picture. The driver
   * finishes a program at its first use, and that takes 10 to 80 ms, so one a
   * frame is enough. null: this is a picture to be seen.
   */
  trial: number | null = null;
  /** What was left out for that reason. */
  held = 0;

  constructor(readonly cv: HTMLCanvasElement) {
    const gl = cv.getContext("webgl2", LOOK) as WebGL2RenderingContext | null;
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    this.aside = gl.getExtension("KHR_parallel_shader_compile");
    this.quad = this.mesh([-1, -1, 1, -1, -1, 1, 1, 1], [0, 1, 2, 2, 1, 3], [2]);
  }

  /** Line spacing in device pixels: a touch wider on big screens, never finer than the eye can split. */
  pitch(p: number) {
    return Math.max(p * this.dpr * (this.phone ? 1 : 1.28), 4.8);
  }

  /** Only written down here. It goes to the driver when compiled() is asked about it, or when it is used. */
  program(vs: string, fs: string): Prog {
    const pr: Prog = { src: [vs, fs], sh: [], p: null, u: null };
    this.made.push(pr);
    return pr;
  }
  /** The shaders the driver has, by their text: one that is in several programs is compiled once. */
  private shaders: Record<string, WebGLShader> = {};
  /** Hand the driver the next piece of a program: one of its shaders, or the word to link them. */
  private send(pr: Prog): void {
    const { gl, shaders } = this;
    const { src, sh } = pr;
    const text = src[sh.length];
    if (text) {
      const had = shaders[text];
      const o = (shaders[text] ??= gl.createShader(sh.length ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!);
      sh.push(o);
      if (had) return this.send(pr);
      gl.shaderSource(o, "#version 300 es\nprecision highp float;precision highp int;\n" + text);
      gl.compileShader(o);
    } else {
      pr.p = gl.createProgram()!;
      for (const o of sh) gl.attachShader(pr.p, o);
      gl.linkProgram(pr.p);
    }
  }

  /** A mark behind the last heavy thing the driver was given, when that was, and the program that was linked with it. */
  private mark: WebGLSync | null = null;
  private at = 0;
  private last: Prog | null = null;
  /** Until when it is left alone. */
  private rest = 0;
  /** Something on the screen moves that must not stutter: it gets as long a rest as each piece of work took. */
  gentle = false;
  /** Put it there. */
  put(last: Prog | null = null) {
    const { gl } = this;
    if (this.mark) gl.deleteSync(this.mark);
    this.mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    this.at = performance.now();
    this.last = last;
    gl.flush();
  }
  /** Whether it has come to the mark, and had its rest. */
  idle() {
    const { gl, mark, at } = this;
    const now = performance.now();
    if (mark) {
      // One that has not answered after two seconds never will.
      if (now < at + 2000 && gl.getSyncParameter(mark, gl.SYNC_STATUS) !== gl.SIGNALED) return false;
      gl.deleteSync(mark);
      this.mark = null;
      // Nobody may have looked for a while: no piece takes longer than 60 ms.
      this.rest = this.gentle ? Math.min(2 * now - at, at + 120) : 0;
    }
    return now >= this.rest;
  }

  /** Whether it can be drawn with and nobody notices: in a picture to be seen that takes one that has been tried out. */
  has(pr: Prog) {
    // One that does all on one thread is done with a program once it is linked, so there is nothing to try out first.
    return !!(this.trial === null && this.aside ? pr.hot : pr.u);
  }
  /**
   * Whether these can be drawn with at once. On a first visit a program costs
   * the driver 10 to 100 ms, and whoever uses it before it is done stops the
   * page for that long. Some work on several side by side, but read each one
   * on the thread that draws: so unless `all` are wanted now, every call hands
   * over one more. Others do everything on that thread, the whole page too.
   * They get one piece of a program at a time, and the next not before they
   * are done with the last one: so there is room for a picture between two.
   */
  compiled(list: Prog[], all = false): boolean {
    const { gl, aside } = this;
    if (all || aside) {
      for (const pr of list) {
        if (pr.p) continue;
        while (!pr.p) this.send(pr);
        if (!aside) this.put();
        if (!all) return false;
      }
      if (!aside && !this.idle()) return false;
      return list.every((pr) => pr.u || ((!aside || gl.getProgramParameter(pr.p!, aside.COMPLETION_STATUS_KHR)) && this.ready(pr)));
    }
    if (!this.idle()) return false;
    for (const pr of list) {
      if (!pr.p) {
        this.send(pr);
        this.put(pr.p && pr);
        return false;
      }
      // One that was linked a moment ago has pictures waiting behind it, and the question how it went would wait behind those.
      if (!pr.u && pr !== this.last) this.ready(pr);
    }
    if (list.every((pr) => pr.u)) return true;
    this.put();
    return false;
  }

  private ready(pr: Prog) {
    const { gl } = this;
    while (!pr.p) this.send(pr);
    const p = pr.p!;
    // Whoever draws catches this and shows the plain page instead of half a picture.
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error([gl.getProgramInfoLog(p), ...pr.sh.map((o) => gl.getShaderInfoLog(o))].join("\n"));
    pr.u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const a = gl.getActiveUniform(p, i)!;
      pr.u[a.name.replace(/\[0\]$/, "")] = [gl.getUniformLocation(p, a.name)!, a.type, a.size];
    }
    return true;
  }

  use(pr: Prog, vals?: Uniforms) {
    if (!pr.u) this.ready(pr);
    if (this.cur !== pr) {
      this.gl.useProgram(pr.p);
      this.cur = pr;
    }
    if (vals) this.set(pr, vals);
  }

  set(pr: Prog, vals: Uniforms) {
    const { gl } = this;
    for (const k in vals) {
      const u = pr.u![k];
      if (!u) continue;
      const v = vals[k];
      const l = u[0];
      switch (u[1]) {
        case gl.FLOAT:
          if (u[2] > 1) gl.uniform1fv(l, v as number[]);
          else gl.uniform1f(l, v as number);
          break;
        case gl.FLOAT_VEC2:
          gl.uniform2fv(l, v as number[]);
          break;
        case gl.FLOAT_VEC3:
          gl.uniform3fv(l, v as number[]);
          break;
        case gl.FLOAT_VEC4:
          gl.uniform4fv(l, v as number[]);
          break;
        case gl.FLOAT_MAT3:
          gl.uniformMatrix3fv(l, false, v as number[]);
          break;
        case gl.FLOAT_MAT4:
          gl.uniformMatrix4fv(l, false, v as M4);
          break;
        default:
          gl.uniform1i(l, v as number);
      }
    }
  }

  /** layout: float count per attribute, interleaved. Say `moving` if you will refill() it. */
  mesh(verts: ArrayLike<number>, idx: ArrayLike<number>, layout: number[], moving = false): Mesh {
    const { gl } = this;
    const va = gl.createVertexArray()!;
    gl.bindVertexArray(va);
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, verts instanceof Float32Array ? verts : new Float32Array(verts), moving ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    const st = layout.reduce((a, c) => a + c) * 4;
    let o = 0;
    layout.forEach((n, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, st, o);
      o += n * 4;
    });
    const e = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e);
    // The highest 16-bit number is not an index but a break between strips.
    const short = verts.length / (st / 4) <= 0xffff;
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, short ? new Uint16Array(idx) : new Uint32Array(idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { va, n: idx.length, b, e, short };
  }

  /** New vertices for a mesh made with `moving`: same count, same layout. For things that bend. */
  refill(m: Mesh, verts: Float32Array) {
    const { gl } = this;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.b);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts);
  }

  free(m?: Mesh | null) {
    if (!m) return;
    this.gl.deleteBuffer(m.b);
    this.gl.deleteBuffer(m.e);
    this.gl.deleteVertexArray(m.va);
  }

  /** Whether the program in use may be drawn with now: always, unless this is a trial that has had its share. */
  may(): boolean {
    const { gl } = this;
    const pr = this.cur!;
    if (this.trial === null) return (pr.hot = true);
    // Drawing into a shadow map takes the driver as much work again as drawing on the screen.
    const to = gl.getParameter(gl.FRAMEBUFFER_BINDING) ? "off" : "hot";
    if (!pr[to] && this.trial-- <= 0) {
      this.trial = 0;
      this.held++;
      return false;
    }
    return (pr[to] = true);
  }
  draw(m: Mesh, first = 0, count = m.n) {
    if (!this.may()) return;
    this.gl.bindVertexArray(m.va);
    this.gl.drawElements(this.gl.TRIANGLES, count, m.short ? this.gl.UNSIGNED_SHORT : this.gl.UNSIGNED_INT, first * (m.short ? 2 : 4));
  }

  /** Bind a texture to a unit and return the unit. */
  tex(unit: number, t: WebGLTexture) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, t);
    return unit;
  }
}
