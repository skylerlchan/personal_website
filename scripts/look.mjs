/**
 * Everything there is to see of one picture, as a few large sheets in
 * .look/<id>/. Works on `pnpm dev` and on a build.
 *
 *   pnpm look piano
 *   pnpm look piano falls,joins
 *
 * rest    standing still with its words, on ten screens
 * falls   into it and out of it, on a phone and a desktop
 * joins   it in the way out of every other picture, and every other one in its own
 * idle    what moves while nobody touches it, four pictures a second
 * cost    what a frame of it takes, next to all the others
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { launch, SITE } from "./browser.mjs";

const [id, parts = "rest,falls,joins,idle,cost"] = process.argv.slice(2);
const wanted = parts.split(",");
const out = `.look/${id}`;
mkdirSync(out, { recursive: true });
const browser = await launch();
const errors = new Set();
const PHONE = [390, 664, 2];
const DESKTOP = [1440, 900, 1];

/** The page at a stop, or at the first. `bare`: without the buttons. */
async function open([width, height, deviceScaleFactor], { to = "", bare = true, first } = {}) {
  const touch = width < 760 || height < 500;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.add(String(e)));
  if (first) await page.addInitScript(first);
  await page.goto(`${SITE}/${to}`);
  await page.waitForFunction(() => window.__dot?.ready, null, { timeout: 60000 });
  await page.addStyleTag({ content: `nextjs-portal{display:none}${bare ? ".ask-fab,.dot-bar,.dot-cue{visibility:hidden!important}" : ""}` });
  const ids = await page.evaluate(() => [...document.querySelectorAll(".dot-w")].map((e) => e.id));
  if (!ids.includes(id)) throw new Error(`There is no "${id}". There is ${ids.join(", ")}.`);
  return {
    ids,
    at: ids.indexOf(id),
    page,
    /** Stand still at s, on the way to picture `then`. */
    async hold(s, then = -1, ms = 120) {
      await page.evaluate(([s, then]) => window.__dot.hold(s, then), [s, then]);
      await page.waitForTimeout(ms);
      return this.shot();
    },
    shot: () => page.screenshot({ type: "jpeg", quality: 90 }).then((b) => b.toString("base64")),
    close: () => context.close(),
  };
}
/** Rows of [title, pictures], each picture so many pixels high. */
async function sheet(name, height, rows) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const row = ([title, shots]) => `<p>${title}</p><div>${shots.map((s) => (s ? `<img src="data:image/jpeg;base64,${s}">` : "<i></i>")).join("")}</div>`;
  await page.setContent(`<style>body{margin:0;width:max-content;background:#555;color:#fff;font:13px/20px sans-serif}p{margin:0 4px}div{display:flex;gap:4px}img{height:${height}px}i{width:12px}</style>${rows.map(row).join("")}`);
  const [width, h] = await page.evaluate(async () => (await Promise.all([...document.images].map((i) => i.decode())), [document.body.scrollWidth, document.body.scrollHeight]));
  await page.setViewportSize({ width, height: h });
  await page.screenshot({ path: `${out}/${name}.jpg`, type: "jpeg", quality: 88 });
  await page.close();
  console.log(`${out}/${name}.jpg  ${width} x ${h}`);
}

if (wanted.includes("rest")) {
  const tall = [[390, 664, 2], [390, 844, 2], [430, 932, 2], [360, 600, 2], [320, 568, 2], [820, 1180, 1]];
  const wide = [[844, 390, 2], [1440, 900, 1], [1280, 640, 1], [1920, 1080, 1]];
  const all = [];
  for (const size of [...tall, ...wide]) {
    const v = await open(size, { to: `#${id}`, bare: false });
    await v.page.waitForTimeout(2600);
    all.push([`${size[0]} x ${size[1]}`, [await v.shot()]]);
    await v.close();
  }
  const join = (rows) => [rows.map((r) => r[0]).join(" | "), rows.flatMap((r) => r[1])];
  await sheet("rest-tall", 620, [join(all.slice(0, 6))]);
  await sheet("rest-wide", 460, [join(all.slice(6, 8)), join(all.slice(8))]);
}

if (wanted.includes("falls"))
  for (const [name, size, height, per] of [["phone", PHONE, 330, 12], ["desktop", DESKTOP, 210, 6]]) {
    const v = await open(size);
    await v.page.waitForTimeout(5000);
    const N = v.ids.length;
    const rows = [];
    for (const i of [(v.at + N - 1) % N, v.at]) {
      const way = [0, 0.1, 0.18, 0.24, 0.3, 0.36, 0.42, 0.48, 0.56, 0.68, 0.8, 0.92];
      const shots = [];
      for (const u of way) shots.push(await v.hold(i + u, -1, u ? 120 : 900));
      for (let k = 0; k < way.length; k += per) rows.push([`${v.ids[i]} to ${v.ids[(i + 1) % N]}, ${way.slice(k, k + per).join("  ")}`, shots.slice(k, k + per)]);
    }
    await sheet(`falls-${name}`, height, rows);
    await v.close();
  }

