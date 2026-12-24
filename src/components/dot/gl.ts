import { type M4 } from "./math";

/**
 * A thin layer over WebGL2: programs that compile side by side, meshes with
 * interleaved floats, and uniforms set by name from plain objects.
 */
export type Prog = { p: WebGLProgram; sh: WebGLShader[]; u: Record<string, [WebGLUniformLocation, number, number]> | null };
export type Mesh = { va: WebGLVertexArrayObject; n: number; b: WebGLBuffer; e: WebGLBuffer; short: boolean };
export type Uniforms = Record<string, number | number[] | Float32Array>;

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

  constructor(readonly cv: HTMLCanvasElement) {
    const gl = cv.getContext("webgl2", { antialias: true, stencil: true, depth: true, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    this.quad = this.mesh([-1, -1, 1, -1, -1, 1, 1, 1], [0, 1, 2, 2, 1, 3], [2]);
  }

  /** Line spacing in device pixels: a touch wider on big screens, never finer than the eye can split. */
  pitch(p: number) {
    return Math.max(p * this.dpr * (this.phone ? 1 : 1.28), 4.8);
  }

  /** Handed to the driver at once, asked for when first used, so programs compile in parallel. */
  program(vs: string, fs: string): Prog {
    const { gl } = this;
    const p = gl.createProgram()!;
    const sh = (
      [
        [gl.VERTEX_SHADER, vs],
        [gl.FRAGMENT_SHADER, fs],
      ] as const
    ).map(([t, s]) => {
      const o = gl.createShader(t)!;
      gl.shaderSource(o, "#version 300 es\nprecision highp float;precision highp int;\n" + s);
      gl.compileShader(o);
      gl.attachShader(p, o);
      return o;
    });
    gl.linkProgram(p);
    return { p, sh, u: null };
  }

  private ready(pr: Prog) {
    const { gl } = this;
    // Whoever draws catches this and shows the plain page instead of half a picture.
    if (!gl.getProgramParameter(pr.p, gl.LINK_STATUS)) throw new Error([gl.getProgramInfoLog(pr.p), ...pr.sh.map((o) => gl.getShaderInfoLog(o))].join("\n"));
    pr.u = {};
    const n = gl.getProgramParameter(pr.p, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const a = gl.getActiveUniform(pr.p, i)!;
      pr.u[a.name.replace(/\[0\]$/, "")] = [gl.getUniformLocation(pr.p, a.name)!, a.type, a.size];
    }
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

  draw(m: Mesh, first = 0, count = m.n) {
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
