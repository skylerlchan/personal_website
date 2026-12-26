"use client";

import { useEffect, useRef, type RefObject } from "react";

/** What the sphere is doing. `kick` is a knock on it, from a key or a word: it rings and dies away. */
export type Mood = { mode: "idle" | "think" | "speak"; kick: number };

const CREAM = "#f4efe6";
const ORANGE = "#e8542b";
const TAU = Math.PI * 2;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);

/**
 * The voice of the chat: a sphere cut in lines, as everything on this site
 * is, with the orange ribbon on its way around it. It breathes at rest, turns
 * over itself while it thinks, and every word it says runs through it.
 */
export default function Orb({ mood, on }: { mood: RefObject<Mood>; on: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const c = cv.getContext("2d");
    if (!on || !c) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let last = 0;
    let t = 0;
    let turn = 0;
    let think = 0;
    let ring = 0;
    let size = 0;

    const draw = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
      last = now;
      const m = mood.current;
      think += ((m.mode === "think" ? 1 : 0) - think) * (1 - Math.exp(-dt / 0.35));
      ring += (m.kick - ring) * (1 - Math.exp(-dt / 0.05));
      m.kick *= Math.exp(-dt / 0.22);
      t += dt * (1 + 1.1 * think);
      turn += dt * (0.5 + 2.1 * think + 0.8 * ring);

      const dpr = Math.min(3, devicePixelRatio || 1);
      const w = cv.clientWidth;
      if (w !== size || cv.width !== Math.round(w * dpr)) {
        size = w;
        cv.width = cv.height = Math.round(w * dpr);
      }
      const R = w * 0.335;
      c.setTransform(dpr, 0, 0, dpr, (w / 2) * dpr, (w / 2) * dpr);
      c.clearRect(-w, -w, 2 * w, 2 * w);

      // The skin: a few slow waves, more of them the harder it works.
      const deep = 0.02 + 0.075 * think + 0.055 * ring;
      const skin = (x: number, y: number, z: number) =>
        1 + deep * (Math.sin(2.3 * x + 1.7 * t) * Math.cos(2.9 * y - 1.1 * t) + 0.6 * Math.sin(4.1 * z + 3.1 * y + 2.3 * t) + 0.5 * think * Math.sin(6.3 * x - 5.2 * y + 3.4 * t));

      // The ribbon: a circle about it, leaning, seen from a little above. First the half behind.
      const tilt = 0.42 + 0.1 * Math.sin(t * 0.31);
      const lean = -0.42 + 0.14 * Math.sin(t * 0.23) + 0.5 * think * Math.sin(t * 0.9);
      const orbit = (a: number, r: number): [number, number, number] => {
        const x = r * Math.cos(a);
        const z = r * Math.sin(a);
        const y = z * Math.sin(tilt);
        return [x * Math.cos(lean) - y * Math.sin(lean), x * Math.sin(lean) + y * Math.cos(lean), z * Math.cos(tilt)];
      };
      const band = (front: boolean) => {
        const n = 90;
        const long = TAU * 0.86;
        c.fillStyle = ORANGE;
        for (let i = 0; i < n; i++) {
          const k = i / n;
          const a = turn - k * long;
          const z = Math.sin(a);
          if (z > 0 !== front) continue;
          // It tapers to nothing behind itself, as if drawn by a pen.
          const wide = R * 0.075 * (1 - k) ** 0.7 * Math.min(1, k * 22 + 0.25) * (1 + 0.25 * z);
          const b = a - (long / n) * 1.12;
          const r = 1.3 + 0.05 * ring;
          const p = orbit(a, R * r - wide);
          const q = orbit(a, R * r + wide);
          const u = orbit(b, R * r + wide);
          const v = orbit(b, R * r - wide);
          c.beginPath();
          c.moveTo(p[0], p[1]);
          c.lineTo(q[0], q[1]);
          c.lineTo(u[0], u[1]);
          c.lineTo(v[0], v[1]);
          c.fill();
        }
      };
      band(false);

      // The sphere: solid ground first, so the ribbon passes behind it, then its lines, thick where the light falls.
      const rows = Math.max(9, Math.round(R / 3.6));
      const steps = 44;
      c.fillStyle = "#100e0d";
      c.beginPath();
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * TAU;
        const s = skin(Math.cos(a), Math.sin(a), 0) * R;
        c.lineTo(Math.cos(a) * s, Math.sin(a) * s);
      }
      c.fill();
      c.fillStyle = CREAM;
      const gap = (2 * R) / rows;
      const nod = 0.5;
      const [cn, sn] = [Math.cos(nod), Math.sin(nod)];
      for (let j = 0; j < rows; j++) {
        const lat = Math.PI * ((j + 0.5) / rows - 0.5);
        const [cl, sl] = [Math.cos(lat), Math.sin(lat)];
        const top: number[] = [];
        const low: number[] = [];
        const flush = () => {
          if (top.length > 4) {
            c.beginPath();
            for (let i = 0; i < top.length; i += 2) c.lineTo(top[i], top[i + 1]);
            for (let i = low.length - 2; i >= 0; i -= 2) c.lineTo(low[i], low[i + 1]);
            c.fill();
          }
          top.length = low.length = 0;
        };
        for (let i = 0; i <= steps; i++) {
          const a = (i / steps) * TAU + Math.PI / 2; // from the back, round the front, to the back
          const x = cl * Math.cos(a);
          const zz = cl * Math.sin(a);
          const y = sl * cn - zz * sn;
          const z = sl * sn + zz * cn;
          if (z < 0.02) {
            flush();
            continue;
          }
          const s = skin(x, y, z) * R;
          const lit = clamp(-0.5 * x - 0.62 * y + 0.55 * z);
          const glow = lit ** 1.5 * (1 + 0.5 * ring) + 0.16 * (1 - z) ** 3;
          const thick = gap * clamp(mix(0.05, 0.8, glow), 0, 0.82) * Math.min(1, z * 5) * mix(0.55, 1, cl);
          top.push(x * s, y * s - thick / 2);
          low.push(x * s, y * s + thick / 2);
        }
        flush();
      }
      band(true);
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [on, mood]);
  return <canvas ref={ref} className="mind-orb" aria-hidden />;
}