if (wanted.includes("joins")) {
  const v = await open(PHONE);
  await v.page.waitForTimeout(5000);
  const rows = [];
  for (const [z, other] of v.ids.entries()) {
    if (z === v.at) continue;
    const shots = [];
    for (const [a, b] of [[z, v.at], [v.at, z]]) {
      for (const u of [0, 0.14, 0.24, 0.34, 0.46]) shots.push(await v.hold(a + u, b, u ? 110 : 700));
      shots.push(null);
    }
    rows.push([`${id} in the way out of ${other}, and ${other} in the way out of ${id}`, shots]);
  }
  for (let k = 0; k < rows.length; k += 6) await sheet(`joins-${k / 6 + 1}`, 300, rows.slice(k, k + 6));
  await v.close();
}

if (wanted.includes("idle"))
  for (const [name, size, height, n] of [["phone", PHONE, 330, 16], ["desktop", DESKTOP, 230, 8]]) {
    const v = await open(size, { to: `#${id}` });
    await v.page.waitForTimeout(2500);
    const shots = [];
    const start = Date.now();
    for (let i = 0; i < n; i++) {
      await v.page.waitForTimeout(Math.max(0, start + i * 250 - Date.now()));
      shots.push(await v.shot());
    }
    await sheet(`idle-${name}`, height, [["at rest, four a second", shots.slice(0, n / 2)], ["", shots.slice(n / 2)]]);
    await v.close();
  }

if (wanted.includes("cost")) {
  /** Counts what goes to the graphics chip, and how long each frame takes on either side. */
  const count = () => {
    const C = (window.cost = { on: false, frames: 0, cpu: 0, gpu: [], draws: 0, triangles: 0 });
    const P = WebGL2RenderingContext.prototype;
    for (const [name, triangles] of [["drawElements", (a) => a[1] / 3], ["drawArrays", (a) => a[2] - 2], ["drawElementsInstanced", (a) => (a[1] / 3) * a[4]], ["drawArraysInstanced", (a) => (a[2] - 2) * a[3]]]) {
      const draw = P[name];
      P[name] = function (...a) {
        window.gl = this;
        C.draws++;
        C.triangles += triangles(a);
        return draw.apply(this, a);
      };
    }
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = (f) =>
      raf((t) => {
        const { gl } = window;
        const X = C.on && gl?.getExtension("EXT_disjoint_timer_query_webgl2");
        const q = X && gl.createQuery();
        if (q) gl.beginQuery(X.TIME_ELAPSED_EXT, q);
        const from = performance.now();
        f(t);
        C.cpu += performance.now() - from;
        C.frames++;
        if (!q) return;
        gl.endQuery(X.TIME_ELAPSED_EXT);
        const look = () => (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) ? C.gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6) : setTimeout(look, 30));
        setTimeout(look, 30);
      });
  };
  const v = await open([390, 664, 3], { first: count });
  await v.page.waitForTimeout(7000);
  const lines = [["", "at rest: CPU ms", "GPU ms", "draws", "triangles", "falling: CPU ms", "GPU ms", "triangles"]];
  for (const [i, name] of v.ids.entries()) {
    const line = [name === id ? `> ${name}` : name];
    for (const falls of [false, true]) {
      await v.hold(i + (falls ? 0.12 : 0), -1, 500);
      const c = await v.page.evaluate(
        async ([i, falls]) => {
          Object.assign(window.cost, { on: true, frames: 0, cpu: 0, gpu: [], draws: 0, triangles: 0 });
          const from = performance.now();
          for (let t = 0; t < 1; t = (performance.now() - from) / 1200) {
            if (falls) window.__dot.hold(i + 0.12 + 0.36 * t);
            await new Promise((r) => setTimeout(r, 8));
          }
          window.cost.on = false;
          await new Promise((r) => setTimeout(r, 200));
          const { frames, cpu, gpu, draws, triangles } = window.cost;
          return { cpu: cpu / frames, gpu: gpu.sort((a, b) => a - b)[gpu.length >> 1] ?? NaN, draws: draws / frames, triangles: triangles / frames };
        },
        [i, falls],
      );
      line.push(c.cpu.toFixed(2), c.gpu.toFixed(2), ...(falls ? [] : [c.draws.toFixed(0)]), c.triangles.toFixed(0));
    }
    lines.push(line);
  }
  const table = lines.map((l) => l.map((x, k) => (k ? x.padStart(16) : x.padEnd(14))).join("")).join("\n");
  writeFileSync(`${out}/cost.txt`, table);
  console.log(table);
  await v.close();
}

if (errors.size) console.log(`Errors on the page:\n${[...errors].join("\n")}`);
await browser.close();
