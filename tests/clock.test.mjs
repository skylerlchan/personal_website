/** What a browser sees only once in ten times. A picture goes on from where it is when it is laid out anew, on a turned phone or with other letters, and stands still at any moment when somebody asks for less motion. Needs no browser and no build. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { build } from "esbuild";

const outdir = mkdtempSync(`${tmpdir()}/dot-`);
const contents = ["journey", "gl", "worlds/index"].map((f) => `export * from "./src/components/dot/${f}";`).join("");
await build({ stdin: { contents, resolveDir: process.cwd() }, bundle: true, format: "esm", outdir, outExtension: { ".js": ".mjs" } });
const { Stage, Gfx, ROUTE } = await import(`${outdir}/stdin.mjs`);
rmSync(outdir, { recursive: true });

/** A graphics chip that says yes to everything. */
const answers = { getExtension: () => ({}), getProgramParameter: (_, what) => what !== gl.ACTIVE_UNIFORMS, getSyncParameter: () => gl.SIGNALED, getParameter: () => null };
const gl = new Proxy({}, { get: (had, name) => (had[name] ??= answers[name] ?? (/^[A-Z\d_]+$/.test(name) ? Object.keys(had).length + 1 : () => ({}))) });
const PHONE = { W: 390, H: 664, phone: true, words: { x0: 23, y0: 470, x1: 340, y1: 570 }, free: { x0: 0, y0: 58, x1: 390, y1: 456 }, ask: { x0: 23, y0: 598, x1: 113, y1: 644 } };
const DESKTOP = { W: 1440, H: 900, phone: false, words: { x0: 90, y0: 560, x1: 520, y1: 830 }, free: { x0: 548, y0: 36, x1: 1440, y1: 876 }, ask: { x0: 1180, y0: 820, x1: 1408, y1: 868 } };

/** All pictures on a stage nobody sees. `watch` hears of every moment one of them is drawn at. */
async function stand(watch = () => {}) {
  const route = [];
  for (const { load, make, ...stop } of ROUTE) {
    class Watched extends (make ?? (await load())) {
      update(t, dt) {
        watch(stop.id, t);
        super.update?.(t, dt);
      }
    }
    route.push({ ...stop, make: Watched });
  }
  const g = new Gfx({ getContext: () => gl, width: 780, height: 1328 });
  let env;
  const stage = new Stage(g, route, () => ({ ...env, lines: [env.words], marks: {} }));
  const turn = (to) => (Object.assign(g, { W: to.W, H: to.H, phone: to.phone }), (env = to), stage.layout());
  turn(PHONE);
  return { stage, turn, all: [...route.keys()], before: (i) => (i || route.length) - 1 };
}

test("laid out anew, every picture goes on from where it is", async () => {
  const last = {};
  const { stage, turn, all, before } = await stand((id, now) => {
    assert.ok(now >= (last[id] ?? 0), `${id}: its clock is set back from ${last[id]} to ${now}`);
    last[id] = now;
  });
  let t = 0;
  for (const i of all)
    for (const to of [DESKTOP, PHONE]) {
      for (const u of [0.3, 0.6, 0.9]) stage.render(before(i), i, u, (t += 0.02), 0.02);
      stage.render(i, stage.next(i), 0, (t += 1), 0.02);
      turn(to);
      stage.render(i, stage.next(i), 0, (t += 0.02), 0.02);
    }
});

test("reduced motion can be switched on at any moment", async () => {
  const { stage, all, before } = await stand();
  // A minute and a half is longer than anything here takes to begin again.
  for (const i of all)
    for (let t = 0; t < 90; t += 1) {
      for (const u of [0.3, 0.6, 0.9]) stage.render(before(i), i, u, t, 0.02);
      stage.render(i, stage.next(i), 0, t, 0.02);
      stage.render(i, stage.next(i), 0, 1.2, 0, { still: true });
    }
});
